use serde::Serialize;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use std::fs;

use crate::error::{AppError, AppResult};
use tauri::Emitter;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegDownloadProgress {
    pub downloaded: u64,
    pub total: u64,
    pub percent: u8,
}

const FFMPEG_WINDOWS_ZIP_URL: &str =
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
const MAX_FFMPEG_ARCHIVE_BYTES: u64 = 300 * 1024 * 1024;
const MIN_FFMPEG_BINARY_BYTES: u64 = 20 * 1024 * 1024;

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn executable_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    }
}

/// Candidate locations for a bundled FFmpeg binary placed next to the app.
/// The resources/binaries fallbacks cover packaged layouts.
fn bundled_candidates_for(executable: &Path) -> Vec<PathBuf> {
    let Some(directory) = executable.parent() else {
        return Vec::new();
    };
    let name = executable_name();
    let mut candidates = vec![
        directory.join(name),
        directory.join("resources").join(name),
        directory.join("binaries").join(name),
    ];
    #[cfg(all(debug_assertions, target_os = "windows"))]
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join("ffmpeg-x86_64-pc-windows-msvc.exe"),
    );
    #[cfg(not(all(debug_assertions, target_os = "windows")))]
    let _ = &mut candidates;
    candidates
}

pub fn locate_ffmpeg() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    if let Some(directory) = crate::paths::managed_ffmpeg_dir() {
        let managed = directory.join("ffmpeg.exe");
        if managed.is_file() {
            return Some(managed);
        }
    }
    if let Ok(current) = std::env::current_exe() {
        if let Some(path) = bundled_candidates_for(&current)
            .into_iter()
            .find(|candidate| candidate.is_file())
        {
            return Some(path);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let executable = executable_name();
        std::env::split_paths(&std::env::var_os("PATH")?)
            .map(|directory| directory.join(executable))
            .find(|candidate| candidate.is_file())
    }
    #[cfg(target_os = "windows")]
    None
}

fn is_ffmpeg_archive_binary(entry_name: &str) -> bool {
    let normalized = entry_name.replace('\\', "/").to_ascii_lowercase();
    normalized.ends_with("/bin/ffmpeg.exe")
        || normalized == "bin/ffmpeg.exe"
        || normalized == "ffmpeg.exe"
}

fn is_ffmpeg_archive_license(entry_name: &str) -> bool {
    let normalized = entry_name.replace('\\', "/").to_ascii_uppercase();
    normalized.ends_with("/LICENSE")
        || normalized.ends_with("/LICENSE.TXT")
        || normalized == "LICENSE"
        || normalized == "LICENSE.TXT"
}

#[tauri::command]
pub fn ffmpeg_download_supported() -> bool {
    // Allow Windows users to attempt the download directly without relying on
    // GetVersionExW (which can report an older build number without a manifest
    // or block Windows 10 setups unnecessarily). Real failures return an error.
    cfg!(target_os = "windows")
}

fn download_ffmpeg_blocking(app: tauri::AppHandle, accepted_license: bool) -> Result<String, String> {
    if !accepted_license {
        return Err("FFmpeg license acceptance is required.".into());
    }
    if !cfg!(target_os = "windows") {
        return Err(
            "Automatic FFmpeg download is only available on Windows. On Linux, install it with your distribution's package manager.".into(),
        );
    }

    let directory = crate::paths::managed_ffmpeg_dir()
        .ok_or("Local data directory is unavailable.")?;
    fs::create_dir_all(&directory).map_err(|e| format!("Failed to create the Hibiki folder: {e}"))?;

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(120))
        .redirects(5)
        .build();
    let response = agent
        .get(FFMPEG_WINDOWS_ZIP_URL)
        .set("User-Agent", "Hibiki/1.0")
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => {
                format!("Failed to download FFmpeg (HTTP {code}). Check your internet connection and try again.")
            }
            ureq::Error::Transport(err) => {
                format!("Failed to download FFmpeg: {err}. Check your internet connection or system TLS support.")
            }
        })?;

    let total = response
        .header("Content-Length")
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0);

    let archive_temp = directory.join("ffmpeg-download.zip.tmp");
    let _archive_guard = TempFileGuard(archive_temp.clone());
    let mut archive_file = fs::File::create(&archive_temp)
        .map_err(|e| format!("Failed to prepare the temporary download file: {e}"))?;

    let mut reader = response.into_reader().take(MAX_FFMPEG_ARCHIVE_BYTES + 1);
    let mut downloaded = 0u64;
    let mut last_percent = u8::MAX;
    let mut chunk = [0u8; 64 * 1024];
    loop {
        let count = reader
            .read(&mut chunk)
            .map_err(|error| format!("Failed to read the FFmpeg download: {error}"))?;
        if count == 0 {
            break;
        }
        downloaded = downloaded.saturating_add(count as u64);
        if downloaded > MAX_FFMPEG_ARCHIVE_BYTES {
            return Err("The FFmpeg archive exceeds the allowed size limit.".into());
        }
        archive_file
            .write_all(&chunk[..count])
            .map_err(|error| format!("Failed to write the FFmpeg download file: {error}"))?;
        let percent = if total == 0 {
            0
        } else {
            ((downloaded.saturating_mul(100) / total).min(99)) as u8
        };
        if percent != last_percent {
            let _ = app.emit(
                "ffmpeg-download-progress",
                FfmpegDownloadProgress {
                    downloaded,
                    total,
                    percent,
                },
            );
            last_percent = percent;
        }
    }
    archive_file
        .flush()
        .map_err(|error| format!("Failed to finish the FFmpeg download file: {error}"))?;
    drop(archive_file);

    let file = fs::File::open(&archive_temp)
        .map_err(|e| format!("Failed to open the FFmpeg archive: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid FFmpeg archive: {e}"))?;

    let binary_index = (0..archive.len())
        .find(|&index| {
            archive
                .by_index(index)
                .map(|entry| entry.is_file() && is_ffmpeg_archive_binary(entry.name()))
                .unwrap_or(false)
        })
        .ok_or("ffmpeg.exe was not found in the archive.")?;

    let target = directory.join("ffmpeg.exe");
    let temp = directory.join("ffmpeg.exe.download");
    let _temp_guard = TempFileGuard(temp.clone());
    {
        let mut binary = archive
            .by_index(binary_index)
            .map_err(|e| format!("Failed to read ffmpeg.exe from the archive: {e}"))?;
        let mut output =
            fs::File::create(&temp).map_err(|e| format!("Failed to create ffmpeg.exe: {e}"))?;
        io::copy(&mut binary, &mut output)
            .map_err(|error| format!("Failed to extract ffmpeg.exe: {error}"))?;
        output
            .flush()
            .map_err(|error| format!("Failed to save ffmpeg.exe: {error}"))?;
    }

    if fs::metadata(&temp)
        .map_err(|e| format!("Failed to verify ffmpeg.exe: {e}"))?
        .len()
        < MIN_FFMPEG_BINARY_BYTES
    {
        return Err("The downloaded ffmpeg.exe has an invalid size.".into());
    }

    if target.exists() {
        let _ = fs::remove_file(&target);
    }
    fs::rename(&temp, &target).map_err(|e| format!("Failed to install ffmpeg.exe: {e}"))?;

    let license_index = (0..archive.len()).find(|&index| {
        archive
            .by_index(index)
            .map(|entry| entry.is_file() && is_ffmpeg_archive_license(entry.name()))
            .unwrap_or(false)
    });
    if let Some(index) = license_index
        && let Ok(mut license) = archive.by_index(index)
    {
        let mut contents = Vec::new();
        if license.read_to_end(&mut contents).is_ok() {
            let _ = fs::write(directory.join("FFMPEG-LICENSE.txt"), contents);
        }
    }

    let _ = app.emit(
        "ffmpeg-download-progress",
        FfmpegDownloadProgress {
            downloaded,
            total: total.max(downloaded),
            percent: 100,
        },
    );
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn download_ffmpeg(
    app: tauri::AppHandle,
    accepted_license: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || download_ffmpeg_blocking(app, accepted_license))
        .await
        .map_err(|e| format!("FFmpeg download task failed: {e}"))?
}

#[tauri::command]
pub fn detect_ffmpeg() -> Option<String> {
    locate_ffmpeg().map(|path| path.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegSettingsInfo {
    pub show_page: bool,
    pub platform: &'static str,
    pub distro: &'static str,
    pub install_command: &'static str,
}

#[tauri::command]
pub fn ffmpeg_settings_info() -> FfmpegSettingsInfo {
    #[cfg(target_os = "windows")]
    {
        return FfmpegSettingsInfo {
            show_page: true,
            platform: "windows",
            distro: "windows",
            install_command: "",
        };
    }
    #[cfg(target_os = "linux")]
    {
        let os_release = fs::read_to_string("/etc/os-release")
            .unwrap_or_default()
            .to_lowercase();
        let id = os_release
            .lines()
            .find_map(|line| line.strip_prefix("id="))
            .unwrap_or("")
            .trim_matches('"');
        let id_like = os_release
            .lines()
            .find_map(|line| line.strip_prefix("id_like="))
            .unwrap_or("")
            .trim_matches('"');
        let family = format!("{id} {id_like}");
        let (distro, install_command) = if family.split_whitespace().any(|value| value == "void") {
            ("void", "sudo xbps-install -S ffmpeg")
        } else if family
            .split_whitespace()
            .any(|value| value == "fedora" || value == "rhel")
        {
            ("fedora", "sudo dnf install ffmpeg-free")
        } else if family
            .split_whitespace()
            .any(|value| value == "ubuntu" || value == "debian")
        {
            ("ubuntu", "sudo apt install ffmpeg")
        } else if family
            .split_whitespace()
            .any(|value| value == "arch" || value == "manjaro")
        {
            ("arch", "sudo pacman -S ffmpeg")
        } else if family
            .split_whitespace()
            .any(|value| value == "nixos" || value == "nix")
        {
            ("nix", "nix profile install nixpkgs#ffmpeg")
        } else if family.split_whitespace().any(|value| value == "gentoo") {
            ("gentoo", "sudo emerge --ask media-video/ffmpeg")
        } else {
            ("other", "")
        };
        return FfmpegSettingsInfo {
            show_page: locate_ffmpeg().is_none(),
            platform: "linux",
            distro,
            install_command,
        };
    }
    #[allow(unreachable_code)]
    FfmpegSettingsInfo {
        show_page: true,
        platform: "other",
        distro: "other",
        install_command: "",
    }
}

pub fn require_ffmpeg() -> AppResult<PathBuf> {
    locate_ffmpeg().ok_or_else(|| {
        AppError::NotFound(
            "FFmpeg was not found. Install it from Hibiki Settings on Windows or use your distribution's package manager on Linux.".to_string(),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_candidates_check_executable_directory_first() {
        let executable = Path::new("/opt/Hibiki/hibiki");
        let candidates = bundled_candidates_for(executable);
        let directory = executable.parent().unwrap();
        assert_eq!(candidates[0], directory.join(executable_name()));
        assert!(candidates.contains(&directory.join("resources").join(executable_name())));
        assert!(candidates.contains(&directory.join("binaries").join(executable_name())));
    }

    #[test]
    fn matches_ffmpeg_archive_entries_case_insensitively() {
        assert!(is_ffmpeg_archive_binary("ffmpeg-7.1-essentials_build/bin/ffmpeg.exe"));
        assert!(is_ffmpeg_archive_binary("ffmpeg-7.1\\BIN\\FFMPEG.EXE"));
        assert!(is_ffmpeg_archive_binary("bin/ffmpeg.exe"));
        assert!(!is_ffmpeg_archive_binary("ffmpeg-7.1/doc/ffmpeg.txt"));
        assert!(is_ffmpeg_archive_license("ffmpeg-7.1/LICENSE"));
        assert!(is_ffmpeg_archive_license("ffmpeg-7.1/LICENSE.txt"));
    }
}

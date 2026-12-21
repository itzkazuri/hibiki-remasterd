use serde::Serialize;
use std::path::{Path, PathBuf};
use std::{fs, io::Read};

use crate::error::{AppError, AppResult};
use tauri::Emitter;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegDownloadProgress {
    pub downloaded: u64,
    pub total: u64,
    pub percent: u8,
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
    if let Some(data_dir) = dirs::data_local_dir() {
        let managed = data_dir.join("Hibiki").join("ffmpeg.exe");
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

#[tauri::command]
pub fn ffmpeg_download_supported() -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::SystemInformation::{GetVersionExW, OSVERSIONINFOW};
        let mut info = OSVERSIONINFOW {
            dwOSVersionInfoSize: std::mem::size_of::<OSVERSIONINFOW>() as u32,
            ..Default::default()
        };
        // Windows 10 version 1803 is build 17134. The Tauri manifest enables
        // modern version reporting, but use the build number as the gate.
        unsafe { GetVersionExW(&mut info).is_ok() && info.dwBuildNumber >= 17134 }
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

#[tauri::command]
pub fn download_ffmpeg(
    app: tauri::AppHandle,
    accepted_license: bool,
) -> Result<String, String> {
    if !accepted_license {
        return Err("Persetujuan lisensi FFmpeg diperlukan.".into());
    }
    if !ffmpeg_download_supported() {
        return Err(
            "Unduhan otomatis FFmpeg memerlukan Windows 10 versi 1803 atau lebih baru.".into(),
        );
    }
    let directory = dirs::data_local_dir()
        .ok_or("Direktori data lokal tidak tersedia")?
        .join("Hibiki");
    fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    let response = ureq::get("https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip")
        .call()
        .map_err(|e| format!("Gagal mengunduh FFmpeg: {e}"))?;
    let total = response
        .header("Content-Length")
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0);
    let mut bytes = Vec::new();
    let mut reader = response.into_reader().take(300 * 1024 * 1024);
    let mut downloaded = 0u64;
    let mut last_percent = u8::MAX;
    let mut chunk = [0u8; 64 * 1024];
    loop {
        let count = reader.read(&mut chunk).map_err(|error| error.to_string())?;
        if count == 0 {
            break;
        }
        bytes.extend_from_slice(&chunk[..count]);
        downloaded += count as u64;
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
    let mut archive =
        zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let binary_index = (0..archive.len())
        .find(|&index| {
            archive
                .by_index(index)
                .map(|entry| entry.name().ends_with("/bin/ffmpeg.exe"))
                .unwrap_or(false)
        })
        .ok_or("ffmpeg.exe tidak ditemukan di arsip")?;
    let mut binary = archive.by_index(binary_index).map_err(|e| e.to_string())?;
    let target = directory.join("ffmpeg.exe");
    let temp = directory.join("ffmpeg.exe.download");
    let mut output = fs::File::create(&temp).map_err(|e| e.to_string())?;
    if let Err(error) = std::io::copy(&mut binary, &mut output) {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    drop(binary);
    drop(output);
    if fs::metadata(&temp).map_err(|e| e.to_string())?.len() < 20 * 1024 * 1024 {
        let _ = fs::remove_file(&temp);
        return Err("Ukuran ffmpeg.exe tidak valid.".into());
    }
    fs::rename(&temp, &target).map_err(|e| e.to_string())?;
    let license_index = (0..archive.len()).find(|&index| {
        archive
            .by_index(index)
            .map(|entry| {
                entry.name().to_ascii_uppercase().ends_with("/LICENSE")
                    || entry.name().to_ascii_uppercase().ends_with("/LICENSE.TXT")
            })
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
            "FFmpeg belum ditemukan. Pasang dari Pengaturan Hibiki di Windows atau gunakan package manager distro di Linux.".to_string(),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_candidates_check_executable_directory_first() {
        let executable = Path::new("/opt/Hibiki/hibiki-20");
        let candidates = bundled_candidates_for(executable);
        let directory = executable.parent().unwrap();
        assert_eq!(candidates[0], directory.join(executable_name()));
        assert!(candidates.contains(&directory.join("resources").join(executable_name())));
        assert!(candidates.contains(&directory.join("binaries").join(executable_name())));
    }
}

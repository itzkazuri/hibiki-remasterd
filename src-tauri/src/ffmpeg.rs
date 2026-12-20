use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};

fn executable_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    }
}

/// Candidate locations for the FFmpeg binary bundled by Tauri's externalBin.
/// Windows NSIS installs sidecars next to the application executable; the
/// `resources`/`binaries` fallbacks cover other bundle layouts.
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
    if let Ok(current) = std::env::current_exe() {
        if let Some(path) = bundled_candidates_for(&current)
            .into_iter()
            .find(|candidate| candidate.is_file())
        {
            return Some(path);
        }
    }

    let executable = executable_name();
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|directory| directory.join(executable))
        .find(|candidate| candidate.is_file())
}

#[tauri::command]
pub fn detect_ffmpeg() -> Option<String> {
    locate_ffmpeg().map(|path| path.to_string_lossy().into_owned())
}

pub fn require_ffmpeg() -> AppResult<PathBuf> {
    locate_ffmpeg().ok_or_else(|| {
        AppError::NotFound(
            "FFmpeg belum ditemukan. Pasang FFmpeg dan tambahkan ke PATH, atau gunakan installer Windows Hibiki yang sudah menyertakan FFmpeg, lalu mulai ulang Hibiki.".to_string(),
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

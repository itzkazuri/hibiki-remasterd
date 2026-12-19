use std::path::PathBuf;

use crate::error::{AppError, AppResult};

pub fn locate_ffmpeg() -> Option<PathBuf> {
    let executable = if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };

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
            "FFmpeg belum ditemukan di PATH. Pasang FFmpeg, lalu mulai ulang Hibiki."
                .to_string(),
        )
    })
}

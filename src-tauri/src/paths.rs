//! Application directory helpers shared by Rust modules and the dev sandbox.
//!
//! Release builds keep the existing data locations (`com.itzkazuri.hibiki` for
//! Tauri app data, `hibiki` for app cache files). Development builds use a
//! dedicated `hibiki-dev` directory so `bun run tauri dev` never touches
//! production playlists, settings, WebKit storage, artwork, or sidecar files.

use std::path::PathBuf;

use tauri::utils::config::{AppDirectoriesOverride, AppDirectoryOverrides};

/// Tauri bundle identifier, also used for production app data directories.
pub const APP_IDENTIFIER: &str = "com.itzkazuri.hibiki";

/// Directory name used for cache files (`~/.cache/<name>`).
pub const CACHE_DIR_NAME: &str = "hibiki";

/// Directory name used for the isolated development sandbox.
pub const DEV_DIR_NAME: &str = "hibiki-dev";

/// Whether this is a debug/development build.
pub fn is_dev() -> bool {
    cfg!(debug_assertions)
}

/// Name of the app-specific cache directory for the current build flavor.
pub fn cache_dir_name() -> &'static str {
    if is_dev() {
        DEV_DIR_NAME
    } else {
        CACHE_DIR_NAME
    }
}

/// Root directory for Hibiki's own cache files (sidecar, artwork).
pub fn cache_root() -> Option<PathBuf> {
    dirs::cache_dir().map(|base| base.join(cache_dir_name()))
}

/// Directory for English application logs (`hibiki.log`, `ytpmusic.log`).
///
/// Release builds mirror Tauri's default `app_log_dir()` so Rust, the sidecar,
/// and diagnostics all report the same folder. Development builds keep logs in
/// the isolated `hibiki-dev` cache sandbox.
pub fn log_dir() -> Option<PathBuf> {
    if is_dev() {
        return dirs::cache_dir().map(|base| base.join(DEV_DIR_NAME).join("logs"));
    }
    #[cfg(target_os = "macos")]
    {
        dirs::home_dir().map(|home| home.join("Library/Logs").join(APP_IDENTIFIER))
    }
    #[cfg(not(target_os = "macos"))]
    {
        dirs::data_local_dir().map(|base| base.join(APP_IDENTIFIER).join("logs"))
    }
}

/// Root directory where the platform webview stores its profile data.
///
/// This mirrors Tauri's default `app_local_data_dir()` for release builds and
/// the explicit override installed for development builds.
pub fn local_data_root() -> Option<PathBuf> {
    dirs::data_local_dir().map(|base| {
        base.join(if is_dev() {
            DEV_DIR_NAME
        } else {
            APP_IDENTIFIER
        })
    })
}

/// Directory for the managed Windows FFmpeg download.
pub fn managed_ffmpeg_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|base| base.join(if is_dev() { "Hibiki-dev" } else { "Hibiki" }))
}

/// Tauri directory overrides applied only to debug builds.
///
/// Data, local data (also used by WebKitGTK/WebView2), cache, and logs are all
/// redirected into `hibiki-dev` directories so deleting them resets the whole
/// development environment without affecting an installed release.
pub fn dev_directories_override() -> Option<AppDirectoriesOverride> {
    if !is_dev() {
        return None;
    }

    let config = dirs::config_dir()?.join(DEV_DIR_NAME);
    let data = dirs::data_dir()?.join(DEV_DIR_NAME);
    let local_data = dirs::data_local_dir()?.join(DEV_DIR_NAME);
    let cache = dirs::cache_dir()?.join(DEV_DIR_NAME);
    let log = log_dir().unwrap_or_else(|| cache.join("logs"));

    Some(AppDirectoriesOverride::Directories(
        AppDirectoryOverrides {
            config: Some(config),
            data: Some(data),
            local_data: Some(local_data),
            cache: Some(cache),
            log: Some(log),
        },
    ))
}

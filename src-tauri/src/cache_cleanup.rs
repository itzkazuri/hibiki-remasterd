//! Rendered-image and webview cache cleanup.
//!
//! Linux (WebKitGTK) keeps its HTTP/image cache in `<app local data>/WebKitCache`.
//! Windows (Microsoft Edge WebView2) keeps its browser cache folders under
//! `<app local data>/EBWebView`. Hibiki also caches rendered cover art in
//! `<cache root>/media-artwork`. Only those cache locations are removed:
//! cookies, localStorage, playlists, settings, and the SQLite database stay
//! untouched.

use std::fs;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use serde::Serialize;

use crate::paths;

const AUTOMATIC_CLEANUP_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

/// Webview engine that actually renders the app on this platform.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WebviewKind {
    Webkitgtk,
    Webview2,
}

impl WebviewKind {
    fn active() -> Self {
        if cfg!(target_os = "windows") {
            Self::Webview2
        } else {
            Self::Webkitgtk
        }
    }
}

/// Edge/WebView2 cache subdirectories relative to the profile root.
const EDGE_CACHE_DIRS: &[&str] = &[
    "Default/Cache",
    "Default/Code Cache",
    "Default/GPUCache",
    "Default/DawnGraphiteCache",
    "Default/DawnWebGPUCache",
    "Default/Media Cache",
    "Default/Application Cache",
    "Default/Service Worker/CacheStorage",
    "Default/Service Worker/ScriptCache",
    "ShaderCache",
    "GrShaderCache",
    "GraphiteDawnCache",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheReport {
    pub webview: WebviewKind,
    pub webview_bytes: u64,
    pub artwork_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheCleanupResult {
    pub freed_bytes: u64,
    pub usage: CacheReport,
}

fn webkit_cache_targets() -> Vec<PathBuf> {
    paths::local_data_root()
        .map(|root| vec![root.join("WebKitCache")])
        .unwrap_or_default()
}

fn edge_cache_targets() -> Vec<PathBuf> {
    let Some(local_data) = paths::local_data_root() else {
        return Vec::new();
    };

    let profile_roots = [local_data.join("EBWebView"), local_data];
    let mut targets = Vec::new();
    for root in profile_roots {
        for relative in EDGE_CACHE_DIRS {
            let path = root.join(relative);
            if path.exists() && !targets.contains(&path) {
                targets.push(path);
            }
        }
    }
    targets
}

fn webview_cache_targets(kind: WebviewKind) -> Vec<PathBuf> {
    match kind {
        WebviewKind::Webkitgtk => webkit_cache_targets(),
        WebviewKind::Webview2 => edge_cache_targets(),
    }
}

fn artwork_cache_targets() -> Vec<PathBuf> {
    paths::cache_root()
        .map(|root| vec![root.join("media-artwork")])
        .unwrap_or_default()
}

fn path_size(path: &Path) -> u64 {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return 0;
    };
    if metadata.file_type().is_symlink() {
        return 0;
    }
    if metadata.is_file() {
        return metadata.len();
    }
    if !metadata.is_dir() {
        return 0;
    }
    fs::read_dir(path)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| path_size(&entry.path()))
                .sum()
        })
        .unwrap_or(0)
}

fn total_size(targets: &[PathBuf]) -> u64 {
    targets.iter().map(|path| path_size(path)).sum()
}

/// Deletes the contents of a cache directory while keeping the directory
/// itself in place. Locked files are skipped so cleanup never interrupts the
/// running app.
fn clear_target(path: &Path) {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return;
    };
    if metadata.file_type().is_symlink() || metadata.is_file() {
        let _ = fs::remove_file(path);
        return;
    }
    if !metadata.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(path) else {
        return;
    };
    for entry in entries.flatten() {
        let child = entry.path();
        let Ok(child_metadata) = fs::symlink_metadata(&child) else {
            continue;
        };
        let result = if child_metadata.is_dir() && !child_metadata.file_type().is_symlink() {
            fs::remove_dir_all(&child)
        } else {
            fs::remove_file(&child)
        };
        let _ = result;
    }
}

fn clear_targets(targets: &[PathBuf]) {
    for target in targets {
        clear_target(target);
    }
}

/// Snapshot of the current rendered-image and webview cache sizes.
pub fn report() -> CacheReport {
    let webview = WebviewKind::active();
    let webview_bytes = total_size(&webview_cache_targets(webview));
    let artwork_bytes = total_size(&artwork_cache_targets());
    CacheReport {
        webview,
        webview_bytes,
        artwork_bytes,
        total_bytes: webview_bytes.saturating_add(artwork_bytes),
    }
}

/// Clears every managed cache and reports how much disk space was freed.
pub fn clear_all() -> CacheCleanupResult {
    let before = report();
    clear_targets(&webview_cache_targets(before.webview));
    clear_targets(&artwork_cache_targets());
    let usage = report();
    CacheCleanupResult {
        freed_bytes: before.total_bytes.saturating_sub(usage.total_bytes),
        usage,
    }
}

fn clear_webview_caches() {
    clear_targets(&webview_cache_targets(WebviewKind::active()));
}

/// Clears all caches before the webview starts so WebKitGTK/WebView2 do not
/// hold open files while startup cleanup is running.
pub fn clear_on_startup() {
    let _ = clear_all();
}

/// Periodically clears webview caches while the app stays open for long
/// sessions. Artwork cache is left for startup/manual cleanup so the current
/// track's media artwork remains available.
pub fn start_periodic_cleanup() {
    let _ = thread::Builder::new()
        .name("hibiki-cache-cleanup".to_string())
        .spawn(|| {
            loop {
                thread::sleep(AUTOMATIC_CLEANUP_INTERVAL);
                clear_webview_caches();
            }
        });
}

#[tauri::command]
pub fn cache_usage() -> CacheReport {
    report()
}

#[tauri::command]
pub fn clear_app_cache() -> CacheCleanupResult {
    clear_all()
}

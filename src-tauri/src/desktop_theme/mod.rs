mod color;
#[cfg(target_os = "linux")]
mod gsettings;
mod gtk;
#[cfg(target_os = "linux")]
mod linux;
mod matugen;
#[cfg(target_os = "linux")]
mod portal;
mod qt;
mod roles;
#[cfg(test)]
mod tests;
mod types;
mod windows;

use std::thread;
use std::time::Duration;

use tauri::Emitter;

pub use types::{DesktopThemeReport, DetectedPalette, DetectedSchemes};

pub fn start_desktop_theme_watcher(app: tauri::AppHandle) {
    let interval = if cfg!(target_os = "windows") {
        // Windows queries reg.exe; poll less aggressively to avoid churn.
        Duration::from_secs(10)
    } else {
        Duration::from_secs(3)
    };
    thread::spawn(move || {
        let mut last = detect_desktop_theme();
        loop {
            thread::sleep(interval);
            let current = detect_desktop_theme();
            if current.color_scheme != last.color_scheme
                || current.candidates.first() != last.candidates.first()
            {
                last = current.clone();
                let _ = app.emit("desktop-theme-changed", &current);
            }
        }
    });
}

#[tauri::command]
pub fn detect_desktop_theme() -> DesktopThemeReport {
    #[cfg(target_os = "linux")]
    {
        linux::detect_linux_theme()
    }
    #[cfg(target_os = "windows")]
    {
        windows::detect_windows_theme()
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        DesktopThemeReport {
            desktop: None,
            color_scheme: None,
            candidates: Vec::new(),
        }
    }
}

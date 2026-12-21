//! Windows-specific window chrome tuning.
//!
//! The app uses an undecorated window. On Windows 11 we let DWM draw the
//! native rounded corners and remove DWM's default 1px border. Windows 10 has
//! no native corner rounding for undecorated windows, so we disable the
//! undecorated shadow there to avoid the same white border artifact while the
//! frontend renders square corners.

use tauri::WebviewWindow;

pub fn configure(window: &WebviewWindow) {
    use std::ffi::c_void;
    use windows::Win32::Graphics::Dwm::{
        DWM_WINDOW_CORNER_PREFERENCE, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DwmSetWindowAttribute,
    };

    let Ok(hwnd) = window.hwnd() else {
        return;
    };

    let corner_preference = DWMWCP_ROUND;
    // Returns an error on Windows 10, where this DWM attribute is unknown.
    let has_native_rounding = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_preference as *const _ as *const c_void,
            std::mem::size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32,
        )
    }
    .is_ok();

    let border_color = DWMWA_COLOR_NONE;
    let _ = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_color as *const _ as *const c_void,
            std::mem::size_of::<u32>() as u32,
        )
    };

    if !has_native_rounding {
        // On Windows 10 the default undecorated shadow reserves non-client
        // insets around the webview and exposes an unwanted border. Disable it
        // so the opaque content fills the square window edge-to-edge.
        let _ = window.set_shadow(false);
    }
}

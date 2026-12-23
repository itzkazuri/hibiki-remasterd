#[cfg(target_os = "windows")]
use std::process::Command;

#[cfg(target_os = "windows")]
use super::{DesktopThemeReport, DetectedPalette};

/* ---------- Windows Registry ---------- */

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn parse_reg_dword(output: &str, value_name: &str) -> Option<u32> {
    for line in output.lines() {
        let trimmed = line.trim();
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() >= 3 && parts[0].eq_ignore_ascii_case(value_name) && parts[1] == "REG_DWORD" {
            let raw = parts[2];
            if let Some(hex) = raw.strip_prefix("0x").or_else(|| raw.strip_prefix("0X")) {
                return u32::from_str_radix(hex, 16).ok();
            }
            return raw.parse::<u32>().ok();
        }
    }
    None
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn dword_abgr_to_hex(dword: u32) -> String {
    let r = (dword & 0xFF) as u8;
    let g = ((dword >> 8) & 0xFF) as u8;
    let b = ((dword >> 16) & 0xFF) as u8;
    format!("#{:02X}{:02X}{:02X}", r, g, b)
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn dword_argb_to_hex(dword: u32) -> String {
    let r = ((dword >> 16) & 0xFF) as u8;
    let g = ((dword >> 8) & 0xFF) as u8;
    let b = (dword & 0xFF) as u8;
    format!("#{:02X}{:02X}{:02X}", r, g, b)
}

#[cfg(target_os = "windows")]
fn query_reg_dword(key: &str, value_name: &str) -> Option<u32> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = Command::new("reg")
        .args(["query", key, "/v", value_name])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    parse_reg_dword(&text, value_name)
}

#[cfg(target_os = "windows")]
pub(super) fn detect_windows_theme() -> DesktopThemeReport {
    let color_scheme = query_reg_dword(
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        "AppsUseLightTheme",
    )
    .map(|v| if v == 0 { "dark" } else { "light" }.to_string());

    let mut candidates = Vec::new();

    if let Some(accent) = query_reg_dword(r"HKCU\Software\Microsoft\Windows\DWM", "AccentColor") {
        candidates.push(DetectedPalette {
            source: "Windows Accent".to_string(),
            kind: "windows".to_string(),
            origin: r"HKCU\Software\Microsoft\Windows\DWM\AccentColor".to_string(),
            primary: dword_abgr_to_hex(accent),
            secondary: None,
            tertiary: None,
            neutral: None,
            roles: None,
        });
    } else if let Some(accent_menu) = query_reg_dword(
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Accent",
        "AccentColorMenu",
    ) {
        candidates.push(DetectedPalette {
            source: "Windows Accent".to_string(),
            kind: "windows".to_string(),
            origin: r"HKCU\...\Explorer\Accent\AccentColorMenu".to_string(),
            primary: dword_abgr_to_hex(accent_menu),
            secondary: None,
            tertiary: None,
            neutral: None,
            roles: None,
        });
    } else if let Some(colorization) =
        query_reg_dword(r"HKCU\Software\Microsoft\Windows\DWM", "ColorizationColor")
    {
        candidates.push(DetectedPalette {
            source: "Windows Colorization".to_string(),
            kind: "windows".to_string(),
            origin: r"HKCU\Software\Microsoft\Windows\DWM\ColorizationColor".to_string(),
            primary: dword_argb_to_hex(colorization),
            secondary: None,
            tertiary: None,
            neutral: None,
            roles: None,
        });
    }

    DesktopThemeReport {
        desktop: Some("Windows".to_string()),
        color_scheme,
        candidates,
    }
}

use std::process::Command;

use super::DetectedPalette;
use super::color::normalize_hex6;

/* ---------- gsettings (GNOME / GTK) ---------- */

#[cfg(target_os = "linux")]
fn run_gsettings_get(schema: &str, key: &str) -> Option<String> {
    let out = Command::new("gsettings")
        .args(["get", schema, key])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8(out.stdout).ok()?;
    let trimmed = text.trim().trim_matches('\'').to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

#[cfg(target_os = "linux")]
pub(super) fn detect_gsettings_color_scheme() -> Option<String> {
    let val = run_gsettings_get("org.gnome.desktop.interface", "color-scheme")?;
    match val.as_str() {
        "prefer-dark" => Some("dark".to_string()),
        "prefer-light" => Some("light".to_string()),
        _ => None,
    }
}

#[cfg(target_os = "linux")]
pub(super) fn detect_gsettings_accent() -> Option<DetectedPalette> {
    let name = run_gsettings_get("org.gnome.desktop.interface", "accent-color")?;
    let hex = match name.as_str() {
        "blue" => "#3584E4",
        "teal" => "#2190A4",
        "green" => "#3A944A",
        "yellow" => "#C88800",
        "orange" => "#ED5B00",
        "red" => "#E62D42",
        "pink" => "#D56199",
        "purple" => "#9141AC",
        "slate" => "#6F8396",
        other => return normalize_hex6(other).map(|h| DetectedPalette {
            source: "GNOME Accent".to_string(),
            kind: "gtk".to_string(),
            origin: "gsettings org.gnome.desktop.interface.accent-color".to_string(),
            primary: h,
            secondary: None,
            tertiary: None,
            neutral: None,
            roles: None,
        }),
    };
    Some(DetectedPalette {
        source: format!("GNOME ({name})"),
        kind: "gtk".to_string(),
        origin: "gsettings org.gnome.desktop.interface.accent-color".to_string(),
        primary: hex.to_string(),
        secondary: None,
        tertiary: None,
        neutral: None,
        roles: None,
    })
}

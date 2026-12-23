use super::DetectedPalette;

/* ---------- XDG Desktop Portal (D-Bus) ---------- */

#[cfg(target_os = "linux")]
fn read_portal_setting(namespace: &str, key: &str) -> Option<zbus::zvariant::OwnedValue> {
    let conn = zbus::blocking::Connection::session().ok()?;
    let reply = conn
        .call_method(
            Some("org.freedesktop.portal.Desktop"),
            "/org/freedesktop/portal/desktop",
            Some("org.freedesktop.portal.Settings"),
            "ReadOne",
            &(namespace, key),
        )
        .ok()?;
    reply.body().deserialize::<zbus::zvariant::OwnedValue>().ok()
}

#[cfg(target_os = "linux")]
pub(super) fn detect_portal_color_scheme() -> Option<String> {
    let val = read_portal_setting("org.freedesktop.appearance", "color-scheme")?;
    let code: u32 = val.try_into().ok()?;
    match code {
        1 => Some("dark".to_string()),
        2 => Some("light".to_string()),
        _ => None,
    }
}

#[cfg(target_os = "linux")]
pub(super) fn detect_portal_accent() -> Option<DetectedPalette> {
    let val = read_portal_setting("org.freedesktop.appearance", "accent-color")?;
    let (r, g, b): (f64, f64, f64) = val.try_into().ok()?;
    if !(0.0..=1.0).contains(&r) || !(0.0..=1.0).contains(&g) || !(0.0..=1.0).contains(&b) {
        return None;
    }
    let hex = format!(
        "#{:02X}{:02X}{:02X}",
        (r * 255.0).round() as u8,
        (g * 255.0).round() as u8,
        (b * 255.0).round() as u8
    );
    Some(DetectedPalette {
        source: "XDG Desktop Portal".to_string(),
        kind: "portal".to_string(),
        origin: "org.freedesktop.appearance.accent-color".to_string(),
        primary: hex,
        secondary: None,
        tertiary: None,
        neutral: None,
        roles: None,
    })
}

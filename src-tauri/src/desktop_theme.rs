use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::Emitter;

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedSchemes {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub light: Option<HashMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dark: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedPalette {
    pub source: String,
    pub kind: String,
    pub origin: String,
    pub primary: String,
    pub secondary: Option<String>,
    pub tertiary: Option<String>,
    pub neutral: Option<String>,
    /// Full Material 3 role maps (snake/kebab-free names) when the source
    /// already ships a generated scheme (Matugen). This preserves exact
    /// colors, including monochrome/black-and-white palettes, instead of
    /// re-synthesizing them from a few swatches.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roles: Option<DetectedSchemes>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopThemeReport {
    pub desktop: Option<String>,
    pub color_scheme: Option<String>,
    pub candidates: Vec<DetectedPalette>,
}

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
        detect_linux_theme()
    }
    #[cfg(target_os = "windows")]
    {
        detect_windows_theme()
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

#[cfg(target_os = "linux")]
fn detect_linux_theme() -> DesktopThemeReport {
    let desktop = env::var("XDG_CURRENT_DESKTOP")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let home = dirs::home_dir();
    let config_dir = dirs::config_dir()
        .or_else(|| home.as_ref().map(|h| h.join(".config")));
    let cache_dir = dirs::cache_dir()
        .or_else(|| home.as_ref().map(|h| h.join(".cache")));
    let state_dir = dirs::state_dir()
        .or_else(|| home.as_ref().map(|h| h.join(".local/state")));

    let mut color_scheme = detect_portal_color_scheme()
        .or_else(|| detect_gsettings_color_scheme())
        .or_else(|| config_dir.as_deref().and_then(detect_gtk_ini_color_scheme));

    let mut candidates = Vec::new();

    // 1. Matugen (explicit JSON/CSS outputs and config.toml templates)
    if let Some(cfg) = config_dir.as_deref() {
        collect_matugen_candidates(
            cfg,
            cache_dir.as_deref(),
            state_dir.as_deref(),
            home.as_deref(),
            color_scheme.as_deref(),
            &mut candidates,
        );
    }

    // 2. XDG Desktop Portal accent-color
    if let Some(portal) = detect_portal_accent() {
        candidates.push(portal);
    }

    // 3. GTK 4 / GTK 3 CSS & gsettings
    if let Some(cfg) = config_dir.as_deref() {
        collect_gtk_css_candidates(cfg, &mut candidates);
    }
    if let Some(gsettings) = detect_gsettings_accent() {
        candidates.push(gsettings);
    }

    // 4. Qt / KDE (kdeglobals, qt6ct, qt5ct, Kvantum)
    if let Some(cfg) = config_dir.as_deref() {
        collect_qt_candidates(cfg, &mut candidates);
    }

    // Infer color_scheme from first candidate's neutral background if still unknown
    if color_scheme.is_none() {
        for c in &candidates {
            if let Some(neutral) = c.neutral.as_deref() {
                if let Some(scheme) = infer_scheme_from_hex(neutral) {
                    color_scheme = Some(scheme.to_string());
                    break;
                }
            }
        }
    }

    dedup_candidates(&mut candidates);

    DesktopThemeReport {
        desktop,
        color_scheme,
        candidates,
    }
}

fn dedup_candidates(candidates: &mut Vec<DetectedPalette>) {
    let mut seen = HashSet::new();
    candidates.retain(|c| {
        let key = (
            c.kind.clone(),
            c.primary.clone(),
            c.secondary.clone(),
            c.tertiary.clone(),
        );
        seen.insert(key)
    });
}

/* ---------- Color parsing helpers ---------- */

fn normalize_hex6(raw: &str) -> Option<String> {
    let hex = raw.trim().strip_prefix('#')?;
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match hex.len() {
        3 => {
            let mut out = String::with_capacity(7);
            out.push('#');
            for ch in hex.chars() {
                out.push(ch.to_ascii_uppercase());
                out.push(ch.to_ascii_uppercase());
            }
            Some(out)
        }
        6 => Some(format!("#{}", hex.to_ascii_uppercase())),
        8 => {
            // CSS #RRGGBBAA: ignore fully transparent
            let alpha = u8::from_str_radix(&hex[6..8], 16).ok()?;
            if alpha == 0 {
                return None;
            }
            Some(format!("#{}", hex[..6].to_ascii_uppercase()))
        }
        _ => None,
    }
}

fn normalize_qt_hex(raw: &str) -> Option<String> {
    let hex = raw.trim().strip_prefix('#')?;
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match hex.len() {
        6 => Some(format!("#{}", hex.to_ascii_uppercase())),
        8 => {
            // Qt #AARRGGBB
            let alpha = u8::from_str_radix(&hex[0..2], 16).ok()?;
            if alpha == 0 {
                return None;
            }
            Some(format!("#{}", hex[2..8].to_ascii_uppercase()))
        }
        _ => None,
    }
}

fn parse_rgb_triplet(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.starts_with('#') {
        return normalize_hex6(trimmed);
    }
    let parts: Vec<&str> = trimmed.split(',').map(|p| p.trim()).collect();
    if parts.len() < 3 {
        return None;
    }
    let r: u8 = parts[0].parse().ok()?;
    let g: u8 = parts[1].parse().ok()?;
    let b: u8 = parts[2].parse().ok()?;
    Some(format!("#{:02X}{:02X}{:02X}", r, g, b))
}

fn parse_css_rgb_fn(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let inner = trimmed
        .strip_prefix("rgba(")
        .or_else(|| trimmed.strip_prefix("rgb("))?
        .strip_suffix(')')?;
    let parts: Vec<&str> = inner
        .split([',', '/'])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.len() < 3 {
        return None;
    }
    let parse_channel = |s: &str| -> Option<u8> {
        if let Some(pct) = s.strip_suffix('%') {
            let v: f32 = pct.trim().parse().ok()?;
            Some((v.clamp(0.0, 100.0) * 2.55).round() as u8)
        } else {
            let v: f32 = s.parse().ok()?;
            Some(v.clamp(0.0, 255.0).round() as u8)
        }
    };
    let r = parse_channel(parts[0])?;
    let g = parse_channel(parts[1])?;
    let b = parse_channel(parts[2])?;
    Some(format!("#{:02X}{:02X}{:02X}", r, g, b))
}

fn resolve_gtk_color(raw: &str, vars: &HashMap<String, String>, depth: u8) -> Option<String> {
    if depth > 8 {
        return None;
    }
    let trimmed = raw.trim().trim_end_matches(';').trim();
    if trimmed.starts_with('#') {
        return normalize_hex6(trimmed);
    }
    if trimmed.starts_with("rgb(") || trimmed.starts_with("rgba(") {
        return parse_css_rgb_fn(trimmed);
    }
    if let Some(name) = trimmed.strip_prefix('@') {
        let key = name.trim();
        return vars
            .get(key)
            .and_then(|val| resolve_gtk_color(val, vars, depth + 1));
    }
    if let Some(inner) = trimmed.strip_prefix("alpha(").and_then(|s| s.strip_suffix(')')) {
        if let Some((first, _)) = inner.split_once(',') {
            return resolve_gtk_color(first, vars, depth + 1);
        }
    }
    None
}

fn infer_scheme_from_hex(hex: &str) -> Option<&'static str> {
    let raw = hex.strip_prefix('#')?;
    if raw.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&raw[0..2], 16).ok()? as f32 / 255.0;
    let g = u8::from_str_radix(&raw[2..4], 16).ok()? as f32 / 255.0;
    let b = u8::from_str_radix(&raw[4..6], 16).ok()? as f32 / 255.0;
    let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if luma < 0.5 {
        Some("dark")
    } else {
        Some("light")
    }
}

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
fn detect_portal_color_scheme() -> Option<String> {
    let val = read_portal_setting("org.freedesktop.appearance", "color-scheme")?;
    let code: u32 = val.try_into().ok()?;
    match code {
        1 => Some("dark".to_string()),
        2 => Some("light".to_string()),
        _ => None,
    }
}

#[cfg(target_os = "linux")]
fn detect_portal_accent() -> Option<DetectedPalette> {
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
fn detect_gsettings_color_scheme() -> Option<String> {
    let val = run_gsettings_get("org.gnome.desktop.interface", "color-scheme")?;
    match val.as_str() {
        "prefer-dark" => Some("dark".to_string()),
        "prefer-light" => Some("light".to_string()),
        _ => None,
    }
}

#[cfg(target_os = "linux")]
fn detect_gsettings_accent() -> Option<DetectedPalette> {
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

/* ---------- GTK CSS & settings.ini ---------- */

fn detect_gtk_ini_color_scheme(config_dir: &Path) -> Option<String> {
    for ver in ["gtk-4.0", "gtk-3.0"] {
        let path = config_dir.join(ver).join("settings.ini");
        if let Ok(content) = fs::read_to_string(path) {
            for line in content.lines() {
                let line = line.trim();
                if let Some((k, v)) = line.split_once('=') {
                    if k.trim() == "gtk-application-prefer-dark-theme" {
                        let val = v.trim().to_ascii_lowercase();
                        if val == "1" || val == "true" {
                            return Some("dark".to_string());
                        }
                        if val == "0" || val == "false" {
                            return Some("light".to_string());
                        }
                    }
                }
            }
        }
    }
    None
}

fn parse_gtk_css_file(
    path: &Path,
    vars: &mut HashMap<String, String>,
    visited: &mut HashSet<PathBuf>,
    depth: u8,
) {
    if depth > 4 || !visited.insert(path.to_path_buf()) {
        return;
    }
    let Ok(content) = fs::read_to_string(path) else {
        return;
    };

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with("/*") || line.starts_with("//") {
            continue;
        }
        // Handle @import 'colors.css'; or @import url("colors.css");
        if let Some(rest) = line.strip_prefix("@import") {
            let cleaned = rest
                .trim()
                .trim_end_matches(';')
                .trim()
                .trim_start_matches("url(")
                .trim_end_matches(')')
                .trim()
                .trim_matches(['"', '\'']);
            if !cleaned.is_empty() && !cleaned.starts_with("resource://") {
                let target = if Path::new(cleaned).is_absolute() {
                    PathBuf::from(cleaned)
                } else if let Some(parent) = path.parent() {
                    parent.join(cleaned)
                } else {
                    continue;
                };
                parse_gtk_css_file(&target, vars, visited, depth + 1);
            }
            continue;
        }
        // Handle @define-color name value;
        if let Some(rest) = line.strip_prefix("@define-color") {
            let rest = rest.trim();
            if let Some((name, value)) = rest.split_once(char::is_whitespace) {
                let val = value.trim().trim_end_matches(';').trim().to_string();
                if !name.is_empty() && !val.is_empty() {
                    vars.insert(name.trim().to_string(), val);
                }
            }
        }
        // Handle CSS custom properties --md-sys-color-primary: #...; or --primary: #...;
        if line.starts_with("--") {
            if let Some((name, value)) = line.split_once(':') {
                let key = name.trim().trim_start_matches("--").to_string();
                let val = value.trim().trim_end_matches(';').trim().to_string();
                if !key.is_empty() && !val.is_empty() {
                    vars.insert(key, val);
                }
            }
        }
    }
}


const M3_ROLE_NAMES: &[&str] = &[
    "primary",
    "on-primary",
    "primary-container",
    "on-primary-container",
    "primary-fixed",
    "primary-fixed-dim",
    "on-primary-fixed",
    "on-primary-fixed-variant",
    "inverse-primary",
    "secondary",
    "on-secondary",
    "secondary-container",
    "on-secondary-container",
    "secondary-fixed",
    "secondary-fixed-dim",
    "on-secondary-fixed",
    "on-secondary-fixed-variant",
    "tertiary",
    "on-tertiary",
    "tertiary-container",
    "on-tertiary-container",
    "tertiary-fixed",
    "tertiary-fixed-dim",
    "on-tertiary-fixed",
    "on-tertiary-fixed-variant",
    "error",
    "on-error",
    "error-container",
    "on-error-container",
    "background",
    "on-background",
    "surface",
    "on-surface",
    "surface-variant",
    "on-surface-variant",
    "surface-dim",
    "surface-bright",
    "surface-container-lowest",
    "surface-container-low",
    "surface-container",
    "surface-container-high",
    "surface-container-highest",
    "surface-tint",
    "inverse-surface",
    "inverse-on-surface",
    "outline",
    "outline-variant",
    "shadow",
    "scrim",
];

/// Normalizes Matugen/CSS role names (`on_primary`, `--md-sys-color-primary`,
/// `surface_container_high`, ...) to the kebab-case roles used by the M3 CSS
/// generator.
fn normalize_role_name(raw: &str) -> Option<String> {
    let name = raw
        .trim()
        .trim_start_matches("--")
        .strip_prefix("md-sys-color-")
        .unwrap_or_else(|| raw.trim().trim_start_matches("--"));
    let normalized = name.replace('_', "-");
    M3_ROLE_NAMES
        .contains(&normalized.as_str())
        .then_some(normalized)
}

fn roles_from_vars(vars: &HashMap<String, String>) -> HashMap<String, String> {
    let mut roles = HashMap::new();
    for (key, raw) in vars {
        let Some(role) = normalize_role_name(key) else {
            continue;
        };
        if let Some(hex) = resolve_gtk_color(raw, vars, 0) {
            roles.insert(role, hex);
        }
    }
    roles
}

fn roles_for_scheme(colors: &serde_json::Value, scheme: &str) -> HashMap<String, String> {
    let mut roles = HashMap::new();
    let Some(map) = colors.as_object() else {
        return roles;
    };

    // Format A: colors.<role> = "#..." or colors.<role>.<scheme|default>
    for (role, node) in map {
        if matches!(role.as_str(), "dark" | "light" | "default") {
            continue;
        }
        let Some(name) = normalize_role_name(role) else {
            continue;
        };
        let value = if let Some(value) = node.as_str() {
            Some(value)
        } else if let Some(object) = node.as_object() {
            object
                .get(scheme)
                .or_else(|| object.get("default"))
                .or_else(|| object.get("dark"))
                .or_else(|| object.get("light"))
                .and_then(|value| value.as_str())
        } else {
            None
        };
        if let Some(hex) = value.and_then(normalize_hex6) {
            roles.insert(name, hex);
        }
    }

    // Format B: colors.<scheme>.<role> (or a top-level scheme object).
    if let Some(scheme_map) = map.get(scheme).and_then(|value| value.as_object()) {
        for (role, value) in scheme_map {
            let Some(name) = normalize_role_name(role) else {
                continue;
            };
            if let Some(hex) = value.as_str().and_then(normalize_hex6) {
                roles.insert(name, hex);
            }
        }
    }

    roles
}

fn pick_scheme_roles(
    vars: &HashMap<String, String>,
) -> Option<DetectedSchemes> {
    let roles = roles_from_vars(vars);
    if roles.len() < 6 {
        return None;
    }
    let scheme = roles
        .get("surface")
        .or_else(|| roles.get("background"))
        .and_then(|hex| infer_scheme_from_hex(hex));
    match scheme {
        Some("light") => Some(DetectedSchemes {
            light: Some(roles),
            dark: None,
        }),
        Some("dark") => Some(DetectedSchemes {
            light: None,
            dark: Some(roles),
        }),
        _ => None,
    }
}

fn palette_from_css_vars(
    vars: &HashMap<String, String>,
    source: &str,
    kind: &str,
    origin: &Path,
) -> Option<DetectedPalette> {
    let pick = |keys: &[&str]| -> Option<String> {
        keys.iter()
            .find_map(|k| vars.get(*k).and_then(|v| resolve_gtk_color(v, vars, 0)))
    };

    let primary = pick(&[
        "primary",
        "md-sys-color-primary",
        "accent_bg_color",
        "accent_color",
        "theme_selected_bg_color",
    ])?;

    let secondary = pick(&["secondary", "md-sys-color-secondary"]);
    let tertiary = pick(&["tertiary", "md-sys-color-tertiary"]);
    let neutral = pick(&[
        "surface",
        "md-sys-color-surface",
        "window_bg_color",
        "theme_bg_color",
        "view_bg_color",
    ]);
    let roles = pick_scheme_roles(vars);

    Some(DetectedPalette {
        source: source.to_string(),
        kind: kind.to_string(),
        origin: origin.display().to_string(),
        primary,
        secondary,
        tertiary,
        neutral,
        roles,
    })
}

fn collect_gtk_css_candidates(config_dir: &Path, out: &mut Vec<DetectedPalette>) {
    let files = [
        ("GTK 4", config_dir.join("gtk-4.0/gtk.css")),
        ("GTK 4 Colors", config_dir.join("gtk-4.0/colors.css")),
        ("GTK 3", config_dir.join("gtk-3.0/gtk.css")),
        ("GTK 3 Colors", config_dir.join("gtk-3.0/colors.css")),
    ];

    for (label, path) in files {
        if !path.is_file() {
            continue;
        }
        let mut vars = HashMap::new();
        let mut visited = HashSet::new();
        parse_gtk_css_file(&path, &mut vars, &mut visited, 0);
        let is_m3 = vars.contains_key("primary") || vars.contains_key("md-sys-color-primary");
        let (source, kind) = if is_m3 {
            (format!("Matugen ({label})"), "matugen")
        } else {
            (label.to_string(), "gtk")
        };
        if let Some(p) = palette_from_css_vars(&vars, &source, kind, &path) {
            out.push(p);
        }
    }
}

/* ---------- Matugen ---------- */

fn expand_user_path(raw: &str, home: Option<&Path>) -> PathBuf {
    let trimmed = raw.trim().trim_matches(['"', '\'']);
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(h) = home {
            return h.join(rest);
        }
    }
    if let Some(rest) = trimmed.strip_prefix("$HOME/") {
        if let Some(h) = home {
            return h.join(rest);
        }
    }
    PathBuf::from(trimmed)
}

fn parse_matugen_json(
    path: &Path,
    preferred_scheme: Option<&str>,
) -> Option<DetectedPalette> {
    let content = fs::read_to_string(path).ok()?;
    let json: serde_json::Value = serde_json::from_str(&content).ok()?;
    let colors = json.get("colors").unwrap_or(&json);
    let scheme = preferred_scheme.unwrap_or("dark");

    let extract = |role: &str| -> Option<String> {
        // Format A: colors.<role>.<scheme|default>
        if let Some(node) = colors.get(role) {
            if let Some(s) = node.as_str() {
                return normalize_hex6(s);
            }
            if let Some(s) = node
                .get(scheme)
                .or_else(|| node.get("default"))
                .or_else(|| node.get("dark"))
                .or_else(|| node.get("light"))
                .and_then(|v| v.as_str())
            {
                return normalize_hex6(s);
            }
        }
        // Format B: colors.<scheme>.<role>
        if let Some(s) = colors
            .get(scheme)
            .and_then(|m| m.get(role))
            .and_then(|v| v.as_str())
        {
            return normalize_hex6(s);
        }
        None
    };

    let primary = extract("primary")?;
    let secondary = extract("secondary");
    let tertiary = extract("tertiary");
    let neutral = extract("surface").or_else(|| extract("background"));

    let dark_roles = roles_for_scheme(colors, "dark");
    let light_roles = roles_for_scheme(colors, "light");
    let roles = if dark_roles == light_roles {
        // A flat single-mode palette (common in Matugen config templates):
        // assign it to the mode its surface actually belongs to so the other
        // mode is still generated with matching colors.
        if dark_roles.is_empty() {
            None
        } else {
            match dark_roles
                .get("surface")
                .or_else(|| dark_roles.get("background"))
                .and_then(|hex| infer_scheme_from_hex(hex))
            {
                Some("light") => Some(DetectedSchemes {
                    light: Some(light_roles),
                    dark: None,
                }),
                Some("dark") => Some(DetectedSchemes {
                    light: None,
                    dark: Some(dark_roles),
                }),
                _ => Some(DetectedSchemes {
                    light: Some(light_roles),
                    dark: Some(dark_roles),
                }),
            }
        }
    } else {
        Some(DetectedSchemes {
            light: (!light_roles.is_empty()).then_some(light_roles),
            dark: (!dark_roles.is_empty()).then_some(dark_roles),
        })
    };

    Some(DetectedPalette {
        source: "Matugen".to_string(),
        kind: "matugen".to_string(),
        origin: path.display().to_string(),
        primary,
        secondary,
        tertiary,
        neutral,
        roles,
    })
}

fn collect_matugen_candidates(
    config_dir: &Path,
    cache_dir: Option<&Path>,
    state_dir: Option<&Path>,
    home: Option<&Path>,
    preferred_scheme: Option<&str>,
    out: &mut Vec<DetectedPalette>,
) {
    let mut json_paths = vec![config_dir.join("matugen/colors.json")];
    if let Some(c) = cache_dir {
        json_paths.push(c.join("matugen/colors.json"));
    }
    if let Some(s) = state_dir {
        json_paths.push(s.join("matugen/colors.json"));
    }
    for p in &json_paths {
        if p.is_file() {
            if let Some(pal) = parse_matugen_json(p, preferred_scheme) {
                out.push(pal);
            }
        }
    }

    let mut css_paths = vec![config_dir.join("matugen/colors.css")];
    if let Some(c) = cache_dir {
        css_paths.push(c.join("matugen/colors.css"));
    }

    // Parse ~/.config/matugen/config.toml for output_path entries
    let matugen_cfg = config_dir.join("matugen/config.toml");
    if let Ok(toml_text) = fs::read_to_string(&matugen_cfg) {
        for line in toml_text.lines() {
            let line = line.trim();
            if line.starts_with('#') {
                continue;
            }
            if let Some((k, v)) = line.split_once('=') {
                if k.trim() == "output_path" {
                    let target = expand_user_path(v, home);
                    match target.extension().and_then(|e| e.to_str()) {
                        Some("json") => {
                            if target.is_file() {
                                if let Some(pal) = parse_matugen_json(&target, preferred_scheme) {
                                    out.push(pal);
                                }
                            }
                        }
                        Some("css") => css_paths.push(target),
                        _ => {}
                    }
                }
            }
        }
    }

    for path in css_paths {
        if !path.is_file() {
            continue;
        }
        let mut vars = HashMap::new();
        let mut visited = HashSet::new();
        parse_gtk_css_file(&path, &mut vars, &mut visited, 0);
        if let Some(pal) = palette_from_css_vars(&vars, "Matugen", "matugen", &path) {
            out.push(pal);
        }
    }
}

/* ---------- Qt / KDE ---------- */

fn parse_ini_sections(content: &str) -> HashMap<String, HashMap<String, String>> {
    let mut sections: HashMap<String, HashMap<String, String>> = HashMap::new();
    let mut current = String::new();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            current = line[1..line.len() - 1].trim().to_string();
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            sections
                .entry(current.clone())
                .or_default()
                .insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    sections
}

fn collect_qt_candidates(config_dir: &Path, out: &mut Vec<DetectedPalette>) {
    // 1. KDE Plasma (~/.config/kdeglobals)
    let kdeglobals = config_dir.join("kdeglobals");
    if let Ok(content) = fs::read_to_string(&kdeglobals) {
        let sections = parse_ini_sections(&content);
        let accent = sections
            .get("General")
            .and_then(|s| s.get("AccentColor"))
            .and_then(|v| parse_rgb_triplet(v))
            .or_else(|| {
                sections
                    .get("Colors:Selection")
                    .and_then(|s| s.get("BackgroundNormal"))
                    .and_then(|v| parse_rgb_triplet(v))
            });
        let neutral = sections
            .get("Colors:Window")
            .and_then(|s| s.get("BackgroundNormal"))
            .and_then(|v| parse_rgb_triplet(v))
            .or_else(|| {
                sections
                    .get("Colors:View")
                    .and_then(|s| s.get("BackgroundNormal"))
                    .and_then(|v| parse_rgb_triplet(v))
            });
        if let Some(primary) = accent {
            out.push(DetectedPalette {
                source: "KDE Plasma".to_string(),
                kind: "qt".to_string(),
                origin: kdeglobals.display().to_string(),
                primary,
                secondary: None,
                tertiary: None,
                neutral,
                roles: None,
            });
        }
    }

    // 2. qt6ct / qt5ct
    for (label, dir_name) in [("Qt6ct", "qt6ct"), ("Qt5ct", "qt5ct")] {
        let conf_path = config_dir.join(dir_name).join(format!("{dir_name}.conf"));
        let Ok(conf_text) = fs::read_to_string(&conf_path) else {
            continue;
        };
        let conf = parse_ini_sections(&conf_text);
        let Some(scheme_path_str) = conf
            .get("Appearance")
            .and_then(|s| s.get("color_scheme_path"))
        else {
            continue;
        };
        let scheme_path = PathBuf::from(scheme_path_str.trim_matches(['"', '\'']));
        let Ok(scheme_text) = fs::read_to_string(&scheme_path) else {
            continue;
        };
        let scheme = parse_ini_sections(&scheme_text);
        let Some(active) = scheme
            .get("ColorScheme")
            .and_then(|s| s.get("active_colors"))
        else {
            continue;
        };
        let roles: Vec<&str> = active.split(',').map(|s| s.trim()).collect();
        // QPalette::ColorRole: 12 = Highlight, 10 = Window
        if let Some(primary) = roles.get(12).and_then(|r| normalize_qt_hex(r)) {
            let neutral = roles.get(10).and_then(|r| normalize_qt_hex(r));
            out.push(DetectedPalette {
                source: label.to_string(),
                kind: "qt".to_string(),
                origin: scheme_path.display().to_string(),
                primary,
                secondary: None,
                tertiary: None,
                neutral,
                roles: None,
            });
        }
    }

    // 3. Kvantum
    let kvantum_cfg = config_dir.join("Kvantum/kvantum.kvconfig");
    if let Ok(content) = fs::read_to_string(&kvantum_cfg) {
        let sections = parse_ini_sections(&content);
        if let Some(theme) = sections.get("General").and_then(|s| s.get("theme")) {
            let theme = theme.trim();
            let candidates_paths = [
                config_dir.join(format!("Kvantum/{theme}/{theme}.kvconfig")),
                PathBuf::from(format!("/usr/share/Kvantum/{theme}/{theme}.kvconfig")),
            ];
            for theme_path in candidates_paths {
                if let Ok(theme_text) = fs::read_to_string(&theme_path) {
                    let theme_ini = parse_ini_sections(&theme_text);
                    if let Some(colors) = theme_ini.get("%General") {
                        if let Some(primary) = colors
                            .get("highlight.color")
                            .and_then(|v| normalize_hex6(v))
                        {
                            let neutral = colors
                                .get("window.color")
                                .and_then(|v| normalize_hex6(v));
                            out.push(DetectedPalette {
                                source: format!("Kvantum ({theme})"),
                                kind: "qt".to_string(),
                                origin: theme_path.display().to_string(),
                                primary,
                                secondary: None,
                                tertiary: None,
                                neutral,
                                roles: None,
                            });
                            break;
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gtk_css_with_references_and_rgb() {
        let mut vars = HashMap::new();
        vars.insert("accent_bg_color".into(), "#3584e4".into());
        vars.insert("accent_color".into(), "@accent_bg_color".into());
        vars.insert("window_bg_color".into(), "rgb(36, 36, 36)".into());

        assert_eq!(
            resolve_gtk_color("@accent_color", &vars, 0).as_deref(),
            Some("#3584E4")
        );
        assert_eq!(
            resolve_gtk_color("alpha(@accent_color, 0.5)", &vars, 0).as_deref(),
            Some("#3584E4")
        );
        assert_eq!(
            resolve_gtk_color("@window_bg_color", &vars, 0).as_deref(),
            Some("#242424")
        );
    }

    #[test]
    fn parses_kde_rgb_triplet_and_qt_argb() {
        assert_eq!(
            parse_rgb_triplet("61,174,233").as_deref(),
            Some("#3DAEE9")
        );
        assert_eq!(
            normalize_qt_hex("#ff6750a4").as_deref(),
            Some("#6750A4")
        );
        assert_eq!(normalize_qt_hex("#006750a4"), None);
    }

    #[test]
    fn parses_matugen_json_variants() {
        let tmp = env::temp_dir().join("hibiki_matugen_test.json");
        let sample = r##"{
            "colors": {
                "primary": { "dark": "#d0bcff", "light": "#6750a4" },
                "on_primary": { "dark": "#381e72", "light": "#ffffff" },
                "secondary": { "dark": "#ccc2dc", "light": "#625b71" },
                "tertiary": { "dark": "#efb8c8", "light": "#7d5260" },
                "surface": { "dark": "#141218", "light": "#fef7ff" },
                "surface_container_high": { "dark": "#2b2930", "light": "#ece6f0" }
            }
        }"##;
        fs::write(&tmp, sample).unwrap();
        let dark = parse_matugen_json(&tmp, Some("dark")).unwrap();
        assert_eq!(dark.primary, "#D0BCFF");
        assert_eq!(dark.secondary.as_deref(), Some("#CCC2DC"));
        assert_eq!(dark.tertiary.as_deref(), Some("#EFB8C8"));
        assert_eq!(dark.neutral.as_deref(), Some("#141218"));
        let roles = dark.roles.as_ref().unwrap();
        assert_eq!(
            roles.dark.as_ref().unwrap().get("on-primary").map(String::as_str),
            Some("#381E72")
        );
        assert_eq!(
            roles
                .dark
                .as_ref()
                .unwrap()
                .get("surface-container-high")
                .map(String::as_str),
            Some("#2B2930")
        );
        assert_eq!(
            roles.light.as_ref().unwrap().get("primary").map(String::as_str),
            Some("#6750A4")
        );

        let light = parse_matugen_json(&tmp, Some("light")).unwrap();
        assert_eq!(light.primary, "#6750A4");
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn parses_flat_monochrome_matugen_roles() {
        let tmp = env::temp_dir().join("hibiki_matugen_mono_test.json");
        let sample = r##"{
            "colors": {
                "primary": "#e2e2e2",
                "on_primary": "#303030",
                "surface": "#131313",
                "surface_container": "#1f1f1f",
                "on_surface": "#e2e2e2",
                "outline": "#919191"
            }
        }"##;
        fs::write(&tmp, sample).unwrap();
        let palette = parse_matugen_json(&tmp, Some("dark")).unwrap();
        let roles = palette.roles.as_ref().unwrap();
        // A flat palette belongs to the mode its surface brightness implies.
        let dark = roles.dark.as_ref().expect("dark roles");
        assert_eq!(dark.get("primary").map(String::as_str), Some("#E2E2E2"));
        assert_eq!(dark.get("surface-container").map(String::as_str), Some("#1F1F1F"));
        assert!(roles.light.is_none());
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn parses_windows_reg_dword_and_abgr_colors() {
        let out = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\DWM\r\n    AccentColor    REG_DWORD    0xffd77800\r\n";
        let val = parse_reg_dword(out, "AccentColor").unwrap();
        assert_eq!(val, 0xffd7_7800);
        assert_eq!(dword_abgr_to_hex(val), "#0078D7");
        assert_eq!(dword_argb_to_hex(0xff00_78d7), "#0078D7");
    }
}

/* ---------- Windows Registry ---------- */

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn parse_reg_dword(output: &str, value_name: &str) -> Option<u32> {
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
fn dword_abgr_to_hex(dword: u32) -> String {
    let r = (dword & 0xFF) as u8;
    let g = ((dword >> 8) & 0xFF) as u8;
    let b = ((dword >> 16) & 0xFF) as u8;
    format!("#{:02X}{:02X}{:02X}", r, g, b)
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn dword_argb_to_hex(dword: u32) -> String {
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
fn detect_windows_theme() -> DesktopThemeReport {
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

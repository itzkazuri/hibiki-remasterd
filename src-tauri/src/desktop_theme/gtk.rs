use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use super::DetectedPalette;
use super::color::resolve_gtk_color;
use super::roles::pick_scheme_roles;

/* ---------- GTK CSS & settings.ini ---------- */

pub(super) fn detect_gtk_ini_color_scheme(config_dir: &Path) -> Option<String> {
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

pub(super) fn parse_gtk_css_file(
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

pub(super) fn palette_from_css_vars(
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

pub(super) fn collect_gtk_css_candidates(config_dir: &Path, out: &mut Vec<DetectedPalette>) {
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

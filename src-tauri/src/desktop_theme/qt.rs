use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::DetectedPalette;
use super::color::{normalize_hex6, normalize_qt_hex, parse_rgb_triplet};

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

pub(super) fn collect_qt_candidates(config_dir: &Path, out: &mut Vec<DetectedPalette>) {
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

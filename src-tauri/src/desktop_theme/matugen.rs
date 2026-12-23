use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use super::{DetectedPalette, DetectedSchemes};
use super::color::{infer_scheme_from_hex, normalize_hex6};
use super::gtk::{palette_from_css_vars, parse_gtk_css_file};
use super::roles::roles_for_scheme;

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

pub(super) fn parse_matugen_json(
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

pub(super) fn collect_matugen_candidates(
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

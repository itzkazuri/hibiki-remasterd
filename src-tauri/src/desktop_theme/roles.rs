use std::collections::HashMap;

use super::DetectedSchemes;
use super::color::{infer_scheme_from_hex, normalize_hex6, resolve_gtk_color};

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

pub(super) fn roles_for_scheme(colors: &serde_json::Value, scheme: &str) -> HashMap<String, String> {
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

pub(super) fn pick_scheme_roles(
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

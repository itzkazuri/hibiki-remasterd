use std::collections::HashSet;
use std::env;

use super::{DesktopThemeReport, DetectedPalette};
use super::color::infer_scheme_from_hex;
use super::gsettings::{detect_gsettings_accent, detect_gsettings_color_scheme};
use super::gtk::{collect_gtk_css_candidates, detect_gtk_ini_color_scheme};
use super::matugen::collect_matugen_candidates;
use super::portal::{detect_portal_accent, detect_portal_color_scheme};
use super::qt::collect_qt_candidates;

#[cfg(target_os = "linux")]
pub(super) fn detect_linux_theme() -> DesktopThemeReport {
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


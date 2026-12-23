use std::collections::HashMap;

/* ---------- Color parsing helpers ---------- */

pub(super) fn normalize_hex6(raw: &str) -> Option<String> {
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

pub(super) fn normalize_qt_hex(raw: &str) -> Option<String> {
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

pub(super) fn parse_rgb_triplet(raw: &str) -> Option<String> {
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

pub(super) fn resolve_gtk_color(raw: &str, vars: &HashMap<String, String>, depth: u8) -> Option<String> {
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

pub(super) fn infer_scheme_from_hex(hex: &str) -> Option<&'static str> {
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

use std::collections::HashMap;

use serde::Serialize;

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

use std::collections::HashMap;
use std::env;
use std::fs;

use super::color::{normalize_qt_hex, parse_rgb_triplet, resolve_gtk_color};
use super::matugen::parse_matugen_json;
use super::windows::{dword_abgr_to_hex, dword_argb_to_hex, parse_reg_dword};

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

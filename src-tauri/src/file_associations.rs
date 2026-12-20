use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::{AppError, AppResult};

/// Desktop entry id used by Tauri's Linux packages as well as the per-user
/// registration command.
pub const DESKTOP_ID: &str = "hibiki-20.desktop";

/// MIME types Hibiki handles, including aliases reported by shared-mime-info
/// for the formats in `library::AUDIO_EXTENSIONS`.
pub const AUDIO_MIME_TYPES: &[&str] = &[
    "audio/mpeg",
    "audio/flac",
    "audio/wav",
    "audio/x-wav",
    "audio/vnd.wave",
    "audio/ogg",
    "audio/x-vorbis+ogg",
    "audio/x-opus+ogg",
    "audio/x-speex+ogg",
    "audio/x-flac+ogg",
    "audio/mp4",
    "audio/x-m4a",
    "audio/x-m4b",
    "audio/aac",
    "audio/x-hx-aac-adts",
    "audio/x-ms-wma",
    "video/x-ms-asf",
    "audio/x-aiff",
    "audio/aiff",
    "audio/x-ape",
    "audio/x-wavpack",
    "audio/x-musepack",
    "audio/x-dsf",
    "audio/x-dff",
    "audio/midi",
    "audio/webm",
    "video/webm",
    "audio/x-matroska",
    "audio/matroska",
    "audio/x-caf",
    "audio/basic",
    "audio/ac3",
    "audio/vnd.dts",
    "audio/amr",
    "audio/AMR",
    "audio/3gpp",
    "video/3gpp",
    "video/3gpp2",
    "audio/x-tta",
    "audio/x-tak",
    "audio/x-ofr",
    "audio/x-ofs",
    "audio/vnd.rn-realaudio",
    "audio/x-pn-realaudio",
    "application/vnd.rn-realmedia",
    "audio/x-voc",
    "audio/x-mod",
    "audio/x-xm",
    "audio/x-s3m",
    "audio/x-it",
];

#[cfg(target_os = "linux")]
const APP_ICON: &[u8] = include_bytes!("../icons/128x128@2x.png");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAssociationStatus {
    pub platform: String,
    pub registered: bool,
    pub desktop_entry: Option<String>,
    pub detail: Option<String>,
}

/// Quotes a path for the `Exec=` key of a desktop entry.
fn quote_desktop_exec(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let mut escaped = String::new();
    for ch in raw.chars() {
        match ch {
            '%' => escaped.push_str("%%"),
            '"' | '`' | '$' | '\\' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            _ => escaped.push(ch),
        }
    }
    format!("\"{escaped}\"")
}

fn desktop_entry_contents(executable: &Path) -> String {
    let mime_types = AUDIO_MIME_TYPES.join(";");
    format!(
        "[Desktop Entry]\n\
Type=Application\n\
Version=1.0\n\
Name=Hibiki\n\
GenericName=Music Player\n\
Comment=Pemutar musik lokal dan YouTube Music\n\
Exec={} %F\n\
Icon=hibiki-20\n\
Terminal=false\n\
Categories=AudioVideo;Audio;Player;\n\
Keywords=music;audio;player;hibiki;\n\
MimeType={mime_types};\n\
StartupNotify=true\n\
StartupWMClass=hibiki-20\n",
        quote_desktop_exec(executable)
    )
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn executable_path() -> AppResult<PathBuf> {
        // AppImages are mounted at a temporary path; use the .AppImage file the
        // user actually launched so the desktop entry keeps working.
        if let Some(appimage) = std::env::var_os("APPIMAGE") {
            let path = PathBuf::from(appimage);
            if path.is_file() {
                return Ok(path);
            }
        }
        Ok(std::env::current_exe()?)
    }

    fn desktop_entry_path() -> Option<PathBuf> {
        dirs::data_dir().map(|dir| dir.join("applications").join(DESKTOP_ID))
    }

    fn entry_points_to_us(entry_path: &Path, executable: &Path) -> bool {
        let Ok(contents) = fs::read_to_string(entry_path) else {
            return false;
        };
        let expected_exec = format!("Exec={} %F", quote_desktop_exec(executable));
        contents.lines().map(str::trim).any(|line| {
            line == expected_exec
                // Installed .deb/.rpm entries use the binary name on PATH.
                || line
                    .strip_prefix("Exec=hibiki-20 ")
                    .is_some_and(|rest| rest.contains("%F"))
                || line == "Exec=hibiki-20"
        })
    }

    fn system_desktop_entries() -> Vec<PathBuf> {
        let data_dirs = std::env::var_os("XDG_DATA_DIRS")
            .map(|value| std::env::split_paths(&value).collect::<Vec<_>>())
            .filter(|dirs| !dirs.is_empty())
            .unwrap_or_else(|| {
                vec![
                    PathBuf::from("/usr/local/share"),
                    PathBuf::from("/usr/share"),
                ]
            });
        data_dirs
            .into_iter()
            .map(|dir| dir.join("applications").join(DESKTOP_ID))
            .collect()
    }

    fn registered_entry(executable: &Path) -> Option<PathBuf> {
        let candidates = desktop_entry_path()
            .into_iter()
            .chain(system_desktop_entries());
        candidates
            .into_iter()
            .find(|entry| entry.is_file() && entry_points_to_us(entry, executable))
    }

    pub fn status() -> FileAssociationStatus {
        let executable = executable_path().ok();
        let registered_entry = executable.as_deref().and_then(registered_entry);
        FileAssociationStatus {
            platform: "linux".into(),
            registered: registered_entry.is_some(),
            desktop_entry: registered_entry.map(|path| path.to_string_lossy().into_owned()),
            detail: None,
        }
    }

    pub fn register() -> AppResult<FileAssociationStatus> {
        let executable = executable_path()?;
        let data_dir = dirs::data_dir().ok_or_else(|| {
            AppError::NotFound("Folder data pengguna tidak dapat ditemukan.".into())
        })?;
        let applications_dir = data_dir.join("applications");
        fs::create_dir_all(&applications_dir)?;

        let icon_dir = data_dir.join("icons/hicolor/256x256/apps");
        fs::create_dir_all(&icon_dir)?;
        let icon_path = icon_dir.join("hibiki-20.png");
        if fs::read(&icon_path).ok().as_deref() != Some(APP_ICON) {
            fs::write(&icon_path, APP_ICON)?;
        }

        let entry_path = applications_dir.join(DESKTOP_ID);
        let temporary = applications_dir.join(format!(".{DESKTOP_ID}.tmp"));
        fs::write(&temporary, desktop_entry_contents(&executable))?;
        fs::rename(&temporary, &entry_path)?;

        let _ = Command::new("update-desktop-database")
            .arg(&applications_dir)
            .status();

        let detail = match Command::new("xdg-mime")
            .arg("default")
            .arg(DESKTOP_ID)
            .args(AUDIO_MIME_TYPES)
            .status()
        {
            Ok(status) if status.success() => None,
            Ok(status) => Some(format!(
                "Entri aplikasi terdaftar, tetapi xdg-mime keluar dengan status {status}. Pilih Hibiki secara manual di pengaturan aplikasi default."
            )),
            Err(error) => Some(format!(
                "Entri aplikasi terdaftar, tetapi xdg-mime tidak dapat dijalankan: {error}. Pilih Hibiki secara manual di pengaturan aplikasi default."
            )),
        };

        Ok(FileAssociationStatus {
            platform: "linux".into(),
            registered: true,
            desktop_entry: Some(entry_path.to_string_lossy().into_owned()),
            detail,
        })
    }
}

#[tauri::command]
pub fn get_file_association_status() -> FileAssociationStatus {
    #[cfg(target_os = "linux")]
    {
        linux::status()
    }
    #[cfg(not(target_os = "linux"))]
    {
        FileAssociationStatus {
            platform: std::env::consts::OS.to_string(),
            registered: false,
            desktop_entry: None,
            detail: None,
        }
    }
}

#[tauri::command]
pub fn register_audio_file_associations() -> AppResult<FileAssociationStatus> {
    #[cfg(target_os = "linux")]
    {
        linux::register()
    }
    #[cfg(not(target_os = "linux"))]
    {
        Err(AppError::InvalidInput(
            "Pendaftaran asosiasi file otomatis tersedia di Linux. Di Windows, gunakan installer Hibiki.".into(),
        ))
    }
}

/// Opens the Windows "Default apps" settings page so the user can confirm
/// Hibiki as the handler. Modern Windows versions block apps from setting the
/// default handler silently.
#[tauri::command]
pub fn open_file_association_settings() -> AppResult<()> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:defaultapps"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err(AppError::InvalidInput(
            "Pengaturan aplikasi default Windows hanya tersedia di Windows.".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_entry_quotes_and_lists_mime_types() {
        let path = Path::new("/home/user/Music & Apps/hibiki 100%.AppImage");
        let contents = desktop_entry_contents(path);
        assert!(contents.contains("Exec=\"/home/user/Music & Apps/hibiki 100%%.AppImage\" %F\n"));
        assert!(contents.contains("MimeType=audio/mpeg;"));
        assert!(contents.contains("audio/x-wav;"));
        assert!(contents.ends_with("StartupWMClass=hibiki-20\n"));
        assert!(!contents.contains("\n\n"));
    }

    #[test]
    fn desktop_exec_escapes_special_characters() {
        assert_eq!(
            quote_desktop_exec(Path::new("/tmp/a \"b\" $c `d` \\e.flac")),
            "\"/tmp/a \\\"b\\\" \\$c \\`d\\` \\\\e.flac\""
        );
    }
}

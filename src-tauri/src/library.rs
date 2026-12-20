use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use lofty::config::ParseOptions;
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use rayon::prelude::*;
use serde::Serialize;
use tauri::State;
use walkdir::WalkDir;

use crate::error::{AppError, AppResult};
use crate::stream::AudioServer;

const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "wav", "ogg", "oga", "opus", "m4a", "m4b", "m4p", "aac", "wma", "aiff", "aif",
    "ape", "wv", "mpc", "dsf", "dff", "mid", "midi", "webm", "weba", "mka", "mp2", "mp1", "caf",
    "au", "snd", "ac3", "dts", "amr", "3gp", "3g2", "spx", "tta", "tak", "ofr", "ofs", "ra", "rm",
    "voc", "mod", "xm", "s3m", "it",
];

/// Upper bound for embedded cover art accepted from a tag (bytes before decode).
const MAX_COVER_BYTES: usize = 3 * 1024 * 1024;
/// Cover art is downscaled before being sent to the webview. Full-resolution
/// album art can be several megabytes, which multiplies quickly in the song
/// grid on WebView2/WebKitGTK.
const MAX_COVER_DIMENSION: u32 = 320;
const COVER_JPEG_QUALITY: u8 = 78;

/// Formats that Lofty can parse and validate. If Lofty cannot parse one of
/// these files, the file is corrupt/truncated and is skipped.
const LOFTY_EXTENSIONS: &[&str] = &[
    "mp3", "mp2", "mp1", "flac", "wav", "ogg", "oga", "opus", "m4a", "m4b", "m4p", "aac", "aiff",
    "aif", "ape", "wv", "mpc", "dsf", "dff", "spx",
];

const ASF_HEADER: [u8; 16] = [
    0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11, 0xA6, 0xD9, 0x00, 0xAA, 0x00, 0x62, 0xCE, 0x6C,
];

const MOD_MAGICS: &[&[u8]] = &[
    b"M.K.", b"M!K!", b"4CHN", b"6CHN", b"8CHN", b"FLT4", b"FLT8", b"OKTA", b"CD81", b"16CN",
    b"32CN",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderScanResult {
    pub tracks: Vec<Track>,
    /// Folders that were configured but no longer exist on disk.
    pub missing: Vec<String>,
}

fn extension_lower(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default()
}

pub(crate) fn is_audio_file(path: &Path) -> bool {
    AUDIO_EXTENSIONS.contains(&extension_lower(path).as_str())
}

fn non_empty(value: Option<std::borrow::Cow<'_, str>>) -> Option<String> {
    value
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn fallback_title(path: &Path) -> String {
    path.file_stem()
        .and_then(|stem| stem.to_str())
        .filter(|stem| !stem.is_empty())
        .unwrap_or("Tanpa judul")
        .to_string()
}

/// Parses tags and audio properties without loading embedded cover art. The
/// library only needs title/artist/album/duration; skipping pictures keeps a
/// folder scan from allocating megabytes per file.
fn parse_with_lofty(path: &Path) -> Option<lofty::file::TaggedFile> {
    Probe::open(path)
        .ok()?
        .options(ParseOptions::new().read_cover_art(false))
        .guess_file_type()
        .ok()?
        .read()
        .ok()
}

fn read_head(path: &Path) -> Option<Vec<u8>> {
    let mut file = std::fs::File::open(path).ok()?;
    let mut buffer = vec![0u8; 4096];
    let read = file.read(&mut buffer).ok()?;
    buffer.truncate(read);
    Some(buffer)
}

/// Validates formats that Lofty does not parse (WMA, MIDI, WebM, tracker
/// modules, ...) using their container signature so random/corrupt files are
/// skipped instead of being handed to the audio decoder.
fn is_valid_fallback_audio(path: &Path, ext: &str) -> bool {
    let Some(head) = read_head(path) else {
        return false;
    };
    match ext {
        "mid" | "midi" => head.len() >= 14 && head.starts_with(b"MThd"),
        "webm" | "weba" | "mka" => head.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]),
        "wma" => head.len() >= ASF_HEADER.len() && head[..ASF_HEADER.len()] == ASF_HEADER,
        "caf" => head.starts_with(b"caff"),
        "au" | "snd" => head.starts_with(b".snd"),
        "ac3" => head.starts_with(&[0x0B, 0x77]),
        "dts" => head.starts_with(&[0x7F, 0xFE, 0x80, 0x01]),
        "amr" => head.starts_with(b"#!AMR"),
        "3gp" | "3g2" => head.len() >= 8 && &head[4..8] == b"ftyp",
        "tta" => head.starts_with(b"TTA1"),
        "tak" => head.starts_with(b"tBaK"),
        "voc" => head.starts_with(b"Creative Voice File"),
        "ra" | "rm" => head.starts_with(b".RMF") || head.starts_with(b".ra\xfd"),
        "ofr" | "ofs" => head.starts_with(b"OFR ") || head.starts_with(b"MFFF"),
        "xm" => head.starts_with(b"Extended Module: "),
        "it" => head.starts_with(b"IMPM"),
        "s3m" => head.len() >= 48 && &head[44..48] == b"SCRM",
        "mod" => head.len() >= 1084 && MOD_MAGICS.iter().any(|magic| *magic == &head[1080..1084]),
        _ => false,
    }
}

fn read_track(path: &Path) -> Option<Track> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() == 0 {
        return None;
    }

    let ext = extension_lower(path);
    let (title, artist, album, duration) = match parse_with_lofty(path) {
        Some(tagged) => {
            let duration = tagged.properties().duration().as_secs();
            let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
            let title =
                non_empty(tag.and_then(|t| t.title())).unwrap_or_else(|| fallback_title(path));
            let artist = non_empty(tag.and_then(|t| t.artist()))
                .unwrap_or_else(|| "Artis tidak diketahui".into());
            let album =
                non_empty(tag.and_then(|t| t.album())).unwrap_or_else(|| "Tanpa album".into());
            (title, artist, album, duration)
        }
        None => {
            // A Lofty-supported container that fails to parse is corrupt.
            // Unsupported formats need a valid signature; unknown junk is skipped.
            if LOFTY_EXTENSIONS.contains(&ext.as_str()) || !is_valid_fallback_audio(path, &ext) {
                return None;
            }
            (
                fallback_title(path),
                "Artis tidak diketahui".into(),
                "Tanpa album".into(),
                0,
            )
        }
    };

    let path_str = path.to_string_lossy().into_owned();
    let id = blake3::hash(path_str.as_bytes()).to_hex().to_string();

    Some(Track {
        id,
        path: path_str,
        title,
        artist,
        album,
        duration,
    })
}

/// Reads a single audio file passed from the OS (file association / argv).
/// Returns `None` for missing, non-audio, or unreadable paths.
pub(crate) fn track_from_path(path: &Path) -> Option<Track> {
    if !path.is_file() || !is_audio_file(path) {
        return None;
    }
    read_track(path)
}

/// Recursively scans `root` for audio files and reads their tags. Hidden
/// directories/files are skipped. Files whose metadata cannot be parsed are
/// ignored instead of failing the whole scan.
fn scan_folder(root: &Path) -> AppResult<Vec<Track>> {
    if !root.is_dir() {
        return Err(AppError::NotFound(format!(
            "Folder tidak ditemukan: {}",
            root.display()
        )));
    }

    let files: Vec<PathBuf> = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0 || !entry.file_name().to_string_lossy().starts_with('.')
        })
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| entry.into_path())
        .filter(|path| is_audio_file(path))
        .collect();

    let mut tracks: Vec<Track> = files
        .par_iter()
        .filter_map(|path| read_track(path))
        .collect();
    sort_tracks(&mut tracks);

    Ok(tracks)
}

fn sort_tracks(tracks: &mut [Track]) {
    tracks.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.path.cmp(&b.path))
    });
}

/// Scans every existing configured folder and de-duplicates tracks that live
/// under more than one configured root (e.g. nested folders).
fn scan_folders(roots: &[String]) -> (Vec<Track>, Vec<String>) {
    let mut tracks = Vec::new();
    let mut seen_paths = HashSet::new();
    let mut missing = Vec::new();

    for raw in roots {
        let folder = raw.trim();
        if folder.is_empty() {
            continue;
        }
        let root = Path::new(folder);
        if !root.is_dir() {
            missing.push(raw.clone());
            continue;
        }
        match scan_folder(root) {
            Ok(found) => {
                for track in found {
                    if seen_paths.insert(track.path.clone()) {
                        tracks.push(track);
                    }
                }
            }
            Err(_) => missing.push(raw.clone()),
        }
    }

    sort_tracks(&mut tracks);
    (tracks, missing)
}

fn join_error(error: impl std::fmt::Display) -> AppError {
    AppError::InvalidInput(format!("Pemindaian folder musik gagal: {error}"))
}

#[tauri::command]
pub async fn scan_music_folder(
    server: State<'_, AudioServer>,
    path: String,
) -> AppResult<Vec<Track>> {
    let server = server.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let tracks = scan_folder(Path::new(&path))?;
        server.set_tracks(&tracks);
        Ok(tracks)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
pub async fn scan_music_folders(
    server: State<'_, AudioServer>,
    paths: Vec<String>,
) -> AppResult<FolderScanResult> {
    let server = server.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (tracks, missing) = scan_folders(&paths);
        server.set_tracks(&tracks);
        Ok(FolderScanResult { tracks, missing })
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
pub fn default_music_dir() -> Option<String> {
    dirs::audio_dir()
        .filter(|path| path.is_dir())
        .or_else(|| {
            dirs::home_dir()
                .map(|home| home.join("Music"))
                .filter(|path| path.is_dir())
        })
        .map(|path| path.to_string_lossy().into_owned())
}

/// Downscales embedded cover art to a small JPEG so the song grid, player bar,
/// and webview image decode caches stay small.
fn encode_cover_thumbnail(data: &[u8]) -> Option<Vec<u8>> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(data))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    // Reject decompression bombs / absurdly large artwork before allocating.
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?;
    let thumbnail = image.thumbnail(MAX_COVER_DIMENSION, MAX_COVER_DIMENSION);
    let rgb = thumbnail.to_rgb8();
    let mut bytes = Vec::new();
    let mut encoder =
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, COVER_JPEG_QUALITY);
    encoder.encode_image(&rgb).ok()?;
    Some(bytes)
}

fn read_cover_art_sync(path: &str) -> Option<String> {
    let tagged = Probe::open(path)
        .ok()?
        .options(ParseOptions::new().read_properties(false))
        .read()
        .ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let pictures = tag.pictures();
    let picture = pictures
        .iter()
        .find(|picture| picture.pic_type() == PictureType::CoverFront)
        .or_else(|| pictures.first())?;

    let data = picture.data();
    if data.is_empty() || data.len() > MAX_COVER_BYTES {
        return None;
    }

    let thumbnail = encode_cover_thumbnail(data)?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(thumbnail);
    Some(format!("data:image/jpeg;base64,{encoded}"))
}

/// Reads the first embedded picture (preferring the front cover) and returns it
/// as a small JPEG data URL. Runs on the blocking pool so decoding never stalls
/// the UI thread while the song grid is scrolling.
#[tauri::command]
pub async fn read_cover_art(path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || read_cover_art_sync(&path))
        .await
        .ok()
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write_silent_wav(path: &Path, seconds: u32) {
        let sample_rate = 8000u32;
        let data_len = sample_rate * seconds * 2;
        let mut bytes = Vec::with_capacity(44 + data_len as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        bytes.resize(44 + data_len as usize, 0);
        fs::write(path, bytes).unwrap();
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "hibiki-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn scans_audio_files_and_skips_non_audio() {
        let dir = temp_dir("scan");
        fs::create_dir_all(dir.join("nested")).unwrap();
        fs::create_dir_all(dir.join(".hidden")).unwrap();
        write_silent_wav(&dir.join("nested").join("My Song.wav"), 2);
        write_silent_wav(&dir.join(".hidden").join("Secret.wav"), 2);
        fs::write(dir.join("notes.txt"), "not audio").unwrap();

        let tracks = scan_folder(&dir).unwrap();
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].title, "My Song");
        assert_eq!(tracks[0].artist, "Artis tidak diketahui");
        assert_eq!(tracks[0].album, "Tanpa album");
        assert_eq!(tracks[0].duration, 2);
        assert_eq!(tracks[0].id.len(), 64);

        let missing = scan_folder(&dir.join("missing"));
        assert!(matches!(missing, Err(AppError::NotFound(_))));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scans_multiple_folders_dedupes_and_reports_missing() {
        let first = temp_dir("multi-a");
        let second = temp_dir("multi-b");
        let nested = first.join("nested");
        fs::create_dir_all(&nested).unwrap();
        write_silent_wav(&nested.join("Nested.wav"), 1);
        write_silent_wav(&first.join("Alpha.wav"), 1);
        write_silent_wav(&second.join("Beta.wav"), 1);

        let (tracks, missing) = scan_folders(&[
            first.to_string_lossy().into_owned(),
            // Nested folder overlaps with the first one: its file must not duplicate.
            nested.to_string_lossy().into_owned(),
            second.to_string_lossy().into_owned(),
            "   ".into(),
            first.join("missing").to_string_lossy().into_owned(),
        ]);
        let titles: Vec<&str> = tracks.iter().map(|track| track.title.as_str()).collect();
        assert_eq!(titles, vec!["Alpha", "Beta", "Nested"]);
        assert_eq!(missing.len(), 1);
        assert!(missing[0].ends_with("missing"));

        let (empty, no_missing) = scan_folders(&[]);
        assert!(empty.is_empty());
        assert!(no_missing.is_empty());

        let _ = fs::remove_dir_all(&first);
        let _ = fs::remove_dir_all(&second);
    }

    #[test]
    fn track_from_path_reads_audio_and_rejects_other_files() {
        let dir = temp_dir("open-track");
        let audio = dir.join("Opened Song.wav");
        write_silent_wav(&audio, 2);
        let text = dir.join("notes.txt");
        fs::write(&text, "not audio").unwrap();

        let track = track_from_path(&audio).unwrap();
        assert_eq!(track.title, "Opened Song");
        assert_eq!(track.duration, 2);
        assert!(track_from_path(&text).is_none());
        assert!(track_from_path(&dir.join("missing.mp3")).is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cover_art_is_none_for_files_without_tags() {
        let dir = temp_dir("cover");
        let file = dir.join("No Cover.wav");
        write_silent_wav(&file, 1);
        assert_eq!(read_cover_art_sync(&file.to_string_lossy()), None);
        assert_eq!(
            read_cover_art_sync(&dir.join("missing.mp3").to_string_lossy()),
            None
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skips_corrupt_audio_files_and_keeps_midi_valid() {
        let dir = temp_dir("corrupt");
        write_silent_wav(&dir.join("Good.wav"), 1);
        fs::write(dir.join("Broken.wav"), b"RIFF not really a wave").unwrap();
        // 60 KB of junk with an MP3 extension must not produce a playable track.
        fs::write(dir.join("Broken.mp3"), vec![0u8; 60_000]).unwrap();
        fs::write(dir.join("Broken.mid"), b"not midi at all").unwrap();

        let mut midi = Vec::new();
        midi.extend_from_slice(b"MThd");
        midi.extend_from_slice(&6u32.to_be_bytes());
        midi.extend_from_slice(&0u16.to_be_bytes());
        midi.extend_from_slice(&1u16.to_be_bytes());
        midi.extend_from_slice(&480u16.to_be_bytes());
        midi.extend_from_slice(b"MTrk\0\0\0\x04\0\xff\x2f\0");
        fs::write(dir.join("Mini.mid"), midi).unwrap();

        let tracks = scan_folder(&dir).unwrap();
        let titles: Vec<&str> = tracks.iter().map(|track| track.title.as_str()).collect();
        assert_eq!(titles, vec!["Good", "Mini"]);
        assert!(track_from_path(&dir.join("Broken.mp3")).is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cover_thumbnail_is_downscaled_to_jpeg() {
        let source = image::RgbImage::from_pixel(640, 480, image::Rgb([120, 80, 200]));
        let mut png = Vec::new();
        image::DynamicImage::ImageRgb8(source)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let thumbnail = encode_cover_thumbnail(&png).unwrap();
        let decoded = image::load_from_memory(&thumbnail).unwrap();
        assert!(decoded.width() <= MAX_COVER_DIMENSION);
        assert!(decoded.height() <= MAX_COVER_DIMENSION);
        assert!(thumbnail.len() < 64 * 1024);
    }
}

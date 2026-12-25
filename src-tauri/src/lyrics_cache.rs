use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;
use tauri::State;

use crate::error::{AppError, AppResult};

const DEFAULT_CACHE: &str = "{\"version\":1,\"entries\":{}}";
const MAX_CACHE_BYTES: usize = 64 * 1024 * 1024;

/// Single-file JSON cache for LRCLIB lyrics (`lyrics-cache.json` in the app
/// data dir). Keeping every lookup here means songs are not re-queried from
/// LRCLIB every time the lyrics panel is opened.
pub struct LyricsCache {
    path: PathBuf,
    lock: Mutex<()>,
}

impl LyricsCache {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        Ok(Self {
            path: path.to_path_buf(),
            lock: Mutex::new(()),
        })
    }

    fn lock(&self) -> AppResult<std::sync::MutexGuard<'_, ()>> {
        self.lock
            .lock()
            .map_err(|_| AppError::InvalidInput("Lyrics cache is currently unavailable.".into()))
    }

    pub fn read(&self) -> AppResult<String> {
        let _guard = self.lock()?;
        if !self.path.exists() {
            return Ok(DEFAULT_CACHE.to_string());
        }
        let contents = fs::read_to_string(&self.path)?;
        if contents.trim().is_empty() {
            return Ok(DEFAULT_CACHE.to_string());
        }
        Ok(contents)
    }

    pub fn write(&self, contents: &str) -> AppResult<()> {
        if contents.len() > MAX_CACHE_BYTES {
            return Err(AppError::InvalidInput(
                "Lyrics cache is too large to save.".into(),
            ));
        }
        let parsed: Value = serde_json::from_str(contents)
            .map_err(|_| AppError::InvalidInput("Lyrics cache contents are not valid JSON.".into()))?;
        if !parsed.is_object() {
            return Err(AppError::InvalidInput(
                "Lyrics cache contents must be a JSON object.".into(),
            ));
        }

        let _guard = self.lock()?;
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let temp_path = self.path.with_extension("json.tmp");
        fs::write(&temp_path, parsed.to_string())?;
        if let Err(error) = fs::rename(&temp_path, &self.path) {
            let _ = fs::remove_file(&temp_path);
            return Err(error.into());
        }
        Ok(())
    }

    pub fn path(&self) -> String {
        self.path.to_string_lossy().into_owned()
    }
}

#[tauri::command]
pub fn read_lyrics_cache(cache: State<'_, LyricsCache>) -> AppResult<String> {
    cache.read()
}

#[tauri::command]
pub fn write_lyrics_cache(cache: State<'_, LyricsCache>, contents: String) -> AppResult<()> {
    cache.write(&contents)
}

#[tauri::command]
pub fn lyrics_cache_path(cache: State<'_, LyricsCache>) -> String {
    cache.path()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "hibiki-lyrics-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join("lyrics-cache.json")
    }

    #[test]
    fn missing_file_returns_empty_cache_document() {
        let path = temp_file("missing");
        let cache = LyricsCache::open(&path).unwrap();
        let raw = cache.read().unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(value["version"], 1);
        assert!(value["entries"].as_object().unwrap().is_empty());
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn write_and_read_roundtrip_persists_and_rejects_invalid_json() {
        let path = temp_file("roundtrip");
        let payload = r#"{"version":1,"entries":{"a":{"outcome":{"kind":"not-found"}}}}"#;
        {
            let cache = LyricsCache::open(&path).unwrap();
            cache.write(payload).unwrap();
            assert!(cache.write("bukan json").is_err());
            assert!(cache.write("[1,2,3]").is_err());
            let read = cache.read().unwrap();
            let parsed: Value = serde_json::from_str(&read).unwrap();
            assert_eq!(parsed["entries"]["a"]["outcome"]["kind"], "not-found");
        }
        let reopened = LyricsCache::open(&path).unwrap();
        let read: Value = serde_json::from_str(&reopened.read().unwrap()).unwrap();
        assert!(read["entries"]["a"].is_object());
        assert!(!path.with_extension("json.tmp").exists());
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}

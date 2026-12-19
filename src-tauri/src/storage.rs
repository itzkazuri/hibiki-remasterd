use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::{AppError, AppResult};

const MAX_PLAYLIST_NAME_CHARS: usize = 80;

/// Local user-data store backed by SQLite (`hibiki.db` in the app data dir).
/// Holds app settings (music folder, player preferences) and playlists.
pub struct Storage {
    conn: Mutex<Connection>,
    path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    /// Absolute paths of the tracks in playlist order.
    pub tracks: Vec<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListeningTrackStat {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: i64,
    pub source: String,
    pub video_id: Option<String>,
    pub thumbnail: Option<String>,
    pub play_count: i64,
    pub listened_seconds: f64,
    pub last_played_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListeningStats {
    pub total_plays: i64,
    pub total_seconds: f64,
    pub unique_tracks: i64,
    pub top_tracks: Vec<ListeningTrackStat>,
}

const LISTENING_COLUMNS: &str = "track_path, title, artist, album, duration, source, video_id, thumbnail, play_count, listened_seconds, last_played_at";

fn row_to_listening_stat(row: &rusqlite::Row<'_>) -> rusqlite::Result<ListeningTrackStat> {
    let path: String = row.get(0)?;
    let source: String = row.get(5)?;
    let video_id: Option<String> = row.get(6)?;
    let id = if source == "youtube" {
        if let Some(vid) = video_id.as_deref().filter(|v| !v.is_empty()) {
            format!("ytmusic:{vid}")
        } else {
            blake3::hash(path.as_bytes()).to_hex().to_string()
        }
    } else {
        blake3::hash(path.as_bytes()).to_hex().to_string()
    };
    Ok(ListeningTrackStat {
        id,
        path,
        title: row.get(1)?,
        artist: row.get(2)?,
        album: row.get(3)?,
        duration: row.get(4)?,
        source,
        video_id,
        thumbnail: row.get(7)?,
        play_count: row.get(8)?,
        listened_seconds: row.get(9)?,
        last_played_at: row.get(10)?,
    })
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn clean_playlist_name(name: &str) -> AppResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "Nama playlist tidak boleh kosong.".into(),
        ));
    }
    if trimmed.chars().count() > MAX_PLAYLIST_NAME_CHARS {
        return Err(AppError::InvalidInput(format!(
            "Nama playlist maksimal {MAX_PLAYLIST_NAME_CHARS} karakter."
        )));
    }
    Ok(trimmed.to_string())
}

fn load_playlist(conn: &Connection, id: &str) -> AppResult<Playlist> {
    let (id, name, created_at) = conn
        .query_row(
            "SELECT id, name, created_at FROM playlists WHERE id = ?1",
            params![id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("Playlist tidak ditemukan.".into()))?;

    let mut stmt = conn.prepare(
        "SELECT track_path FROM playlist_tracks
         WHERE playlist_id = ?1
         ORDER BY position ASC, added_at ASC",
    )?;
    let tracks = stmt
        .query_map(params![id], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(Playlist {
        id,
        name,
        tracks,
        created_at,
    })
}

impl Storage {
    pub fn open(path: &Path) -> AppResult<Self> {
        let conn = Connection::open(path)?;
        Self::from_connection(conn, path.to_string_lossy().into_owned())
    }

    #[cfg(test)]
    pub fn in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        Self::from_connection(conn, ":memory:".into())
    }

    fn from_connection(conn: Connection, path: String) -> AppResult<Self> {
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS settings (
                 key   TEXT PRIMARY KEY,
                 value TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS playlists (
                 id         TEXT PRIMARY KEY,
                 name       TEXT NOT NULL,
                 created_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS playlist_tracks (
                 playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                 track_path  TEXT NOT NULL,
                 position    INTEGER NOT NULL,
                 added_at    INTEGER NOT NULL,
                 PRIMARY KEY (playlist_id, track_path)
             );
             CREATE TABLE IF NOT EXISTS track_stats (
                 track_path       TEXT PRIMARY KEY,
                 title            TEXT NOT NULL,
                 artist           TEXT NOT NULL,
                 album            TEXT NOT NULL,
                 duration         INTEGER NOT NULL DEFAULT 0,
                 source           TEXT NOT NULL DEFAULT 'local',
                 video_id         TEXT,
                 thumbnail        TEXT,
                 play_count       INTEGER NOT NULL DEFAULT 0,
                 listened_seconds REAL NOT NULL DEFAULT 0,
                 last_played_at   INTEGER NOT NULL DEFAULT 0
             );
             CREATE INDEX IF NOT EXISTS idx_track_stats_last_played
                 ON track_stats(last_played_at DESC);",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
            path,
        })
    }

    fn db(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::InvalidInput("Penyimpanan data sedang tidak tersedia.".into()))
    }

    pub fn path(&self) -> &str {
        &self.path
    }

    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.db()?;
        Ok(conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let key = key.trim();
        if key.is_empty() {
            return Err(AppError::InvalidInput("Kunci pengaturan kosong.".into()));
        }
        let conn = self.db()?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn list_playlists(&self) -> AppResult<Vec<Playlist>> {
        let conn = self.db()?;
        let ids = {
            let mut stmt = conn.prepare(
                "SELECT id FROM playlists ORDER BY created_at ASC, name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        ids.iter()
            .map(|id| load_playlist(&conn, id))
            .collect()
    }

    pub fn create_playlist(&self, name: &str) -> AppResult<Playlist> {
        let name = clean_playlist_name(name)?;
        let conn = self.db()?;
        let created_at = now_millis();
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let seed = format!("{name}:{created_at}:{nonce}");
        let digest = blake3::hash(seed.as_bytes()).to_hex();
        let id = format!("pl_{}", &digest[..16]);

        conn.execute(
            "INSERT INTO playlists (id, name, created_at) VALUES (?1, ?2, ?3)",
            params![id, name, created_at],
        )?;

        load_playlist(&conn, &id)
    }

    pub fn rename_playlist(&self, id: &str, name: &str) -> AppResult<Playlist> {
        let name = clean_playlist_name(name)?;
        let conn = self.db()?;
        let updated = conn.execute(
            "UPDATE playlists SET name = ?1 WHERE id = ?2",
            params![name, id],
        )?;
        if updated == 0 {
            return Err(AppError::NotFound("Playlist tidak ditemukan.".into()));
        }
        load_playlist(&conn, id)
    }

    pub fn delete_playlist(&self, id: &str) -> AppResult<()> {
        let conn = self.db()?;
        let deleted = conn.execute("DELETE FROM playlists WHERE id = ?1", params![id])?;
        if deleted == 0 {
            return Err(AppError::NotFound("Playlist tidak ditemukan.".into()));
        }
        Ok(())
    }

    pub fn add_track_to_playlist(&self, playlist_id: &str, track_path: &str) -> AppResult<Playlist> {
        let track_path = track_path.trim();
        if track_path.is_empty() {
            return Err(AppError::InvalidInput("Path lagu kosong.".into()));
        }
        let conn = self.db()?;
        ensure_playlist_exists(&conn, playlist_id)?;

        let next_position: i64 = conn.query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_tracks WHERE playlist_id = ?1",
            params![playlist_id],
            |row| row.get(0),
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_path, position, added_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![playlist_id, track_path, next_position, now_millis()],
        )?;

        load_playlist(&conn, playlist_id)
    }

    pub fn remove_track_from_playlist(
        &self,
        playlist_id: &str,
        track_path: &str,
    ) -> AppResult<Playlist> {
        let conn = self.db()?;
        ensure_playlist_exists(&conn, playlist_id)?;
        conn.execute(
            "DELETE FROM playlist_tracks WHERE playlist_id = ?1 AND track_path = ?2",
            params![playlist_id, track_path],
        )?;
        load_playlist(&conn, playlist_id)
    }

    pub fn clear_playlists(&self) -> AppResult<()> {
        let conn = self.db()?;
        conn.execute("DELETE FROM playlists", [])?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_track_play(
        &self,
        path: &str,
        title: &str,
        artist: &str,
        album: &str,
        duration: i64,
        source: &str,
        video_id: Option<&str>,
        thumbnail: Option<&str>,
    ) -> AppResult<()> {
        let path = path.trim();
        if path.is_empty() {
            return Err(AppError::InvalidInput("Path lagu kosong.".into()));
        }
        let clean_title = title.trim();
        let clean_artist = artist.trim();
        let clean_album = album.trim();
        let title = if clean_title.is_empty() { "Tanpa judul" } else { clean_title };
        let artist = if clean_artist.is_empty() { "Artis tidak diketahui" } else { clean_artist };
        let album = if clean_album.is_empty() { "Tanpa album" } else { clean_album };
        let source = if source == "youtube" { "youtube" } else { "local" };
        let video_id = video_id.map(str::trim).filter(|value| !value.is_empty());
        let thumbnail = thumbnail.map(str::trim).filter(|value| !value.is_empty());
        let duration = duration.max(0);
        let conn = self.db()?;
        let previous_max: i64 = conn.query_row(
            "SELECT COALESCE(MAX(last_played_at), 0) FROM track_stats",
            [],
            |row| row.get(0),
        )?;
        let played_at = now_millis().max(previous_max + 1);
        conn.execute(
            "INSERT INTO track_stats
                 (track_path, title, artist, album, duration, source, video_id,
                  thumbnail, play_count, listened_seconds, last_played_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, 0, ?9)
             ON CONFLICT(track_path) DO UPDATE SET
                 title = excluded.title,
                 artist = excluded.artist,
                 album = excluded.album,
                 duration = excluded.duration,
                 source = excluded.source,
                 video_id = excluded.video_id,
                 thumbnail = excluded.thumbnail,
                 play_count = track_stats.play_count + 1,
                 last_played_at = excluded.last_played_at",
            params![
                path,
                title,
                artist,
                album,
                duration,
                source,
                video_id,
                thumbnail,
                played_at
            ],
        )?;
        Ok(())
    }

    pub fn add_listening_time(&self, path: &str, seconds: f64) -> AppResult<()> {
        let path = path.trim();
        if path.is_empty() {
            return Err(AppError::InvalidInput("Path lagu kosong.".into()));
        }
        if !seconds.is_finite() || seconds <= 0.0 || seconds > 86_400.0 {
            return Err(AppError::InvalidInput(
                "Durasi mendengarkan tidak valid.".into(),
            ));
        }
        let conn = self.db()?;
        conn.execute(
            "UPDATE track_stats
             SET listened_seconds = listened_seconds + ?2
             WHERE track_path = ?1",
            params![path, seconds],
        )?;
        Ok(())
    }

    pub fn last_played_track(&self) -> AppResult<Option<ListeningTrackStat>> {
        let conn = self.db()?;
        let sql = format!(
            "SELECT {LISTENING_COLUMNS} FROM track_stats
             WHERE play_count > 0
             ORDER BY last_played_at DESC
             LIMIT 1"
        );
        Ok(conn
            .query_row(&sql, [], row_to_listening_stat)
            .optional()?)
    }

    pub fn listening_stats(&self, folder: Option<&str>, limit: usize) -> AppResult<ListeningStats> {
        let folders: Vec<String> = folder
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(|value| vec![value.to_string()])
            .unwrap_or_default();
        self.listening_stats_for_folders(&folders, limit)
    }

    /// Aggregates global totals across all tracks, then ranks local tracks
    /// whose file path lives inside any of the given music folders.
    pub fn listening_stats_for_folders(
        &self,
        folders: &[String],
        limit: usize,
    ) -> AppResult<ListeningStats> {
        let conn = self.db()?;
        let (total_plays, total_seconds, unique_tracks) = conn.query_row(
            "SELECT COALESCE(SUM(play_count), 0),
                    COALESCE(SUM(listened_seconds), 0.0),
                    COALESCE(SUM(CASE WHEN play_count > 0 THEN 1 ELSE 0 END), 0)
             FROM track_stats",
            [],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, f64>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            },
        )?;

        let active_folders: Vec<&str> = folders
            .iter()
            .map(|folder| folder.trim())
            .filter(|folder| !folder.is_empty())
            .collect();
        let mut top_tracks = Vec::new();
        if !active_folders.is_empty() {
            let limit = limit.clamp(1, 100);
            let sql = format!(
                "SELECT {LISTENING_COLUMNS} FROM track_stats
                 WHERE play_count > 0
                   AND source = 'local'
                 ORDER BY play_count DESC, listened_seconds DESC, last_played_at DESC,
                          title COLLATE NOCASE ASC"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], row_to_listening_stat)?;
            for row in rows {
                let stat = row?;
                let in_folder = active_folders
                    .iter()
                    .any(|folder| Path::new(&stat.path).starts_with(folder));
                if in_folder {
                    top_tracks.push(stat);
                    if top_tracks.len() >= limit {
                        break;
                    }
                }
            }
        }

        Ok(ListeningStats {
            total_plays,
            total_seconds,
            unique_tracks,
            top_tracks,
        })
    }
}

fn ensure_playlist_exists(conn: &Connection, id: &str) -> AppResult<()> {
    let exists = conn
        .query_row(
            "SELECT 1 FROM playlists WHERE id = ?1",
            params![id],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if exists {
        Ok(())
    } else {
        Err(AppError::NotFound("Playlist tidak ditemukan.".into()))
    }
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_setting(storage: State<'_, Storage>, key: String) -> AppResult<Option<String>> {
    storage.get_setting(&key)
}

#[tauri::command]
pub fn set_setting(storage: State<'_, Storage>, key: String, value: String) -> AppResult<()> {
    storage.set_setting(&key, &value)
}

#[tauri::command]
pub fn list_playlists(storage: State<'_, Storage>) -> AppResult<Vec<Playlist>> {
    storage.list_playlists()
}

#[tauri::command]
pub fn create_playlist(storage: State<'_, Storage>, name: String) -> AppResult<Playlist> {
    storage.create_playlist(&name)
}

#[tauri::command]
pub fn rename_playlist(
    storage: State<'_, Storage>,
    playlist_id: String,
    name: String,
) -> AppResult<Playlist> {
    storage.rename_playlist(&playlist_id, &name)
}

#[tauri::command]
pub fn delete_playlist(storage: State<'_, Storage>, playlist_id: String) -> AppResult<()> {
    storage.delete_playlist(&playlist_id)
}

#[tauri::command]
pub fn add_track_to_playlist(
    storage: State<'_, Storage>,
    playlist_id: String,
    track_path: String,
) -> AppResult<Playlist> {
    storage.add_track_to_playlist(&playlist_id, &track_path)
}

#[tauri::command]
pub fn remove_track_from_playlist(
    storage: State<'_, Storage>,
    playlist_id: String,
    track_path: String,
) -> AppResult<Playlist> {
    storage.remove_track_from_playlist(&playlist_id, &track_path)
}

#[tauri::command]
pub fn clear_playlists(storage: State<'_, Storage>) -> AppResult<()> {
    storage.clear_playlists()
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn record_track_play(
    storage: State<'_, Storage>,
    track_path: String,
    title: String,
    artist: String,
    album: String,
    duration: i64,
    source: Option<String>,
    video_id: Option<String>,
    thumbnail: Option<String>,
) -> AppResult<()> {
    storage.record_track_play(
        &track_path,
        &title,
        &artist,
        &album,
        duration,
        source.as_deref().unwrap_or("local"),
        video_id.as_deref(),
        thumbnail.as_deref(),
    )
}

#[tauri::command]
pub fn add_listening_time(
    storage: State<'_, Storage>,
    track_path: String,
    seconds: f64,
) -> AppResult<()> {
    storage.add_listening_time(&track_path, seconds)
}

#[tauri::command]
pub fn get_last_played_track(
    storage: State<'_, Storage>,
) -> AppResult<Option<ListeningTrackStat>> {
    storage.last_played_track()
}

#[tauri::command]
pub fn get_listening_stats(
    storage: State<'_, Storage>,
    folder: Option<String>,
    folders: Option<Vec<String>>,
    limit: Option<u32>,
) -> AppResult<ListeningStats> {
    let limit = limit.unwrap_or(10) as usize;
    match folders.filter(|list| !list.is_empty()) {
        Some(folders) => storage.listening_stats_for_folders(&folders, limit),
        None => storage.listening_stats(folder.as_deref(), limit),
    }
}

#[tauri::command]
pub fn storage_path(storage: State<'_, Storage>) -> String {
    storage.path().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_roundtrip_and_overwrite() {
        let storage = Storage::in_memory().unwrap();
        assert_eq!(storage.get_setting("music_folder").unwrap(), None);
        storage.set_setting("music_folder", "/home/user/Musik").unwrap();
        assert_eq!(
            storage.get_setting("music_folder").unwrap().as_deref(),
            Some("/home/user/Musik")
        );
        storage.set_setting("music_folder", "/home/user/Music").unwrap();
        assert_eq!(
            storage.get_setting("music_folder").unwrap().as_deref(),
            Some("/home/user/Music")
        );
        assert!(storage.set_setting("   ", "x").is_err());
    }

    #[test]
    fn playlist_lifecycle() {
        let storage = Storage::in_memory().unwrap();

        let created = storage.create_playlist("  Favorit  ").unwrap();
        assert_eq!(created.name, "Favorit");
        assert!(created.id.starts_with("pl_"));
        assert!(created.tracks.is_empty());

        storage
            .add_track_to_playlist(&created.id, "/music/a.mp3")
            .unwrap();
        let with_tracks = storage
            .add_track_to_playlist(&created.id, "/music/b.flac")
            .unwrap();
        assert_eq!(with_tracks.tracks, vec!["/music/a.mp3", "/music/b.flac"]);

        // Adding the same track twice is a no-op.
        let deduped = storage
            .add_track_to_playlist(&created.id, "/music/a.mp3")
            .unwrap();
        assert_eq!(deduped.tracks, vec!["/music/a.mp3", "/music/b.flac"]);

        let renamed = storage.rename_playlist(&created.id, "Favorit 2026").unwrap();
        assert_eq!(renamed.name, "Favorit 2026");
        assert_eq!(renamed.tracks.len(), 2);

        let removed = storage
            .remove_track_from_playlist(&created.id, "/music/a.mp3")
            .unwrap();
        assert_eq!(removed.tracks, vec!["/music/b.flac"]);

        let second = storage.create_playlist("Road Trip").unwrap();
        let all = storage.list_playlists().unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].name, "Favorit 2026");

        storage.delete_playlist(&second.id).unwrap();
        assert_eq!(storage.list_playlists().unwrap().len(), 1);

        storage.clear_playlists().unwrap();
        assert!(storage.list_playlists().unwrap().is_empty());

        // Tracks were removed through ON DELETE CASCADE.
        let conn = storage.db().unwrap();
        let leftover: i64 = conn
            .query_row("SELECT COUNT(*) FROM playlist_tracks", [], |row| row.get(0))
            .unwrap();
        assert_eq!(leftover, 0);
    }

    #[test]
    fn playlist_validation_and_missing_ids() {
        let storage = Storage::in_memory().unwrap();
        assert!(storage.create_playlist("   ").is_err());
        assert!(storage.create_playlist(&"x".repeat(81)).is_err());
        assert!(storage.rename_playlist("missing", "Nama").is_err());
        assert!(storage.delete_playlist("missing").is_err());
        assert!(storage.add_track_to_playlist("missing", "/a.mp3").is_err());
        assert!(storage.remove_track_from_playlist("missing", "/a.mp3").is_err());

        let playlist = storage.create_playlist("Test").unwrap();
        assert!(storage.add_track_to_playlist(&playlist.id, "  ").is_err());
    }

    #[test]
    fn listening_stats_tracks_totals_ranking_and_folder() {
        let storage = Storage::in_memory().unwrap();
        for _ in 0..2 {
            storage
                .record_track_play(
                    "/music/a.mp3",
                    "Alpha",
                    "Artis A",
                    "Album A",
                    180,
                    "local",
                    None,
                    None,
                )
                .unwrap();
        }
        storage
            .record_track_play(
                "/music/b.mp3",
                "Beta",
                "Artis B",
                "Album B",
                200,
                "local",
                None,
                None,
            )
            .unwrap();
        for _ in 0..3 {
            storage
                .record_track_play(
                    "/other/c.mp3",
                    "Gamma",
                    "Artis C",
                    "Album C",
                    210,
                    "local",
                    None,
                    None,
                )
                .unwrap();
        }
        storage
            .record_track_play(
                "/music2/d.mp3",
                "Delta",
                "Artis D",
                "Album D",
                220,
                "local",
                None,
                None,
            )
            .unwrap();
        storage
            .record_track_play(
                "https://music.youtube.com/watch?v=abc",
                "Stream",
                "Artis YT",
                "Album YT",
                190,
                "youtube",
                Some("abc"),
                Some("https://example.test/cover.jpg"),
            )
            .unwrap();

        storage.add_listening_time("/music/a.mp3", 120.5).unwrap();
        storage.add_listening_time("/music/b.mp3", 60.0).unwrap();
        storage
            .add_listening_time("https://music.youtube.com/watch?v=abc", 30.0)
            .unwrap();
        assert!(storage.add_listening_time("/music/a.mp3", 0.0).is_err());
        assert!(storage.add_listening_time("/music/a.mp3", f64::NAN).is_err());

        let all = storage.listening_stats(Some("/music/"), 10).unwrap();
        assert_eq!(all.total_plays, 8);
        assert_eq!(all.unique_tracks, 5);
        assert!((all.total_seconds - 210.5).abs() < 1e-6);
        let top_paths: Vec<&str> = all.top_tracks.iter().map(|t| t.path.as_str()).collect();
        assert_eq!(top_paths, vec!["/music/a.mp3", "/music/b.mp3"]);
        assert_eq!(all.top_tracks[0].play_count, 2);
        assert!((all.top_tracks[0].listened_seconds - 120.5).abs() < 1e-6);

        let last = storage.last_played_track().unwrap().unwrap();
        assert_eq!(last.path, "https://music.youtube.com/watch?v=abc");
        assert_eq!(last.source, "youtube");
        assert_eq!(last.video_id.as_deref(), Some("abc"));

        let none = storage.listening_stats(None, 10).unwrap();
        assert!(none.top_tracks.is_empty());
        assert_eq!(none.total_plays, 8);

        let multi = storage
            .listening_stats_for_folders(&["/music".into(), "/music2".into()], 10)
            .unwrap();
        let multi_paths: Vec<&str> = multi.top_tracks.iter().map(|t| t.path.as_str()).collect();
        assert_eq!(multi_paths, vec!["/music/a.mp3", "/music/b.mp3", "/music2/d.mp3"]);
        assert_eq!(multi.total_plays, 8);

        let limited = storage
            .listening_stats_for_folders(&["/music".into(), "/music2".into()], 1)
            .unwrap();
        assert_eq!(limited.top_tracks.len(), 1);
        assert_eq!(limited.top_tracks[0].path, "/music/a.mp3");
    }

    #[test]
    fn file_database_persists_between_opens() {
        let dir = std::env::temp_dir().join(format!(
            "hibiki-storage-test-{}-{}",
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("hibiki.db");

        {
            let storage = Storage::open(&path).unwrap();
            storage.set_setting("music_folder", "/music").unwrap();
            let playlist = storage.create_playlist("Persisten").unwrap();
            storage
                .add_track_to_playlist(&playlist.id, "/music/song.mp3")
                .unwrap();
        }

        {
            let storage = Storage::open(&path).unwrap();
            assert_eq!(
                storage.get_setting("music_folder").unwrap().as_deref(),
                Some("/music")
            );
            let playlists = storage.list_playlists().unwrap();
            assert_eq!(playlists.len(), 1);
            assert_eq!(playlists[0].tracks, vec!["/music/song.mp3"]);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}

mod commands;
mod listening_stats;
mod models;
mod playlists;
mod settings;
#[cfg(test)]
mod tests;

use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;

use crate::error::{AppError, AppResult};

pub use commands::*;
pub use models::{ListeningStats, ListeningTrackStat, Playlist};

/// Local user-data store backed by SQLite (`hibiki.db` in the app data dir).
/// Holds app settings (music folder, player preferences) and playlists.
pub struct Storage {
    conn: Mutex<Connection>,
    path: String,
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
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

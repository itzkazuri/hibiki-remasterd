use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, AppResult};

use super::models::Playlist;
use super::{now_millis, Storage};

const MAX_PLAYLIST_NAME_CHARS: usize = 80;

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

impl Storage {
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
}

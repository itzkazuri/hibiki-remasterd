use std::path::Path;

use rusqlite::{params, OptionalExtension};

use crate::error::{AppError, AppResult};

use super::models::{ListeningStats, ListeningTrackStat};
use super::{now_millis, Storage};

const LISTENING_COLUMNS: &str = "track_path, title, artist, album, duration, source, video_id, thumbnail, play_count, listened_seconds, last_played_at";

/// Older builds stored hard-coded fallback labels in the stats table for
/// tracks without tags. Treat those as missing metadata so the UI can hide
/// them or apply localized labels instead of repeating stale placeholders.
fn clear_legacy_fallback(value: String, fallbacks: &[&str]) -> String {
    if fallbacks
        .iter()
        .any(|fallback| fallback.eq_ignore_ascii_case(value.trim()))
    {
        String::new()
    } else {
        value
    }
}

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
    let title: String = row.get(1)?;
    let artist: String = row.get(2)?;
    let album: String = row.get(3)?;
    Ok(ListeningTrackStat {
        id,
        path,
        title: clear_legacy_fallback(title, &["Tanpa judul", "Untitled"]),
        artist: clear_legacy_fallback(
            artist,
            &[
                "Artis tidak diketahui",
                "Unknown artist",
                "Unknown Artist",
                "アーティスト不明",
            ],
        ),
        album: clear_legacy_fallback(
            album,
            &[
                "Tanpa album",
                "No album",
                "Unknown album",
                "Album tidak diketahui",
                "アルバムなし",
                "アルバム不明",
            ],
        ),
        duration: row.get(4)?,
        source,
        video_id,
        thumbnail: row.get(7)?,
        play_count: row.get(8)?,
        listened_seconds: row.get(9)?,
        last_played_at: row.get(10)?,
    })
}

impl Storage {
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
            return Err(AppError::InvalidInput("Track path is empty.".into()));
        }
        let clean_title = title.trim();
        let clean_artist = artist.trim();
        let clean_album = album.trim();
        let title = if clean_title.is_empty() { "Untitled" } else { clean_title };
        let artist = clean_artist;
        let album = clean_album;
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
            return Err(AppError::InvalidInput("Track path is empty.".into()));
        }
        if !seconds.is_finite() || seconds <= 0.0 || seconds > 86_400.0 {
            return Err(AppError::InvalidInput(
                "Invalid listening duration.".into(),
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

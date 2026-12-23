use tauri::State;

use crate::error::AppResult;

use super::{ListeningStats, ListeningTrackStat, Playlist, Storage};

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

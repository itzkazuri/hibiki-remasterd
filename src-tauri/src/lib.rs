mod desktop_theme;
mod error;
mod ffmpeg;
mod library;
mod lyrics_cache;
mod media_controls;
mod storage;
mod stream;
mod ytmusic;

use std::fs;

use tauri::Manager;

use lyrics_cache::LyricsCache;
use media_controls::MediaControls;
use storage::Storage;
use stream::AudioServer;
use ytmusic::YtMusicService;

/// Opens the WebView inspector (WebKitGTK) from the "Mode pengembangan" setting.
#[tauri::command]
fn open_devtools(webview: tauri::WebviewWindow) {
    webview.open_devtools();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            let storage = Storage::open(&data_dir.join("hibiki.db"))?;
            let lyrics_cache = LyricsCache::open(&data_dir.join("lyrics-cache.json"))?;
            let audio_server = AudioServer::start()?;
            let media_controls = MediaControls::start(app.handle().clone());
            desktop_theme::start_desktop_theme_watcher(app.handle().clone());
            let ytmusic = YtMusicService::new(app.path().resource_dir().ok());
            app.manage(storage);
            app.manage(lyrics_cache);
            app.manage(audio_server);
            app.manage(media_controls);
            app.manage(ytmusic);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library::scan_music_folder,
            library::scan_music_folders,
            library::default_music_dir,
            library::read_cover_art,
            lyrics_cache::read_lyrics_cache,
            lyrics_cache::write_lyrics_cache,
            lyrics_cache::lyrics_cache_path,
            stream::audio_url,
            open_devtools,
            storage::get_setting,
            storage::set_setting,
            storage::list_playlists,
            storage::create_playlist,
            storage::rename_playlist,
            storage::delete_playlist,
            storage::add_track_to_playlist,
            storage::remove_track_from_playlist,
            storage::clear_playlists,
            storage::record_track_play,
            storage::add_listening_time,
            storage::get_last_played_track,
            storage::get_listening_stats,
            storage::storage_path,
            media_controls::update_media_controls,
            desktop_theme::detect_desktop_theme,
            ffmpeg::detect_ffmpeg,
            ytmusic::ytmusic_search,
            ytmusic::ytmusic_home,
            ytmusic::ytmusic_mood_categories,
            ytmusic::ytmusic_mood_playlists,
            ytmusic::ytmusic_get_playlist,
            ytmusic::ytmusic_get_album,
            ytmusic::ytmusic_stream_url,
            ytmusic::ytmusic_download_song,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

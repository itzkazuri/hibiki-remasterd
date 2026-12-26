mod cache_cleanup;
mod desktop_theme;
mod discord_artwork;
mod discord_presence;
mod error;
mod ffmpeg;
mod file_associations;
mod library;
mod logging;
mod lyrics_cache;
mod media_controls;
mod opened_files;
mod paths;
mod playback;
mod storage;
mod stream;
#[cfg(target_os = "windows")]
mod windows_chrome;
mod ytmusic;

use std::fs;
use std::path::Path;

use tauri::Manager;

use discord_presence::DiscordPresence;
use lyrics_cache::LyricsCache;
use media_controls::MediaControls;
use storage::Storage;
use stream::AudioServer;
use ytmusic::YtMusicService;

/// Only the bundled app page may navigate the webview. External links are
/// opened by the user through explicit commands (for example the opener
/// plugin), never by replacing the app UI with a browser page.
fn is_allowed_app_url(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "about" => url.path() == "blank",
        "http" | "https" => {
            let host = url.host_str().unwrap_or("").to_ascii_lowercase();
            if host == "tauri.localhost" {
                return true;
            }
            cfg!(debug_assertions)
                && (host == "localhost" || host == "127.0.0.1")
                && url.port() == Some(1420)
        }
        _ => false,
    }
}

/// Opens the WebView inspector from the "Development mode" setting.
/// Disabled in production builds; only debug builds can open DevTools.
#[tauri::command]
fn open_devtools(webview: tauri::WebviewWindow) {
    #[cfg(debug_assertions)]
    webview.open_devtools();
    #[cfg(not(debug_assertions))]
    let _ = webview;
}

fn setup_app(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    cache_cleanup::start_periodic_cleanup();
    #[cfg(target_os = "windows")]
    if let Some(window) = app.get_webview_window("main") {
        windows_chrome::configure(&window);
    }
    let data_dir = app.path().app_data_dir()?;
    logging::info(
        "startup",
        format!(
            "Preparing application data directory: {}",
            data_dir.display()
        ),
    );
    fs::create_dir_all(&data_dir)?;
    let storage = Storage::open(&data_dir.join("hibiki.db"))?;
    let lyrics_cache = LyricsCache::open(&data_dir.join("lyrics-cache.json"))?;
    let audio_server = AudioServer::start()?;
    let playback = playback::PlaybackState::new();
    let discord_enabled = storage
        .get_setting(discord_presence::SETTING_KEY)
        .ok()
        .flatten()
        .as_deref()
        != Some("false");
    let discord_presence = DiscordPresence::start(discord_enabled);
    let media_controls = MediaControls::start(app.handle().clone());
    desktop_theme::start_desktop_theme_watcher(app.handle().clone());
    let ytmusic = YtMusicService::new(app.path().resource_dir().ok());
    app.manage(storage);
    app.manage(lyrics_cache);
    app.manage(audio_server);
    app.manage(playback);
    app.manage(discord_presence);
    app.manage(media_controls);
    app.manage(ytmusic);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logging::init(paths::log_dir());
    logging::install_panic_hook();
    logging::info(
        "app",
        format!(
            "Starting Hibiki {} ({} {}, {} build)",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            }
        ),
    );
    if let Some(dir) = logging::log_dir() {
        logging::info("app", format!("Log directory: {}", dir.display()));
    }

    // Remove cached rendered images before the webview initializes so cache
    // files are not locked by WebKitGTK/WebView2 during cleanup.
    cache_cleanup::clear_on_startup();

    let mut context = tauri::generate_context!();
    if let Some(overrides) = paths::dev_directories_override() {
        context.config_mut().app.app_directories_override = Some(overrides);
    }

    let initial_opened_files = opened_files::startup_paths();
    let single_instance_id = if paths::is_dev() {
        "com.itzkazuri.hibiki.dev"
    } else {
        paths::APP_IDENTIFIER
    };
    let app = tauri::Builder::default()
        .manage(opened_files::OpenedFilesState::new(initial_opened_files))
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation-guard")
                .on_navigation(|_webview, url| is_allowed_app_url(url))
                .build(),
        )
        .plugin(
            // Use the Tauri app identifier as the Linux single-instance bus id.
            tauri_plugin_single_instance::Builder::new()
                .dbus_id(single_instance_id)
                .callback(|app, argv, cwd| {
                    let paths = opened_files::collect_audio_paths(
                        argv.iter().skip(1),
                        Some(Path::new(&cwd)),
                    );
                    opened_files::notify_opened(app, paths);
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            if matches!(
                event,
                tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
            ) {
                if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                    logging::info("window", "Main window close requested.");
                }
                if let Some(playback) = window.try_state::<playback::PlaybackState>() {
                    playback.shutdown();
                }
                if let Some(presence) = window.try_state::<discord_presence::DiscordPresence>() {
                    presence.shutdown();
                }
            }
        })
        .setup(|app| match setup_app(app) {
            Ok(()) => {
                logging::info("app", "Application setup completed.");
                Ok(())
            }
            Err(error) => {
                logging::error("startup", format!("Application setup failed: {error}"));
                Err(error)
            }
        })
        .invoke_handler(tauri::generate_handler![
            library::scan_music_folder,
            library::scan_music_folders,
            library::default_music_dir,
            library::read_cover_art,
            opened_files::take_opened_files,
            opened_files::open_audio_files,
            file_associations::get_file_association_status,
            file_associations::register_audio_file_associations,
            file_associations::open_file_association_settings,
            lyrics_cache::read_lyrics_cache,
            lyrics_cache::write_lyrics_cache,
            lyrics_cache::lyrics_cache_path,
            stream::audio_url,
            playback::playback_play,
            playback::playback_pause,
            playback::playback_seek,
            playback::playback_set_volume,
            playback::playback_set_muted,
            playback::playback_stop,
            playback::playback_status,
            playback::playback_preload,
            playback::playback_set_transition,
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
            cache_cleanup::cache_usage,
            cache_cleanup::clear_app_cache,
            logging::write_log,
            logging::get_diagnostics,
            logging::read_log_tail,
            logging::open_log_folder,
            discord_presence::set_discord_presence_enabled,
            discord_presence::discord_presence_info,
            media_controls::update_media_controls,
            desktop_theme::detect_desktop_theme,
            ffmpeg::detect_ffmpeg,
            ffmpeg::ffmpeg_settings_info,
            ffmpeg::ffmpeg_download_supported,
            ffmpeg::download_ffmpeg,
            ytmusic::ytmusic_search,
            ytmusic::ytmusic_home,
            ytmusic::ytmusic_mood_categories,
            ytmusic::ytmusic_mood_playlists,
            ytmusic::ytmusic_get_playlist,
            ytmusic::ytmusic_get_album,
            ytmusic::ytmusic_stream_url,
            ytmusic::ytmusic_download_song,
            ytmusic::ytmusic_list_downloads,
        ])
        .build(context)
        .expect("error while building tauri application");
    app.run(|app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            if matches!(event, tauri::RunEvent::Exit) {
                logging::info("app", "Hibiki is exiting.");
            }
            if let Some(playback) = app_handle.try_state::<playback::PlaybackState>() {
                playback.shutdown();
            }
            if let Some(presence) = app_handle.try_state::<discord_presence::DiscordPresence>() {
                presence.shutdown();
            }
        }
    });
}

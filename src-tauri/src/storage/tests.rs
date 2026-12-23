use super::*;

#[test]
fn settings_roundtrip_and_overwrite() {
    let storage = Storage::in_memory().unwrap();
    assert_eq!(storage.get_setting("music_folder").unwrap(), None);
    storage.set_setting("music_folder", "/home/user/Music").unwrap();
    assert_eq!(
        storage.get_setting("music_folder").unwrap().as_deref(),
        Some("/home/user/Music")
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

//! MPRIS (Linux media controls) integration.
//!
//! WebKitGTK already exports an MPRIS player whenever `navigator.mediaSession`
//! has metadata, but its MPRIS implementation does not implement
//! `SetPosition` (used by most desktop widgets, e.g. Quickshell/DMS) and maps
//! `Seek` to an absolute position instead of a relative offset. To make
//! seeking/next/previous/pause work from every Linux media controller, Hibiki
//! exposes its own complete MPRIS service and talks to the webview through a
//! Tauri command + event pair.

#[cfg(target_os = "linux")]
use std::collections::HashMap;
#[cfg(target_os = "linux")]
use std::sync::{Arc, Mutex};
#[cfg(target_os = "linux")]
use std::time::Instant;

#[cfg(target_os = "linux")]
use base64::Engine;
use serde::Deserialize;
#[cfg(target_os = "linux")]
use serde::Serialize;
use tauri::AppHandle;
#[cfg(target_os = "linux")]
use tauri::Emitter;
#[cfg(target_os = "linux")]
use zbus::blocking::{Connection, connection::Builder};
#[cfg(target_os = "linux")]
use zbus::interface;
#[cfg(target_os = "linux")]
use zbus::object_server::SignalEmitter;
#[cfg(target_os = "linux")]
use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};

#[cfg(target_os = "linux")]
const BUS_NAME: &str = "org.mpris.MediaPlayer2.hibiki";
#[cfg(target_os = "linux")]
const OBJECT_PATH: &str = "/org/mpris/MediaPlayer2";
#[cfg(target_os = "linux")]
const TRACK_ID_PREFIX: &str = "/org/mpris/MediaPlayer2/hibiki/track/";

#[cfg(target_os = "linux")]
fn clamp_position(position: f64, duration: f64) -> f64 {
    if !position.is_finite() {
        return 0.0;
    }
    position.clamp(0.0, duration.max(0.0))
}

#[cfg(target_os = "linux")]
fn to_micros(seconds: f64) -> i64 {
    if !seconds.is_finite() {
        return 0;
    }
    (seconds.max(0.0) * 1_000_000.0).round() as i64
}

#[cfg(target_os = "linux")]
fn owned(value: Value<'static>) -> OwnedValue {
    OwnedValue::try_from(value).expect("MPRIS metadata value must be owned")
}

/// State pushed from the frontend whenever playback changes.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct MediaUpdate {
    pub has_track: bool,
    #[serde(default)]
    pub track_key: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub artwork: String,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub position: f64,
    pub playing: bool,
    #[serde(default)]
    pub shuffle: bool,
    /// `"off"`, `"all"` or `"one"`.
    #[serde(default)]
    pub repeat: String,
    #[serde(default)]
    pub volume: f64,
}

/// Actions sent from MPRIS back to the webview.
#[cfg(target_os = "linux")]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MediaControlEvent {
    action: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<f64>,
}

#[cfg(target_os = "linux")]
#[derive(Debug)]
struct Snapshot {
    has_track: bool,
    track_key: String,
    track_seq: u64,
    track_id: String,
    title: String,
    artist: String,
    album: String,
    artwork: String,
    duration: f64,
    /// Playback position in seconds at `anchor` (or the paused position).
    position: f64,
    /// When playing, wall-clock instant corresponding to `position`.
    anchor: Option<Instant>,
    playing: bool,
    shuffle: bool,
    loop_status: String,
    volume: f64,
    can_go_next: bool,
    can_go_previous: bool,
    can_seek: bool,
}

#[cfg(target_os = "linux")]
impl Default for Snapshot {
    fn default() -> Self {
        Self {
            has_track: false,
            track_key: String::new(),
            track_seq: 0,
            track_id: String::new(),
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            artwork: String::new(),
            duration: 0.0,
            position: 0.0,
            anchor: None,
            playing: false,
            shuffle: false,
            loop_status: "None".into(),
            volume: 0.8,
            can_go_next: false,
            can_go_previous: false,
            can_seek: false,
        }
    }
}

#[cfg(target_os = "linux")]
impl Snapshot {
    fn position_now(&self) -> f64 {
        match self.anchor {
            Some(anchor) if self.playing => {
                let elapsed = anchor.elapsed().as_secs_f64();
                clamp_position(self.position + elapsed, self.duration)
            }
            _ => self.position,
        }
    }

    fn set_position(&mut self, position: f64) {
        self.position = clamp_position(position, self.duration);
        self.anchor = if self.playing {
            Some(Instant::now())
        } else {
            None
        };
    }

    fn set_playing(&mut self, playing: bool) {
        let now = self.position_now();
        self.position = now;
        self.playing = playing;
        self.anchor = if playing { Some(Instant::now()) } else { None };
    }

    /// Applies the position from a frontend snapshot. Returns the seek target
    /// when the snapshot jumped away from the anchored playback position (for
    /// example repeat-one restarting the same track from 0).
    fn apply_position(&mut self, position: f64) -> Option<f64> {
        let expected = self.position_now();
        if (position - expected).abs() > 0.5 {
            let target = clamp_position(position, self.duration);
            self.set_position(target);
            Some(target)
        } else {
            None
        }
    }

    fn metadata(&self) -> HashMap<String, OwnedValue> {
        let mut map = HashMap::new();
        if !self.has_track {
            return map;
        }
        if let Ok(path) = OwnedObjectPath::try_from(self.track_id.clone()) {
            map.insert("mpris:trackid".into(), owned(Value::from(path)));
        }
        map.insert(
            "mpris:length".into(),
            OwnedValue::from(to_micros(self.duration)),
        );
        map.insert("xesam:title".into(), owned(Value::from(self.title.clone())));
        map.insert(
            "xesam:artist".into(),
            owned(Value::from(vec![self.artist.clone()])),
        );
        if !self.album.trim().is_empty() {
            map.insert("xesam:album".into(), owned(Value::from(self.album.clone())));
        }
        if !self.artwork.is_empty() {
            map.insert(
                "mpris:artUrl".into(),
                owned(Value::from(self.artwork.clone())),
            );
        }
        map
    }
}

#[cfg(target_os = "linux")]
fn cache_artwork(data_url: &str) -> Option<String> {
    let (metadata, encoded) = data_url.strip_prefix("data:")?.split_once(',')?;
    if !metadata.ends_with(";base64") {
        return None;
    }
    let extension = match metadata.split(';').next()?.to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => return None,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()?;
    if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
        return None;
    }
    let directory = crate::paths::cache_root()?.join("media-artwork");
    std::fs::create_dir_all(&directory).ok()?;
    let digest = blake3::hash(&bytes).to_hex();
    let digest = digest.to_string();
    let path = directory.join(format!("{}.{}", &digest[..24], extension));
    if !path.is_file() {
        let temp = directory.join(format!("{}.tmp-{}", &digest[..24], std::process::id()));
        std::fs::write(&temp, bytes).ok()?;
        std::fs::rename(&temp, &path).ok()?;
    }
    let path = path.to_string_lossy();
    let mut url = String::from("file://");
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"/-_.~:".contains(&byte) {
            url.push(byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(url, "%{byte:02X}");
        }
    }
    Some(url)
}

#[cfg(target_os = "linux")]
fn artwork_url(artwork: &str) -> String {
    if artwork.starts_with("https://") {
        artwork.to_string()
    } else {
        cache_artwork(artwork).unwrap_or_default()
    }
}

#[cfg(target_os = "linux")]
#[derive(Clone, Copy, PartialEq, Eq)]
enum Prop {
    PlaybackStatus,
    Metadata,
    CanPlay,
    CanPause,
    CanGoNext,
    CanGoPrevious,
    CanSeek,
    Shuffle,
    LoopStatus,
    Volume,
}

#[cfg(target_os = "linux")]
struct MediaPlayer2Root;

#[cfg(target_os = "linux")]
#[interface(name = "org.mpris.MediaPlayer2")]
impl MediaPlayer2Root {
    #[zbus(property)]
    fn can_quit(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn can_raise(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn has_track_list(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn identity(&self) -> String {
        "Hibiki".into()
    }

    #[zbus(property)]
    fn desktop_entry(&self) -> String {
        "hibiki".into()
    }

    #[zbus(property)]
    fn supported_uri_schemes(&self) -> Vec<String> {
        Vec::new()
    }

    #[zbus(property)]
    fn supported_mime_types(&self) -> Vec<String> {
        [
            "audio/mpeg",
            "audio/flac",
            "audio/wav",
            "audio/ogg",
            "audio/opus",
            "audio/mp4",
            "audio/aac",
            "audio/x-ms-wma",
            "audio/aiff",
            "audio/x-ape",
            "audio/x-wavpack",
            "audio/x-musepack",
        ]
        .into_iter()
        .map(String::from)
        .collect()
    }
}

#[cfg(target_os = "linux")]
struct MediaPlayer2Player {
    snapshot: Arc<Mutex<Snapshot>>,
    app: AppHandle,
}

#[cfg(target_os = "linux")]
impl MediaPlayer2Player {
    fn lock(&self) -> std::sync::MutexGuard<'_, Snapshot> {
        self.snapshot
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn notify(&self, action: &'static str, position: Option<f64>) {
        let _ = self
            .app
            .emit("media-control", MediaControlEvent { action, position });
    }
}

#[cfg(target_os = "linux")]
#[interface(name = "org.mpris.MediaPlayer2.Player")]
impl MediaPlayer2Player {
    fn next(&self) {
        self.notify("next", None);
    }

    fn previous(&self) {
        self.notify("previous", None);
    }

    fn pause(&self) {
        self.notify("pause", None);
    }

    fn play_pause(&self) {
        self.notify("playpause", None);
    }

    fn play(&self) {
        self.notify("play", None);
    }

    fn stop(&self) {
        self.notify("stop", None);
    }

    /// MPRIS `Seek(Offset)` uses a relative offset in microseconds.
    async fn seek(&self, offset: i64, #[zbus(signal_emitter)] emitter: SignalEmitter<'_>) {
        let target = {
            let mut snap = self.lock();
            if !snap.has_track || snap.duration <= 0.0 {
                return;
            }
            let current = snap.position_now();
            let target = clamp_position(current + offset as f64 / 1_000_000.0, snap.duration);
            snap.set_position(target);
            target
        };
        self.notify("seek", Some(target));
        let _ = emitter.seeked(to_micros(target)).await;
    }

    /// MPRIS `SetPosition(TrackId, Position)` — absolute position in microseconds.
    /// Ignored when `track_id` is not the current track (as required by MPRIS).
    async fn set_position(
        &self,
        track_id: OwnedObjectPath,
        position: i64,
        #[zbus(signal_emitter)] emitter: SignalEmitter<'_>,
    ) {
        let target = {
            let mut snap = self.lock();
            if !snap.has_track || snap.duration <= 0.0 {
                return;
            }
            if track_id.as_str() != snap.track_id {
                return;
            }
            let target = clamp_position(position as f64 / 1_000_000.0, snap.duration);
            snap.set_position(target);
            target
        };
        self.notify("seek", Some(target));
        let _ = emitter.seeked(to_micros(target)).await;
    }

    #[zbus(property)]
    fn playback_status(&self) -> String {
        let snap = self.lock();
        if !snap.has_track {
            "Stopped".into()
        } else if snap.playing {
            "Playing".into()
        } else {
            "Paused".into()
        }
    }

    #[zbus(property)]
    fn loop_status(&self) -> String {
        self.lock().loop_status.clone()
    }

    #[zbus(property)]
    fn rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn metadata(&self) -> HashMap<String, OwnedValue> {
        self.lock().metadata()
    }

    #[zbus(property)]
    fn volume(&self) -> f64 {
        self.lock().volume
    }

    #[zbus(property)]
    fn position(&self) -> i64 {
        to_micros(self.lock().position_now())
    }

    #[zbus(property)]
    fn minimum_rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn maximum_rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn can_go_next(&self) -> bool {
        self.lock().can_go_next
    }

    #[zbus(property)]
    fn can_go_previous(&self) -> bool {
        self.lock().can_go_previous
    }

    #[zbus(property)]
    fn can_play(&self) -> bool {
        self.lock().has_track
    }

    #[zbus(property)]
    fn can_pause(&self) -> bool {
        self.lock().has_track
    }

    #[zbus(property)]
    fn can_seek(&self) -> bool {
        self.lock().can_seek
    }

    #[zbus(property)]
    fn can_control(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn shuffle(&self) -> bool {
        self.lock().shuffle
    }

    #[zbus(signal)]
    async fn seeked(emitter: &SignalEmitter<'_>, position: i64) -> zbus::Result<()>;
}

#[cfg(target_os = "linux")]
struct Service {
    snapshot: Arc<Mutex<Snapshot>>,
    connection: Connection,
}

#[cfg(target_os = "linux")]
impl Service {
    fn start(app: AppHandle) -> zbus::Result<Self> {
        let snapshot = Arc::new(Mutex::new(Snapshot::default()));
        let root = MediaPlayer2Root;
        let player = MediaPlayer2Player {
            snapshot: Arc::clone(&snapshot),
            app,
        };
        let connection = Builder::session()?
            .name(BUS_NAME)?
            .serve_at(OBJECT_PATH, root)?
            .serve_at(OBJECT_PATH, player)?
            .build()?;
        Ok(Self {
            snapshot,
            connection,
        })
    }

    fn emit_changed(&self, props: &[Prop]) -> zbus::Result<()> {
        if props.is_empty() {
            return Ok(());
        }
        let iface_ref = self
            .connection
            .object_server()
            .interface::<_, MediaPlayer2Player>(OBJECT_PATH)?;
        let iface = iface_ref.get();
        let emitter = iface_ref.signal_emitter();
        zbus::block_on(async {
            for prop in props {
                match prop {
                    Prop::PlaybackStatus => iface.playback_status_changed(emitter).await?,
                    Prop::Metadata => iface.metadata_changed(emitter).await?,
                    Prop::CanPlay => iface.can_play_changed(emitter).await?,
                    Prop::CanPause => iface.can_pause_changed(emitter).await?,
                    Prop::CanGoNext => iface.can_go_next_changed(emitter).await?,
                    Prop::CanGoPrevious => iface.can_go_previous_changed(emitter).await?,
                    Prop::CanSeek => iface.can_seek_changed(emitter).await?,
                    Prop::Shuffle => iface.shuffle_changed(emitter).await?,
                    Prop::LoopStatus => iface.loop_status_changed(emitter).await?,
                    Prop::Volume => iface.volume_changed(emitter).await?,
                }
            }
            Ok::<(), zbus::Error>(())
        })
    }

    fn apply(&self, update: MediaUpdate) -> zbus::Result<()> {
        let mut changes: Vec<Prop> = Vec::new();
        let mut seeked_to: Option<f64> = None;
        let artwork = artwork_url(&update.artwork);

        {
            let mut snap = self.lock_snapshot();
            let had_track = snap.has_track;

            if update.has_track {
                let is_new_track = !had_track || snap.track_key != update.track_key;
                if is_new_track {
                    snap.track_seq += 1;
                    snap.track_key.clone_from(&update.track_key);
                    snap.track_id = format!("{TRACK_ID_PREFIX}{}", snap.track_seq);
                    snap.title.clone_from(&update.title);
                    snap.artist.clone_from(&update.artist);
                    snap.album.clone_from(&update.album);
                    snap.artwork.clone_from(&artwork);
                    snap.duration = update.duration.max(0.0);
                    snap.position = 0.0;
                    snap.anchor = None;
                    snap.playing = false;
                    changes.push(Prop::Metadata);
                } else if snap.artwork != artwork {
                    snap.artwork.clone_from(&artwork);
                    changes.push(Prop::Metadata);
                }
                if update.duration > 0.0 && (snap.duration - update.duration).abs() > 0.05 {
                    // Duration can become more precise once the media metadata loads.
                    snap.duration = update.duration;
                    changes.push(Prop::Metadata);
                }
                snap.has_track = true;
                snap.can_go_next = true;
                snap.can_go_previous = true;
            } else {
                if had_track {
                    snap.has_track = false;
                    snap.track_key.clear();
                    snap.title.clear();
                    snap.artist.clear();
                    snap.album.clear();
                    snap.artwork.clear();
                    snap.duration = 0.0;
                    snap.position = 0.0;
                    snap.anchor = None;
                    snap.playing = false;
                    snap.track_id.clear();
                    changes.push(Prop::Metadata);
                }
                snap.can_go_next = false;
                snap.can_go_previous = false;
            }

            let target_playing = update.has_track && update.playing;
            if snap.playing != target_playing {
                snap.set_playing(target_playing);
                changes.push(Prop::PlaybackStatus);
            }

            // A position that jumps away from the anchored position is an
            // in-app seek (slider click, repeat resets, "previous", etc.).
            if update.has_track {
                if let Some(target) = snap.apply_position(update.position) {
                    seeked_to = Some(target);
                }
            }

            let can_seek = snap.has_track && snap.duration > 0.0;
            if snap.can_seek != can_seek {
                snap.can_seek = can_seek;
                changes.push(Prop::CanSeek);
            }

            if snap.shuffle != update.shuffle {
                snap.shuffle = update.shuffle;
                changes.push(Prop::Shuffle);
            }

            let loop_status = match update.repeat.as_str() {
                "one" => "Track",
                "all" => "Playlist",
                _ => "None",
            };
            if snap.loop_status != loop_status {
                snap.loop_status = loop_status.into();
                changes.push(Prop::LoopStatus);
            }

            let volume = if update.volume.is_finite() {
                update.volume.clamp(0.0, 1.0)
            } else {
                0.0
            };
            if (snap.volume - volume).abs() > 0.001 {
                snap.volume = volume;
                changes.push(Prop::Volume);
            }

            if had_track != snap.has_track {
                changes.push(Prop::CanPlay);
                changes.push(Prop::CanPause);
                changes.push(Prop::CanGoNext);
                changes.push(Prop::CanGoPrevious);
            }
        }

        self.emit_changed(&changes)?;

        if let Some(target) = seeked_to {
            let iface_ref = self
                .connection
                .object_server()
                .interface::<_, MediaPlayer2Player>(OBJECT_PATH)?;
            let emitter = iface_ref.signal_emitter();
            zbus::block_on(emitter.seeked(to_micros(target)))?;
        }

        Ok(())
    }

    fn lock_snapshot(&self) -> std::sync::MutexGuard<'_, Snapshot> {
        self.snapshot
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Managed Tauri state. Contains no service when the session bus / MPRIS is
/// unavailable (or on non-Linux platforms); the app keeps working in that case.
pub struct MediaControls {
    #[cfg(target_os = "linux")]
    service: Option<Service>,
}

impl MediaControls {
    #[cfg(target_os = "linux")]
    pub fn start(app: AppHandle) -> Self {
        match Service::start(app) {
            Ok(service) => Self {
                service: Some(service),
            },
            Err(error) => {
                crate::logging::warn(
                    "media-controls",
                    format!("MPRIS media controls unavailable: {error}"),
                );
                Self { service: None }
            }
        }
    }

    #[cfg(not(target_os = "linux"))]
    pub fn start(_app: AppHandle) -> Self {
        Self {}
    }

    #[cfg(target_os = "linux")]
    pub fn update(&self, update: MediaUpdate) {
        if let Some(service) = &self.service {
            if let Err(error) = service.apply(update) {
                crate::logging::warn(
                    "media-controls",
                    format!("Failed to update MPRIS state: {error}"),
                );
            }
        }
    }

    #[cfg(not(target_os = "linux"))]
    pub fn update(&self, _update: MediaUpdate) {}
}

#[tauri::command]
pub fn update_media_controls(
    controls: tauri::State<'_, MediaControls>,
    presence: tauri::State<'_, crate::discord_presence::DiscordPresence>,
    update: MediaUpdate,
) {
    presence.update(update.clone());
    controls.update(update);
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn position_helpers_clamp_to_track() {
        assert_eq!(clamp_position(-4.0, 120.0), 0.0);
        assert_eq!(clamp_position(200.0, 120.0), 120.0);
        assert_eq!(clamp_position(f64::NAN, 120.0), 0.0);
        assert_eq!(to_micros(12.5), 12_500_000);
    }

    #[test]
    fn snapshot_anchors_position_while_playing() {
        let mut snapshot = Snapshot {
            has_track: true,
            duration: 100.0,
            ..Snapshot::default()
        };
        snapshot.set_playing(true);
        snapshot.position = 10.0;
        snapshot.anchor = Some(Instant::now());
        let now = snapshot.position_now();
        assert!((10.0..11.0).contains(&now), "unexpected position {now}");

        snapshot.set_position(140.0);
        assert_eq!(snapshot.position, 100.0);
        snapshot.set_playing(false);
        assert!(snapshot.anchor.is_none());
        assert_eq!(snapshot.position_now(), snapshot.position);
    }

    #[test]
    fn repeat_reset_from_anchored_end_seeks_back_to_zero() {
        let mut snapshot = Snapshot {
            has_track: true,
            duration: 180.0,
            position: 179.8,
            anchor: Some(Instant::now()),
            playing: true,
            ..Snapshot::default()
        };
        let target = snapshot.apply_position(0.0);
        assert_eq!(target, Some(0.0));
        assert_eq!(snapshot.position, 0.0);
        assert!(snapshot.anchor.is_some());
        assert!(snapshot.position_now() < 1.0);
    }

    #[test]
    fn position_updates_ignore_anchor_drift_within_threshold() {
        let mut snapshot = Snapshot {
            has_track: true,
            duration: 100.0,
            position: 20.0,
            anchor: Some(Instant::now()),
            playing: true,
            ..Snapshot::default()
        };
        assert_eq!(snapshot.apply_position(20.2), None);
        assert_eq!(snapshot.position, 20.0);
    }

    #[test]
    fn position_updates_while_paused_are_seeks() {
        let mut snapshot = Snapshot {
            has_track: true,
            duration: 100.0,
            position: 40.0,
            ..Snapshot::default()
        };
        assert_eq!(snapshot.apply_position(75.0), Some(75.0));
        assert_eq!(snapshot.position, 75.0);
        assert!(snapshot.anchor.is_none());
        assert_eq!(snapshot.apply_position(500.0), Some(100.0));
    }

    #[test]
    fn metadata_is_empty_without_track_and_complete_with_one() {
        let mut snapshot = Snapshot::default();
        assert!(snapshot.metadata().is_empty());

        snapshot.has_track = true;
        snapshot.track_id = format!("{TRACK_ID_PREFIX}1");
        snapshot.title = "Song".into();
        snapshot.artist = "Artist".into();
        snapshot.album = "Album".into();
        snapshot.duration = 200.0;
        let metadata = snapshot.metadata();
        assert_eq!(
            metadata
                .get("xesam:title")
                .and_then(|value| String::try_from(value.clone()).ok()),
            Some("Song".to_string())
        );
        assert_eq!(
            metadata
                .get("mpris:length")
                .and_then(|value| i64::try_from(value.clone()).ok()),
            Some(200_000_000)
        );
        assert_eq!(
            metadata
                .get("mpris:trackid")
                .and_then(|value| OwnedObjectPath::try_from(value.clone()).ok())
                .map(|path| path.to_string()),
            Some("/org/mpris/MediaPlayer2/hibiki/track/1".to_string())
        );
    }
}

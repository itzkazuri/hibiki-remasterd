//! Discord Rich Presence over Discord's local IPC socket.
//!
//! The Discord application/client ID is injected at build time through
//! `HIBIKI_DISCORD_CLIENT_ID` (see `build.rs` and the GitHub build workflows),
//! with a public default ID when the variable is unset. Rich Presence over IPC
//! does not require a client secret.

use std::collections::HashSet;
use std::env;
use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::process;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{Map, Value, json};
use tauri::State;

use crate::discord_artwork::{self, ArtworkCache, ArtworkLookup, UploadImage};
use crate::logging;
use crate::media_controls::MediaUpdate;

const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;
const OP_CLOSE: u32 = 2;
const OP_PING: u32 = 3;
const OP_PONG: u32 = 4;
const MAX_FRAME_BYTES: usize = 1024 * 1024;
const HANDSHAKE_FRAME_LIMIT: usize = 16;
const RETRY_INTERVAL: Duration = Duration::from_secs(5);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);
const IPC_TIMEOUT: Duration = Duration::from_millis(1500);
const MAX_ACTIVITY_TEXT_CHARS: usize = 128;
const LOG_TARGET: &str = "discord-presence";
pub const SETTING_KEY: &str = "discord_presence";

fn configured_client_id() -> Option<String> {
    let runtime = env::var("HIBIKI_DISCORD_CLIENT_ID").ok();
    let compiled = env!("HIBIKI_DISCORD_CLIENT_ID");
    let candidate = runtime
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| compiled.trim());
    (!candidate.is_empty()).then(|| candidate.to_string())
}

enum IpcStream {
    #[cfg(unix)]
    Unix(std::os::unix::net::UnixStream),
    #[cfg(windows)]
    Pipe(std::fs::File),
    #[cfg(not(any(unix, windows)))]
    Unsupported,
}

impl Read for IpcStream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            #[cfg(unix)]
            Self::Unix(stream) => stream.read(buf),
            #[cfg(windows)]
            Self::Pipe(file) => file.read(buf),
            #[cfg(not(any(unix, windows)))]
            Self::Unsupported => Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "Discord IPC transport is unsupported on this platform",
            )),
        }
    }
}

impl Write for IpcStream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            #[cfg(unix)]
            Self::Unix(stream) => stream.write(buf),
            #[cfg(windows)]
            Self::Pipe(file) => file.write(buf),
            #[cfg(not(any(unix, windows)))]
            Self::Unsupported => Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "Discord IPC transport is unsupported on this platform",
            )),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            #[cfg(unix)]
            Self::Unix(stream) => stream.flush(),
            #[cfg(windows)]
            Self::Pipe(file) => file.flush(),
            #[cfg(not(any(unix, windows)))]
            Self::Unsupported => Ok(()),
        }
    }
}

#[cfg(unix)]
fn connect_ipc() -> io::Result<IpcStream> {
    use std::collections::HashSet;
    use std::os::unix::net::UnixStream;

    let mut bases: Vec<PathBuf> = Vec::new();
    if let Some(dir) = env::var_os("XDG_RUNTIME_DIR") {
        let dir = PathBuf::from(dir);
        bases.push(dir.join("app/com.discordapp.Discord"));
        bases.push(dir.join("app/com.discordapp.DiscordCanary"));
        bases.push(dir.join("app/com.discordapp.DiscordPTB"));
        bases.push(dir.join("app/dev.vencord.Vesktop"));
        bases.push(dir.join("snap.discord"));
        bases.push(dir);
    }
    for key in ["TMPDIR", "TMP", "TEMP"] {
        if let Some(dir) = env::var_os(key) {
            let dir = PathBuf::from(dir);
            if !dir.as_os_str().is_empty() {
                bases.push(dir);
            }
        }
    }
    bases.push(PathBuf::from("/tmp"));

    let mut seen = HashSet::new();
    let mut last_error: Option<io::Error> = None;
    for base in bases {
        if !seen.insert(base.clone()) {
            continue;
        }
        for index in 0..10 {
            let path = base.join(format!("discord-ipc-{index}"));
            match UnixStream::connect(&path) {
                Ok(stream) => {
                    stream.set_read_timeout(Some(IPC_TIMEOUT))?;
                    stream.set_write_timeout(Some(IPC_TIMEOUT))?;
                    return Ok(IpcStream::Unix(stream));
                }
                Err(error) => last_error = Some(error),
            }
        }
    }
    Err(last_error.unwrap_or_else(|| {
        io::Error::new(io::ErrorKind::NotFound, "Discord IPC socket was not found")
    }))
}

#[cfg(windows)]
fn connect_ipc() -> io::Result<IpcStream> {
    use std::fs::OpenOptions;

    let mut last_error: Option<io::Error> = None;
    for index in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{index}");
        match OpenOptions::new().read(true).write(true).open(&path) {
            Ok(file) => return Ok(IpcStream::Pipe(file)),
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| {
        io::Error::new(io::ErrorKind::NotFound, "Discord IPC pipe was not found")
    }))
}

#[cfg(not(any(unix, windows)))]
fn connect_ipc() -> io::Result<IpcStream> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "Discord IPC transport is unsupported on this platform",
    ))
}

fn write_frame_bytes<W: Write>(stream: &mut W, opcode: u32, payload: &[u8]) -> io::Result<()> {
    if payload.len() > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Discord IPC frame is too large",
        ));
    }
    let mut header = [0u8; 8];
    header[..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..].copy_from_slice(&(payload.len() as u32).to_le_bytes());
    stream.write_all(&header)?;
    stream.write_all(payload)?;
    stream.flush()
}

fn write_json_frame<W: Write>(stream: &mut W, opcode: u32, payload: &Value) -> io::Result<()> {
    let bytes = serde_json::to_vec(payload).map_err(io::Error::other)?;
    write_frame_bytes(stream, opcode, &bytes)
}

fn read_frame<R: Read>(stream: &mut R) -> io::Result<(u32, Vec<u8>)> {
    let mut header = [0u8; 8];
    stream.read_exact(&mut header)?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if length > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Discord IPC frame is too large",
        ));
    }
    let mut payload = vec![0u8; length];
    stream.read_exact(&mut payload)?;
    Ok((opcode, payload))
}

fn parse_json(payload: &[u8]) -> io::Result<Value> {
    serde_json::from_slice(payload).map_err(|error| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Invalid Discord IPC JSON: {error}"),
        )
    })
}

fn read_next_frame(stream: &mut IpcStream) -> io::Result<(u32, Vec<u8>)> {
    loop {
        let (opcode, payload) = read_frame(stream)?;
        match opcode {
            OP_PING => {
                write_frame_bytes(stream, OP_PONG, &payload)?;
            }
            OP_PONG => {}
            OP_CLOSE => {
                return Err(io::Error::new(
                    io::ErrorKind::ConnectionAborted,
                    "Discord closed the IPC connection",
                ));
            }
            _ => return Ok((opcode, payload)),
        }
    }
}

struct Connection {
    stream: IpcStream,
    nonce: u64,
}

impl Connection {
    fn connect(client_id: &str) -> io::Result<Self> {
        let mut stream = connect_ipc()?;
        write_json_frame(
            &mut stream,
            OP_HANDSHAKE,
            &json!({ "v": 1, "client_id": client_id }),
        )?;
        for _ in 0..HANDSHAKE_FRAME_LIMIT {
            let (opcode, payload) = read_next_frame(&mut stream)?;
            if opcode != OP_FRAME {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Unexpected Discord IPC handshake frame",
                ));
            }
            let frame = parse_json(&payload)?;
            if frame.get("evt").and_then(Value::as_str) == Some("READY") {
                return Ok(Self { stream, nonce: 0 });
            }
            if frame.get("evt").and_then(Value::as_str) == Some("ERROR") {
                let message = frame
                    .pointer("/data/message")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown error");
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    format!("Discord IPC handshake rejected: {message}"),
                ));
            }
        }
        Err(io::Error::new(
            io::ErrorKind::TimedOut,
            "Discord IPC handshake did not become ready",
        ))
    }

    fn set_activity(&mut self, activity: Option<Value>) -> io::Result<()> {
        self.nonce = self.nonce.wrapping_add(1);
        let nonce = format!("hibiki-{}-{}", process::id(), self.nonce);
        let payload = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": process::id(),
                "activity": activity,
            },
            "nonce": nonce,
        });
        write_json_frame(&mut self.stream, OP_FRAME, &payload)?;
        for _ in 0..HANDSHAKE_FRAME_LIMIT {
            let (opcode, bytes) = read_next_frame(&mut self.stream)?;
            if opcode != OP_FRAME {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Unexpected Discord IPC response frame",
                ));
            }
            let frame = parse_json(&bytes)?;
            if frame.get("evt").and_then(Value::as_str) == Some("ERROR") {
                let message = frame
                    .pointer("/data/message")
                    .and_then(Value::as_str)
                    .unwrap_or("request failed");
                return Err(io::Error::other(format!(
                    "Discord rejected the activity update: {message}"
                )));
            }
            if frame.get("nonce").and_then(Value::as_str) == Some(nonce.as_str()) {
                return Ok(());
            }
        }
        Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Discord did not acknowledge the activity update",
        ))
    }
}

fn clip_activity_text(value: &str, max_chars: usize) -> Option<String> {
    let normalized = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return None;
    }
    let mut clipped: String = normalized.chars().take(max_chars).collect();
    // Discord RPC expects details/state to be at least two characters long.
    if clipped.chars().count() == 1 {
        clipped.push(' ');
    }
    Some(clipped)
}

fn metadata_state(artist: &str, album: &str) -> String {
    let artist = artist.trim();
    let album = album.trim();
    match (artist.is_empty(), album.is_empty()) {
        (false, false) => format!("{artist} • {album}"),
        (false, true) => artist.to_string(),
        (true, false) => album.to_string(),
        (true, true) => String::new(),
    }
}

fn external_artwork(artwork: &str) -> Option<&str> {
    let url = artwork.trim();
    (url.starts_with("https://") && url.len() <= 2048 && !url.chars().any(char::is_whitespace))
        .then_some(url)
}

fn playback_timestamps(update: &MediaUpdate, now_secs: u64) -> Option<Value> {
    if !update.playing {
        return None;
    }
    let duration = if update.duration.is_finite() && update.duration > 0.0 {
        update.duration
    } else {
        0.0
    };
    let raw_position = if update.position.is_finite() {
        update.position.max(0.0)
    } else {
        0.0
    };
    let position = if duration > 0.0 {
        raw_position.min(duration)
    } else {
        raw_position
    };
    let start = now_secs.saturating_sub(position.floor() as u64);
    let mut timestamps = Map::new();
    timestamps.insert("start".into(), json!(start));
    if duration > 0.0 {
        timestamps.insert(
            "end".into(),
            json!(start.saturating_add(duration.ceil() as u64)),
        );
    }
    Some(Value::Object(timestamps))
}

fn build_activity(update: &MediaUpdate, now_secs: u64, artwork_image: Option<&str>) -> Value {
    let mut activity = Map::new();
    // Activity type 2 displays "Listening to Hibiki" in Discord profiles.
    activity.insert("type".into(), json!(2));

    let details = clip_activity_text(&update.title, MAX_ACTIVITY_TEXT_CHARS);
    if let Some(details) = &details {
        activity.insert("details".into(), Value::String(details.clone()));
    }

    let state_text = metadata_state(&update.artist, &update.album);
    if let Some(state) = clip_activity_text(&state_text, MAX_ACTIVITY_TEXT_CHARS) {
        activity.insert("state".into(), Value::String(state));
    }

    if let Some(timestamps) = playback_timestamps(update, now_secs) {
        activity.insert("timestamps".into(), timestamps);
    }

    if let Some(image) = artwork_image {
        let mut assets = Map::new();
        assets.insert("large_image".into(), Value::String(image.to_string()));
        if let Some(large_text) = details {
            assets.insert("large_text".into(), Value::String(large_text));
        }
        activity.insert("assets".into(), Value::Object(assets));
    }

    activity.insert("instance".into(), Value::Bool(false));
    Value::Object(activity)
}

fn activity_image(update: &MediaUpdate, cache: &Arc<Mutex<ArtworkCache>>) -> Option<String> {
    if let Some(url) = external_artwork(&update.artwork) {
        return Some(url.to_string());
    }
    let image = discord_artwork::decode_data_artwork(&update.artwork)?;
    let now = discord_artwork::unix_seconds();
    let mut cache = cache
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    match cache.lookup(&image.key, now) {
        ArtworkLookup::Ready(url) => Some(url),
        ArtworkLookup::Cooldown | ArtworkLookup::Missing => None,
    }
}

enum Command {
    Update(MediaUpdate),
    SetEnabled(bool),
    ArtworkUploadFinished { key: String, ready: bool },
    Shutdown,
}

struct Worker {
    client_id: Option<String>,
    enabled: bool,
    last_update: Option<MediaUpdate>,
    activity: Option<Value>,
    connection: Option<Connection>,
    last_connect_attempt: Option<Instant>,
    last_heartbeat: Instant,
    warned_unavailable: bool,
    artwork_cache: Arc<Mutex<ArtworkCache>>,
    artwork_upload_tx: Option<Sender<UploadImage>>,
    queued_artworks: HashSet<String>,
}

impl Worker {
    fn new(
        client_id: Option<String>,
        enabled: bool,
        artwork_cache: Arc<Mutex<ArtworkCache>>,
        artwork_upload_tx: Option<Sender<UploadImage>>,
    ) -> Self {
        Self {
            client_id,
            enabled,
            last_update: None,
            activity: None,
            connection: None,
            last_connect_attempt: None,
            last_heartbeat: Instant::now(),
            warned_unavailable: false,
            artwork_cache,
            artwork_upload_tx,
            queued_artworks: HashSet::new(),
        }
    }

    fn handle_update(&mut self, update: MediaUpdate) {
        let has_track = update.has_track;
        self.last_update = Some(update);
        if !self.enabled {
            return;
        }
        if !has_track {
            let had_activity = self.activity.take().is_some();
            self.close_connection(had_activity);
            return;
        }
        self.refresh_activity();
    }

    fn refresh_activity(&mut self) {
        let Some(update) = self.last_update.clone().filter(|update| update.has_track) else {
            return;
        };
        let image = activity_image(&update, &self.artwork_cache);
        self.queue_artwork_upload(&update);
        self.activity = Some(build_activity(
            &update,
            discord_artwork::unix_seconds(),
            image.as_deref(),
        ));
        self.send_activity();
    }

    fn queue_artwork_upload(&mut self, update: &MediaUpdate) {
        if external_artwork(&update.artwork).is_some() {
            return;
        }
        let Some(image) = discord_artwork::decode_data_artwork(&update.artwork) else {
            return;
        };
        let now = discord_artwork::unix_seconds();
        let lookup = {
            let mut cache = self
                .artwork_cache
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            cache.lookup(&image.key, now)
        };
        if !matches!(lookup, ArtworkLookup::Missing) {
            return;
        }
        let key = image.key.clone();
        if !self.queued_artworks.insert(key.clone()) {
            return;
        }
        let sent = self
            .artwork_upload_tx
            .as_ref()
            .is_some_and(|sender| sender.send(image).is_ok());
        if !sent {
            self.queued_artworks.remove(&key);
        }
    }

    fn handle_artwork_upload_finished(&mut self, key: String, ready: bool) {
        self.queued_artworks.remove(&key);
        if !ready || !self.enabled {
            return;
        }
        let current_matches = self.last_update.as_ref().is_some_and(|update| {
            update.has_track
                && discord_artwork::decode_data_artwork(&update.artwork)
                    .is_some_and(|image| image.key == key)
        });
        if current_matches {
            self.refresh_activity();
        }
    }

    fn handle_enabled(&mut self, enabled: bool) {
        if self.enabled != enabled {
            self.enabled = enabled;
            logging::info(
                LOG_TARGET,
                if enabled {
                    "Discord Rich Presence enabled."
                } else {
                    "Discord Rich Presence disabled."
                },
            );
        }
        if !enabled {
            let had_activity = self.activity.take().is_some();
            self.close_connection(had_activity);
            return;
        }
        if self
            .last_update
            .as_ref()
            .is_some_and(|update| update.has_track)
        {
            self.refresh_activity();
        }
    }

    fn close_connection(&mut self, clear: bool) {
        if let Some(mut connection) = self.connection.take()
            && clear
            && let Err(error) = connection.set_activity(None)
        {
            logging::debug(
                LOG_TARGET,
                format!("Failed to clear Discord Rich Presence: {error}"),
            );
        }
    }

    fn send_activity(&mut self) {
        let Some(activity) = self.activity.clone() else {
            return;
        };
        let Some(connection) = self.connection.as_mut() else {
            self.try_connect_and_send();
            return;
        };
        match connection.set_activity(Some(activity)) {
            Ok(()) => {
                self.last_heartbeat = Instant::now();
                self.warned_unavailable = false;
                self.last_connect_attempt = None;
            }
            Err(error) => {
                logging::debug(
                    LOG_TARGET,
                    format!("Failed to update Discord Rich Presence: {error}"),
                );
                self.connection = None;
                self.last_connect_attempt = Some(Instant::now());
            }
        }
    }

    fn try_connect_and_send(&mut self) {
        if self
            .last_connect_attempt
            .is_some_and(|attempt| attempt.elapsed() < RETRY_INTERVAL)
        {
            return;
        }
        let Some(client_id) = self.client_id.clone() else {
            return;
        };
        let Some(activity) = self.activity.clone() else {
            return;
        };
        self.last_connect_attempt = Some(Instant::now());
        match Connection::connect(&client_id) {
            Ok(mut connection) => match connection.set_activity(Some(activity)) {
                Ok(()) => {
                    self.connection = Some(connection);
                    self.last_heartbeat = Instant::now();
                    self.last_connect_attempt = None;
                    self.warned_unavailable = false;
                    logging::info(LOG_TARGET, "Connected to Discord IPC.");
                }
                Err(error) => {
                    self.log_connect_failure(format!(
                        "Discord rejected the Rich Presence activity: {error}"
                    ));
                }
            },
            Err(error) => {
                self.log_connect_failure(format!("Discord IPC unavailable: {error}"));
            }
        }
    }

    fn should_warn_connect_failure(&mut self) -> bool {
        if self.warned_unavailable {
            return false;
        }
        self.warned_unavailable = true;
        true
    }

    fn log_connect_failure(&mut self, message: String) {
        // Discord may simply not be running. Warn once on the transition to
        // unavailable, then stay quiet until a connection succeeds and resets
        // this state instead of writing a log line on every retry.
        if self.should_warn_connect_failure() {
            logging::warn(LOG_TARGET, message);
        }
    }

    fn maintain(&mut self) {
        if !self.enabled || self.activity.is_none() {
            return;
        }
        if self.connection.is_none() {
            self.try_connect_and_send();
            return;
        }
        if self.last_heartbeat.elapsed() < HEARTBEAT_INTERVAL {
            return;
        }
        let Some(activity) = self.activity.clone() else {
            return;
        };
        let Some(connection) = self.connection.as_mut() else {
            return;
        };
        match connection.set_activity(Some(activity)) {
            Ok(()) => self.last_heartbeat = Instant::now(),
            Err(error) => {
                logging::debug(
                    LOG_TARGET,
                    format!("Discord Rich Presence heartbeat failed: {error}"),
                );
                self.connection = None;
                self.last_connect_attempt = Some(Instant::now());
            }
        }
    }

    fn shutdown(&mut self) {
        let had_activity = self.activity.take().is_some();
        self.close_connection(had_activity);
    }
}

fn worker_loop(
    rx: Receiver<Command>,
    tx: Sender<Command>,
    client_id: Option<String>,
    enabled: bool,
) {
    let artwork_cache = Arc::new(Mutex::new(ArtworkCache::default()));
    let result_tx = tx.clone();
    let artwork_upload_tx =
        discord_artwork::spawn_uploader(artwork_cache.clone(), move |key, ready| {
            let _ = result_tx.send(Command::ArtworkUploadFinished { key, ready });
        });
    let mut worker = Worker::new(client_id, enabled, artwork_cache, artwork_upload_tx);
    if worker.client_id.is_none() {
        logging::info(
            LOG_TARGET,
            "Discord Rich Presence is not configured (HIBIKI_DISCORD_CLIENT_ID is empty).",
        );
    }
    loop {
        match rx.recv_timeout(RETRY_INTERVAL) {
            Ok(Command::Update(update)) => worker.handle_update(update),
            Ok(Command::SetEnabled(enabled)) => worker.handle_enabled(enabled),
            Ok(Command::ArtworkUploadFinished { key, ready }) => {
                worker.handle_artwork_upload_finished(key, ready)
            }
            Ok(Command::Shutdown) => {
                worker.shutdown();
                break;
            }
            Err(RecvTimeoutError::Timeout) => worker.maintain(),
            Err(RecvTimeoutError::Disconnected) => {
                worker.shutdown();
                break;
            }
        }
    }
}

pub struct DiscordPresence {
    sender: Option<Sender<Command>>,
    configured: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordPresenceInfo {
    pub configured: bool,
}

impl DiscordPresence {
    pub fn start(enabled: bool) -> Self {
        let client_id = configured_client_id();
        let configured = client_id.is_some();
        let (sender, receiver) = mpsc::channel();
        let worker_sender = sender.clone();
        if let Err(error) = thread::Builder::new()
            .name("hibiki-discord-presence".into())
            .spawn(move || worker_loop(receiver, worker_sender, client_id, enabled))
        {
            logging::warn(
                LOG_TARGET,
                format!("Failed to start Discord Rich Presence worker: {error}"),
            );
            return Self {
                sender: None,
                configured,
            };
        }
        Self {
            sender: Some(sender),
            configured,
        }
    }

    pub fn update(&self, update: MediaUpdate) {
        if let Some(sender) = &self.sender {
            let _ = sender.send(Command::Update(update));
        }
    }

    pub fn set_enabled(&self, enabled: bool) {
        if let Some(sender) = &self.sender {
            let _ = sender.send(Command::SetEnabled(enabled));
        }
    }

    pub fn shutdown(&self) {
        if let Some(sender) = &self.sender {
            let _ = sender.send(Command::Shutdown);
        }
    }

    pub fn configured(&self) -> bool {
        self.configured
    }
}

#[tauri::command]
pub fn set_discord_presence_enabled(
    presence: State<'_, DiscordPresence>,
    storage: State<'_, crate::storage::Storage>,
    enabled: bool,
) -> crate::error::AppResult<()> {
    storage.set_setting(SETTING_KEY, if enabled { "true" } else { "false" })?;
    presence.set_enabled(enabled);
    Ok(())
}

#[tauri::command]
pub fn discord_presence_info(presence: State<'_, DiscordPresence>) -> DiscordPresenceInfo {
    DiscordPresenceInfo {
        configured: presence.configured(),
    }
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use base64::Engine as _;

    use super::*;

    fn sample_update() -> MediaUpdate {
        MediaUpdate {
            has_track: true,
            track_key: "track-1".into(),
            title: "Song".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            artwork: "https://example.com/cover.jpg".into(),
            duration: 180.0,
            position: 30.0,
            playing: true,
            shuffle: false,
            repeat: "off".into(),
            volume: 0.8,
        }
    }

    #[test]
    fn frames_round_trip() {
        let payload = json!({ "cmd": "TEST", "value": 1 });
        let mut buffer = Vec::new();
        write_json_frame(&mut buffer, OP_FRAME, &payload).unwrap();
        let mut cursor = Cursor::new(buffer);
        let (opcode, raw) = read_frame(&mut cursor).unwrap();
        assert_eq!(opcode, OP_FRAME);
        assert_eq!(parse_json(&raw).unwrap(), payload);
    }

    #[test]
    fn activity_contains_listening_track_progress_and_artwork() {
        let update = sample_update();
        let image = external_artwork(&update.artwork);
        let activity = build_activity(&update, 1_000, image);
        assert_eq!(activity["type"], 2);
        assert_eq!(activity["details"], "Song");
        assert_eq!(activity["state"], "Artist • Album");
        assert_eq!(activity["timestamps"]["start"], 970);
        assert_eq!(activity["timestamps"]["end"], 1_150);
        assert_eq!(
            activity["assets"]["large_image"],
            "https://example.com/cover.jpg"
        );
        assert_eq!(activity["assets"]["large_text"], "Song");
    }

    #[test]
    fn paused_activity_omits_progress() {
        let mut update = sample_update();
        update.playing = false;
        let activity = build_activity(&update, 1_000, None);
        assert!(activity.get("timestamps").is_none());
        assert_eq!(activity["details"], "Song");
    }

    #[test]
    fn artwork_resolution_uses_https_and_cached_uploads_only() {
        assert!(external_artwork("https://example.com/cover.jpg").is_some());
        assert!(external_artwork("http://example.com/cover.jpg").is_none());
        assert!(external_artwork("data:image/png;base64,abc").is_none());
        assert!(external_artwork("https://example.com/cover .jpg").is_none());

        let bytes = b"\x89PNG\r\n\x1a\ncover";
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        let data_url = format!("data:image/png;base64,{encoded}");
        let image = discord_artwork::decode_data_artwork(&data_url).unwrap();
        let mut update = sample_update();
        update.artwork = data_url;
        let cache = Arc::new(Mutex::new(ArtworkCache::default()));

        // Until the local artwork is uploaded, omit assets so Discord uses the app image.
        assert!(activity_image(&update, &cache).is_none());
        let fallback = build_activity(&update, 1_000, activity_image(&update, &cache).as_deref());
        assert!(fallback.get("assets").is_none());

        cache.lock().unwrap().store_ready(
            &image.key,
            "https://atm.rip/uploaded.png".into(),
            discord_artwork::unix_seconds(),
        );
        let resolved = activity_image(&update, &cache);
        assert_eq!(resolved.as_deref(), Some("https://atm.rip/uploaded.png"));
        let with_art = build_activity(&update, 1_000, resolved.as_deref());
        assert_eq!(
            with_art["assets"]["large_image"],
            "https://atm.rip/uploaded.png"
        );
        assert_eq!(with_art["assets"]["large_text"], "Song");
    }

    #[test]
    fn activity_text_is_normalized_bounded_and_not_empty() {
        assert_eq!(
            clip_activity_text("  A \n B  ", 128).as_deref(),
            Some("A B")
        );
        assert_eq!(clip_activity_text("   ", 128), None);
        assert_eq!(clip_activity_text("a", 128).as_deref(), Some("a "));
        let long = "x".repeat(200);
        assert_eq!(
            clip_activity_text(&long, MAX_ACTIVITY_TEXT_CHARS)
                .unwrap()
                .chars()
                .count(),
            MAX_ACTIVITY_TEXT_CHARS
        );
    }

    #[test]
    fn unavailable_discord_logs_once_until_reconnected() {
        let mut worker = Worker::new(
            Some("client".into()),
            true,
            Arc::new(Mutex::new(ArtworkCache::default())),
            None,
        );
        assert!(worker.should_warn_connect_failure());
        assert!(!worker.should_warn_connect_failure());
        assert!(!worker.should_warn_connect_failure());

        // A successful connection clears the flag so a later outage warns again.
        worker.warned_unavailable = false;
        assert!(worker.should_warn_connect_failure());
        assert!(!worker.should_warn_connect_failure());
    }

    #[test]
    fn missing_metadata_uses_available_fields() {
        let mut update = sample_update();
        update.title = "  ".into();
        update.artist = "".into();
        update.album = "Album".into();
        let activity = build_activity(&update, 1_000, None);
        assert!(activity.get("details").is_none());
        assert_eq!(activity["state"], "Album");
    }
}

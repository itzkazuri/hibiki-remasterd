use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::State;

use crate::error::{AppError, AppResult};
use crate::library::Track;

const MAX_REMOTE_STREAMS: usize = 8;

/// Localhost-only HTTP server that streams scanned audio files to the webview
/// with HTTP Range support (needed for seeking).
///
/// Why not `asset://`? On Linux, WebKitGTK hands media URLs to GStreamer, which
/// needs an extra Tauri GStreamer plugin for the custom `asset://` scheme. A
/// plain `http://127.0.0.1` stream works with GStreamer, WebView2 and
/// WKWebView out of the box, in dev builds, packaged builds and every desktop
/// environment / window manager.
#[derive(Clone, Debug)]
pub struct RemoteSource {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub content_type: String,
}

#[derive(Clone, Debug)]
enum AudioSource {
    /// Local file. `keep_on_rescan` protects files opened directly from the OS
    /// (file association / argv) from being dropped when the library rescans.
    File {
        path: PathBuf,
        keep_on_rescan: bool,
    },
    Remote(RemoteSource),
}

#[derive(Clone)]
pub struct AudioServer {
    port: u16,
    token: String,
    tracks: Arc<Mutex<HashMap<String, AudioSource>>>,
    remote_order: Arc<Mutex<VecDeque<String>>>,
}

/// Resolved source passed to the native playback engine. Local files are read
/// directly (no localhost round-trip) while remote streams are fetched with
/// HTTP Range requests by the playback engine.
#[derive(Clone, Debug)]
pub(crate) enum PlaybackSource {
    Local {
        path: PathBuf,
        content_type: String,
    },
    Remote(RemoteSource),
}

pub(crate) fn remote_agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(30))
            .timeout_write(Duration::from_secs(15))
            .redirects(5)
            .build()
    })
}

impl AudioServer {
    pub fn start() -> AppResult<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let port = listener.local_addr()?.port();

        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let seed = format!("hibiki-stream:{nonce}:{}", std::process::id());
        let digest = blake3::hash(seed.as_bytes()).to_hex().to_string();
        let token = digest[..32].to_string();

        let tracks: Arc<Mutex<HashMap<String, AudioSource>>> = Arc::new(Mutex::new(HashMap::new()));
        let thread_tracks = Arc::clone(&tracks);
        let thread_token = token.clone();

        thread::Builder::new()
            .name("hibiki-audio-stream".into())
            .spawn(move || {
                for connection in listener.incoming() {
                    match connection {
                        Ok(stream) => {
                            let tracks = Arc::clone(&thread_tracks);
                            let token = thread_token.clone();
                            let _ = thread::Builder::new()
                                .name("hibiki-audio-conn".into())
                                .spawn(move || {
                                    let _ = handle_connection(stream, &tracks, &token);
                                });
                        }
                        Err(_) => thread::sleep(Duration::from_millis(50)),
                    }
                }
            })?;

        Ok(Self {
            port,
            token,
            tracks,
            remote_order: Arc::new(Mutex::new(VecDeque::new())),
        })
    }

    /// Replaces the library-file registry with the latest scan result, so only
    /// files that belong to the user's music library (or were opened directly)
    /// can be streamed. Recent remote entries remain available up to the
    /// bounded remote-stream limit.
    pub fn set_tracks(&self, tracks: &[Track]) {
        if let Ok(mut map) = self.tracks.lock() {
            map.retain(|_, source| match source {
                AudioSource::Remote(_) => true,
                AudioSource::File { keep_on_rescan, .. } => *keep_on_rescan,
            });
            for track in tracks {
                map.entry(track.id.clone())
                    .or_insert_with(|| AudioSource::File {
                        path: PathBuf::from(&track.path),
                        keep_on_rescan: false,
                    });
            }
        }
    }

    /// Registers local files opened through a file association or CLI argument.
    /// They stay available even if the library folders are rescanned later.
    pub fn add_local_tracks(&self, tracks: &[Track]) {
        if let Ok(mut map) = self.tracks.lock() {
            for track in tracks {
                map.insert(
                    track.id.clone(),
                    AudioSource::File {
                        path: PathBuf::from(&track.path),
                        keep_on_rescan: true,
                    },
                );
            }
        }
    }

    /// Registers a resolved remote audio URL under `track_id` so it can be
    /// proxied through the localhost server (same origin, Range support).
    pub fn register_remote(&self, track_id: String, source: RemoteSource) {
        let Ok(mut map) = self.tracks.lock() else {
            return;
        };
        map.insert(track_id.clone(), AudioSource::Remote(source));
        let mut order = self
            .remote_order
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        order.retain(|existing| existing != &track_id);
        order.push_back(track_id);
        while order.len() > MAX_REMOTE_STREAMS {
            if let Some(expired) = order.pop_front()
                && matches!(map.get(&expired), Some(AudioSource::Remote(_)))
            {
                map.remove(&expired);
            }
        }
    }

    pub fn url_for(&self, track_id: &str) -> AppResult<String> {
        let exists = self
            .tracks
            .lock()
            .map(|map| map.contains_key(track_id))
            .unwrap_or(false);
        if !exists {
            return Err(AppError::NotFound(
                "Track not found in the current library.".into(),
            ));
        }
        Ok(format!(
            "http://127.0.0.1:{}/audio/{}/{}",
            self.port, self.token, track_id
        ))
    }

    /// Resolves a registered track into a direct source for native playback.
    pub(crate) fn resolve(&self, track_id: &str) -> AppResult<PlaybackSource> {
        let source = self
            .tracks
            .lock()
            .map_err(|_| AppError::InvalidInput("Audio stream registry is corrupted.".into()))?
            .get(track_id)
            .cloned()
            .ok_or_else(|| {
                AppError::NotFound("Track not found in the current library.".into())
            })?;
        Ok(match source {
            AudioSource::File { path, .. } => PlaybackSource::Local {
                content_type: content_type_for(&path).to_string(),
                path,
            },
            AudioSource::Remote(remote) => PlaybackSource::Remote(remote),
        })
    }
}

#[tauri::command]
pub fn audio_url(server: State<'_, AudioServer>, track_id: String) -> AppResult<String> {
    server.url_for(&track_id)
}

fn content_type_for(path: &PathBuf) -> &'static str {
    let ext = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "mp3" | "mp2" | "mp1" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" | "spx" => "audio/ogg",
        "m4a" | "m4b" | "m4p" | "aac" => "audio/mp4",
        "wma" => "audio/x-ms-wma",
        "aiff" | "aif" => "audio/aiff",
        "ape" => "audio/x-ape",
        "wv" => "audio/x-wavpack",
        "mpc" => "audio/x-musepack",
        "dsf" | "dff" => "audio/x-dsf",
        "mid" | "midi" => "audio/midi",
        "webm" | "weba" => "audio/webm",
        "mka" => "audio/x-matroska",
        "ac3" => "audio/ac3",
        "amr" => "audio/amr",
        "caf" => "audio/x-caf",
        "au" | "snd" => "audio/basic",
        "3gp" | "3g2" => "audio/3gpp",
        _ => "application/octet-stream",
    }
}

#[derive(Debug, PartialEq, Eq)]
enum ByteRange {
    Full,
    Partial { start: u64, end: u64 },
    Unsatisfiable,
}

/// Parses a single `Range: bytes=…` spec. Malformed multi-range or unknown
/// specs fall back to the full file; out-of-bounds ranges are unsatisfiable.
fn parse_range(header: Option<&str>, len: u64) -> ByteRange {
    let Some(header) = header else {
        return ByteRange::Full;
    };
    let Some(spec) = header.trim().strip_prefix("bytes=") else {
        return ByteRange::Full;
    };
    let spec = spec.split(',').next().unwrap_or("").trim();
    let Some((start_part, end_part)) = spec.split_once('-') else {
        return ByteRange::Full;
    };
    if len == 0 {
        return ByteRange::Unsatisfiable;
    }

    if start_part.is_empty() {
        // Suffix range: last N bytes.
        let Ok(suffix) = end_part.trim().parse::<u64>() else {
            return ByteRange::Unsatisfiable;
        };
        if suffix == 0 {
            return ByteRange::Unsatisfiable;
        }
        let suffix = suffix.min(len);
        return ByteRange::Partial {
            start: len - suffix,
            end: len - 1,
        };
    }

    let Ok(start) = start_part.trim().parse::<u64>() else {
        return ByteRange::Unsatisfiable;
    };
    let end = if end_part.trim().is_empty() {
        len - 1
    } else {
        match end_part.trim().parse::<u64>() {
            Ok(end) => end.min(len - 1),
            Err(_) => return ByteRange::Unsatisfiable,
        }
    };
    if start >= len || start > end {
        return ByteRange::Unsatisfiable;
    }

    ByteRange::Partial { start, end }
}

/// Copies audio chunks with a larger buffer than `std::io::copy`'s default,
/// reducing syscall/CPU overhead while keeping memory per stream tiny.
fn copy_to_stream<R: Read, W: Write>(reader: &mut R, writer: &mut W) -> std::io::Result<u64> {
    const BUFFER_SIZE: usize = 64 * 1024;
    let mut buffer = [0u8; BUFFER_SIZE];
    let mut total = 0u64;
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        writer.write_all(&buffer[..read])?;
        total += read as u64;
    }
    Ok(total)
}

fn write_text_response(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

/// Proxies a resolved remote audio stream (YouTube Music / googlevideo)
/// through the localhost server, forwarding Range headers so seeking works.
fn handle_remote(
    stream: &mut TcpStream,
    method: &str,
    remote: &RemoteSource,
    range_header: Option<&str>,
) -> std::io::Result<()> {
    if !remote.url.starts_with("https://") {
        write_text_response(stream, "502 Bad Gateway", "Stream source unavailable");
        return Ok(());
    }

    let agent = remote_agent();
    let mut request = agent.get(&remote.url);
    for (name, value) in &remote.headers {
        if name.eq_ignore_ascii_case("host") || name.eq_ignore_ascii_case("content-length") {
            continue;
        }
        request = request.set(name, value);
    }
    if let Some(range) = range_header {
        request = request.set("Range", range);
    }

    // Fresh googlevideo URLs can briefly answer 403 while the edge caches the
    // token; the sidecar already warms them, so one or two short retries here
    // cover the remaining race.
    let mut attempts = 0u32;
    let mut request = Some(request);
    let response = loop {
        let Some(current) = request.take() else {
            break None;
        };
        match current.call() {
            Ok(response) => break Some(response),
            Err(ureq::Error::Status(code, _response)) if code == 403 && attempts < 2 => {
                attempts += 1;
                thread::sleep(Duration::from_millis(700 * u64::from(attempts)));
                let mut retry = agent.get(&remote.url);
                for (name, value) in &remote.headers {
                    if name.eq_ignore_ascii_case("host")
                        || name.eq_ignore_ascii_case("content-length")
                    {
                        continue;
                    }
                    retry = retry.set(name, value);
                }
                if let Some(range) = range_header {
                    retry = retry.set("Range", range);
                }
                request = Some(retry);
            }
            Err(ureq::Error::Status(_, response)) => break Some(response),
            Err(_) => break None,
        }
    };
    let Some(response) = response else {
        write_text_response(stream, "502 Bad Gateway", "Stream source unavailable");
        return Ok(());
    };

    let status = response.status();
    let status_text = response.status_text().to_string();
    let header_value = |name: &str| response.header(name).map(str::to_string);
    let content_type = header_value("content-type").unwrap_or_else(|| remote.content_type.clone());
    let content_length = header_value("content-length");
    let content_range = header_value("content-range");
    let accept_ranges = header_value("accept-ranges").unwrap_or_else(|| "bytes".to_string());

    let mut headers = format!(
        "HTTP/1.1 {status} {status_text}\r\nContent-Type: {content_type}\r\nAccept-Ranges: {accept_ranges}\r\n"
    );
    if let Some(length) = &content_length {
        headers.push_str(&format!("Content-Length: {length}\r\n"));
    }
    if let Some(range) = &content_range {
        headers.push_str(&format!("Content-Range: {range}\r\n"));
    }
    headers.push_str("Connection: close\r\nCache-Control: no-store\r\n\r\n");
    stream.write_all(headers.as_bytes())?;

    if method == "GET" && status != 416 {
        let mut reader = response.into_reader();
        let copy_result = copy_to_stream(&mut reader, stream);
        let _ = stream.flush();
        if let Err(error) = copy_result {
            if error.kind() != std::io::ErrorKind::BrokenPipe
                && error.kind() != std::io::ErrorKind::ConnectionReset
            {
                return Err(error);
            }
        }
    } else {
        stream.flush()?;
    }
    Ok(())
}

fn handle_connection(
    mut stream: TcpStream,
    tracks: &Arc<Mutex<HashMap<String, AudioSource>>>,
    expected_token: &str,
) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));

    let mut reader = BufReader::new(stream.try_clone()?);

    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }

    let mut range_header: Option<String> = None;
    for _ in 0..64 {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range_header = Some(value.trim().to_string());
            }
        }
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");

    if method != "GET" && method != "HEAD" {
        write_text_response(&mut stream, "405 Method Not Allowed", "Method not allowed");
        return Ok(());
    }

    // Expected path: /audio/<token>/<track-id>
    let segments: Vec<&str> = target.trim_start_matches('/').split('/').collect();
    let (token, track_id) = match segments.as_slice() {
        ["audio", token, track_id] => (*token, *track_id),
        _ => {
            write_text_response(&mut stream, "404 Not Found", "Not found");
            return Ok(());
        }
    };
    if token != expected_token {
        write_text_response(&mut stream, "404 Not Found", "Not found");
        return Ok(());
    }

    let source = {
        let map = tracks
            .lock()
            .map_err(|_| std::io::Error::other("track registry poisoned"))?;
        map.get(track_id).cloned()
    };
    let Some(source) = source else {
        write_text_response(&mut stream, "404 Not Found", "Not found");
        return Ok(());
    };

    let path = match source {
        AudioSource::File { path, .. } => path,
        AudioSource::Remote(remote) => {
            return handle_remote(&mut stream, method, &remote, range_header.as_deref());
        }
    };

    let mut file = match File::open(&path) {
        Ok(file) => file,
        Err(_) => {
            write_text_response(&mut stream, "404 Not Found", "File not found");
            return Ok(());
        }
    };
    let len = file.metadata()?.len();
    let content_type = content_type_for(&path);

    let (status, range, length, content_range) = match parse_range(range_header.as_deref(), len) {
        ByteRange::Full => ("200 OK", None, len, None),
        ByteRange::Partial { start, end } => (
            "206 Partial Content",
            Some((start, end)),
            end - start + 1,
            Some(format!("bytes {start}-{end}/{len}")),
        ),
        ByteRange::Unsatisfiable => {
            let response = format!(
                "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            stream.write_all(response.as_bytes())?;
            stream.flush()?;
            return Ok(());
        }
    };

    let mut headers = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nAccept-Ranges: bytes\r\nContent-Length: {length}\r\nConnection: close\r\nCache-Control: no-store\r\n"
    );
    if let Some(content_range) = &content_range {
        headers.push_str(&format!("Content-Range: {content_range}\r\n"));
    }
    headers.push_str("\r\n");
    stream.write_all(headers.as_bytes())?;

    if method == "GET" && length > 0 {
        if let Some((start, _end)) = range {
            file.seek(SeekFrom::Start(start))?;
        }
        let mut limited = file.take(length);
        let copy_result = copy_to_stream(&mut limited, &mut stream);
        let _ = stream.flush();
        // A client that seeks mid-stream closes the socket before EOF; that is
        // an expected disconnect, not a server error.
        if let Err(error) = copy_result {
            if error.kind() != std::io::ErrorKind::BrokenPipe
                && error.kind() != std::io::ErrorKind::ConnectionReset
            {
                return Err(error);
            }
        }
    } else {
        stream.flush()?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_track(name: &str, bytes: &[u8]) -> (PathBuf, Track) {
        let dir = std::env::temp_dir().join(format!(
            "hibiki-stream-test-{}-{}-{}",
            std::process::id(),
            name,
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.mp3");
        fs::write(&path, bytes).unwrap();
        let id = blake3::hash(path.to_string_lossy().as_bytes())
            .to_hex()
            .to_string();
        let track = Track {
            id,
            path: path.to_string_lossy().into_owned(),
            title: "Sample".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            duration: 1,
        };
        (dir, track)
    }

    fn send_request(url: &str, extra_headers: &str) -> (String, Vec<u8>) {
        let without_scheme = url.trim_start_matches("http://");
        let (host, path) = without_scheme.split_once('/').unwrap();
        let mut stream = TcpStream::connect(host).unwrap();
        let request = format!("GET /{path} HTTP/1.1\r\nHost: {host}\r\n{extra_headers}\r\n");
        stream.write_all(request.as_bytes()).unwrap();
        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();
        let split = response
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .unwrap();
        let headers = String::from_utf8_lossy(&response[..split]).into_owned();
        let body = response[split + 4..].to_vec();
        (headers, body)
    }

    #[test]
    fn range_parser_handles_common_forms() {
        assert_eq!(parse_range(None, 100), ByteRange::Full);
        assert_eq!(
            parse_range(Some("bytes=10-19"), 100),
            ByteRange::Partial { start: 10, end: 19 }
        );
        assert_eq!(
            parse_range(Some("bytes=90-"), 100),
            ByteRange::Partial { start: 90, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=-10"), 100),
            ByteRange::Partial { start: 90, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=50-500"), 100),
            ByteRange::Partial { start: 50, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=100-"), 100),
            ByteRange::Unsatisfiable
        );
        assert_eq!(
            parse_range(Some("bytes=20-10"), 100),
            ByteRange::Unsatisfiable
        );
        assert_eq!(parse_range(Some("items=0-5"), 100), ByteRange::Full);
    }

    #[test]
    fn streams_registered_files_with_range_support() {
        let bytes: Vec<u8> = (0..=255u8).collect();
        let (dir, track) = temp_track("range", &bytes);
        let server = AudioServer::start().unwrap();
        server.set_tracks(std::slice::from_ref(&track));
        let url = server.url_for(&track.id).unwrap();

        let (headers, body) = send_request(&url, "");
        assert!(headers.starts_with("HTTP/1.1 200 OK"));
        assert!(headers.contains("Content-Type: audio/mpeg"));
        assert!(headers.contains("Accept-Ranges: bytes"));
        assert!(headers.contains("Content-Length: 256"));
        assert_eq!(body, bytes);

        let (headers, body) = send_request(&url, "Range: bytes=10-19\r\n");
        assert!(headers.starts_with("HTTP/1.1 206 Partial Content"));
        assert!(headers.contains("Content-Range: bytes 10-19/256"));
        assert!(headers.contains("Content-Length: 10"));
        assert_eq!(body, &bytes[10..=19]);

        let (headers, body) = send_request(&url, "Range: bytes=-5\r\n");
        assert!(headers.starts_with("HTTP/1.1 206 Partial Content"));
        assert!(headers.contains("Content-Range: bytes 251-255/256"));
        assert_eq!(body, &bytes[251..=255]);

        let (headers, _body) = send_request(&url, "Range: bytes=999-\r\n");
        assert!(headers.starts_with("HTTP/1.1 416 Range Not Satisfiable"));
        assert!(headers.contains("Content-Range: bytes */256"));

        let bad_token_url = url.replace("/audio/", "/audio/wrong");
        let (headers, _body) = send_request(&bad_token_url, "");
        assert!(headers.starts_with("HTTP/1.1 404 Not Found"));

        assert!(server.url_for("unknown").is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn opened_local_tracks_survive_library_rescan() {
        let (opened_dir, opened) = temp_track("opened", b"opened");
        let (library_dir, library) = temp_track("library", b"library");
        let server = AudioServer::start().unwrap();

        server.add_local_tracks(std::slice::from_ref(&opened));
        server.set_tracks(std::slice::from_ref(&library));

        assert!(server.url_for(&opened.id).is_ok());
        assert!(server.url_for(&library.id).is_ok());

        server.set_tracks(&[]);
        assert!(server.url_for(&opened.id).is_ok());
        assert!(server.url_for(&library.id).is_err());

        let _ = fs::remove_dir_all(opened_dir);
        let _ = fs::remove_dir_all(library_dir);
    }
}

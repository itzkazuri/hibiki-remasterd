//! Album-artwork resolution for Discord Rich Presence.
//!
//! Discord accepts a public `https://` URL in an activity's `large_image`
//! asset, but local library covers are delivered to the webview as `data:`
//! URLs. To show those covers too, upload the (already downscaled) image to an
//! anonymous temporary image host and cache the public URL by content hash.
//! If no usable cover exists, callers omit `assets` and Discord falls back to
//! the application image.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use serde_json::Value;

use crate::logging;

const LOG_TARGET: &str = "discord-artwork";
const MAX_ARTWORK_BYTES: usize = 4 * 1024 * 1024;
const MAX_RESPONSE_BYTES: u64 = 64 * 1024;
const MAX_ARTWORK_URL_CHARS: usize = 2048;
const USER_AGENT: &str = concat!("Hibiki/", env!("CARGO_PKG_VERSION"));
const CACHE_TTL_SECS: u64 = 20 * 60 * 60;
const FAILED_RETRY_SECS: u64 = 5 * 60;
const UPLOAD_DEBOUNCE: Duration = Duration::from_millis(250);

struct UploadHost<'a> {
    name: &'a str,
    endpoint: &'a str,
    fields: &'a [(&'a str, &'a str)],
    file_field: &'a str,
    extract: fn(&str) -> Option<String>,
}

const UPLOAD_HOSTS: &[UploadHost<'static>] = &[
    UploadHost {
        name: "atm.rip",
        endpoint: "https://atm.rip/up",
        fields: &[("expires", "1d")],
        file_field: "file",
        extract: parse_atmrip_response,
    },
    UploadHost {
        name: "litterbox",
        endpoint: "https://litterbox.catbox.moe/resources/internals/api.php",
        fields: &[("reqtype", "fileupload"), ("time", "24h")],
        file_field: "fileToUpload",
        extract: parse_plain_url_response,
    },
    UploadHost {
        name: "kappa.gay",
        endpoint: "https://kappa.gay/api/upload",
        fields: &[],
        file_field: "file",
        extract: parse_kappa_response,
    },
];

pub(crate) fn unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

#[derive(Debug, Clone)]
pub(crate) struct UploadImage {
    pub(crate) key: String,
    pub(crate) bytes: Vec<u8>,
    pub(crate) content_type: &'static str,
    pub(crate) extension: &'static str,
}

/// Decode a local cover-art data URL and validate that it is a raster image.
/// The content hash is used as the cache key so identical covers share uploads.
pub(crate) fn decode_data_artwork(artwork: &str) -> Option<UploadImage> {
    let rest = artwork.trim().strip_prefix("data:")?;
    let (metadata, payload) = rest.split_once(',')?;
    let mut parts = metadata.split(';');
    let declared_mime = parts.next()?.trim().to_ascii_lowercase();
    if !declared_mime.starts_with("image/") {
        return None;
    }
    if !parts.any(|part| part.trim().eq_ignore_ascii_case("base64")) {
        return None;
    }
    let payload = payload.trim();
    if payload.is_empty() || payload.len() > MAX_ARTWORK_BYTES.div_ceil(3) * 4 + 8 {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .ok()?;
    if bytes.is_empty() || bytes.len() > MAX_ARTWORK_BYTES {
        return None;
    }
    let (content_type, extension) = detect_image(&bytes)?;
    let key = blake3::hash(&bytes).to_hex().to_string();
    Some(UploadImage {
        key,
        bytes,
        content_type,
        extension,
    })
}

fn detect_image(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some(("image/jpeg", "jpg"))
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", "png"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image/gif", "gif"))
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else {
        None
    }
}

pub(crate) enum ArtworkLookup {
    Ready(String),
    Cooldown,
    Missing,
}

enum ArtworkCacheEntry {
    Ready { url: String, expires_at: u64 },
    Failed { retry_after: u64 },
}

#[derive(Default)]
pub(crate) struct ArtworkCache {
    entries: HashMap<String, ArtworkCacheEntry>,
}

impl ArtworkCache {
    pub(crate) fn lookup(&mut self, key: &str, now: u64) -> ArtworkLookup {
        match self.entries.get(key) {
            Some(ArtworkCacheEntry::Ready { url, expires_at }) if *expires_at > now => {
                ArtworkLookup::Ready(url.clone())
            }
            Some(ArtworkCacheEntry::Failed { retry_after }) if *retry_after > now => {
                ArtworkLookup::Cooldown
            }
            Some(_) => {
                self.entries.remove(key);
                ArtworkLookup::Missing
            }
            None => ArtworkLookup::Missing,
        }
    }

    pub(crate) fn store_ready(&mut self, key: &str, url: String, now: u64) {
        self.entries.insert(
            key.to_string(),
            ArtworkCacheEntry::Ready {
                url,
                expires_at: now.saturating_add(CACHE_TTL_SECS),
            },
        );
    }

    pub(crate) fn store_failed(&mut self, key: &str, now: u64) {
        self.entries.insert(
            key.to_string(),
            ArtworkCacheEntry::Failed {
                retry_after: now.saturating_add(FAILED_RETRY_SECS),
            },
        );
    }
}

/// Spawn the single background uploader. Jobs are debounced so quickly skipped
/// tracks never trigger uploads; only the latest queued cover is processed.
/// `on_done` receives the artwork key and whether a public URL is now cached.
pub(crate) fn spawn_uploader<F>(
    cache: Arc<Mutex<ArtworkCache>>,
    on_done: F,
) -> Option<mpsc::Sender<UploadImage>>
where
    F: FnMut(String, bool) + Send + 'static,
{
    let (tx, rx) = mpsc::channel();
    thread::Builder::new()
        .name("hibiki-discord-artwork".into())
        .spawn(move || uploader_loop(rx, cache, on_done))
        .ok()
        .map(|_| tx)
}

fn uploader_loop<F>(
    rx: mpsc::Receiver<UploadImage>,
    cache: Arc<Mutex<ArtworkCache>>,
    mut on_done: F,
) where
    F: FnMut(String, bool),
{
    while let Ok(first) = rx.recv() {
        let mut job = first;
        let mut deadline = Instant::now() + UPLOAD_DEBOUNCE;
        loop {
            let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
                break;
            };
            match rx.recv_timeout(remaining) {
                Ok(next) => {
                    job = next;
                    deadline = Instant::now() + UPLOAD_DEBOUNCE;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => break,
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }

        let now = unix_seconds();
        let already_ready = {
            let mut cache = cache
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            matches!(cache.lookup(&job.key, now), ArtworkLookup::Ready(_))
        };
        if already_ready {
            on_done(job.key, true);
            continue;
        }

        match upload_artwork(&job) {
            Ok(url) => {
                let mut cache = cache
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                cache.store_ready(&job.key, url, unix_seconds());
                logging::debug(LOG_TARGET, "Uploaded local cover art for Discord.");
                on_done(job.key, true);
            }
            Err(error) => {
                let mut cache = cache
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                cache.store_failed(&job.key, unix_seconds());
                logging::debug(
                    LOG_TARGET,
                    format!("Local cover art upload failed; using app image: {error}"),
                );
                on_done(job.key, false);
            }
        }
    }
}

fn upload_agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(3))
            .timeout_read(Duration::from_secs(7))
            .timeout_write(Duration::from_secs(7))
            .redirects(2)
            .build()
    })
}

fn upload_artwork(image: &UploadImage) -> Result<String, String> {
    upload_cover_via_hosts(&UPLOAD_HOSTS, upload_agent(), image)
}

fn upload_cover_via_hosts(
    hosts: &[UploadHost<'_>],
    agent: &ureq::Agent,
    image: &UploadImage,
) -> Result<String, String> {
    let mut failures = Vec::new();
    for host in hosts {
        match upload_to_endpoint(agent, host.endpoint, host.fields, host.file_field, image) {
            Ok(body) => {
                if let Some(url) = (host.extract)(&body) {
                    return Ok(url);
                }
                let message = format!("{} returned an unexpected response", host.name);
                logging::debug(LOG_TARGET, &message);
                failures.push(message);
            }
            Err(error) => {
                let message = format!("{} failed: {error}", host.name);
                logging::debug(LOG_TARGET, &message);
                failures.push(message);
            }
        }
    }
    Err(failures.join("; "))
}

fn multipart_body(
    boundary: &str,
    fields: &[(&str, &str)],
    file_field: &str,
    filename: &str,
    content_type: &str,
    bytes: &[u8],
) -> Vec<u8> {
    let mut body = Vec::with_capacity(bytes.len() + 512);
    for (name, value) in fields {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )
            .as_bytes(),
        );
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{file_field}\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

fn upload_to_endpoint(
    agent: &ureq::Agent,
    endpoint: &str,
    fields: &[(&str, &str)],
    file_field: &str,
    image: &UploadImage,
) -> Result<String, String> {
    let boundary = format!(
        "----HibikiCover{}",
        &blake3::hash(&image.bytes).to_hex().to_string()[..32]
    );
    let filename = format!("cover.{}", image.extension);
    let body = multipart_body(
        &boundary,
        fields,
        file_field,
        &filename,
        image.content_type,
        &image.bytes,
    );
    let response = agent
        .post(endpoint)
        .set("User-Agent", USER_AGENT)
        .set("Accept", "application/json, text/plain, */*")
        .set(
            "Content-Type",
            &format!("multipart/form-data; boundary={boundary}"),
        )
        .send_bytes(&body)
        .map_err(|error| error.to_string())?;
    let mut text = String::new();
    response
        .into_reader()
        .take(MAX_RESPONSE_BYTES)
        .read_to_string(&mut text)
        .map_err(|error| error.to_string())?;
    Ok(text)
}

fn valid_https_url(value: &str) -> Option<String> {
    let url = value.trim();
    (url.starts_with("https://")
        && url.len() <= MAX_ARTWORK_URL_CHARS
        && !url.chars().any(char::is_whitespace))
    .then(|| url.to_string())
}

fn parse_json_url(body: &str, field: &str) -> Option<String> {
    let value: Value = serde_json::from_str(body).ok()?;
    valid_https_url(value.get(field)?.as_str()?)
}

fn parse_atmrip_response(body: &str) -> Option<String> {
    parse_json_url(body, "url")
}

fn parse_kappa_response(body: &str) -> Option<String> {
    parse_json_url(body, "link")
}

fn parse_plain_url_response(body: &str) -> Option<String> {
    valid_https_url(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_supported_data_urls_and_rejects_other_payloads() {
        let png = b"\x89PNG\r\n\x1a\nfake-png";
        let encoded = base64::engine::general_purpose::STANDARD.encode(png);
        let image = decode_data_artwork(&format!("data:image/png;base64,{encoded}"))
            .expect("PNG data URL should decode");
        assert_eq!(image.content_type, "image/png");
        assert_eq!(image.extension, "png");
        assert_eq!(image.bytes, png);
        assert_eq!(image.key.len(), 64);

        assert!(decode_data_artwork("data:image/png,not-base64").is_none());
        assert!(decode_data_artwork("data:text/plain;base64,aGVsbG8=").is_none());
        assert!(decode_data_artwork("https://example.com/cover.jpg").is_none());
        let text_encoded = base64::engine::general_purpose::STANDARD.encode(b"not an image");
        assert!(decode_data_artwork(&format!("data:image/jpeg;base64,{text_encoded}")).is_none());
    }

    #[test]
    fn response_parsers_require_https_image_links() {
        assert_eq!(
            parse_atmrip_response(r#"{"url":"https://atm.rip/abc.jpg"}"#).as_deref(),
            Some("https://atm.rip/abc.jpg")
        );
        assert_eq!(
            parse_kappa_response(r#"{"link":"https://kappa.gay/abc"}"#).as_deref(),
            Some("https://kappa.gay/abc")
        );
        assert_eq!(
            parse_plain_url_response(" https://litter.catbox.moe/abc.jpg\n").as_deref(),
            Some("https://litter.catbox.moe/abc.jpg")
        );
        assert!(parse_plain_url_response("http://example.com/cover.jpg").is_none());
        assert!(parse_atmrip_response("not json").is_none());
        assert!(parse_kappa_response(r#"{"link":"https://kappa.gay/has space"}"#).is_none());
    }

    #[test]
    fn cache_returns_ready_urls_and_cools_down_after_failure() {
        let mut cache = ArtworkCache::default();
        assert!(matches!(cache.lookup("key", 100), ArtworkLookup::Missing));
        cache.store_ready("key", "https://example.com/cover.jpg".into(), 100);
        match cache.lookup("key", 100 + CACHE_TTL_SECS - 1) {
            ArtworkLookup::Ready(url) => assert_eq!(url, "https://example.com/cover.jpg"),
            _ => panic!("cached URL should be ready"),
        }
        assert!(matches!(
            cache.lookup("key", 100 + CACHE_TTL_SECS),
            ArtworkLookup::Missing
        ));

        cache.store_failed("other", 200);
        assert!(matches!(
            cache.lookup("other", 200 + FAILED_RETRY_SECS - 1),
            ArtworkLookup::Cooldown
        ));
        assert!(matches!(
            cache.lookup("other", 200 + FAILED_RETRY_SECS),
            ArtworkLookup::Missing
        ));
    }

    fn read_http_request(stream: &mut std::net::TcpStream) -> String {
        use std::io::Write as _;

        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut data = Vec::new();
        let mut buffer = [0u8; 4096];
        let mut header_end = None;
        let mut content_length = 0usize;
        loop {
            let read = stream.read(&mut buffer).unwrap();
            if read == 0 {
                break;
            }
            data.extend_from_slice(&buffer[..read]);
            if header_end.is_none()
                && let Some(position) = data.windows(4).position(|window| window == b"\r\n\r\n")
            {
                header_end = Some(position + 4);
                let headers = String::from_utf8_lossy(&data[..position]);
                content_length = headers
                    .lines()
                    .find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("content-length")
                            .then(|| value.trim().parse::<usize>().ok())?
                    })
                    .unwrap_or(0);
            }
            if let Some(end) = header_end
                && data.len() >= end + content_length
            {
                break;
            }
        }
        let _ = stream.flush();
        String::from_utf8_lossy(&data).into_owned()
    }

    #[test]
    fn uploads_multipart_image_and_falls_back_to_next_host() {
        use std::io::Write as _;
        use std::net::TcpListener;

        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut first, _) = listener.accept().unwrap();
            let first_request = read_http_request(&mut first);
            first
                .write_all(b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .unwrap();

            let (mut second, _) = listener.accept().unwrap();
            let second_request = read_http_request(&mut second);
            let body = r#"{"url":"https://atm.rip/uploaded.jpg"}"#;
            write!(
                second,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            )
            .unwrap();
            (first_request, second_request)
        });

        let endpoint_one = format!("http://{address}/first");
        let endpoint_two = format!("http://{address}/second");
        let hosts = [
            UploadHost {
                name: "first",
                endpoint: &endpoint_one,
                fields: &[("reqtype", "fileupload")],
                file_field: "fileToUpload",
                extract: parse_plain_url_response,
            },
            UploadHost {
                name: "second",
                endpoint: &endpoint_two,
                fields: &[("expires", "1d")],
                file_field: "file",
                extract: parse_atmrip_response,
            },
        ];
        let image = UploadImage {
            key: "key".into(),
            bytes: b"\xff\xd8\xfftest-jpeg".to_vec(),
            content_type: "image/jpeg",
            extension: "jpg",
        };

        let url = upload_cover_via_hosts(&hosts, upload_agent(), &image).unwrap();
        assert_eq!(url, "https://atm.rip/uploaded.jpg");

        let (first_request, second_request) = server.join().unwrap();
        assert!(first_request.starts_with("POST /first HTTP/1.1"));
        assert!(first_request.contains("multipart/form-data; boundary=----HibikiCover"));
        assert!(first_request.contains("name=\"reqtype\"\r\n\r\nfileupload"));
        assert!(first_request.contains("name=\"fileToUpload\"; filename=\"cover.jpg\""));
        assert!(first_request.contains("Content-Type: image/jpeg"));
        assert!(first_request.contains("test-jpeg"));

        assert!(second_request.starts_with("POST /second HTTP/1.1"));
        assert!(second_request.contains("name=\"expires\"\r\n\r\n1d"));
        assert!(second_request.contains("name=\"file\"; filename=\"cover.jpg\""));
    }
}

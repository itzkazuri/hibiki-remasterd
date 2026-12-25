use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Write};
#[cfg(debug_assertions)]
use std::path::Path;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::ffmpeg;
use crate::logging;
use crate::stream::{AudioServer, RemoteSource};

/// Compiled Python sidecar embedded into the app executable by `build.rs`.
/// Empty when `services/dist/` has no native sidecar for the target platform.
const EMBEDDED_SIDECAR: &[u8] =
    include_bytes!(concat!(env!("OUT_DIR"), "/embedded-sidecar.bin"));

const SIDECAR_START_TIMEOUT: Duration = Duration::from_secs(60);
const SIDECAR_DEFAULT_TIMEOUT: Duration = Duration::from_secs(120);
const SIDECAR_STREAM_TIMEOUT: Duration = Duration::from_secs(180);
const SIDECAR_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(900);
const SIDECAR_IDLE_TIMEOUT: Duration = Duration::from_secs(180);
const SIDECAR_IDLE_CHECK_INTERVAL: Duration = Duration::from_secs(30);

fn generate_sidecar_token() -> AppResult<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|err| AppError::InvalidInput(format!("Failed to create sidecar token: {err}")))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn method_timeout(method: &str) -> Duration {
    match method {
        "get_stream" => SIDECAR_STREAM_TIMEOUT,
        "download_song" => SIDECAR_DOWNLOAD_TIMEOUT,
        _ => SIDECAR_DEFAULT_TIMEOUT,
    }
}

struct SidecarProcess {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<String>,
    stderr_tail: Arc<Mutex<VecDeque<String>>>,
    token: String,
    last_used: Instant,
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Distinguishes a normal JSON-RPC error (the sidecar is healthy) from a
/// transport failure (the process died or timed out and can be restarted).
enum CallFailure {
    Rpc(AppError),
    Transport(AppError),
}

impl CallFailure {
    fn into_error(self) -> AppError {
        match self {
            Self::Rpc(err) | Self::Transport(err) => err,
        }
    }

    fn message(&self) -> String {
        match self {
            Self::Rpc(err) | Self::Transport(err) => err.to_string(),
        }
    }
}

impl SidecarProcess {
    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn stderr_summary(&self) -> String {
        let guard = match self.stderr_tail.lock() {
            Ok(guard) => guard,
            Err(_) => return String::new(),
        };
        let lines: Vec<&str> = guard
            .iter()
            .rev()
            .take(4)
            .rev()
            .map(String::as_str)
            .collect();
        let mut text = lines.join(" | ");
        if text.chars().count() > 600 {
            let skip = text.chars().count() - 600;
            text = text.chars().skip(skip).collect();
        }
        text
    }

    fn exit_description(&mut self) -> String {
        let deadline = Instant::now() + Duration::from_millis(800);
        loop {
            match self.child.try_wait() {
                Ok(Some(status)) => {
                    return match status.code() {
                        Some(code) => format!("exit code {code}"),
                        None => "terminated by the system".to_string(),
                    };
                }
                Ok(None) if Instant::now() < deadline => {
                    thread::sleep(Duration::from_millis(25));
                }
                _ => return "unknown status".to_string(),
            }
        }
    }

    fn request(
        &mut self,
        id: u64,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, CallFailure> {
        let req = json!({
            "id": id,
            "token": self.token,
            "method": method,
            "params": params,
        });
        let line = serde_json::to_string(&req).map_err(|e| {
            logging::error("sidecar", format!("Failed to serialize RPC request: {e}"));
            CallFailure::Transport(AppError::InvalidInput(format!(
                "Failed to serialize RPC: {e}"
            )))
        })?;

        if let Err(err) = writeln!(self.stdin, "{line}").and_then(|_| self.stdin.flush()) {
            logging::error(
                "sidecar",
                format!("Failed to send RPC method '{method}' to sidecar: {err}"),
            );
            return Err(CallFailure::Transport(AppError::Io(err)));
        }

        let deadline = Instant::now() + timeout;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                logging::error(
                    "sidecar",
                    format!(
                        "RPC method '{method}' timed out after {} seconds.",
                        timeout.as_secs()
                    ),
                );
                return Err(CallFailure::Transport(AppError::InvalidInput(format!(
                    "Python sidecar did not respond within {} seconds.",
                    timeout.as_secs()
                ))));
            }
            match self.lines.recv_timeout(remaining) {
                Ok(raw) => {
                    let trimmed = raw.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(resp) = serde_json::from_str::<RpcResponse>(trimmed) else {
                        // Ignore stray stdout lines (library warnings etc.); the
                        // protocol response is still on its way.
                        continue;
                    };
                    if let Some(resp_id) = resp.id {
                        if resp_id != id {
                            continue;
                        }
                    }
                    if let Some(err) = resp.error {
                        logging::warn(
                            "sidecar",
                            format!("RPC method '{method}' returned an error: {}", err.message),
                        );
                        return Err(CallFailure::Rpc(AppError::InvalidInput(err.message)));
                    }
                    return Ok(resp.result.unwrap_or(Value::Null));
                }
                Err(RecvTimeoutError::Timeout) => {
                    logging::error(
                        "sidecar",
                        format!(
                            "RPC method '{method}' timed out after {} seconds.",
                            timeout.as_secs()
                        ),
                    );
                    return Err(CallFailure::Transport(AppError::InvalidInput(format!(
                        "Python sidecar did not respond within {} seconds.",
                        timeout.as_secs()
                    ))));
                }
                Err(RecvTimeoutError::Disconnected) => {
                    let status = self.exit_description();
                    let stderr = self.stderr_summary();
                    logging::error(
                        "sidecar",
                        format!(
                            "Sidecar connection closed while running '{method}' ({status}).{}{}",
                            if stderr.is_empty() { "" } else { " Recent stderr: " },
                            stderr
                        ),
                    );
                    let mut message =
                        format!("Python sidecar closed the connection without responding ({status}).");
                    if !stderr.is_empty() {
                        message.push_str(&format!(" Log: {stderr}"));
                    }
                    return Err(CallFailure::Transport(AppError::InvalidInput(message)));
                }
            }
        }
    }
}

pub struct YtMusicService {
    process: Arc<Mutex<Option<SidecarProcess>>>,
    next_id: AtomicU64,
    reaper_started: AtomicBool,
    #[cfg(debug_assertions)]
    resource_dir: Option<PathBuf>,
}

#[derive(Debug, Deserialize)]
struct RpcResponse {
    #[allow(dead_code)]
    id: Option<u64>,
    result: Option<Value>,
    error: Option<RpcError>,
}

#[derive(Debug, Deserialize)]
struct RpcError {
    #[allow(dead_code)]
    code: String,
    message: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct YtStreamInfo {
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    content_type: String,
    duration: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YtStreamResult {
    /// Localhost proxy URL (registered in `AudioServer` under the track id).
    pub url: String,
    pub duration: Option<f64>,
}

fn is_googlevideo_url(value: &str) -> bool {
    let Some((scheme, remainder)) = value.split_once("://") else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("https") {
        return false;
    }
    let authority = remainder.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = authority.strip_suffix(":443").unwrap_or(authority);
    let host = host.to_ascii_lowercase();
    host == "googlevideo.com" || host.ends_with(".googlevideo.com")
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDownloadResult {
    pub path: String,
    pub file_name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub year: Option<String>,
    pub duration: Option<f64>,
    #[serde(default)]
    pub duplicate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDownloadedSong {
    pub video_id: String,
    pub path: String,
    pub file_name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub year: Option<String>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub downloaded_at: i64,
}

impl YtMusicService {
    pub fn new(resource_dir: Option<PathBuf>) -> Self {
        #[cfg(not(debug_assertions))]
        let _ = resource_dir;
        Self {
            process: Arc::new(Mutex::new(None)),
            next_id: AtomicU64::new(1),
            reaper_started: AtomicBool::new(false),
            #[cfg(debug_assertions)]
            resource_dir,
        }
    }

    fn ensure_reaper_running(&self) {
        if self
            .reaper_started
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let weak_process = Arc::downgrade(&self.process);
        let spawned = std::thread::Builder::new()
            .name("ytpmusic-idle-cleanup".into())
            .spawn(move || reap_idle_sidecar(weak_process));
        if spawned.is_err() {
            self.reaper_started.store(false, Ordering::SeqCst);
        }
    }

    #[cfg(debug_assertions)]
    fn resolve_services_dir(&self) -> Option<PathBuf> {
        let mut candidates = Vec::new();
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("services"));
            if let Some(parent) = cwd.parent() {
                candidates.push(parent.join("services"));
            }
        }
        if let Some(res) = &self.resource_dir {
            candidates.push(res.join("services"));
        }
        let manifest_services = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .map(|p| p.join("services"));
        if let Some(p) = manifest_services {
            candidates.push(p);
        }
        candidates
            .into_iter()
            .find(|dir| {
                dir.join(sidecar_executable_name()).is_file()
                    || dir.join("ytmusic_sidecar.py").is_file()
            })
    }

    #[cfg(debug_assertions)]
    fn resolve_sidecar(&self, services_dir: &Path) -> AppResult<(PathBuf, Option<PathBuf>)> {
        let executable = services_dir.join(sidecar_executable_name());
        if executable.is_file() {
            return Ok((executable, None));
        }

        let script = services_dir.join("ytmusic_sidecar.py");
        if !script.is_file() {
            return Err(AppError::NotFound(
                "File services/ytmusic_sidecar.py was not found.".to_string(),
            ));
        }
        #[cfg(target_os = "windows")]
        let venv_python = services_dir.join(".venv/Scripts/python.exe");
        #[cfg(not(target_os = "windows"))]
        let venv_python = services_dir.join(".venv/bin/python");

        if venv_python.is_file() {
            return Ok((venv_python, Some(script)));
        }

        // Never fall back to a Python interpreter resolved from PATH; only the
        // project's locked virtualenv may run the development sidecar script.
        Err(AppError::NotFound(
            "Python sidecar .venv was not found. Run `uv sync --project services --extra build`.".to_string(),
        ))
    }

    fn extract_embedded_sidecar(&self) -> AppResult<PathBuf> {
        let cache_dir = crate::paths::cache_root().ok_or_else(|| {
            AppError::NotFound("Application cache folder was not found.".to_string())
        })?;
        let sidecar_root = cache_dir.join("sidecar");
        std::fs::create_dir_all(&sidecar_root)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&sidecar_root, std::fs::Permissions::from_mode(0o700));
        }

        let digest = blake3::hash(EMBEDDED_SIDECAR);
        let hex = digest.to_hex();
        let hash_dir = sidecar_root.join(&hex.as_str()[..16]);
        std::fs::create_dir_all(&hash_dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&hash_dir, std::fs::Permissions::from_mode(0o700));
        }
        let file_name = if cfg!(target_os = "windows") {
            "ytpmusic.exe"
        } else {
            "ytpmusic"
        };
        let path = hash_dir.join(file_name);

        let expected_len = EMBEDDED_SIDECAR.len() as u64;
        let already_present = std::fs::metadata(&path)
            .map(|meta| meta.is_file() && meta.len() == expected_len)
            .unwrap_or(false)
            && file_matches_blake3(&path, digest);
        if !already_present {
            logging::info("sidecar", format!("Extracting embedded sidecar to {}", path.display()));
            let tmp_path = hash_dir.join(format!("{file_name}.tmp-{}", std::process::id()));
            std::fs::write(&tmp_path, EMBEDDED_SIDECAR)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&tmp_path, std::fs::Permissions::from_mode(0o700))?;
            }
            if path.is_file() {
                let _ = std::fs::remove_file(&path);
            }
            std::fs::rename(&tmp_path, &path)?;
        }

        // Drop cached sidecar binaries/directories from older builds.
        if let Ok(entries) = std::fs::read_dir(&cache_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with("hibiki-ytmusic-sidecar-") && !name.contains(".tmp-") {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
        if let Ok(entries) = std::fs::read_dir(&sidecar_root) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.len() == 16
                    && name.chars().all(|ch| ch.is_ascii_hexdigit())
                    && name.as_ref() != &hex.as_str()[..16]
                {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }

        Ok(path)
    }

    fn spawn_sidecar(&self) -> AppResult<SidecarProcess> {
        let (program, script): (PathBuf, Option<PathBuf>) = if !EMBEDDED_SIDECAR.is_empty() {
            (self.extract_embedded_sidecar()?, None)
        } else {
            #[cfg(not(debug_assertions))]
            return Err(AppError::NotFound(
                "Embedded Python sidecar is unavailable; release builds refuse to run an external sidecar.".to_string(),
            ));

            #[cfg(debug_assertions)]
            {
                let services_dir = self.resolve_services_dir().ok_or_else(|| {
                    AppError::NotFound(
                        "Services folder for ytmusic_sidecar.py was not found.".to_string(),
                    )
                })?;
                self.resolve_sidecar(&services_dir)?
            }
        };

        let token = generate_sidecar_token()?;
        let mut cmd = Command::new(&program);
        if script.is_some() {
            cmd.arg("-I");
        }
        if let Some(script) = script {
            cmd.arg(script);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // Never inherit stderr: GUI apps on Windows have no console handle,
            // which can hand the child an invalid stderr and crash Python logging.
            .stderr(Stdio::piped())
            .env_remove("PYTHONPATH")
            .env_remove("PYTHONHOME")
            .env_remove("PYTHONSTARTUP")
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONNOUSERSITE", "1")
            .env("HIBIKI_SIDECAR_TOKEN", &token);
        if let Some(cache_root) = crate::paths::cache_root() {
            cmd.env("HIBIKI_CACHE_ROOT", cache_root);
        }
        if let Some(log_dir) = logging::log_dir() {
            cmd.env("HIBIKI_LOG_DIR", log_dir);
        }

        logging::info("sidecar", format!("Starting Python sidecar: {}", program.display()));

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW
            cmd.creation_flags(0x0800_0000);
        }

        let mut child = cmd.spawn().map_err(|e| {
            logging::error(
                "sidecar",
                format!("Failed to start Python sidecar ({}): {e}", program.display()),
            );
            AppError::NotFound(format!(
                "Failed to start Python sidecar ({}): {e}",
                program.display()
            ))
        })?;

        let stdin = child.stdin.take().ok_or_else(|| {
            logging::error("sidecar", "Sidecar stdin is unavailable.");
            AppError::InvalidInput("Sidecar stdin is unavailable.".to_string())
        })?;
        let stdout = child.stdout.take().ok_or_else(|| {
            logging::error("sidecar", "Sidecar stdout is unavailable.");
            AppError::InvalidInput("Sidecar stdout is unavailable.".to_string())
        })?;
        let stderr = child.stderr.take().ok_or_else(|| {
            logging::error("sidecar", "Sidecar stderr is unavailable.");
            AppError::InvalidInput("Sidecar stderr is unavailable.".to_string())
        })?;

        let (tx, lines) = mpsc::channel::<String>();
        thread::Builder::new()
            .name("ytpmusic-stdout".to_string())
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut buf = Vec::new();
                loop {
                    buf.clear();
                    match reader.read_until(b'\n', &mut buf) {
                        Ok(0) => break,
                        Ok(_) => {
                            let line = String::from_utf8_lossy(&buf).into_owned();
                            if tx.send(line).is_err() {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
            })
            .map_err(|e| {
                logging::error("sidecar", format!("Failed to start sidecar reader thread: {e}"));
                AppError::InvalidInput(format!("Failed to start sidecar reader: {e}"))
            })?;

        let stderr_tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
        let stderr_sink = Arc::clone(&stderr_tail);
        let stderr_thread = thread::Builder::new()
            .name("ytpmusic-stderr".to_string())
            .spawn(move || {
                let mut reader = BufReader::new(stderr);
                let mut buf = Vec::new();
                loop {
                    buf.clear();
                    match reader.read_until(b'\n', &mut buf) {
                        Ok(0) => break,
                        Ok(_) => {
                            let line = String::from_utf8_lossy(&buf).trim().to_string();
                            if line.is_empty() {
                                continue;
                            }
                            logging::info("sidecar", &line);
                            if let Ok(mut guard) = stderr_sink.lock() {
                                if guard.len() >= 40 {
                                    guard.pop_front();
                                }
                                guard.push_back(line);
                            }
                        }
                        Err(_) => break,
                    }
                }
            });
        if let Err(error) = stderr_thread {
            logging::warn(
                "sidecar",
                format!("Failed to start sidecar stderr reader thread: {error}"),
            );
        }

        Ok(SidecarProcess {
            child,
            stdin,
            lines,
            stderr_tail,
            token,
            last_used: Instant::now(),
        })
    }

    fn discard_process(&self) {
        if let Ok(mut guard) = self.process.lock() {
            if guard.take().is_some() {
                logging::info("sidecar", "Discarding Python sidecar process.");
            }
        }
    }

    pub fn call(&self, method: &str, params: Value) -> AppResult<Value> {
        match self.call_once(method, params.clone()) {
            Ok(value) => Ok(value),
            Err(CallFailure::Rpc(err)) => Err(err),
            Err(first) => {
                // The sidecar exited between calls or failed its first start
                // (common on Windows after an update/antivirus scan): restart
                // once and retry. Downloads are not retried to avoid duplicates.
                if method == "download_song" {
                    let error = first.into_error();
                    logging::error(
                        "sidecar",
                        format!("Download request failed without retry: {error}"),
                    );
                    return Err(error);
                }
                logging::warn(
                    "sidecar",
                    format!(
                        "Sidecar call '{method}' failed ({}); restarting once.",
                        first.message()
                    ),
                );
                self.discard_process();
                self.call_once(method, params).map_err(CallFailure::into_error)
            }
        }
    }

    fn call_once(&self, method: &str, params: Value) -> Result<Value, CallFailure> {
        let mut guard = self.process.lock().map_err(|_| {
            logging::error("sidecar", "Sidecar process lock is poisoned.");
            CallFailure::Transport(AppError::InvalidInput("Sidecar lock is poisoned.".to_string()))
        })?;

        let needs_spawn = match guard.as_mut() {
            Some(proc) => !proc.is_alive(),
            None => true,
        };
        if needs_spawn {
            if guard.is_some() {
                logging::warn("sidecar", "Python sidecar is no longer running; restarting.");
            }
            *guard = None;
            let mut proc = self.spawn_sidecar().map_err(|error| {
                logging::error("sidecar", format!("Failed to spawn Python sidecar: {error}"));
                CallFailure::Transport(error)
            })?;
            if let Err(failure) = proc.request(0, "ping", json!({}), SIDECAR_START_TIMEOUT) {
                let error = failure.into_error();
                logging::error(
                    "sidecar",
                    format!("Python sidecar failed its startup ping: {error}"),
                );
                return Err(CallFailure::Transport(AppError::InvalidInput(format!(
                    "Python sidecar failed to start: {error}"
                ))));
            }
            logging::info("sidecar", "Python sidecar is ready.");
            *guard = Some(proc);
            self.ensure_reaper_running();
        }

        let proc = guard.as_mut().expect("sidecar spawned above");
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let timeout = method_timeout(method);
        let result = proc.request(id, method, params, timeout);
        proc.last_used = Instant::now();
        match result {
            Ok(value) => Ok(value),
            Err(CallFailure::Rpc(err)) => Err(CallFailure::Rpc(err)),
            Err(CallFailure::Transport(err)) => {
                // Timeout / broken pipe: the process state is unknown, drop it
                // so the retry gets a clean instance.
                *guard = None;
                Err(CallFailure::Transport(err))
            }
        }
    }
}

fn file_matches_blake3(path: &std::path::Path, expected: blake3::Hash) -> bool {
    use std::io::Read;
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut hasher = blake3::Hasher::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                hasher.update(&buf[..n]);
            }
            Err(_) => return false,
        }
    }
    hasher.finalize() == expected
}

fn reap_idle_sidecar(process: Weak<Mutex<Option<SidecarProcess>>>) {
    loop {
        std::thread::sleep(SIDECAR_IDLE_CHECK_INTERVAL);
        let Some(process) = process.upgrade() else {
            break;
        };
        let Ok(mut guard) = process.lock() else {
            continue;
        };
        if guard
            .as_ref()
            .is_some_and(|sidecar| sidecar.last_used.elapsed() >= SIDECAR_IDLE_TIMEOUT)
        {
            logging::info("sidecar", "Stopping idle Python sidecar process.");
            *guard = None;
        }
    }
}

#[cfg(debug_assertions)]
fn sidecar_executable_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "ytpmusic.exe"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "ytpmusic"
    }
}

#[tauri::command]
pub async fn ytmusic_search(
    state: tauri::State<'_, YtMusicService>,
    query: String,
    filter: Option<String>,
    limit: Option<u32>,
) -> AppResult<Value> {
    state.call(
        "search",
        json!({ "query": query, "filter": filter, "limit": limit.unwrap_or(20) }),
    )
}

#[tauri::command]
pub async fn ytmusic_home(
    state: tauri::State<'_, YtMusicService>,
    limit: Option<u32>,
) -> AppResult<Value> {
    state.call("get_home", json!({ "limit": limit.unwrap_or(8) }))
}

#[tauri::command]
pub async fn ytmusic_mood_categories(state: tauri::State<'_, YtMusicService>) -> AppResult<Value> {
    state.call("get_mood_categories", json!({}))
}

#[tauri::command]
pub async fn ytmusic_mood_playlists(
    state: tauri::State<'_, YtMusicService>,
    params: String,
) -> AppResult<Value> {
    state.call("get_mood_playlists", json!({ "params": params }))
}

#[tauri::command]
pub async fn ytmusic_get_playlist(
    state: tauri::State<'_, YtMusicService>,
    playlist_id: String,
    limit: Option<u32>,
) -> AppResult<Value> {
    state.call(
        "get_playlist",
        json!({ "playlistId": playlist_id, "limit": limit.unwrap_or(100) }),
    )
}

#[tauri::command]
pub async fn ytmusic_get_album(
    state: tauri::State<'_, YtMusicService>,
    browse_id: String,
) -> AppResult<Value> {
    state.call("get_album", json!({ "browseId": browse_id }))
}

/// Resolves a YouTube Music track to a temporary audio URL (via `yt-dlp` in
/// the Python sidecar) and registers it with the localhost stream proxy so the
/// webview can play and seek it like a local file.
#[tauri::command]
pub async fn ytmusic_stream_url(
    state: tauri::State<'_, YtMusicService>,
    audio: tauri::State<'_, AudioServer>,
    track_id: String,
    video_id: String,
) -> AppResult<YtStreamResult> {
    let val = state.call("get_stream", json!({ "videoId": video_id }))?;
    let info: YtStreamInfo = serde_json::from_value(val)
        .map_err(|e| AppError::InvalidInput(format!("Invalid YouTube Music stream format: {e}")))?;
    if !is_googlevideo_url(&info.url) {
        return Err(AppError::InvalidInput(
            "Invalid YouTube Music audio URL.".to_string(),
        ));
    }
    let headers = info
        .headers
        .into_iter()
        .filter(|(name, value)| {
            let normalized = name.to_ascii_lowercase();
            !name.is_empty()
                && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                && !matches!(
                    normalized.as_str(),
                    "host" | "connection" | "content-length" | "transfer-encoding"
                )
                && name.len() <= 128
                && value.len() <= 8 * 1024
                && !value.contains(['\r', '\n'])
        })
        .collect();
    let content_type = if info.content_type.is_empty() {
        "audio/mp4".to_string()
    } else {
        info.content_type
    };
    audio.register_remote(
        track_id.clone(),
        RemoteSource {
            url: info.url,
            headers,
            content_type,
        },
    );
    let url = audio.url_for(&track_id)?;
    Ok(YtStreamResult {
        url,
        duration: info.duration,
    })
}

/// Base folder for downloaded songs: the user's music directory + `Hibiki`
/// (e.g. `~/Music/Hibiki`, which the default library scan picks up).
fn download_root() -> PathBuf {
    let base = dirs::audio_dir()
        .filter(|path| path.is_dir())
        .or_else(|| dirs::home_dir().map(|home| home.join("Music")))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Hibiki")
}

/// Downloads a YouTube Music song at the best available quality with
/// `yt-dlp` + `ffmpeg` (m4a/AAC), embeds album/artist/title/cover metadata
/// from the unofficial YouTube Music API, and saves it to `Music/Hibiki`.
#[tauri::command]
pub async fn ytmusic_download_song(
    state: tauri::State<'_, YtMusicService>,
    video_id: String,
) -> AppResult<YtDownloadResult> {
    logging::info("ytmusic", format!("Starting download for video {video_id}."));
    let ffmpeg_path = ffmpeg::require_ffmpeg()?;
    let directory = download_root();
    std::fs::create_dir_all(&directory)?;
    let directory_text = directory.to_string_lossy().into_owned();
    let val = state.call(
        "download_song",
        json!({
            "videoId": video_id,
            "outputDir": directory_text,
            "ffmpegPath": ffmpeg_path.to_string_lossy(),
        }),
    )?;
    let result: YtDownloadResult = serde_json::from_value(val)
        .map_err(|e| AppError::InvalidInput(format!("Invalid download result format: {e}")))?;
    logging::info(
        "ytmusic",
        format!(
            "Download {} for video {video_id}: {}",
            if result.duplicate { "already existed" } else { "completed" },
            result.path
        ),
    );
    Ok(result)
}

/// Lists songs already downloaded from YouTube Music so the UI can restore
/// their downloaded state after an app restart.
#[tauri::command]
pub async fn ytmusic_list_downloads(
    state: tauri::State<'_, YtMusicService>,
) -> AppResult<Vec<YtDownloadedSong>> {
    let directory = download_root();
    let directory_text = directory.to_string_lossy().into_owned();
    let val = state.call(
        "list_downloads",
        json!({ "outputDir": directory_text }),
    )?;
    let songs = val.get("songs").cloned().unwrap_or_else(|| json!([]));
    serde_json::from_value(songs)
        .map_err(|e| AppError::InvalidInput(format!("Invalid download list format: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    #[test]
    fn download_root_points_to_hibiki_folder() {
        assert_eq!(download_root().file_name().and_then(|n| n.to_str()), Some("Hibiki"));
    }

    /// Verifies the embedded sidecar is extracted and answers RPC when the
    /// native sidecar was built before this crate.
    #[test]
    fn embedded_sidecar_ping() {
        if EMBEDDED_SIDECAR.is_empty() {
            return;
        }
        let service = YtMusicService::new(None);
        let val = service.call("ping", json!({})).unwrap();
        assert_eq!(val["ok"], json!(true));
    }

    /// Full chain: sidecar `get_stream` (yt-dlp) → `AudioServer` proxy → Range
    /// fetch. Ignored by default because it needs network and `yt-dlp`.
    #[test]
    #[ignore = "requires network and yt-dlp"]
    fn resolves_and_proxies_youtube_stream() {
        let service = YtMusicService::new(None);
        let audio = AudioServer::start().unwrap();
        let val = service
            .call("get_stream", json!({ "videoId": "dQw4w9WgXcQ" }))
            .unwrap();
        let info: YtStreamInfo = serde_json::from_value(val).unwrap();
        assert!(info.url.starts_with("https://"));
        audio.register_remote(
            "ytmusic:test".to_string(),
            RemoteSource {
                url: info.url,
                headers: info.headers.into_iter().collect(),
                content_type: "audio/webm".to_string(),
            },
        );
        let url = audio.url_for("ytmusic:test").unwrap();
        let without_scheme = url.trim_start_matches("http://");
        let (host, path) = without_scheme.split_once('/').unwrap();
        let mut stream = TcpStream::connect(host).unwrap();
        write!(
            stream,
            "GET /{path} HTTP/1.1\r\nHost: {host}\r\nRange: bytes=0-4095\r\n\r\n"
        )
        .unwrap();
        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();
        let split = response
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .unwrap();
        let headers = String::from_utf8_lossy(&response[..split]);
        let body = &response[split + 4..];
        assert!(headers.contains("206 Partial Content"), "headers: {headers}");
        assert!(!body.is_empty(), "empty proxied body");
        assert!(body.len() <= 4096);
    }
}

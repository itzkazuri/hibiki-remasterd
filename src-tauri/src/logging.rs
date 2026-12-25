//! English application logging shared by Rust, the web frontend, and the
//! Python sidecar.
//!
//! Log files live in the platform app log directory (`~/.local/share/
//! com.itzkazuri.hibiki/logs` on Linux/Windows release builds and
//! `~/.cache/hibiki-dev/logs` in development). The main log is `hibiki.log`;
//! logs are rotated to `hibiki.log.old` once they exceed 2 MiB.

use std::any::Any;
use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::paths;

pub const LOG_FILE_NAME: &str = "hibiki.log";
pub const SIDECAR_LOG_FILE_NAME: &str = "ytpmusic.log";
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const MAX_MESSAGE_CHARS: usize = 32 * 1024;
const MAX_TARGET_CHARS: usize = 64;
const MAX_TAIL_LINES: usize = 1000;
const TAIL_READ_BYTES: u64 = 256 * 1024;

static LOG_DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
static LOGGER: OnceLock<Mutex<LogSink>> = OnceLock::new();
static PANIC_HOOK_INSTALLED: AtomicBool = AtomicBool::new(false);

struct LogSink {
    dir: Option<PathBuf>,
    file: Option<File>,
    size: u64,
}

impl LogSink {
    fn new(dir: Option<PathBuf>) -> Self {
        Self {
            dir,
            file: None,
            size: 0,
        }
    }

    fn set_dir(&mut self, dir: Option<PathBuf>) {
        self.file = None;
        self.size = 0;
        self.dir = dir;
    }

    fn ensure_open(&mut self) -> Option<&mut File> {
        let dir = self.dir.as_ref()?.clone();
        if self.file.is_none() {
            if fs::create_dir_all(&dir).is_err() {
                return None;
            }
            let path = dir.join(LOG_FILE_NAME);
            let existing_size = fs::metadata(&path).map(|metadata| metadata.len()).unwrap_or(0);
            if existing_size >= MAX_LOG_BYTES || self.size >= MAX_LOG_BYTES {
                let backup = dir.join(format!("{LOG_FILE_NAME}.old"));
                let _ = fs::remove_file(&backup);
                let _ = fs::rename(&path, &backup);
                self.size = 0;
            }
            let file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
                .ok()?;
            self.size = file.metadata().map(|metadata| metadata.len()).unwrap_or(0);
            self.file = Some(file);
        }
        self.file.as_mut()
    }

    fn write_line(&mut self, line: &str) {
        let bytes = line.len() as u64;
        if self.size >= MAX_LOG_BYTES {
            self.file = None;
        }
        let Some(file) = self.ensure_open() else {
            return;
        };
        let result = file
            .write_all(line.as_bytes())
            .and_then(|_| file.write_all(b"\n"))
            .and_then(|_| file.flush());
        if result.is_ok() {
            self.size = self.size.saturating_add(bytes + 1);
        } else {
            self.file = None;
        }
    }
}

fn effective_log_dir() -> Option<PathBuf> {
    LOG_DIR.get_or_init(paths::log_dir).clone()
}

fn logger() -> &'static Mutex<LogSink> {
    LOGGER.get_or_init(|| Mutex::new(LogSink::new(effective_log_dir())))
}

fn debug_logging_enabled() -> bool {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    *ENABLED.get_or_init(|| {
        cfg!(debug_assertions) || env::var_os("HIBIKI_LOG_DEBUG").is_some()
    })
}

fn stderr_logging_enabled() -> bool {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    *ENABLED.get_or_init(|| {
        cfg!(debug_assertions) || env::var_os("HIBIKI_LOG_STDERR").is_some()
    })
}

/// Sets the directory used for log files. Call once at startup before writing
/// logs; later calls replace the active file destination.
pub fn init(dir: Option<PathBuf>) {
    let _ = LOG_DIR.set(dir.clone());
    if let Some(lock) = LOGGER.get() {
        let mut sink = lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        sink.set_dir(dir);
    }
}

pub fn log_dir() -> Option<PathBuf> {
    effective_log_dir()
}

pub fn log_file() -> Option<PathBuf> {
    log_dir().map(|dir| dir.join(LOG_FILE_NAME))
}

pub fn sidecar_log_file() -> Option<PathBuf> {
    log_dir().map(|dir| dir.join(SIDECAR_LOG_FILE_NAME))
}

fn normalize_level(level: &str) -> &'static str {
    match level.trim().to_ascii_lowercase().as_str() {
        "error" | "err" | "fatal" => "ERROR",
        "warn" | "warning" => "WARN",
        "debug" | "trace" => "DEBUG",
        _ => "INFO",
    }
}

fn sanitize_target(target: &str) -> String {
    let trimmed = target.trim();
    let cleaned: String = trimmed
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, ':' | '-' | '_' | '.') {
                character
            } else {
                '_'
            }
        })
        .take(MAX_TARGET_CHARS)
        .collect();
    if cleaned.is_empty() {
        "app".to_string()
    } else {
        cleaned
    }
}

fn truncate_message(message: &str) -> String {
    if message.chars().count() <= MAX_MESSAGE_CHARS {
        message.to_string()
    } else {
        let mut truncated: String = message.chars().take(MAX_MESSAGE_CHARS).collect();
        truncated.push_str("\n[log message truncated]");
        truncated
    }
}

/// Converts Unix seconds to a UTC `YYYY-MM-DDTHH:MM:SS.mmmZ` timestamp.
fn format_timestamp(seconds: u64, millis: u32) -> String {
    let days = (seconds / 86_400) as i64;
    let time_of_day = seconds % 86_400;
    let (year, month, day) = civil_from_days(days);
    let hour = time_of_day / 3_600;
    let minute = (time_of_day % 3_600) / 60;
    let second = time_of_day % 60;
    format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z"
    )
}

fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let shifted = days_since_epoch + 719_468;
    let era = if shifted >= 0 {
        shifted
    } else {
        shifted - 146_096
    } / 146_097;
    let day_of_era = (shifted - era * 146_097) as u64;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era as i64 + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    };
    let year = if month <= 2 { year + 1 } else { year };
    (year, month as u32, day as u32)
}

fn timestamp_now() -> String {
    let duration = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format_timestamp(duration.as_secs(), duration.subsec_millis())
}

/// Writes one English log entry using the supplied level and target.
pub fn write(level: &str, target: &str, message: &str) {
    let level = normalize_level(level);
    if level == "DEBUG" && !debug_logging_enabled() {
        return;
    }
    let target = sanitize_target(target);
    let message = truncate_message(message);
    let timestamp = timestamp_now();
    let mut lines = Vec::new();
    if message.is_empty() {
        lines.push(format!("{timestamp} {level:<5} [{target}]"));
    } else {
        for (index, line) in message.lines().enumerate() {
            if index == 0 {
                lines.push(format!("{timestamp} {level:<5} [{target}] {line}"));
            } else {
                lines.push(format!("{timestamp} {level:<5} [{target}]   {line}"));
            }
        }
    }

    let payload = lines.join("\n");
    let mut sink = logger()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    sink.write_line(&payload);
    drop(sink);

    if stderr_logging_enabled() {
        let mut stderr = io::stderr().lock();
        let _ = writeln!(stderr, "{payload}");
    }
}

pub fn error(target: &str, message: impl AsRef<str>) {
    write("error", target, message.as_ref());
}

pub fn warn(target: &str, message: impl AsRef<str>) {
    write("warn", target, message.as_ref());
}

pub fn info(target: &str, message: impl AsRef<str>) {
    write("info", target, message.as_ref());
}

pub fn debug(target: &str, message: impl AsRef<str>) {
    write("debug", target, message.as_ref());
}

fn panic_payload(payload: &(dyn Any + Send)) -> String {
    if let Some(message) = payload.downcast_ref::<&str>() {
        (*message).to_string()
    } else if let Some(message) = payload.downcast_ref::<String>() {
        message.clone()
    } else {
        "unknown panic payload".to_string()
    }
}

/// Logs panic details (including a captured backtrace) before the process
/// aborts or unwinds.
pub fn install_panic_hook() {
    if PANIC_HOOK_INSTALLED.swap(true, Ordering::SeqCst) {
        return;
    }
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|location| format!("{}:{}:{}", location.file(), location.line(), location.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let thread = std::thread::current()
            .name()
            .map(str::to_string)
            .unwrap_or_else(|| "<unnamed>".to_string());
        let payload = panic_payload(info.payload());
        let backtrace = std::backtrace::Backtrace::force_capture();
        error(
            "panic",
            format!("Thread '{thread}' panicked at {location}: {payload}\n{backtrace}"),
        );
        default_hook(info);
    }));
}

/// Reads the tail of the main application log for diagnostics and bug reports.
pub fn read_log_tail_text(max_lines: usize) -> String {
    let Some(path) = log_file() else {
        return String::new();
    };
    let max_lines = max_lines.clamp(1, MAX_TAIL_LINES);
    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|metadata| metadata.len()).unwrap_or(0);
    let start = len.saturating_sub(TAIL_READ_BYTES);
    if start > 0 {
        let _ = file.seek(SeekFrom::Start(start));
    }
    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    let mut text = String::from_utf8_lossy(&bytes).into_owned();
    if start > 0
        && let Some(first_newline) = text.find('\n')
    {
        text.drain(..=first_newline);
    }
    let lines: Vec<&str> = text.lines().collect();
    let first = lines.len().saturating_sub(max_lines);
    lines[first..].join("\n")
}

/// Non-sensitive environment details shown in diagnostics and bug reports.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsInfo {
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub debug_build: bool,
    pub log_dir: Option<String>,
    pub log_file: Option<String>,
    pub sidecar_log_file: Option<String>,
}

fn path_string(path: Option<PathBuf>) -> Option<String> {
    path.map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn write_log(level: String, target: String, message: String) {
    write(&level, &target, &message);
}

#[tauri::command]
pub fn get_diagnostics() -> DiagnosticsInfo {
    DiagnosticsInfo {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: env::consts::OS.to_string(),
        arch: env::consts::ARCH.to_string(),
        debug_build: cfg!(debug_assertions),
        log_dir: path_string(log_dir()),
        log_file: path_string(log_file()),
        sidecar_log_file: path_string(sidecar_log_file()),
    }
}

#[tauri::command]
pub fn read_log_tail(max_lines: Option<u32>) -> String {
    read_log_tail_text(max_lines.unwrap_or(120) as usize)
}

#[tauri::command]
pub fn open_log_folder(app: tauri::AppHandle) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;

    let dir = log_dir().ok_or_else(|| {
        AppError::NotFound("Log directory is unavailable in this environment.".to_string())
    })?;
    fs::create_dir_all(&dir).map_err(|error| {
        AppError::InvalidInput(format!("Failed to prepare the log folder: {error}"))
    })?;
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| {
            AppError::InvalidInput(format!("Failed to open the log folder: {error}"))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_utc_timestamps() {
        assert_eq!(format_timestamp(0, 0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            format_timestamp(1_709_164_800, 123),
            "2024-02-29T00:00:00.123Z"
        );
        assert_eq!(
            format_timestamp(1_735_689_599, 999),
            "2024-12-31T23:59:59.999Z"
        );
    }

    #[test]
    fn normalizes_log_levels_and_targets() {
        assert_eq!(normalize_level("Warning"), "WARN");
        assert_eq!(normalize_level("fatal"), "ERROR");
        assert_eq!(normalize_level("unknown"), "INFO");
        assert_eq!(sanitize_target(" web:router "), "web:router");
        assert_eq!(sanitize_target(""), "app");
        assert_eq!(sanitize_target("bad target\n"), "bad_target");
    }
}

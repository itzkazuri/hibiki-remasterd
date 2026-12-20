use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::error::{AppError, AppResult};
use crate::library::{self, Track};
use crate::stream::AudioServer;

/// Emitted after a second app instance forwards files to the running window.
pub const OPENED_AUDIO_EVENT: &str = "opened-audio-files";

/// File paths received from the OS (startup argv or a second instance) that
/// still need to be picked up by the frontend.
#[derive(Default)]
pub struct OpenedFilesState {
    pending: Mutex<Vec<String>>,
}

impl OpenedFilesState {
    pub fn new(paths: Vec<String>) -> Self {
        Self {
            pending: Mutex::new(paths),
        }
    }

    fn push(&self, paths: Vec<String>) {
        if paths.is_empty() {
            return;
        }
        if let Ok(mut pending) = self.pending.lock() {
            for path in paths {
                if !pending.contains(&path) {
                    pending.push(path);
                }
            }
        }
    }

    fn take(&self) -> Vec<String> {
        self.pending
            .lock()
            .map(|mut pending| std::mem::take(&mut *pending))
            .unwrap_or_default()
    }
}

pub fn startup_paths() -> Vec<String> {
    let cwd = std::env::current_dir().ok();
    collect_audio_paths(std::env::args_os().skip(1), cwd.as_deref())
}

/// Extracts existing audio files from CLI arguments. Flags and non-audio paths
/// are ignored. Relative paths are resolved against `cwd` (the single-instance
/// callback passes the second instance's working directory).
pub fn collect_audio_paths<I, S>(args: I, cwd: Option<&Path>) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut paths = Vec::new();
    for arg in args {
        let Some(raw) = arg.as_ref().to_str() else {
            continue;
        };
        let trimmed = raw.trim().trim_matches('"');
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }

        let candidate = PathBuf::from(trimmed);
        let resolved = if candidate.is_absolute() {
            candidate
        } else if let Some(cwd) = cwd {
            cwd.join(candidate)
        } else {
            candidate
        };
        let resolved = std::path::absolute(&resolved).unwrap_or(resolved);
        if !resolved.is_file() || !library::is_audio_file(&resolved) {
            continue;
        }

        let text = resolved.to_string_lossy().into_owned();
        if !paths.contains(&text) {
            paths.push(text);
        }
    }
    paths
}

/// Queues files for the frontend and wakes the existing window.
pub fn notify_opened<R: Runtime>(app: &AppHandle<R>, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<OpenedFilesState>() {
        state.push(paths);
    }
    let _ = app.emit(OPENED_AUDIO_EVENT, ());
}

#[tauri::command]
pub fn take_opened_files(state: State<'_, OpenedFilesState>) -> Vec<String> {
    state.take()
}

#[tauri::command]
pub fn open_audio_files(
    server: State<'_, AudioServer>,
    paths: Vec<String>,
) -> AppResult<Vec<Track>> {
    let mut seen = HashSet::new();
    let mut tracks = Vec::new();
    for raw in &paths {
        let Some(track) = library::track_from_path(Path::new(raw)) else {
            continue;
        };
        if seen.insert(track.id.clone()) {
            tracks.push(track);
        }
    }

    if tracks.is_empty() {
        if paths.is_empty() {
            return Ok(tracks);
        }
        return Err(AppError::InvalidInput(
            "Tidak ada file audio yang dapat dibuka.".into(),
        ));
    }

    server.add_local_tracks(&tracks);
    Ok(tracks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "hibiki-opened-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn collects_only_existing_audio_paths() {
        let dir = temp_dir("args");
        let audio = dir.join("Track One.flac");
        let text = dir.join("notes.txt");
        fs::write(&audio, b"not really flac").unwrap();
        fs::write(&text, "text").unwrap();

        let audio_arg = audio.to_string_lossy().into_owned();
        let text_arg = text.to_string_lossy().into_owned();
        let missing_arg = dir.join("missing.mp3").to_string_lossy().into_owned();

        let relative_args = vec!["Track One.flac".to_string(), "--flag".to_string()];
        let collected = collect_audio_paths(relative_args, Some(&dir));
        assert_eq!(collected, vec![audio_arg.clone()]);

        let absolute_args = vec![
            audio_arg.clone(),
            audio_arg.clone(),
            text_arg,
            missing_arg,
            "--other".to_string(),
        ];
        assert_eq!(collect_audio_paths(absolute_args, None), vec![audio_arg]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn take_clears_pending_queue() {
        let state = OpenedFilesState::new(vec!["/tmp/a.mp3".into()]);
        state.push(vec!["/tmp/b.flac".into(), "/tmp/a.mp3".into()]);
        assert_eq!(state.take(), vec!["/tmp/a.mp3", "/tmp/b.flac"]);
        assert!(state.take().is_empty());
    }
}

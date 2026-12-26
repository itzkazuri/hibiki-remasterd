//! Native audio playback backend.
//!
//! Symphonia handles probing and decoding (MP3, AAC/M4A, FLAC, ALAC, Vorbis,
//! WAV, AIFF, CAF, ...) while rodio/cpal drives the OS output device (ALSA on
//! Linux, WASAPI on Windows).

mod decoder;
mod http_source;
mod player;

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rodio::{DeviceSinkBuilder, MixerDeviceSink};
use serde::Serialize;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::stream::AudioServer;

use decoder::DecodedSession;
use player::{
    AudioChunk, CHANNEL_CAPACITY, DecodeCommand, NO_TRIGGER_FRAME, PlaybackSource, ProducerState,
    SessionShared,
};

const MAX_CROSSFADE_SECS: f64 = 30.0;

fn audio_unavailable(detail: impl std::fmt::Display) -> AppError {
    AppError::InvalidInput(format!("Audio unavailable: {detail}"))
}

fn format_unavailable(detail: impl std::fmt::Display) -> AppError {
    AppError::InvalidInput(format!("Audio format not supported: {detail}"))
}

pub(super) fn f32_to_bits(value: f32) -> u32 {
    value.to_bits()
}

pub(super) fn bits_to_f32(bits: u32) -> f32 {
    f32::from_bits(bits)
}

pub(super) fn clamp_volume(value: f64) -> f32 {
    if value.is_finite() {
        value.clamp(0.0, 1.0) as f32
    } else {
        0.0
    }
}

/// User-configurable track transition settings for the native deck.
#[derive(Clone, Copy, Debug)]
struct TransitionConfig {
    gapless: bool,
    crossfade_secs: f64,
}

impl Default for TransitionConfig {
    fn default() -> Self {
        Self {
            gapless: true,
            crossfade_secs: 0.0,
        }
    }
}

impl TransitionConfig {
    fn new(gapless: bool, crossfade_secs: f64) -> Self {
        let crossfade_secs = if crossfade_secs.is_finite() {
            crossfade_secs.clamp(0.0, MAX_CROSSFADE_SECS)
        } else {
            0.0
        };
        Self {
            gapless,
            crossfade_secs,
        }
    }

    fn enabled(&self) -> bool {
        self.gapless || self.crossfade_secs > 0.0
    }
}

struct Session {
    track_id: String,
    shared: Arc<SessionShared>,
    commands: std::sync::mpsc::Sender<DecodeCommand>,
    duration: f64,
    sample_rate: u32,
}

impl Session {
    fn stop(&self) {
        self.shared
            .stop
            .store(true, std::sync::atomic::Ordering::Release);
    }

    fn total_frames(&self) -> u64 {
        if self.duration > 0.0 && self.sample_rate > 0 {
            (self.duration * f64::from(self.sample_rate)).round() as u64
        } else {
            0
        }
    }

    fn status(&self) -> (f64, f64, bool, bool, bool, Option<String>) {
        use std::sync::atomic::Ordering;
        let ended = self.shared.ended.load(Ordering::Acquire);
        let error = self.shared.error();
        let paused = self.shared.paused.load(Ordering::Acquire);
        let playing =
            !paused && !ended && error.is_none() && !self.shared.stop.load(Ordering::Acquire);
        let mut position = self.shared.position_frames.load(Ordering::Acquire) as f64
            / f64::from(self.sample_rate.max(1));
        if self.duration > 0.0 {
            position = position.min(self.duration);
        }
        if ended && error.is_none() && self.duration > 0.0 {
            (self.duration, self.duration, false, paused, true, error)
        } else {
            (position, self.duration, playing, paused, ended, error)
        }
    }
}

struct Engine {
    sink: Option<MixerDeviceSink>,
    session: Option<Session>,
    /// Preloaded next deck waiting for (or already in) a transition.
    queued: Option<Session>,
    /// Previous decks still fading out after a crossfade started.
    fading: Vec<Session>,
    volume: f32,
    muted: bool,
    /// Monotonic id for the latest play request so a slow open from an older
    /// request can be discarded instead of overriding the newer track.
    request_seq: u64,
    /// Monotonic id for background preload opens.
    preload_seq: u64,
    preload_pending_target: Option<String>,
    /// Incremented whenever the active track changes, including native
    /// gapless/crossfade transitions (where repeat-one keeps the same track id).
    revision: u64,
    /// Newest frontend preload generation token. Older preload commands that
    /// reach the engine late are discarded.
    operation_token: u64,
    /// Newest explicit play/stop token, independent from preload refreshes.
    play_token: u64,
    transition: TransitionConfig,
    /// Set during application shutdown so queued play requests cannot start
    /// audio again after the output device has been released.
    closed: bool,
}

impl Engine {
    fn ensure_sink(&mut self) -> AppResult<()> {
        if self.sink.is_some() {
            return Ok(());
        }
        let mut sink = DeviceSinkBuilder::open_default_sink().map_err(audio_unavailable)?;
        sink.log_on_drop(false);
        self.sink = Some(sink);
        Ok(())
    }

    fn transition_enabled(&self) -> bool {
        self.transition.enabled()
    }

    fn invalidate_preload(&mut self) {
        self.preload_seq = self.preload_seq.wrapping_add(1);
        self.preload_pending_target = None;
    }

    fn detach_next(&mut self) {
        if let Some(session) = &self.session {
            session.shared.set_next(None);
            session
                .shared
                .trigger_frame
                .store(NO_TRIGGER_FRAME, std::sync::atomic::Ordering::Release);
            session
                .shared
                .fade_out_frames
                .store(0, std::sync::atomic::Ordering::Release);
            // Canceling a queued deck during a fade should let the active deck
            // continue at full volume instead of finishing its fade into silence.
            session.shared.reset_envelope();
        }
    }

    fn drop_queued(&mut self) {
        if let Some(queued) = self.queued.take() {
            queued.stop();
        }
        self.detach_next();
    }

    fn clear_preload(&mut self) {
        self.invalidate_preload();
        self.drop_queued();
    }

    fn stop_all(&mut self) {
        self.clear_preload();
        if let Some(session) = &self.session {
            session.stop();
        }
        for session in self.fading.drain(..) {
            session.stop();
        }
    }

    fn same_active(&self, track_id: &str) -> bool {
        use std::sync::atomic::Ordering;
        self.session.as_ref().is_some_and(|session| {
            session.track_id == track_id
                && !session.shared.ended.load(Ordering::Acquire)
                && session.shared.error().is_none()
        })
    }

    fn recompute_trigger(&mut self) {
        use std::sync::atomic::Ordering;
        let has_pending_next = self
            .queued
            .as_ref()
            .is_some_and(|queued| !queued.shared.activated.load(Ordering::Acquire));
        let Some(session) = &self.session else {
            return;
        };
        if !has_pending_next {
            session
                .shared
                .trigger_frame
                .store(NO_TRIGGER_FRAME, Ordering::Release);
            session.shared.fade_out_frames.store(0, Ordering::Release);
            return;
        }
        let total_frames = session.total_frames();
        let current_frame = session.shared.position_frames.load(Ordering::Acquire);
        let planned_fade = (self.transition.crossfade_secs * f64::from(session.sample_rate))
            .round()
            .max(0.0) as u64;
        if planned_fade > 0 && total_frames > 0 {
            let remaining = total_frames.saturating_sub(current_frame);
            let fade_frames = planned_fade.min(remaining);
            if fade_frames > 0 {
                let trigger = total_frames.saturating_sub(fade_frames).max(current_frame);
                session
                    .shared
                    .trigger_frame
                    .store(trigger, Ordering::Release);
                session
                    .shared
                    .fade_out_frames
                    .store(fade_frames, Ordering::Release);
                return;
            }
        }
        session
            .shared
            .trigger_frame
            .store(NO_TRIGGER_FRAME, Ordering::Release);
        session.shared.fade_out_frames.store(0, Ordering::Release);
    }

    fn promote_if_ready(&mut self) {
        use std::sync::atomic::Ordering;
        let ready = self
            .queued
            .as_ref()
            .is_some_and(|queued| queued.shared.activated.load(Ordering::Acquire));
        if !ready {
            return;
        }
        let Some(next) = self.queued.take() else {
            return;
        };
        if let Some(previous) = self.session.take() {
            previous.shared.set_next(None);
            if !previous.shared.ended.load(Ordering::Acquire) && previous.shared.error().is_none() {
                // Crossfade started: let the old deck finish its fade-out.
                self.fading.push(previous);
            } else {
                previous.stop();
            }
        }
        next.shared.set_next(None);
        next.shared
            .trigger_frame
            .store(NO_TRIGGER_FRAME, Ordering::Release);
        next.shared.fade_out_frames.store(0, Ordering::Release);
        self.session = Some(next);
        self.revision = self.revision.wrapping_add(1);
        self.recompute_trigger();
    }

    fn prune_fading(&mut self) {
        use std::sync::atomic::Ordering;
        let mut remaining = Vec::new();
        for session in self.fading.drain(..) {
            if session.shared.ended.load(Ordering::Acquire) || session.shared.error().is_some() {
                session.stop();
            } else {
                remaining.push(session);
            }
        }
        self.fading = remaining;
    }

    fn prune_failed_queued(&mut self) {
        let failed = self.queued.as_ref().is_some_and(|queued| {
            queued.shared.has_error.load(Ordering::Acquire)
                || (queued.shared.ended.load(Ordering::Acquire)
                    && !queued.shared.activated.load(Ordering::Acquire))
        });
        if failed {
            self.drop_queued();
        }
    }

    fn tick(&mut self) {
        self.prune_failed_queued();
        self.promote_if_ready();
        self.prune_fading();
    }

    fn resume(&mut self, position: Option<f64>) {
        use std::sync::atomic::Ordering;
        self.tick();
        for session in self
            .session
            .iter()
            .chain(self.queued.iter())
            .chain(self.fading.iter())
        {
            session.shared.paused.store(false, Ordering::Release);
        }
        if let Some(position) = position {
            // Resuming a paused session usually passes back the exact pause
            // position; only seek when there is a meaningful difference so
            // normal resume does not reopen the decoder.
            let current = self.status().position;
            if !current.is_finite() || (position - current).abs() > 1.0 {
                self.seek_inner(position);
            }
        }
        if let Some(session) = &self.session {
            session.shared.paused.store(false, Ordering::Release);
            session.shared.ended.store(false, Ordering::Release);
        }
    }

    fn install(
        &mut self,
        track_id: &str,
        position: Option<f64>,
        decoded: DecodedSession,
    ) -> AppResult<PlaybackStatus> {
        use std::sync::atomic::Ordering;

        let channels = decoded.channels;
        let sample_rate = decoded.sample_rate;
        let duration = decoded.duration;
        if channels == 0 || sample_rate == 0 {
            return Err(format_unavailable("invalid sample rate or channel count"));
        }
        if channels > u16::MAX as usize {
            return Err(format_unavailable("invalid channel count"));
        }
        let channels_u16 = channels as u16;
        self.stop_all();
        self.ensure_sink()?;

        let shared = Arc::new(SessionShared::new(self.volume, self.muted, sample_rate));
        let (tx, rx) = std::sync::mpsc::sync_channel::<AudioChunk>(CHANNEL_CAPACITY);
        let (command_tx, command_rx) = std::sync::mpsc::channel::<DecodeCommand>();
        let start_position = position.unwrap_or(0.0).max(0.0);
        if start_position > 0.0 {
            let frame = (start_position * f64::from(sample_rate)).round() as u64;
            shared.position_frames.store(frame, Ordering::Release);
        }

        let duration_opt = (duration > 0.0).then(|| Duration::from_secs_f64(duration));
        let playback_source = PlaybackSource::new(
            Arc::clone(&shared),
            rx,
            channels_u16,
            sample_rate,
            duration_opt,
        );
        if let Some(sink) = &self.sink {
            sink.mixer().add(playback_source);
        }

        ProducerState::new(decoded, command_rx, tx, Arc::clone(&shared))
            .spawn(start_position)
            .map_err(|error| AppError::InvalidInput(format!("Failed to start decoder: {error}")))?;

        self.session = Some(Session {
            track_id: track_id.to_string(),
            shared,
            commands: command_tx,
            duration,
            sample_rate,
        });
        self.revision = self.revision.wrapping_add(1);
        Ok(self.status())
    }

    fn install_preloaded(&mut self, track_id: String, decoded: DecodedSession) -> AppResult<()> {
        use std::sync::atomic::Ordering;

        let channels = decoded.channels;
        let sample_rate = decoded.sample_rate;
        let duration = decoded.duration;
        if channels == 0 || sample_rate == 0 {
            return Err(format_unavailable("invalid sample rate or channel count"));
        }
        if channels > u16::MAX as usize {
            return Err(format_unavailable("invalid channel count"));
        }
        self.ensure_sink()?;
        if self.queued.is_some() {
            self.drop_queued();
        }

        let shared = Arc::new(SessionShared::new_preloaded(
            self.volume,
            self.muted,
            sample_rate,
        ));
        if let Some(active) = &self.session {
            shared.paused.store(
                active.shared.paused.load(Ordering::Acquire),
                Ordering::Release,
            );
        }
        let (tx, rx) = std::sync::mpsc::sync_channel::<AudioChunk>(CHANNEL_CAPACITY);
        let (command_tx, command_rx) = std::sync::mpsc::channel::<DecodeCommand>();
        let duration_opt = (duration > 0.0).then(|| Duration::from_secs_f64(duration));
        let playback_source = PlaybackSource::new_preloaded(
            Arc::clone(&shared),
            rx,
            channels as u16,
            sample_rate,
            duration_opt,
        );
        if let Some(sink) = &self.sink {
            sink.mixer().add(playback_source);
        }

        ProducerState::new(decoded, command_rx, tx, Arc::clone(&shared))
            .spawn(0.0)
            .map_err(|error| AppError::InvalidInput(format!("Failed to start decoder: {error}")))?;

        if let Some(active) = &self.session {
            active.shared.set_next(Some(Arc::clone(&shared)));
        }
        self.queued = Some(Session {
            track_id,
            shared,
            commands: command_tx,
            duration,
            sample_rate,
        });
        self.recompute_trigger();
        Ok(())
    }

    fn pause(&mut self) {
        use std::sync::atomic::Ordering;
        self.tick();
        for session in self
            .session
            .iter()
            .chain(self.queued.iter())
            .chain(self.fading.iter())
        {
            session.shared.paused.store(true, Ordering::Release);
        }
    }

    fn seek_inner(&mut self, seconds: f64) {
        use std::sync::atomic::Ordering;
        self.tick();
        for session in self.fading.drain(..) {
            session.stop();
        }
        let Some(session) = &self.session else {
            return;
        };
        if session.shared.ended.load(Ordering::Acquire) || session.shared.error().is_some() {
            return;
        }
        let mut target = if seconds.is_finite() {
            seconds.max(0.0)
        } else {
            0.0
        };
        if session.duration > 0.0 {
            target = target.min(session.duration);
        }
        let frame = (target * f64::from(session.sample_rate.max(1))).round() as u64;
        let epoch = session.shared.epoch.fetch_add(1, Ordering::AcqRel) + 1;
        session.shared.reset_envelope();
        session
            .shared
            .position_frames
            .store(frame, Ordering::Release);
        let _ = session.commands.send(DecodeCommand::Seek {
            seconds: target,
            epoch,
        });
        self.recompute_trigger();
    }

    fn set_volume(&mut self, volume: f64) {
        use std::sync::atomic::Ordering;
        self.volume = clamp_volume(volume);
        let bits = f32_to_bits(self.volume);
        for session in self
            .session
            .iter()
            .chain(self.queued.iter())
            .chain(self.fading.iter())
        {
            session.shared.volume_bits.store(bits, Ordering::Release);
        }
    }

    fn set_muted(&mut self, muted: bool) {
        use std::sync::atomic::Ordering;
        self.muted = muted;
        for session in self
            .session
            .iter()
            .chain(self.queued.iter())
            .chain(self.fading.iter())
        {
            session.shared.muted.store(muted, Ordering::Release);
        }
    }

    fn set_transition(&mut self, config: TransitionConfig) {
        self.transition = config;
        if !self.transition_enabled() {
            self.clear_preload();
        } else {
            self.recompute_trigger();
        }
    }

    fn stop(&mut self) {
        self.request_seq = self.request_seq.wrapping_add(1);
        self.stop_all();
    }

    fn status(&self) -> PlaybackStatus {
        let Some(session) = &self.session else {
            return PlaybackStatus {
                track_id: None,
                position: 0.0,
                duration: 0.0,
                playing: false,
                paused: false,
                ended: false,
                error: None,
                revision: self.revision,
            };
        };
        let (position, duration, playing, paused, ended, error) = session.status();
        PlaybackStatus {
            track_id: Some(session.track_id.clone()),
            position,
            duration,
            playing,
            paused,
            ended,
            error,
            revision: self.revision,
        }
    }

    /// Records a frontend preload operation token. Returns false when the
    /// command is older than an operation that already reached the engine.
    fn observe_operation(&mut self, token: u64) -> bool {
        if token < self.operation_token {
            return false;
        }
        self.operation_token = token;
        true
    }

    /// Explicit play/stop operations use a separate sequence so stale preload
    /// bookkeeping can never supersede transport controls in either direction.
    fn observe_play(&mut self, play_token: u64) -> bool {
        if play_token < self.play_token {
            return false;
        }
        self.play_token = play_token;
        true
    }

    fn shutdown(&mut self) {
        self.closed = true;
        self.request_seq = self.request_seq.wrapping_add(1);
        self.operation_token = self.operation_token.wrapping_add(1);
        self.play_token = self.play_token.wrapping_add(1);
        self.stop_all();
        // Dropping the sink closes the OS output device immediately, so audio
        // cannot outlive the window/process even if a decode thread is blocked.
        self.sink = None;
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStatus {
    pub track_id: Option<String>,
    pub position: f64,
    pub duration: f64,
    pub playing: bool,
    pub paused: bool,
    pub ended: bool,
    pub error: Option<String>,
    pub revision: u64,
}

#[derive(Clone)]
pub struct PlaybackState {
    inner: Arc<Mutex<Engine>>,
}

impl PlaybackState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(Engine {
                sink: None,
                session: None,
                queued: None,
                fading: Vec::new(),
                volume: 0.8,
                muted: false,
                request_seq: 0,
                preload_seq: 0,
                preload_pending_target: None,
                revision: 0,
                operation_token: 0,
                play_token: 0,
                transition: TransitionConfig::default(),
                closed: false,
            })),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Engine> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn play(
        &self,
        audio: &AudioServer,
        track_id: &str,
        position: Option<f64>,
        token: u64,
        play_token: u64,
    ) -> AppResult<PlaybackStatus> {
        let (seq, source) = {
            let mut engine = self.lock();
            if engine.closed || !engine.observe_play(play_token) {
                return Ok(engine.status());
            }
            engine.operation_token = engine.operation_token.max(token);
            engine.tick();
            if engine.same_active(track_id) {
                engine.resume(position);
                return Ok(engine.status());
            }
            engine.stop_all();
            let seq = engine.request_seq.wrapping_add(1);
            engine.request_seq = seq;
            let source = audio.resolve(track_id)?;
            (seq, source)
        };

        // Probe/open outside the engine lock so status polling and pause/stop
        // stay responsive while a remote stream negotiates its first request.
        let prepared = DecodedSession::open(source);
        let mut engine = self.lock();
        if engine.request_seq != seq || engine.closed {
            return Ok(engine.status());
        }
        let decoded = prepared?;
        engine.install(track_id, position, decoded)
    }

    /// Opens and buffers the next track without blocking the engine lock, then
    /// attaches it to the active deck for a gapless or crossfaded handover.
    fn preload(&self, audio: &AudioServer, track_id: Option<String>, token: u64) -> AppResult<()> {
        let Some(track_id) = track_id else {
            let mut engine = self.lock();
            if !engine.observe_operation(token) {
                return Ok(());
            }
            engine.tick();
            engine.clear_preload();
            return Ok(());
        };

        let (seq, source) = {
            let mut engine = self.lock();
            if engine.closed || !engine.observe_operation(token) {
                return Ok(());
            }
            engine.tick();
            if !engine.transition_enabled() || engine.session.is_none() {
                engine.clear_preload();
                return Ok(());
            }
            if engine.queued.as_ref().is_some_and(|queued| {
                queued.track_id == track_id
                    && !queued.shared.has_error.load(Ordering::Acquire)
                    && !(queued.shared.ended.load(Ordering::Acquire)
                        && !queued.shared.activated.load(Ordering::Acquire))
            }) {
                engine.recompute_trigger();
                return Ok(());
            }
            if engine.preload_pending_target.as_deref() == Some(track_id.as_str())
                && engine.queued.is_none()
            {
                return Ok(());
            }
            engine.clear_preload();
            engine.preload_seq = engine.preload_seq.wrapping_add(1);
            let seq = engine.preload_seq;
            engine.preload_pending_target = Some(track_id.clone());
            match audio.resolve(&track_id) {
                Ok(source) => (seq, source),
                Err(error) => {
                    engine.preload_pending_target = None;
                    return Err(error);
                }
            }
        };

        let prepared = DecodedSession::open(source);
        let mut engine = self.lock();
        if engine.closed || engine.operation_token != token || engine.preload_seq != seq {
            return Ok(());
        }
        engine.preload_pending_target = None;
        if !engine.transition_enabled() || engine.session.is_none() {
            return Ok(());
        }
        let decoded = prepared?;
        engine.install_preloaded(track_id, decoded)
    }

    /// Stops playback and releases the audio device on window/app shutdown.
    pub fn shutdown(&self) {
        self.lock().shutdown();
    }
}

impl Default for PlaybackState {
    fn default() -> Self {
        Self::new()
    }
}

#[tauri::command]
pub async fn playback_play(
    state: State<'_, PlaybackState>,
    audio: State<'_, AudioServer>,
    track_id: String,
    position: Option<f64>,
    token: u64,
    play_token: u64,
) -> AppResult<PlaybackStatus> {
    let playback = state.inner().clone();
    let server = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        playback.play(&server, &track_id, position, token, play_token)
    })
    .await
    .map_err(|error| AppError::InvalidInput(format!("Playback failed: {error}")))?
}

#[tauri::command]
pub fn playback_pause(state: State<'_, PlaybackState>) -> PlaybackStatus {
    let mut engine = state.lock();
    engine.pause();
    engine.status()
}

#[tauri::command]
pub fn playback_seek(state: State<'_, PlaybackState>, position: f64) -> PlaybackStatus {
    let mut engine = state.lock();
    engine.seek_inner(position);
    engine.status()
}

#[tauri::command]
pub fn playback_set_volume(state: State<'_, PlaybackState>, volume: f64) -> PlaybackStatus {
    let mut engine = state.lock();
    engine.set_volume(volume);
    engine.status()
}

#[tauri::command]
pub fn playback_set_muted(state: State<'_, PlaybackState>, muted: bool) -> PlaybackStatus {
    let mut engine = state.lock();
    engine.set_muted(muted);
    engine.status()
}

#[tauri::command]
pub fn playback_stop(
    state: State<'_, PlaybackState>,
    token: u64,
    play_token: u64,
) -> PlaybackStatus {
    let mut engine = state.lock();
    if engine.observe_play(play_token) {
        engine.operation_token = engine.operation_token.max(token);
        engine.tick();
        engine.stop();
    }
    engine.status()
}

#[tauri::command]
pub fn playback_status(state: State<'_, PlaybackState>) -> PlaybackStatus {
    let mut engine = state.lock();
    engine.tick();
    engine.status()
}

#[tauri::command]
pub async fn playback_preload(
    state: State<'_, PlaybackState>,
    audio: State<'_, AudioServer>,
    track_id: Option<String>,
    token: u64,
) -> AppResult<()> {
    let playback = state.inner().clone();
    let server = audio.inner().clone();
    tauri::async_runtime::spawn_blocking(move || playback.preload(&server, track_id, token))
        .await
        .map_err(|error| AppError::InvalidInput(format!("Preload failed: {error}")))?
}

#[tauri::command]
pub fn playback_set_transition(
    state: State<'_, PlaybackState>,
    gapless: bool,
    crossfade_secs: f64,
) -> PlaybackStatus {
    let mut engine = state.lock();
    engine.set_transition(TransitionConfig::new(gapless, crossfade_secs));
    engine.status()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stream::PlaybackSource as ResolvedSource;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::Ordering;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn clamps_volume() {
        assert_eq!(clamp_volume(1.5), 1.0);
        assert_eq!(clamp_volume(-1.0), 0.0);
        assert_eq!(clamp_volume(f64::NAN), 0.0);
    }

    #[test]
    fn clamps_transition_settings() {
        let gapless = TransitionConfig::new(true, 4.5);
        assert!(gapless.enabled());
        assert_eq!(gapless.crossfade_secs, 4.5);

        let clamped = TransitionConfig::new(false, 100.0);
        assert!(clamped.enabled());
        assert_eq!(clamped.crossfade_secs, MAX_CROSSFADE_SECS);

        let disabled = TransitionConfig::new(false, f64::NAN);
        assert!(!disabled.enabled());
        assert_eq!(disabled.crossfade_secs, 0.0);

        let gapless_only = TransitionConfig::new(true, 0.0);
        assert!(gapless_only.enabled());
    }

    #[test]
    fn keeps_transport_and_preload_tokens_independent() {
        let state = PlaybackState::new();
        let mut engine = state.lock();
        assert!(engine.observe_operation(1));
        assert!(engine.observe_play(1));
        assert!(!engine.observe_operation(0));

        // A preload refresh must not make an explicit stop stale...
        assert!(engine.observe_operation(2));
        assert!(engine.observe_play(1));
        // ...while a newer play/stop rejects older transport operations.
        assert!(!engine.observe_play(0));
        assert!(engine.observe_play(2));

        // Old preload commands are still rejected by the shared generation.
        assert!(!engine.observe_operation(1));
        assert!(engine.observe_operation(3));
    }

    fn write_tone_wav(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "hibiki-playback-{name}-{}-{nanos}.wav",
            std::process::id()
        ));
        let sample_rate = 8_000u32;
        let frames = (sample_rate / 2) as u32;
        let data_len = frames * 2;
        let mut bytes = Vec::with_capacity(44 + data_len as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVE");
        bytes.extend_from_slice(b"fmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for frame in 0..frames {
            let t = frame as f64 / f64::from(sample_rate);
            let value =
                ((t * 440.0 * std::f64::consts::TAU).sin() * 0.5 * f64::from(i16::MAX)) as i16;
            bytes.extend_from_slice(&value.to_le_bytes());
        }
        fs::write(&path, bytes).expect("write test wav");
        path
    }

    fn open_test_session(path: &Path) -> DecodedSession {
        DecodedSession::open(ResolvedSource::Local {
            path: path.to_path_buf(),
            content_type: "audio/wav".into(),
        })
        .expect("open test wav")
    }

    #[test]
    fn decodes_local_wav_with_pause_and_eof() {
        let path = write_tone_wav("decode");
        let decoded = open_test_session(&path);
        assert_eq!(decoded.channels, 1);
        assert_eq!(decoded.sample_rate, 8_000);
        assert!((decoded.duration - 0.5).abs() < 0.02);

        let shared = Arc::new(SessionShared::new(1.0, false, 8_000));
        shared.paused.store(true, Ordering::Release);
        let (tx, rx) = std::sync::mpsc::sync_channel::<AudioChunk>(CHANNEL_CAPACITY);
        let (command_tx, command_rx) = std::sync::mpsc::channel();
        ProducerState::new(decoded, command_rx, tx, Arc::clone(&shared))
            .spawn(0.0)
            .expect("spawn producer");
        let mut playback = PlaybackSource::new(Arc::clone(&shared), rx, 1, 8_000, None);

        for _ in 0..64 {
            assert_eq!(playback.next(), Some(0.0));
        }
        assert_eq!(shared.position_frames.load(Ordering::Acquire), 0);

        shared.paused.store(false, Ordering::Release);

        let mut saw_audio = false;
        let mut iterations = 0usize;
        loop {
            iterations += 1;
            if iterations > 2_000_000 {
                panic!("playback did not finish");
            }
            if iterations % 4096 == 0 {
                std::thread::yield_now();
            }
            match playback.next() {
                Some(sample) => {
                    if sample.abs() > 0.01 {
                        saw_audio = true;
                    }
                }
                None => break,
            }
        }
        assert!(saw_audio);
        assert!(shared.ended.load(Ordering::Acquire));
        assert!(shared.position_frames.load(Ordering::Acquire) >= 3_990);
        assert_eq!(playback.next(), None);

        drop(command_tx);
        let _ = fs::remove_file(&path);
    }

    /// Full native decode check for a YouTube Music stream. Ignored by default
    /// because it needs network and the bundled sidecar.
    #[test]
    #[ignore = "requires network and yt-dlp"]
    fn decodes_youtube_music_stream() {
        let service = crate::ytmusic::YtMusicService::new(None);
        let val = service
            .call(
                "get_stream",
                serde_json::json!({ "videoId": "NG4N_cPaH0Y" }),
            )
            .expect("resolve stream");
        let url = val["url"].as_str().expect("url");
        let content_type = val["contentType"].as_str().unwrap_or("").to_string();
        let headers = val["headers"]
            .as_object()
            .map(|map| {
                map.iter()
                    .filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string())))
                    .collect()
            })
            .unwrap_or_default();
        let remote = crate::stream::RemoteSource {
            url: url.to_string(),
            headers,
            content_type: content_type.clone(),
        };
        let mut decoded = DecodedSession::open(ResolvedSource::Remote(remote)).expect("open");
        assert_eq!(decoded.channels, 2);
        assert!(decoded.sample_rate >= 44_100);
        assert!(decoded.duration > 100.0, "duration {}", decoded.duration);
        let mut decoded_samples = 0usize;
        for _ in 0..8 {
            let packet = decoded.format.next_packet().expect("packet");
            if packet.track_id() != decoded.track_id {
                continue;
            }
            let buf = decoded.decoder.decode(&packet).expect("decode packet");
            if buf.frames() > 0 {
                decoded_samples += buf.frames();
            }
        }
        assert!(decoded_samples > 0, "decoded no samples");
    }

    #[test]
    fn seeks_local_wav_and_decodes_from_target() {
        let path = write_tone_wav("seek");
        let mut decoded = open_test_session(&path);
        let (start_frame, target_frame) = decoder::apply_seek(&mut decoded, 0.25).expect("seek");
        assert!((target_frame as i64 - 2_000).abs() <= 8);
        assert!(start_frame <= target_frame);

        let shared = Arc::new(SessionShared::new(1.0, false, 8_000));
        let (tx, rx) = std::sync::mpsc::sync_channel::<AudioChunk>(CHANNEL_CAPACITY);
        let (command_tx, command_rx) = std::sync::mpsc::channel();
        ProducerState::new(decoded, command_rx, tx, Arc::clone(&shared))
            .spawn(0.25)
            .expect("spawn producer");
        let mut playback = PlaybackSource::new(Arc::clone(&shared), rx, 1, 8_000, None);

        let mut iterations = 0usize;
        let mut first_audio_position = None;
        loop {
            iterations += 1;
            if iterations > 2_000_000 {
                panic!("seek playback did not finish");
            }
            if iterations % 4096 == 0 {
                std::thread::yield_now();
            }
            match playback.next() {
                Some(sample) => {
                    if sample.abs() > 0.01 && first_audio_position.is_none() {
                        first_audio_position = Some(shared.position_frames.load(Ordering::Acquire));
                    }
                }
                None => break,
            }
        }
        assert!(first_audio_position.expect("audio after seek") >= 1_990);
        assert!(shared.position_frames.load(Ordering::Acquire) >= 3_990);
        assert!(shared.ended.load(Ordering::Acquire));

        drop(command_tx);
        let _ = fs::remove_file(&path);
    }
}

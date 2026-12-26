use std::io;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, TryRecvError, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use rodio::source::Source;
use symphonia::core::audio::{SampleBuffer, SignalSpec};
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;

use super::decoder::{DecodedSession, apply_seek};
use super::{bits_to_f32, f32_to_bits};

pub(super) const CHANNEL_CAPACITY: usize = 48;
/// Sentinel for a source without a scheduled crossfade start.
pub(super) const NO_TRIGGER_FRAME: u64 = u64::MAX;

pub(super) struct AudioChunk {
    epoch: u64,
    start_frame: u64,
    data: Vec<f32>,
}

pub(super) struct SessionShared {
    pub(super) epoch: AtomicU64,
    pub(super) paused: AtomicBool,
    pub(super) stop: AtomicBool,
    pub(super) volume_bits: AtomicU32,
    pub(super) muted: AtomicBool,
    pub(super) position_frames: AtomicU64,
    pub(super) ended: AtomicBool,
    pub(super) has_error: AtomicBool,
    error: Mutex<Option<String>>,
    /// Preloaded sources output silence until the outgoing source activates
    /// them at the transition point.
    pub(super) activated: AtomicBool,
    pub(super) fade_in_frames: AtomicU64,
    pub(super) trigger_frame: AtomicU64,
    pub(super) fade_out_frames: AtomicU64,
    /// Incremented when a seek should cancel an in-progress envelope.
    fade_reset: AtomicU64,
    /// Native sample rate of the deck; crossfades scale their envelope to it.
    pub(super) sample_rate: u32,
    /// The next deck to activate when the current track ends or crossfades.
    next: Mutex<Option<Arc<SessionShared>>>,
}

impl SessionShared {
    fn with_activation(volume: f32, muted: bool, activated: bool, sample_rate: u32) -> Self {
        Self {
            epoch: AtomicU64::new(1),
            paused: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            volume_bits: AtomicU32::new(f32_to_bits(volume)),
            muted: AtomicBool::new(muted),
            position_frames: AtomicU64::new(0),
            ended: AtomicBool::new(false),
            has_error: AtomicBool::new(false),
            error: Mutex::new(None),
            activated: AtomicBool::new(activated),
            fade_in_frames: AtomicU64::new(0),
            trigger_frame: AtomicU64::new(NO_TRIGGER_FRAME),
            fade_out_frames: AtomicU64::new(0),
            fade_reset: AtomicU64::new(0),
            sample_rate,
            next: Mutex::new(None),
        }
    }

    pub(super) fn new(volume: f32, muted: bool, sample_rate: u32) -> Self {
        Self::with_activation(volume, muted, true, sample_rate)
    }

    pub(super) fn new_preloaded(volume: f32, muted: bool, sample_rate: u32) -> Self {
        Self::with_activation(volume, muted, false, sample_rate)
    }

    pub(super) fn error(&self) -> Option<String> {
        self.error.lock().ok().and_then(|error| error.clone())
    }

    fn set_error(&self, message: String) {
        self.has_error.store(true, Ordering::Release);
        if let Ok(mut error) = self.error.lock()
            && error.is_none()
        {
            *error = Some(message);
        }
    }

    pub(super) fn set_next(&self, next: Option<Arc<SessionShared>>) {
        if let Ok(mut slot) = self.next.lock() {
            *slot = next;
        }
    }

    fn next_target(&self) -> Option<Arc<SessionShared>> {
        self.next.lock().ok().and_then(|slot| slot.clone())
    }

    /// Cancels any fade envelope on this deck (used after a user seek).
    pub(super) fn reset_envelope(&self) {
        self.fade_reset.fetch_add(1, Ordering::AcqRel);
    }
}

pub(super) struct PlaybackSource {
    shared: Arc<SessionShared>,
    rx: Receiver<AudioChunk>,
    channels: u16,
    sample_rate: u32,
    epoch: u64,
    current: Option<AudioChunk>,
    offset: usize,
    finished: bool,
    duration: Option<Duration>,
    preloaded: bool,
    activation_applied: bool,
    fade_in_total: u64,
    fade_in_done: u64,
    fade_out_total: u64,
    fade_out_done: u64,
    fade_out_started: bool,
    fade_reset_seen: u64,
    frame_gain: f32,
}

impl PlaybackSource {
    fn create(
        shared: Arc<SessionShared>,
        rx: Receiver<AudioChunk>,
        channels: u16,
        sample_rate: u32,
        duration: Option<Duration>,
        preloaded: bool,
    ) -> Self {
        let fade_reset_seen = shared.fade_reset.load(Ordering::Acquire);
        Self {
            shared,
            rx,
            channels,
            sample_rate,
            epoch: 1,
            current: None,
            offset: 0,
            finished: false,
            duration,
            preloaded,
            activation_applied: !preloaded,
            fade_in_total: 0,
            fade_in_done: 0,
            fade_out_total: 0,
            fade_out_done: 0,
            fade_out_started: false,
            fade_reset_seen,
            frame_gain: 1.0,
        }
    }

    pub(super) fn new(
        shared: Arc<SessionShared>,
        rx: Receiver<AudioChunk>,
        channels: u16,
        sample_rate: u32,
        duration: Option<Duration>,
    ) -> Self {
        Self::create(shared, rx, channels, sample_rate, duration, false)
    }

    pub(super) fn new_preloaded(
        shared: Arc<SessionShared>,
        rx: Receiver<AudioChunk>,
        channels: u16,
        sample_rate: u32,
        duration: Option<Duration>,
    ) -> Self {
        Self::create(shared, rx, channels, sample_rate, duration, true)
    }

    fn discard_stale(&mut self) {
        if self.epoch == self.shared.epoch.load(Ordering::Acquire) {
            return;
        }
        self.epoch = self.shared.epoch.load(Ordering::Acquire);
        self.current = None;
        self.offset = 0;
    }

    fn mark_finished(&mut self) {
        if !self.finished {
            self.finished = true;
            self.current = None;
            self.offset = 0;
            self.shared.ended.store(true, Ordering::Release);
        }
    }

    fn sync_envelope_reset(&mut self) {
        let reset = self.shared.fade_reset.load(Ordering::Acquire);
        if reset == self.fade_reset_seen {
            return;
        }
        self.fade_reset_seen = reset;
        self.fade_in_total = 0;
        self.fade_in_done = 0;
        self.fade_out_total = 0;
        self.fade_out_done = 0;
        self.fade_out_started = false;
        self.frame_gain = 1.0;
    }

    fn maybe_start_fade_out(&mut self, frame_position: u64) {
        if self.fade_out_started {
            return;
        }
        let trigger = self.shared.trigger_frame.load(Ordering::Acquire);
        if trigger == NO_TRIGGER_FRAME || frame_position < trigger {
            return;
        }
        let Some(next) = self.shared.next_target() else {
            self.shared
                .trigger_frame
                .store(NO_TRIGGER_FRAME, Ordering::Release);
            return;
        };
        if next.activated.load(Ordering::Acquire) {
            self.shared
                .trigger_frame
                .store(NO_TRIGGER_FRAME, Ordering::Release);
            return;
        }
        let fade_frames = self.shared.fade_out_frames.load(Ordering::Acquire);
        let fade_in_frames = if fade_frames == 0 {
            0
        } else {
            let next_rate = f64::from(next.sample_rate.max(1));
            let current_rate = f64::from(self.sample_rate.max(1));
            ((fade_frames as f64 * next_rate / current_rate).round() as u64).max(1)
        };
        next.fade_in_frames.store(fade_in_frames, Ordering::Release);
        next.activated.store(true, Ordering::Release);
        if fade_frames == 0 {
            self.mark_finished();
            return;
        }
        self.fade_out_total = fade_frames;
        self.fade_out_done = 0;
        self.fade_out_started = true;
    }

    fn compute_frame_gain(&mut self) {
        let mut gain = 1.0f32;
        if self.fade_in_done < self.fade_in_total {
            let progress = self.fade_in_done as f32 / self.fade_in_total as f32;
            gain *= (progress * std::f32::consts::FRAC_PI_2).sin();
            self.fade_in_done += 1;
        }
        if self.fade_out_started && self.fade_out_done < self.fade_out_total {
            let progress = self.fade_out_done as f32 / self.fade_out_total as f32;
            gain *= (progress * std::f32::consts::FRAC_PI_2).cos();
            self.fade_out_done += 1;
        }
        self.frame_gain = gain;
    }

    fn activate_gapless_next(&self) {
        let Some(next) = self.shared.next_target() else {
            return;
        };
        if next.activated.load(Ordering::Acquire) {
            return;
        }
        next.fade_in_frames.store(0, Ordering::Release);
        next.activated.store(true, Ordering::Release);
    }
}

impl Iterator for PlaybackSource {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        if self.finished
            || self.shared.stop.load(Ordering::Acquire)
            || self.shared.has_error.load(Ordering::Acquire)
        {
            self.mark_finished();
            return None;
        }
        self.discard_stale();

        if self.preloaded {
            if !self.shared.activated.load(Ordering::Acquire) {
                return Some(0.0);
            }
            if !self.activation_applied {
                self.activation_applied = true;
                self.fade_in_total = self.shared.fade_in_frames.load(Ordering::Acquire);
                self.fade_in_done = 0;
            }
        }

        let paused = self.shared.paused.load(Ordering::Acquire);
        let channels = self.channels as usize;
        if self.current.is_some() {
            let data_len = self.current.as_ref().map_or(0, |chunk| chunk.data.len());
            if self.offset < data_len {
                let at_frame_start = self.offset % channels == 0;
                if at_frame_start {
                    self.sync_envelope_reset();
                    if self.fade_out_started && self.fade_out_done >= self.fade_out_total {
                        self.mark_finished();
                        return None;
                    }
                    if !paused {
                        let frame_position = self
                            .current
                            .as_ref()
                            .map(|chunk| chunk.start_frame + (self.offset / channels) as u64)
                            .unwrap_or(0);
                        self.maybe_start_fade_out(frame_position);
                        if self.finished {
                            return None;
                        }
                    }
                }
                if paused {
                    return Some(0.0);
                }
                if at_frame_start {
                    self.compute_frame_gain();
                }
                let sample = self
                    .current
                    .as_ref()
                    .map_or(0.0, |chunk| chunk.data[self.offset]);
                self.offset += 1;
                if self.offset % channels == 0 {
                    let frame = self
                        .current
                        .as_ref()
                        .map(|chunk| chunk.start_frame + (self.offset / channels) as u64)
                        .unwrap_or(0);
                    self.shared.position_frames.store(frame, Ordering::Relaxed);
                }
                let gain = if self.shared.muted.load(Ordering::Relaxed) {
                    0.0
                } else {
                    bits_to_f32(self.shared.volume_bits.load(Ordering::Relaxed))
                };
                return Some((sample * gain * self.frame_gain).clamp(-1.0, 1.0));
            }
            self.current = None;
            self.offset = 0;
        }

        loop {
            match self.rx.try_recv() {
                Ok(chunk) => {
                    if chunk.epoch != self.epoch {
                        continue;
                    }
                    self.offset = 0;
                    self.shared
                        .position_frames
                        .store(chunk.start_frame, Ordering::Relaxed);
                    self.current = Some(chunk);
                    break;
                }
                Err(TryRecvError::Empty) => return Some(0.0),
                Err(TryRecvError::Disconnected) => {
                    // The outgoing deck has reached its true end. If a preloaded
                    // next deck is still waiting, hand over at this exact sample.
                    if !self.preloaded {
                        self.activate_gapless_next();
                    }
                    self.mark_finished();
                    return None;
                }
            }
        }
        self.next()
    }
}

impl Source for PlaybackSource {
    fn current_span_len(&self) -> Option<usize> {
        // Channel count and sample rate never change for a session; returning
        // `None` means one continuous span until the source is exhausted.
        if self.finished
            || self.shared.stop.load(Ordering::Acquire)
            || self.shared.has_error.load(Ordering::Acquire)
        {
            Some(0)
        } else {
            None
        }
    }

    fn channels(&self) -> rodio::ChannelCount {
        rodio::ChannelCount::new(self.channels).unwrap_or_else(|| {
            std::num::NonZeroU16::new(2).expect("stereo channel count is non-zero")
        })
    }

    fn sample_rate(&self) -> rodio::SampleRate {
        rodio::SampleRate::new(self.sample_rate)
            .unwrap_or_else(|| std::num::NonZeroU32::new(44_100).expect("44.1kHz is non-zero"))
    }

    fn total_duration(&self) -> Option<Duration> {
        self.duration
    }
}

pub(super) enum DecodeCommand {
    Seek { seconds: f64, epoch: u64 },
}

fn process_pending_commands(rx: &Receiver<DecodeCommand>) -> Option<DecodeCommand> {
    let mut latest = None;
    while let Ok(command) = rx.try_recv() {
        latest = Some(command);
    }
    latest
}

pub(super) struct ProducerState {
    session: DecodedSession,
    rx: Receiver<DecodeCommand>,
    tx: SyncSender<AudioChunk>,
    shared: Arc<SessionShared>,
    epoch: u64,
    next_frame: u64,
    skip_until: u64,
}

impl ProducerState {
    pub(super) fn new(
        session: DecodedSession,
        rx: Receiver<DecodeCommand>,
        tx: SyncSender<AudioChunk>,
        shared: Arc<SessionShared>,
    ) -> Self {
        Self {
            session,
            rx,
            tx,
            shared,
            epoch: 1,
            next_frame: 0,
            skip_until: 0,
        }
    }

    pub(super) fn spawn(mut self, start_position: f64) -> io::Result<()> {
        thread::Builder::new()
            .name("hibiki-audio-decode".into())
            .spawn(move || {
                if start_position > 0.0 {
                    match apply_seek(&mut self.session, start_position) {
                        Ok((start_frame, target_frame)) => {
                            self.next_frame = start_frame;
                            self.skip_until = target_frame;
                        }
                        Err(_) => {
                            self.next_frame = 0;
                            self.skip_until = 0;
                        }
                    }
                }
                self.run();
            })
            .map(|_| ())
    }

    fn interrupted(&self) -> bool {
        self.shared.stop.load(Ordering::Acquire) || self.shared.has_error.load(Ordering::Acquire)
    }

    fn handle_seek(&mut self, seconds: f64, epoch: u64) {
        self.epoch = epoch;
        match apply_seek(&mut self.session, seconds) {
            Ok((start_frame, target_frame)) => {
                self.next_frame = start_frame;
                self.skip_until = target_frame;
            }
            Err(_) => self.skip_until = self.next_frame,
        }
    }

    fn send_chunk(&mut self, chunk: AudioChunk) -> Result<bool, ()> {
        let mut chunk = Some(chunk);
        loop {
            if self.interrupted() {
                return Err(());
            }
            if let Some(DecodeCommand::Seek { seconds, epoch }) = process_pending_commands(&self.rx)
            {
                self.handle_seek(seconds, epoch);
                return Ok(false);
            }
            if self.shared.epoch.load(Ordering::Acquire) != self.epoch {
                return Ok(false);
            }
            let Some(pending) = chunk.take() else {
                return Ok(false);
            };
            match self.tx.try_send(pending) {
                Ok(()) => return Ok(true),
                Err(TrySendError::Full(returned)) => {
                    chunk = Some(returned);
                    thread::sleep(Duration::from_millis(6));
                }
                Err(TrySendError::Disconnected(_)) => return Err(()),
            }
        }
    }

    fn run(mut self) {
        loop {
            if self.interrupted() {
                return;
            }
            if let Some(DecodeCommand::Seek { seconds, epoch }) = process_pending_commands(&self.rx)
            {
                self.handle_seek(seconds, epoch);
                continue;
            }
            if self.shared.epoch.load(Ordering::Acquire) != self.epoch {
                thread::sleep(Duration::from_millis(1));
                continue;
            }
            let packet = match self.session.format.next_packet() {
                Ok(packet) => packet,
                Err(SymphoniaError::IoError(error))
                    if error.kind() == io::ErrorKind::UnexpectedEof =>
                {
                    return;
                }
                Err(SymphoniaError::IoError(error)) => {
                    self.shared
                        .set_error(format!("Failed to read audio: {error}"));
                    return;
                }
                Err(SymphoniaError::DecodeError(_)) => continue,
                Err(SymphoniaError::ResetRequired) => {
                    let Some(track) = self.session.format.default_track() else {
                        self.shared
                            .set_error("The audio track changed and could not be read.".into());
                        return;
                    };
                    match symphonia::default::get_codecs()
                        .make(&track.codec_params, &DecoderOptions::default())
                    {
                        Ok(decoder) => self.session.decoder = decoder,
                        Err(error) => {
                            self.shared
                                .set_error(format!("Failed to reload decoder: {error}"));
                            return;
                        }
                    }
                    continue;
                }
                Err(error) => {
                    self.shared
                        .set_error(format!("Audio demuxer failed: {error}"));
                    return;
                }
            };
            if packet.track_id() != self.session.track_id {
                continue;
            }
            let processed = {
                let decoded = match self.session.decoder.decode(&packet) {
                    Ok(decoded) => decoded,
                    Err(SymphoniaError::DecodeError(_)) => continue,
                    Err(SymphoniaError::IoError(error))
                        if error.kind() == io::ErrorKind::UnexpectedEof =>
                    {
                        return;
                    }
                    Err(error) => {
                        self.shared
                            .set_error(format!("Failed to decode audio: {error}"));
                        return;
                    }
                };
                let spec: SignalSpec = *decoded.spec();
                let decoded_channels = spec.channels.count().max(1);
                let need_new = self
                    .session
                    .sample_buf
                    .as_ref()
                    .map(|buffer| buffer.capacity() < decoded.frames() * decoded_channels)
                    .unwrap_or(true);
                if need_new {
                    self.session.sample_buf = Some(SampleBuffer::<f32>::new(
                        (decoded.capacity() as u64)
                            .max(decoded.frames() as u64)
                            .max(1),
                        spec,
                    ));
                }
                let Some(buffer) = self.session.sample_buf.as_mut() else {
                    continue;
                };
                buffer.copy_interleaved_ref(decoded);
                let samples = buffer.samples();
                let total_frames = (samples.len() / decoded_channels) as u64;
                if total_frames == 0 {
                    continue;
                }
                let mut frame_offset = 0u64;
                let mut frames_remaining = total_frames;
                if self.next_frame < self.skip_until {
                    let skip = (self.skip_until - self.next_frame).min(frames_remaining);
                    frame_offset += skip;
                    frames_remaining -= skip;
                    self.next_frame += skip;
                }
                if frames_remaining == 0 {
                    continue;
                }
                let start_frame = self.next_frame;
                let sample_start = frame_offset as usize * decoded_channels;
                let declared_channels = self.session.channels.max(1);
                let data = if decoded_channels == declared_channels {
                    samples[sample_start..].to_vec()
                } else {
                    let mut converted =
                        Vec::with_capacity(frames_remaining as usize * declared_channels);
                    for frame in samples[sample_start..].chunks_exact(decoded_channels) {
                        for channel in 0..declared_channels {
                            converted.push(frame[channel.min(decoded_channels - 1)]);
                        }
                    }
                    converted
                };
                (start_frame, frames_remaining, data)
            };
            let (start_frame, frames_remaining, data) = processed;
            let chunk = AudioChunk {
                epoch: self.epoch,
                start_frame,
                data,
            };
            match self.send_chunk(chunk) {
                Ok(true) => self.next_frame = start_frame + frames_remaining,
                Ok(false) => {}
                Err(()) => return,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_chunk(
        tx: &SyncSender<AudioChunk>,
        epoch: u64,
        start_frame: u64,
        value: f32,
        frames: usize,
    ) {
        tx.send(AudioChunk {
            epoch,
            start_frame,
            data: vec![value; frames],
        })
        .expect("send test chunk");
    }

    #[test]
    fn gapless_source_activates_preloaded_deck_at_exact_end() {
        let current_shared = Arc::new(SessionShared::new(1.0, false, 8_000));
        let (current_tx, current_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&current_tx, 1, 0, 0.25, 4);
        drop(current_tx);
        let mut current = PlaybackSource::new(
            Arc::clone(&current_shared),
            current_rx,
            1,
            8_000,
            Some(Duration::from_secs_f32(4.0 / 8_000.0)),
        );

        let next_shared = Arc::new(SessionShared::new_preloaded(1.0, false, 8_000));
        let (next_tx, next_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&next_tx, 1, 0, 0.5, 4);
        drop(next_tx);
        let mut next = PlaybackSource::new_preloaded(
            Arc::clone(&next_shared),
            next_rx,
            1,
            8_000,
            Some(Duration::from_secs_f32(4.0 / 8_000.0)),
        );
        current_shared.set_next(Some(Arc::clone(&next_shared)));

        assert_eq!(next.next(), Some(0.0));
        assert!(!next_shared.activated.load(Ordering::Acquire));

        let rendered: Vec<f32> = std::iter::from_fn(|| current.next()).collect();
        assert_eq!(rendered, vec![0.25; 4]);
        assert!(next_shared.activated.load(Ordering::Acquire));
        assert!(current_shared.ended.load(Ordering::Acquire));

        let following: Vec<f32> = std::iter::from_fn(|| next.next()).collect();
        assert_eq!(following, vec![0.5; 4]);
        assert_eq!(next_shared.position_frames.load(Ordering::Acquire), 4);
    }

    #[test]
    fn crossfade_overlaps_with_equal_power_and_stops_outgoing() {
        let sample_rate = 1_000;
        let frames = 100usize;
        let fade_frames = 40usize;
        let trigger_frame = 60u64;

        let current_shared = Arc::new(SessionShared::new(1.0, false, sample_rate));
        let (current_tx, current_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&current_tx, 1, 0, 1.0, frames + 20);
        drop(current_tx);
        let mut current = PlaybackSource::new(
            Arc::clone(&current_shared),
            current_rx,
            1,
            sample_rate,
            Some(Duration::from_secs_f32(frames as f32 / sample_rate as f32)),
        );

        let next_shared = Arc::new(SessionShared::new_preloaded(1.0, false, sample_rate));
        let (next_tx, next_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&next_tx, 1, 0, 1.0, frames + 20);
        drop(next_tx);
        let mut next = PlaybackSource::new_preloaded(
            Arc::clone(&next_shared),
            next_rx,
            1,
            sample_rate,
            Some(Duration::from_secs_f32(frames as f32 / sample_rate as f32)),
        );

        current_shared.set_next(Some(Arc::clone(&next_shared)));
        current_shared
            .trigger_frame
            .store(trigger_frame, Ordering::Release);
        current_shared
            .fade_out_frames
            .store(fade_frames as u64, Ordering::Release);

        let mut overlap = 0usize;
        for frame in 0..1000 {
            let outgoing = current.next();
            let incoming = next.next().expect("incoming should always render");
            if frame < trigger_frame as usize {
                assert_eq!(outgoing, Some(1.0));
                assert_eq!(incoming, 0.0);
            } else if frame < trigger_frame as usize + fade_frames {
                overlap += 1;
                let left = outgoing.expect("outgoing during fade");
                let power = left * left + incoming * incoming;
                assert!(
                    (power - 1.0).abs() < 0.001,
                    "frame {frame}: outgoing {left}, incoming {incoming}, power {power}"
                );
            } else {
                assert_eq!(outgoing, None);
                assert!((incoming - 1.0).abs() < 0.001);
                if frame >= trigger_frame as usize + fade_frames + 2 {
                    break;
                }
            }
        }
        assert_eq!(overlap, fade_frames);
        assert!(next_shared.activated.load(Ordering::Acquire));
        assert!(current_shared.ended.load(Ordering::Acquire));
        assert_eq!(
            next_shared.position_frames.load(Ordering::Acquire),
            fade_frames as u64 + 3
        );
    }

    #[test]
    fn preloaded_source_stays_silent_until_activated() {
        let shared = Arc::new(SessionShared::new_preloaded(1.0, false, 8_000));
        let (tx, rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&tx, 1, 0, 0.75, 4);
        drop(tx);
        let mut source = PlaybackSource::new_preloaded(
            Arc::clone(&shared),
            rx,
            1,
            8_000,
            Some(Duration::from_secs_f32(4.0 / 8_000.0)),
        );

        for _ in 0..8 {
            assert_eq!(source.next(), Some(0.0));
        }
        assert_eq!(shared.position_frames.load(Ordering::Acquire), 0);

        shared.activated.store(true, Ordering::Release);
        let rendered: Vec<f32> = std::iter::from_fn(|| source.next()).collect();
        assert_eq!(rendered, vec![0.75; 4]);
    }
    #[test]
    fn crossfade_fade_in_scales_to_incoming_sample_rate() {
        let outgoing_rate = 1_000u32;
        let incoming_rate = 2_000u32;
        let fade_frames = 40u64;
        let trigger_frame = 60u64;

        let current_shared = Arc::new(SessionShared::new(1.0, false, outgoing_rate));
        let (current_tx, current_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&current_tx, 1, 0, 1.0, 100);
        drop(current_tx);
        let mut current = PlaybackSource::new(
            Arc::clone(&current_shared),
            current_rx,
            1,
            outgoing_rate,
            Some(Duration::from_secs_f32(100.0 / outgoing_rate as f32)),
        );

        let next_shared = Arc::new(SessionShared::new_preloaded(1.0, false, incoming_rate));
        let (next_tx, next_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&next_tx, 1, 0, 1.0, 140);
        drop(next_tx);
        let mut next = PlaybackSource::new_preloaded(
            Arc::clone(&next_shared),
            next_rx,
            1,
            incoming_rate,
            Some(Duration::from_secs_f32(140.0 / incoming_rate as f32)),
        );

        current_shared.set_next(Some(Arc::clone(&next_shared)));
        current_shared
            .trigger_frame
            .store(trigger_frame, Ordering::Release);
        current_shared
            .fade_out_frames
            .store(fade_frames, Ordering::Release);

        for _ in 0..trigger_frame {
            assert_eq!(current.next(), Some(1.0));
            assert_eq!(next.next(), Some(0.0));
        }
        assert_eq!(current.next(), Some(1.0));
        assert!(next_shared.activated.load(Ordering::Acquire));
        assert_eq!(
            next_shared.fade_in_frames.load(Ordering::Acquire),
            fade_frames * u64::from(incoming_rate / outgoing_rate)
        );
    }

    #[test]
    fn reset_envelope_restores_full_gain_after_fade_started() {
        let sample_rate = 1_000;
        let current_shared = Arc::new(SessionShared::new(1.0, false, sample_rate));
        let (current_tx, current_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&current_tx, 1, 0, 1.0, 100);
        drop(current_tx);
        let mut current = PlaybackSource::new(
            Arc::clone(&current_shared),
            current_rx,
            1,
            sample_rate,
            Some(Duration::from_secs_f32(100.0 / sample_rate as f32)),
        );

        let next_shared = Arc::new(SessionShared::new_preloaded(1.0, false, sample_rate));
        let (next_tx, next_rx) = std::sync::mpsc::sync_channel(4);
        push_chunk(&next_tx, 1, 0, 1.0, 100);
        drop(next_tx);
        let _next = PlaybackSource::new_preloaded(
            Arc::clone(&next_shared),
            next_rx,
            1,
            sample_rate,
            Some(Duration::from_secs_f32(100.0 / sample_rate as f32)),
        );

        current_shared.set_next(Some(Arc::clone(&next_shared)));
        current_shared.trigger_frame.store(10, Ordering::Release);
        current_shared.fade_out_frames.store(40, Ordering::Release);

        for _ in 0..11 {
            assert_eq!(current.next(), Some(1.0));
        }
        assert!(next_shared.activated.load(Ordering::Acquire));
        assert!(current.next().expect("fading sample") < 1.0);

        current_shared.set_next(None);
        current_shared.reset_envelope();
        assert_eq!(current.next(), Some(1.0));
    }
}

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
}

impl SessionShared {
    pub(super) fn new(volume: f32, muted: bool) -> Self {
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
        }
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
}

impl PlaybackSource {
    pub(super) fn new(
        shared: Arc<SessionShared>,
        rx: Receiver<AudioChunk>,
        channels: u16,
        sample_rate: u32,
        duration: Option<Duration>,
    ) -> Self {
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
        }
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

        let paused = self.shared.paused.load(Ordering::Acquire);
        let channels = self.channels as usize;
        if let Some(chunk) = &self.current {
            if self.offset < chunk.data.len() {
                if paused {
                    return Some(0.0);
                }
                let sample = chunk.data[self.offset];
                self.offset += 1;
                if self.offset % channels == 0 {
                    let frame = chunk.start_frame + (self.offset / channels) as u64;
                    self.shared.position_frames.store(frame, Ordering::Relaxed);
                }
                let gain = if self.shared.muted.load(Ordering::Relaxed) {
                    0.0
                } else {
                    bits_to_f32(self.shared.volume_bits.load(Ordering::Relaxed))
                };
                return Some((sample * gain).clamp(-1.0, 1.0));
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

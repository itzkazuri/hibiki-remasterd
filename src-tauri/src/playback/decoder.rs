use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{Decoder, DecoderOptions};
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::{Time, TimeBase};

use crate::error::{AppError, AppResult};
use crate::stream::PlaybackSource;

use super::format_unavailable;
use super::http_source::HttpRangeSource;

pub(super) struct DecodedSession {
    pub(super) format: Box<dyn FormatReader>,
    pub(super) decoder: Box<dyn Decoder>,
    pub(super) track_id: u32,
    pub(super) channels: usize,
    pub(super) sample_rate: u32,
    time_base: Option<TimeBase>,
    pub(super) duration: f64,
    pub(super) sample_buf: Option<SampleBuffer<f32>>,
}

fn hint_for_remote(remote: &crate::stream::RemoteSource) -> Hint {
    let mut hint = Hint::new();
    let mime = remote.content_type.split(';').next().unwrap_or("").trim();
    if !mime.is_empty() {
        hint.mime_type(mime);
    }
    let extension = match mime {
        "audio/mp4" | "audio/m4a" | "audio/x-m4a" => Some("m4a"),
        "audio/mpeg" => Some("mp3"),
        "audio/flac" | "audio/x-flac" => Some("flac"),
        "audio/wav" | "audio/x-wav" => Some("wav"),
        "audio/ogg" | "audio/vorbis" => Some("ogg"),
        "audio/webm" => Some("webm"),
        "audio/aiff" | "audio/x-aiff" => Some("aiff"),
        _ => None,
    };
    if let Some(extension) = extension {
        hint.with_extension(extension);
    }
    hint
}

pub(super) fn duration_from_codec_params(
    n_frames: Option<u64>,
    time_base: Option<TimeBase>,
    sample_rate: Option<u32>,
) -> Option<f64> {
    if let Some(frames) = n_frames {
        if let Some(time_base) = time_base
            && time_base.numer > 0
            && time_base.denom > 0
        {
            let seconds = frames as f64 * f64::from(time_base.numer) / f64::from(time_base.denom);
            if seconds.is_finite() && seconds > 0.0 {
                return Some(seconds);
            }
        }
        if let Some(sample_rate) = sample_rate
            && sample_rate > 0
        {
            let seconds = frames as f64 / f64::from(sample_rate);
            if seconds.is_finite() && seconds > 0.0 {
                return Some(seconds);
            }
        }
    }
    None
}

impl DecodedSession {
    pub(super) fn open(source: PlaybackSource) -> AppResult<Self> {
        let (media_source, hint): (Box<dyn MediaSource>, Hint) = match source {
            PlaybackSource::Local { path, content_type } => {
                let file = std::fs::File::open(&path)?;
                let mut hint = Hint::new();
                if let Some(extension) = path.extension().and_then(|ext| ext.to_str()) {
                    hint.with_extension(extension);
                }
                if !content_type.is_empty() {
                    hint.mime_type(&content_type);
                }
                (Box::new(file), hint)
            }
            PlaybackSource::Remote(remote) => {
                let hint = hint_for_remote(&remote);
                let media_source = HttpRangeSource::open(remote).map_err(format_unavailable)?;
                (Box::new(media_source), hint)
            }
        };
        let mss = MediaSourceStream::new(media_source, Default::default());
        let probed = symphonia::default::get_probe()
            .format(
                &hint,
                mss,
                &FormatOptions::default(),
                &MetadataOptions::default(),
            )
            .map_err(format_unavailable)?;
        let format = probed.format;
        let track = format.default_track().ok_or_else(|| {
            AppError::InvalidInput("Berkas audio tidak memiliki track yang dapat diputar.".into())
        })?;
        let codec_params = track.codec_params.clone();
        let track_id = track.id;
        let sample_rate = codec_params.sample_rate.unwrap_or(44_100);
        let channels = codec_params
            .channels
            .map(|channels| channels.count())
            .filter(|count| *count > 0)
            .unwrap_or(2);
        let time_base = codec_params.time_base;
        let duration =
            duration_from_codec_params(codec_params.n_frames, time_base, codec_params.sample_rate)
                .unwrap_or(0.0);
        let decoder = symphonia::default::get_codecs()
            .make(&codec_params, &DecoderOptions::default())
            .map_err(format_unavailable)?;
        Ok(Self {
            format,
            decoder,
            track_id,
            channels,
            sample_rate,
            time_base,
            duration,
            sample_buf: None,
        })
    }
}

/// Returns `(actual_start_frame, target_frame_to_skip_until)`.
pub(super) fn apply_seek(
    session: &mut DecodedSession,
    target_seconds: f64,
) -> Result<(u64, u64), String> {
    let seconds = target_seconds.max(0.0);
    let whole = seconds.trunc() as u64;
    let frac = seconds.fract();
    let seeked = session
        .format
        .seek(
            SeekMode::Accurate,
            SeekTo::Time {
                time: Time::new(whole, frac),
                track_id: Some(session.track_id),
            },
        )
        .map_err(|error| format!("Seek gagal: {error}"))?;
    session.decoder.reset();
    let base_seconds = session
        .time_base
        .map(|time_base| {
            let time = time_base.calc_time(seeked.actual_ts);
            time.seconds as f64 + time.frac
        })
        .unwrap_or(0.0);
    let start_frame = (base_seconds.max(0.0) * f64::from(session.sample_rate)).round() as u64;
    let target_frame = (seconds * f64::from(session.sample_rate)).round() as u64;
    Ok((start_frame, target_frame.max(start_frame)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_duration_from_time_base() {
        let duration =
            duration_from_codec_params(Some(44_100), Some(TimeBase::new(1, 44_100)), Some(44_100));
        assert!((duration.unwrap() - 1.0).abs() < 0.001);
        let fallback = duration_from_codec_params(Some(88_200), None, Some(44_100));
        assert!((fallback.unwrap() - 2.0).abs() < 0.001);
    }
}

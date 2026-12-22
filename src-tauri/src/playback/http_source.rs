use std::io::{self, Read, Seek, SeekFrom};
use std::thread;
use std::time::Duration;

use crate::stream::{RemoteSource, remote_agent};

const REMOTE_BLOCK_BYTES: u64 = 512 * 1024;

enum HttpBody {
    Range {
        len: u64,
        cache_start: u64,
        cache: Vec<u8>,
    },
    Sequential {
        reader: Box<dyn Read + Send + Sync>,
    },
}

pub(super) struct HttpRangeSource {
    remote: RemoteSource,
    pos: u64,
    body: HttpBody,
}

fn build_remote_request(
    agent: &ureq::Agent,
    remote: &RemoteSource,
    range: Option<&str>,
) -> ureq::Request {
    let mut request = agent.get(&remote.url);
    for (name, value) in &remote.headers {
        if name.eq_ignore_ascii_case("host")
            || name.eq_ignore_ascii_case("content-length")
            || name.eq_ignore_ascii_case("range")
        {
            continue;
        }
        request = request.set(name, value);
    }
    if let Some(range) = range {
        request = request.set("Range", range);
    }
    request
}

fn remote_request(remote: &RemoteSource, range: Option<&str>) -> Result<ureq::Response, String> {
    let agent = remote_agent();
    let mut attempts = 0u32;
    loop {
        let request = build_remote_request(agent, remote, range);
        match request.call() {
            Ok(response) => return Ok(response),
            Err(ureq::Error::Status(403, _)) if attempts < 2 => {
                attempts += 1;
                thread::sleep(Duration::from_millis(700 * u64::from(attempts)));
            }
            Err(ureq::Error::Status(_, response)) => return Ok(response),
            Err(ureq::Error::Transport(error)) => {
                return Err(format!("Gagal mengambil stream: {error}"));
            }
        }
    }
}

fn parse_content_range_total(header: &str) -> Option<u64> {
    let (_, total) = header.rsplit_once('/')?;
    let total = total.trim();
    if total == "*" {
        return None;
    }
    total.parse().ok()
}

impl HttpRangeSource {
    pub(super) fn open(remote: RemoteSource) -> Result<Self, String> {
        if !remote.url.starts_with("https://") {
            return Err("URL stream tidak valid.".into());
        }
        let range = format!("bytes=0-{}", REMOTE_BLOCK_BYTES - 1);
        let response = remote_request(&remote, Some(&range))?;
        let status = response.status();
        if status == 206 {
            let len = response
                .header("content-range")
                .and_then(parse_content_range_total)
                .or_else(|| {
                    response
                        .header("content-length")
                        .and_then(|value| value.parse::<u64>().ok())
                })
                .ok_or_else(|| "Stream audio tidak memiliki ukuran yang diketahui.".to_string())?;
            let mut source = Self {
                remote,
                pos: 0,
                body: HttpBody::Range {
                    len,
                    cache_start: 0,
                    cache: Vec::new(),
                },
            };
            let mut reader = response.into_reader();
            let mut initial = Vec::new();
            reader
                .read_to_end(&mut initial)
                .map_err(|error| format!("Gagal membaca stream: {error}"))?;
            if let HttpBody::Range {
                cache_start, cache, ..
            } = &mut source.body
            {
                *cache_start = 0;
                *cache = initial;
            }
            Ok(source)
        } else if status == 200 {
            Ok(Self {
                remote,
                pos: 0,
                body: HttpBody::Sequential {
                    reader: response.into_reader(),
                },
            })
        } else {
            Err(format!("Stream audio menjawab HTTP {status}."))
        }
    }

    fn fetch_range(&mut self, start: u64, end_inclusive: u64) -> io::Result<()> {
        let range = format!("bytes={start}-{end_inclusive}");
        let response = remote_request(&self.remote, Some(&range)).map_err(io::Error::other)?;
        if response.status() != 206 {
            return Err(io::Error::new(
                io::ErrorKind::Other,
                format!("Range stream gagal (HTTP {}).", response.status()),
            ));
        }
        let expected = (end_inclusive - start + 1) as usize;
        let mut data = Vec::with_capacity(expected.min(8 * 1024 * 1024));
        response
            .into_reader()
            .take(expected as u64)
            .read_to_end(&mut data)?;
        if data.is_empty() && expected > 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "Stream audio berakhir lebih awal.",
            ));
        }
        if let HttpBody::Range {
            cache_start, cache, ..
        } = &mut self.body
        {
            *cache_start = start;
            *cache = data;
        }
        Ok(())
    }
}

impl Read for HttpRangeSource {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        match &mut self.body {
            HttpBody::Sequential { reader } => {
                let read = reader.read(buf)?;
                self.pos += read as u64;
                Ok(read)
            }
            HttpBody::Range {
                len,
                cache_start,
                cache,
            } => {
                let len = *len;
                if self.pos >= len {
                    return Ok(0);
                }
                if cache.is_empty()
                    || self.pos < *cache_start
                    || self.pos >= *cache_start + cache.len() as u64
                {
                    let start = self.pos;
                    let end = (start + REMOTE_BLOCK_BYTES - 1).min(len - 1);
                    self.fetch_range(start, end)?;
                }
                let HttpBody::Range {
                    cache_start, cache, ..
                } = &mut self.body
                else {
                    unreachable!();
                };
                let offset = (self.pos - *cache_start) as usize;
                let available = cache.len().saturating_sub(offset);
                if available == 0 {
                    return Ok(0);
                }
                let count = available.min(buf.len());
                buf[..count].copy_from_slice(&cache[offset..offset + count]);
                self.pos += count as u64;
                if offset + count >= cache.len() {
                    cache.clear();
                }
                Ok(count)
            }
        }
    }
}

impl Seek for HttpRangeSource {
    fn seek(&mut self, style: SeekFrom) -> io::Result<u64> {
        match &mut self.body {
            HttpBody::Sequential { .. } => Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "Stream ini tidak mendukung seek.",
            )),
            HttpBody::Range {
                len,
                cache_start,
                cache,
            } => {
                let len = *len;
                let target = match style {
                    SeekFrom::Start(pos) => pos as i128,
                    SeekFrom::End(delta) => len as i128 + i128::from(delta),
                    SeekFrom::Current(delta) => self.pos as i128 + i128::from(delta),
                };
                if target < 0 {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidInput,
                        "Seek ke posisi negatif.",
                    ));
                }
                self.pos = target as u64;
                let cache_end = *cache_start + cache.len() as u64;
                if self.pos < *cache_start || self.pos > cache_end {
                    cache.clear();
                    *cache_start = self.pos;
                }
                Ok(self.pos)
            }
        }
    }
}

impl symphonia::core::io::MediaSource for HttpRangeSource {
    fn is_seekable(&self) -> bool {
        matches!(self.body, HttpBody::Range { .. })
    }

    fn byte_len(&self) -> Option<u64> {
        match &self.body {
            HttpBody::Range { len, .. } => Some(*len),
            HttpBody::Sequential { .. } => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_content_range_total() {
        assert_eq!(
            parse_content_range_total("bytes 0-524287/12345678"),
            Some(12_345_678)
        );
        assert_eq!(parse_content_range_total("bytes 0-0/*"), None);
        assert_eq!(parse_content_range_total("garbage"), None);
    }
}

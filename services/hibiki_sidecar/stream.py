"""Direct YouTube Music audio stream resolution (yt-dlp + CDN warm-up)."""

from __future__ import annotations

import json
import subprocess
import sys
import time
from collections import OrderedDict
from typing import Any
from urllib.parse import urljoin, urlsplit

import requests

from .constants import MAX_STREAM_CACHE_ENTRIES, STREAM_CACHE_TTL_SECONDS
from .helpers import _require_video_id, _yt_dlp_command
from .runtime import _log, _subprocess_kwargs

_stream_cache: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()


def _is_googlevideo_url(value: str) -> bool:
    parsed = urlsplit(value)
    host = (parsed.hostname or "").lower()
    return (
        parsed.scheme == "https"
        and parsed.port in (None, 443)
        and (host == "googlevideo.com" or host.endswith(".googlevideo.com"))
    )


def _warm_stream_url(url: str, headers: dict[str, str]) -> bool:
    """Fresh googlevideo URLs briefly answer 403 until the CDN has primed the
    token. Probe with a tiny Range request until it accepts (max ~8s)."""
    if not _is_googlevideo_url(url):
        return False
    probe_headers = dict(headers)
    probe_headers["Range"] = "bytes=0-1023"
    deadline = time.time() + 8.0
    delay = 0.4
    current_url = url
    redirects = 0
    while time.time() < deadline:
        try:
            resp = requests.get(
                current_url,
                headers=probe_headers,
                stream=True,
                timeout=6,
                allow_redirects=False,
            )
            status = resp.status_code
            location = resp.headers.get("Location")
            resp.close()
            if status in (200, 206):
                return True
            if status in (301, 302, 303, 307, 308) and location and redirects < 3:
                next_url = urljoin(current_url, location)
                if _is_googlevideo_url(next_url):
                    current_url = next_url
                    redirects += 1
                    continue
                return False
            if status not in (403, 404, 429):
                return False
        except requests.RequestException:
            pass
        time.sleep(delay)
        delay = min(delay * 1.6, 1.5)
    return False


def _resolve_stream_url(video_id: str) -> dict[str, Any]:
    cached = _stream_cache.get(video_id)
    now = time.time()
    if cached and now - cached[0] < STREAM_CACHE_TTL_SECONDS:
        _stream_cache.move_to_end(video_id)
        return cached[1]
    if cached:
        _stream_cache.pop(video_id, None)

    cmd = _yt_dlp_command()
    cmd += [
        "-f",
        "bestaudio[acodec=mp4a.40.2]/bestaudio[acodec^=mp4a]/bestaudio[ext=m4a]/bestaudio[ext=mp4]/bestaudio[ext=mp3]",
        "--no-playlist",
        "--no-warnings",
        "--skip-download",
        "-J",
        f"https://music.youtube.com/watch?v={video_id}",
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=45,
            check=False,
            **_subprocess_kwargs(
                include_auth=cmd[0] == sys.executable and "--yt-dlp" in cmd
            ),
        )
    except FileNotFoundError as exc:
        raise ValueError(
            "yt-dlp was not found. Install yt-dlp so YouTube Music songs can be played."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise ValueError("Timed out while resolving audio from YouTube Music.") from exc

    if proc.returncode != 0:
        lines = [line.strip() for line in (proc.stderr or "").splitlines() if line.strip()]
        last = lines[-1] if lines else "yt-dlp failed to extract audio."
        raise ValueError(f"Cannot play this song: {last[:240]}")

    try:
        info = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ValueError("Could not read the yt-dlp response.") from exc

    url = info.get("url") if isinstance(info, dict) else None
    if not isinstance(url, str) or not _is_googlevideo_url(url):
        requested = info.get("requested_formats") if isinstance(info, dict) else None
        if isinstance(requested, list):
            for fmt in requested:
                candidate = fmt.get("url") if isinstance(fmt, dict) else None
                if isinstance(candidate, str) and _is_googlevideo_url(candidate):
                    url = candidate
                    break
    if not isinstance(url, str) or not _is_googlevideo_url(url):
        if not _is_googlevideo_url(url):
            raise ValueError("yt-dlp did not return a valid audio URL.")

    raw_headers = info.get("http_headers") if isinstance(info, dict) else None
    headers: dict[str, str] = {}
    if isinstance(raw_headers, dict):
        for key, value in raw_headers.items():
            if not isinstance(key, str) or not isinstance(value, str):
                continue
            if (
                not key
                or len(key) > 128
                or not all(char.isascii() and (char.isalnum() or char == "-") for char in key)
                or len(value) > 8 * 1024
                or "\r" in value
                or "\n" in value
            ):
                continue
            headers[key] = value
    ext = str(info.get("ext") or "").lower() if isinstance(info, dict) else ""
    content_type = {
        "webm": "audio/webm",
        "m4a": "audio/mp4",
        "mp4": "audio/mp4",
        "mp3": "audio/mpeg",
        "ogg": "audio/ogg",
        "opus": "audio/ogg",
    }.get(ext, "audio/mp4")
    result = {
        "url": url,
        "headers": headers,
        "contentType": content_type,
        "duration": info.get("duration") if isinstance(info, dict) else None,
        "title": info.get("title") if isinstance(info, dict) else None,
    }
    warmed = _warm_stream_url(url, headers)
    _log(f"stream {video_id}: {'ready' if warmed else 'warm-up pending'}")
    _stream_cache[video_id] = (time.time(), result)
    _stream_cache.move_to_end(video_id)
    while len(_stream_cache) > MAX_STREAM_CACHE_ENTRIES:
        _stream_cache.popitem(last=False)
    return result


def _handle_get_stream(params: dict[str, Any]) -> dict[str, Any]:
    video_id = _require_video_id(params.get("videoId"))
    return _resolve_stream_url(video_id)

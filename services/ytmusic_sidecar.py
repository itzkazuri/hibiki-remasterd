#!/usr/bin/env python3
"""
Hibiki 2.0 YouTube Music JSON-RPC sidecar.

Communicates over stdin/stdout (one JSON object per line). All diagnostic logs
go to stderr so stdout stays strictly protocol-only. Uses the unofficial
`ytmusicapi` for metadata/search and `yt-dlp` + `ffmpeg` for downloads.
"""

from __future__ import annotations

import hmac
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import traceback
import unicodedata
from collections import OrderedDict
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

import requests
from ytmusicapi import YTMusic

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
PLAYLIST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
BROWSE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MOOD_PARAMS_RE = re.compile(r"^[\x21-\x7e]{1,1024}$")
AUTH_TOKEN_RE = re.compile(r"^[0-9a-f]{64}$")
INVALID_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
THUMBNAIL_SIZE_RE = re.compile(r"=w\d+-h\d+")
_DOWNLOAD_INDEX_FILE = ".hibiki-downloads.json"
_DOWNLOAD_INDEX_VERSION = 1
_DOWNLOAD_AUDIO_SUFFIXES = {
    ".m4a", ".mp3", ".aac", ".flac", ".wav", ".ogg", ".oga", ".opus", ".webm",
}
_DUPLICATE_DURATION_TOLERANCE = 5.0

_STREAM_CACHE_TTL_SECONDS = 20 * 60
_MAX_STREAM_CACHE_ENTRIES = 64
_stream_cache: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()
_yt_client: YTMusic | None = None

_VALID_SEARCH_FILTERS = {
    "songs",
    "videos",
    "albums",
    "artists",
    "playlists",
    "community_playlists",
    "featured_playlists",
}

_MAX_IMAGE_REDIRECTS = 3
_MAX_LOG_BYTES = 512 * 1024
_MAX_REQUEST_BYTES = 256 * 1024
_MAX_SEARCH_QUERY_CHARS = 256
_MAX_PLAYLIST_LIMIT = 5000
_MAX_COVER_BYTES = 8 * 1024 * 1024
_AUTH_TOKEN = ""
_LAUNCHER_EXECUTABLE: Path | None = None


def _clean_child_env() -> dict[str, str]:
    env = os.environ.copy()
    env.pop("HIBIKI_SIDECAR_TOKEN", None)
    return env


def _subprocess_kwargs(include_auth: bool = False) -> dict[str, Any]:
    env = _clean_child_env()
    if include_auth and _AUTH_TOKEN:
        env["HIBIKI_SIDECAR_TOKEN"] = _AUTH_TOKEN
    kwargs: dict[str, Any] = {"env": env}
    if sys.platform == "win32":
        kwargs["creationflags"] = 0x0800_0000  # CREATE_NO_WINDOW
    return kwargs


def _process_parent_pid(pid: int) -> int | None:
    try:
        if sys.platform.startswith("linux"):
            status = Path(f"/proc/{pid}/status").read_text(encoding="utf-8", errors="replace")
            for line in status.splitlines():
                if line.startswith("PPid:"):
                    return int(line.split(":", 1)[1].strip())
        if sys.platform == "win32":
            import ctypes
            from ctypes import wintypes

            class PROCESSENTRY32W(ctypes.Structure):
                _fields_ = [
                    ("dwSize", wintypes.DWORD),
                    ("cntUsage", wintypes.DWORD),
                    ("th32ProcessID", wintypes.DWORD),
                    ("th32DefaultHeapID", ctypes.c_void_p),
                    ("th32ModuleID", wintypes.DWORD),
                    ("cntThreads", wintypes.DWORD),
                    ("th32ParentProcessID", wintypes.DWORD),
                    ("pcPriClassBase", ctypes.c_long),
                    ("dwFlags", wintypes.DWORD),
                    ("szExeFile", wintypes.WCHAR * 260),
                ]

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
            kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
            kernel32.Process32FirstW.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(PROCESSENTRY32W),
            ]
            kernel32.Process32FirstW.restype = wintypes.BOOL
            kernel32.Process32NextW.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(PROCESSENTRY32W),
            ]
            kernel32.Process32NextW.restype = wintypes.BOOL
            kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
            kernel32.CloseHandle.restype = wintypes.BOOL
            snapshot = kernel32.CreateToolhelp32Snapshot(0x00000002, 0)
            invalid_handle = ctypes.c_void_p(-1).value
            if not snapshot or snapshot == invalid_handle:
                return None
            try:
                entry = PROCESSENTRY32W()
                entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
                if kernel32.Process32FirstW(snapshot, ctypes.byref(entry)):
                    while True:
                        if int(entry.th32ProcessID) == pid:
                            return int(entry.th32ParentProcessID) or None
                        if not kernel32.Process32NextW(snapshot, ctypes.byref(entry)):
                            break
            finally:
                kernel32.CloseHandle(snapshot)
        if sys.platform == "darwin":
            out = subprocess.run(
                ["ps", "-p", str(pid), "-o", "ppid="],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
                env=_clean_child_env(),
            )
            value = out.stdout.strip()
            if value.isdigit():
                return int(value) or None
    except Exception:  # noqa: BLE001 - process inspection is best effort
        return None
    return None


def _process_executable_path(pid: int) -> Path | None:
    try:
        if sys.platform.startswith("linux"):
            raw = os.readlink(f"/proc/{pid}/exe")
            if raw.endswith(" (deleted)"):
                raw = raw[: -len(" (deleted)")]
            return Path(raw)
        if sys.platform == "win32":
            import ctypes
            from ctypes import wintypes

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            kernel32.OpenProcess.restype = wintypes.HANDLE
            kernel32.QueryFullProcessImageNameW.argtypes = [
                wintypes.HANDLE,
                wintypes.DWORD,
                wintypes.LPWSTR,
                ctypes.POINTER(wintypes.DWORD),
            ]
            kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
            kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
            kernel32.CloseHandle.restype = wintypes.BOOL
            handle = kernel32.OpenProcess(0x1000, False, pid)
            if not handle:
                return None
            try:
                size = wintypes.DWORD(32768)
                buffer = ctypes.create_unicode_buffer(size.value)
                if kernel32.QueryFullProcessImageNameW(
                    handle, 0, buffer, ctypes.byref(size)
                ):
                    return Path(buffer.value)
            finally:
                kernel32.CloseHandle(handle)
        if sys.platform == "darwin":
            out = subprocess.run(
                ["ps", "-p", str(pid), "-o", "comm="],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
                env=_clean_child_env(),
            )
            value = out.stdout.strip()
            if value:
                return Path(value)
    except Exception:  # noqa: BLE001 - process inspection is best effort
        return None
    return None


def _launcher_executable() -> Path | None:
    """Find the app executable above our own PyInstaller bootloader."""
    pid: int | None = os.getppid()
    for _ in range(8):
        if not pid:
            return None
        executable = _process_executable_path(pid)
        if executable is None:
            return None
        name = executable.name.lower()
        if name not in {"ytpmusic", "ytpmusic.exe"}:
            return executable
        pid = _process_parent_pid(pid)
    return None


def _enforce_launch_security() -> None:
    global _AUTH_TOKEN, _LAUNCHER_EXECUTABLE
    raw_token = os.environ.pop("HIBIKI_SIDECAR_TOKEN", "")
    token = raw_token.strip().lower() if isinstance(raw_token, str) else ""
    if not AUTH_TOKEN_RE.fullmatch(token):
        _log("menolak start: token autentikasi sidecar tidak tersedia atau tidak valid")
        raise SystemExit(2)
    _AUTH_TOKEN = token
    _LAUNCHER_EXECUTABLE = _launcher_executable()

    # Packaged sidecars only run as children of the Hibiki app (or of another
    # sidecar process for the embedded yt-dlp helper). A standalone launch is
    # rejected before any protocol line is read.
    if getattr(sys, "frozen", False):
        launcher_name = (_LAUNCHER_EXECUTABLE.name if _LAUNCHER_EXECUTABLE else "").lower()
        if not (
            launcher_name.startswith("hibiki-20")
            or launcher_name.startswith("hibiki_20_lib")
        ):
            _log(
                "menolak start: proses induk tidak diizinkan "
                f"({launcher_name or 'tidak diketahui'})"
            )
            raise SystemExit(2)


def _is_allowed_image_host(host: str) -> bool:
    host = host.lower()
    return (
        host == "ytimg.com"
        or host.endswith(".ytimg.com")
        or host == "googleusercontent.com"
        or host.endswith(".googleusercontent.com")
        or host == "ggpht.com"
        or host.endswith(".ggpht.com")
    )


def _log_path() -> Path | None:
    """Best-effort log file so startup failures survive a missing stderr.

    GUI apps on Windows launch this sidecar without a console, so `sys.stderr`
    can be `None`. Logging to a file keeps those failures diagnosable.
    """
    try:
        if sys.platform == "win32":
            base = os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()
            return Path(base) / "hibiki-20" / "logs" / "ytpmusic.log"
        base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
        return Path(base) / "hibiki-20" / "logs" / "ytpmusic.log"
    except Exception:  # noqa: BLE001 - logging must never crash the sidecar
        return None


def _log(msg: str) -> None:
    line = f"[ytpmusic] {msg}"
    stream = sys.stderr
    if stream is not None:
        try:
            print(line, file=stream, flush=True)
        except Exception:  # noqa: BLE001 - broken/closed stderr pipe
            pass
    path = _log_path()
    if path is None:
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.is_file() and path.stat().st_size > _MAX_LOG_BYTES:
            path.replace(path.with_suffix(".log.old"))
        with path.open("a", encoding="utf-8", errors="replace") as handle:
            handle.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {line}\n")
    except Exception:  # noqa: BLE001 - logging must never crash the sidecar
        pass


def _configure_stdio() -> None:
    """Force UTF-8 on the protocol pipes.

    Windows pipes default to the ANSI code page, which raises
    `UnicodeEncodeError` as soon as a response contains Japanese text. That
    killed the sidecar mid-response and surfaced in the app as "sidecar
    menutup koneksi tanpa respons".
    """
    for stream, errors in (
        (sys.stdin, "replace"),
        (sys.stdout, "strict"),
        (sys.stderr, "replace"),
    ):
        if stream is None:
            continue
        try:
            stream.reconfigure(encoding="utf-8", errors=errors, newline="\n")
        except (AttributeError, ValueError, OSError):
            pass


def _build_client() -> YTMusic:
    global _yt_client
    if _yt_client is None:
        _yt_client = YTMusic()
    return _yt_client


def _clean_text(value: Any) -> str | None:
    if isinstance(value, str):
        text = value.strip()
        return text if text else None
    return None


def _clean_id(value: Any) -> str | None:
    return _clean_text(value)


def _clamp_int(value: Any, default: int, minimum: int, maximum: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(minimum, min(parsed, maximum))


def _ytimg_fallback(video_id: str | None) -> str | None:
    if video_id and VIDEO_ID_RE.fullmatch(video_id):
        return f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    return None


def _normalize_thumbnail_url(url: Any) -> str | None:
    if not isinstance(url, str):
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    if cleaned.startswith("//"):
        cleaned = f"https:{cleaned}"
    elif cleaned.startswith("http://"):
        cleaned = f"https://{cleaned[len('http://'):]}"
    parsed = urlsplit(cleaned)
    host = (parsed.hostname or "").lower()
    if (
        parsed.scheme != "https"
        or parsed.port not in (None, 443)
        or not host
        or not _is_allowed_image_host(host)
    ):
        return None
    return cleaned


def _best_thumbnail_from_list(thumbs: Any) -> str | None:
    if not isinstance(thumbs, list):
        return None
    best_url: str | None = None
    best_area = -1
    for entry in thumbs:
        if not isinstance(entry, dict):
            continue
        url = _normalize_thumbnail_url(entry.get("url"))
        if not url:
            continue
        width = entry.get("width")
        height = entry.get("height")
        if isinstance(width, (int, float)) and isinstance(height, (int, float)):
            area = int(width) * int(height)
        else:
            area = 0
        # Prefer the largest entry; break ties in favor of later entries.
        if area >= best_area:
            best_area = area
            best_url = url
    return best_url


def _is_allowed_image_url(value: str) -> bool:
    parsed = urlsplit(value)
    host = (parsed.hostname or "").lower()
    return (
        parsed.scheme == "https"
        and parsed.port in (None, 443)
        and bool(host)
        and _is_allowed_image_host(host)
    )


def _yt_dlp_command() -> list[str]:
    if getattr(sys, "frozen", False):
        return [sys.executable, "--yt-dlp"]
    return [sys.executable, "-m", "yt_dlp"]


def _require_video_id(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("ID video YouTube Music tidak valid.")
    video_id = value.strip()
    if not VIDEO_ID_RE.fullmatch(video_id):
        raise ValueError("ID video YouTube Music tidak valid.")
    return video_id


def _require_matching_id(
    value: Any,
    pattern: re.Pattern[str],
    message: str,
) -> str:
    if not isinstance(value, str):
        raise ValueError(message)
    cleaned = value.strip()
    if not pattern.fullmatch(cleaned):
        raise ValueError(message)
    return cleaned


def _require_download_dir(value: Any) -> Path:
    if not isinstance(value, str):
        raise ValueError("Folder tujuan unduhan tidak tersedia.")
    raw = value.strip()
    if not raw or len(raw) > 4096 or "\x00" in raw:
        raise ValueError("Folder tujuan unduhan tidak valid.")
    candidate = Path(raw).expanduser()
    if not candidate.is_absolute():
        raise ValueError("Folder tujuan unduhan harus berupa path absolut.")
    try:
        resolved = candidate.resolve(strict=False)
        home = Path.home().resolve(strict=True)
    except OSError as exc:
        raise ValueError("Folder tujuan unduhan tidak dapat diverifikasi.") from exc
    if resolved.name.lower() != "hibiki" or not resolved.is_relative_to(home):
        raise ValueError("Folder tujuan unduhan berada di luar folder yang diizinkan.")
    return resolved


def _ffmpeg_executable_name() -> str:
    return "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"


def _managed_ffmpeg_candidates() -> list[Path]:
    name = _ffmpeg_executable_name()
    candidates: list[Path] = []
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA")
        if local:
            candidates.append(Path(local) / "Hibiki" / name)
    base = _LAUNCHER_EXECUTABLE.parent if _LAUNCHER_EXECUTABLE else None
    if base is not None:
        candidates.extend(
            [
                base / name,
                base / "resources" / name,
                base / "binaries" / name,
            ]
        )
    for directory in os.environ.get("PATH", "").split(os.pathsep):
        if directory:
            candidates.append(Path(directory) / name)
    return candidates


def _resolve_ffmpeg(value: Any = None) -> str:
    allowed: list[Path] = []
    for candidate in _managed_ffmpeg_candidates():
        try:
            if candidate.is_file():
                resolved = candidate.resolve(strict=True)
                if resolved not in allowed:
                    allowed.append(resolved)
        except OSError:
            continue
    if isinstance(value, str):
        raw = value.strip()
        if raw and "\x00" not in raw:
            requested = Path(raw).expanduser()
            if requested.name.lower() in {"ffmpeg", "ffmpeg.exe"} and requested.is_absolute():
                try:
                    resolved = requested.resolve(strict=True)
                    if resolved in allowed:
                        return str(resolved)
                except OSError:
                    pass
    if allowed:
        return str(allowed[0])
    raise ValueError("ffmpeg tidak ditemukan. Pasang ffmpeg agar lagu bisa diproses.")


def _pick_thumbnail(
    item: dict[str, Any],
    fallback_thumbnail: str | None = None,
) -> str | None:
    best = _best_thumbnail_from_list(item.get("thumbnails"))
    if best:
        return best
    nested = item.get("thumbnail")
    if isinstance(nested, dict):
        best = _best_thumbnail_from_list(nested.get("thumbnails"))
        if best:
            return best
        direct = _normalize_thumbnail_url(nested.get("url"))
        if direct:
            return direct
    elif isinstance(nested, str):
        direct = _normalize_thumbnail_url(nested)
        if direct:
            return direct
    elif isinstance(nested, list):
        best = _best_thumbnail_from_list(nested)
        if best:
            return best
    normalized_fallback = _normalize_thumbnail_url(fallback_thumbnail)
    if normalized_fallback:
        return normalized_fallback
    return _ytimg_fallback(_clean_id(item.get("videoId")))


def _join_artists(item: dict[str, Any]) -> str:
    artists = item.get("artists")
    if isinstance(artists, list):
        names = [
            a["name"].strip()
            for a in artists
            if isinstance(a, dict) and isinstance(a.get("name"), str) and a["name"].strip()
        ]
        if names:
            return ", ".join(names)
    elif isinstance(artists, str) and artists.strip():
        return artists.strip()
    author = item.get("author")
    if isinstance(author, dict):
        name = _clean_text(author.get("name"))
        if name:
            return name
    elif isinstance(author, str) and author.strip():
        return author.strip()
    return ""


def _normalize_item(
    item: dict[str, Any],
    fallback_thumbnail: str | None = None,
) -> dict[str, Any]:
    album_obj = item.get("album")
    if isinstance(album_obj, dict):
        album_name = _clean_text(album_obj.get("name"))
    elif isinstance(album_obj, str):
        album_name = _clean_text(album_obj)
    else:
        album_name = None
    video_id = _clean_id(item.get("videoId"))
    browse_id = _clean_id(item.get("browseId"))
    playlist_id = _clean_id(item.get("playlistId"))
    raw_type = _clean_text(item.get("resultType")) or _clean_text(item.get("category"))
    if raw_type:
        result_type = raw_type
    elif playlist_id:
        result_type = "playlist"
    elif video_id:
        result_type = "song"
    elif isinstance(browse_id, str) and browse_id.startswith("MPRE"):
        result_type = "album"
    elif isinstance(browse_id, str) and browse_id:
        result_type = "artist"
    else:
        result_type = "song"
    duration_seconds = item.get("duration_seconds")
    if not isinstance(duration_seconds, (int, float)):
        duration_seconds = item.get("durationSeconds")
    return {
        "videoId": video_id,
        "browseId": browse_id,
        "playlistId": playlist_id,
        "title": _clean_text(item.get("title")) or _clean_text(item.get("name")) or "Tanpa judul",
        "artists": _join_artists(item),
        "album": album_name,
        "duration": _clean_text(item.get("duration")),
        "durationSeconds": (
            int(duration_seconds)
            if isinstance(duration_seconds, (int, float))
            else None
        ),
        "resultType": result_type,
        "thumbnail": _pick_thumbnail(item, fallback_thumbnail=fallback_thumbnail),
        "views": _clean_text(item.get("views")),
        "description": _clean_text(item.get("description")),
    }


def _handle_search(params: dict[str, Any]) -> dict[str, Any]:
    raw_query = params.get("query")
    if raw_query is None:
        return {"items": []}
    if not isinstance(raw_query, str):
        raise ValueError("Kata kunci pencarian tidak valid.")
    query = raw_query.strip()
    if not query:
        return {"items": []}
    if len(query) > _MAX_SEARCH_QUERY_CHARS or any(
        ord(char) < 32 and char not in "\t\n\r" for char in query
    ):
        raise ValueError("Kata kunci pencarian tidak valid.")
    raw_filter = params.get("filter")
    if raw_filter is not None and not isinstance(raw_filter, str):
        raise ValueError("Filter pencarian tidak valid.")
    filter_type = _clean_text(raw_filter)
    filter_type = filter_type if filter_type in _VALID_SEARCH_FILTERS else None
    limit = _clamp_int(params.get("limit"), default=20, minimum=1, maximum=100)
    yt = _build_client()
    raw = yt.search(query, filter=filter_type, limit=limit)
    items = [_normalize_item(x) for x in (raw or []) if isinstance(x, dict)]
    return {"items": items}


def _handle_get_home(params: dict[str, Any]) -> dict[str, Any]:
    limit = _clamp_int(params.get("limit"), default=8, minimum=1, maximum=50)
    yt = _build_client()
    sections_raw = yt.get_home(limit=limit)
    sections = []
    for sec in sections_raw or []:
        if not isinstance(sec, dict):
            continue
        contents = sec.get("contents") or []
        items = [_normalize_item(x) for x in contents if isinstance(x, dict)]
        if items:
            sections.append(
                {"title": _clean_text(sec.get("title")) or "Rekomendasi", "items": items}
            )
    return {"sections": sections}


def _normalize_categories(values: Any) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    if not isinstance(values, list):
        return out
    for entry in values:
        if not isinstance(entry, dict):
            continue
        title = entry.get("title")
        params = entry.get("params")
        if (
            isinstance(title, str)
            and title.strip()
            and len(title) <= 200
            and isinstance(params, str)
            and MOOD_PARAMS_RE.fullmatch(params)
        ):
            out.append({"title": title.strip(), "params": params})
    return out


def _handle_get_mood_categories(_params: dict[str, Any]) -> dict[str, Any]:
    yt = _build_client()
    cats = yt.get_mood_categories()
    cats = cats if isinstance(cats, dict) else {}
    return {
        "moods": _normalize_categories(cats.get("Moods & moments")),
        "genres": _normalize_categories(cats.get("Genres")),
    }


def _handle_get_mood_playlists(params: dict[str, Any]) -> dict[str, Any]:
    mood_params_value = params.get("params")
    if not isinstance(mood_params_value, str):
        raise ValueError("Kategori suasana tidak valid.")
    mood_params = mood_params_value.strip()
    if not MOOD_PARAMS_RE.fullmatch(mood_params):
        raise ValueError("Kategori suasana tidak valid.")
    yt = _build_client()
    raw = yt.get_mood_playlists(mood_params)
    items = [
        _normalize_item(x)
        for x in (raw or [])
        if isinstance(x, dict) and (x.get("playlistId") or x.get("videoId"))
    ]
    return {"items": items}


def _handle_get_playlist(params: dict[str, Any]) -> dict[str, Any]:
    playlist_id = _require_matching_id(
        params.get("playlistId"),
        PLAYLIST_ID_RE,
        "ID playlist YouTube Music tidak valid.",
    )
    requested_limit = params.get("limit", 100)
    limit: int | None
    try:
        parsed_limit = int(requested_limit) if requested_limit is not None else 0
    except (TypeError, ValueError):
        parsed_limit = 100
    if parsed_limit <= 0:
        limit = None
    else:
        limit = min(parsed_limit, _MAX_PLAYLIST_LIMIT)
    yt = _build_client()
    res = yt.get_playlist(playlist_id, limit=limit)
    if not isinstance(res, dict):
        raise ValueError("Playlist YouTube Music tidak dapat dibaca.")
    playlist_cover = _pick_thumbnail(res)
    tracks = res.get("tracks") or []
    items = [
        _normalize_item(item, fallback_thumbnail=playlist_cover)
        for item in tracks
        if isinstance(item, dict) and _clean_id(item.get("videoId"))
    ]
    author_raw = res.get("author")
    if isinstance(author_raw, dict):
        author = _clean_text(author_raw.get("name"))
    else:
        author = _clean_text(author_raw)
    return {
        "title": _clean_text(res.get("title")) or "Playlist",
        "author": author,
        "thumbnail": playlist_cover,
        "items": items,
    }


def _handle_get_album(params: dict[str, Any]) -> dict[str, Any]:
    browse_id = _require_matching_id(
        params.get("browseId"),
        BROWSE_ID_RE,
        "ID album YouTube Music tidak valid.",
    )
    yt = _build_client()
    res = yt.get_album(browse_id)
    if not isinstance(res, dict):
        raise ValueError("Album YouTube Music tidak dapat dibaca.")
    album_cover = _pick_thumbnail(res)
    tracks = res.get("tracks") or []
    items = [
        _normalize_item(item, fallback_thumbnail=album_cover)
        for item in tracks
        if isinstance(item, dict) and _clean_id(item.get("videoId"))
    ]
    artist_text = _join_artists(res) or None
    return {
        "title": _clean_text(res.get("title")) or "Album",
        "artists": artist_text,
        "thumbnail": album_cover,
        "items": items,
    }


# --- Streaming (direct play; rate-limit prone) --------------------------------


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
    if cached and now - cached[0] < _STREAM_CACHE_TTL_SECONDS:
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
            "yt-dlp tidak ditemukan. Pasang yt-dlp agar lagu YouTube Music bisa diputar."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise ValueError("Waktu habis saat mengambil audio dari YouTube Music.") from exc

    if proc.returncode != 0:
        lines = [line.strip() for line in (proc.stderr or "").splitlines() if line.strip()]
        last = lines[-1] if lines else "yt-dlp gagal mengekstrak audio."
        raise ValueError(f"Tidak dapat memutar lagu ini: {last[:240]}")

    try:
        info = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ValueError("Respons yt-dlp tidak dapat dibaca.") from exc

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
        raise ValueError("yt-dlp tidak mengembalikan URL audio yang valid.")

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
    _log(f"stream {video_id}: {'siap' if warmed else 'warm-up tertunda'}")
    _stream_cache[video_id] = (time.time(), result)
    _stream_cache.move_to_end(video_id)
    while len(_stream_cache) > _MAX_STREAM_CACHE_ENTRIES:
        _stream_cache.popitem(last=False)
    return result


def _handle_get_stream(params: dict[str, Any]) -> dict[str, Any]:
    video_id = _require_video_id(params.get("videoId"))
    return _resolve_stream_url(video_id)


def _is_googlevideo_url(value: str) -> bool:
    parsed = urlsplit(value)
    host = (parsed.hostname or "").lower()
    return (
        parsed.scheme == "https"
        and parsed.port in (None, 443)
        and (host == "googlevideo.com" or host.endswith(".googlevideo.com"))
    )


# --- Downloads (yt-dlp + ffmpeg, metadata via unofficial YouTube Music API) ---


def _sanitize_filename(name: str, max_len: int = 120) -> str:
    cleaned = INVALID_FILENAME_CHARS.sub(" ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip(" .")
    return cleaned or "YouTube Music"


def _unique_output_path(directory: Path, stem: str, suffix: str = ".m4a") -> Path:
    candidate = directory / f"{stem}{suffix}"
    counter = 2
    while candidate.exists():
        candidate = directory / f"{stem} ({counter}){suffix}"
        counter += 1
    return candidate


def _normalize_match_text(value: Any) -> str:
    if value is None:
        return ""
    text = unicodedata.normalize("NFKC", str(value)).casefold()
    return " ".join("".join(ch if ch.isalnum() else " " for ch in text).split())


def _as_duration(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 else None


def _durations_close(left: Any, right: Any) -> bool:
    a = _as_duration(left)
    b = _as_duration(right)
    if a is None or b is None:
        return True
    return abs(a - b) <= _DUPLICATE_DURATION_TOLERANCE


def _load_download_index(directory: Path) -> dict[str, dict[str, Any]]:
    index_path = directory / _DOWNLOAD_INDEX_FILE
    try:
        raw = json.loads(index_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    downloads = raw.get("downloads") if isinstance(raw, dict) else None
    if not isinstance(downloads, dict):
        return {}
    entries: dict[str, dict[str, Any]] = {}
    try:
        directory_resolved = directory.resolve(strict=True)
    except OSError:
        return {}
    for video_id, entry in downloads.items():
        if not isinstance(entry, dict):
            continue
        file_name = entry.get("fileName")
        raw_path = entry.get("path")
        candidate: Path | None = None
        if isinstance(raw_path, str) and raw_path and "\x00" not in raw_path:
            candidate = Path(raw_path).expanduser()
            if not candidate.is_absolute():
                candidate = directory_resolved / candidate
            try:
                candidate = candidate.resolve(strict=True)
            except OSError:
                candidate = None
        if (
            candidate is None
            and isinstance(file_name, str)
            and file_name
            and "\x00" not in file_name
            and "/" not in file_name
            and "\\" not in file_name
            and file_name not in {".", ".."}
        ):
            try:
                local = (directory_resolved / file_name).resolve(strict=True)
                candidate = local if local.parent == directory_resolved else None
            except OSError:
                candidate = None
        if (
            candidate is None
            or not candidate.is_file()
            or not candidate.is_relative_to(directory_resolved)
        ):
            continue
        cleaned = dict(entry)
        cleaned["videoId"] = str(entry.get("videoId") or video_id)
        cleaned["path"] = str(candidate)
        cleaned["fileName"] = candidate.name
        entries[str(video_id)] = cleaned
    return entries


def _save_download_index(directory: Path, entries: dict[str, dict[str, Any]]) -> None:
    target = directory / _DOWNLOAD_INDEX_FILE
    temp = directory / f"{_DOWNLOAD_INDEX_FILE}.tmp"
    try:
        temp.write_text(
            json.dumps(
                {"version": _DOWNLOAD_INDEX_VERSION, "downloads": entries},
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        temp.replace(target)
    except OSError as exc:
        _log(f"gagal menyimpan indeks unduhan: {exc}")


def _download_entry_matches(
    entry: dict[str, Any],
    video_id: str,
    title_key: str,
    artist_key: str,
    duration: Any,
) -> bool:
    if str(entry.get("videoId") or "") == video_id:
        return True
    if not title_key or not artist_key:
        return False
    if _normalize_match_text(entry.get("title")) != title_key:
        return False
    if _normalize_match_text(entry.get("artist")) != artist_key:
        return False
    return _durations_close(entry.get("duration"), duration)


def _find_existing_download(
    directory: Path,
    entries: dict[str, dict[str, Any]],
    video_id: str,
    title: str,
    artist: str,
    album: str,
    year: Any,
    duration: Any,
) -> dict[str, Any] | None:
    title_key = _normalize_match_text(title)
    artist_key = _normalize_match_text(artist)
    for entry in entries.values():
        if _download_entry_matches(entry, video_id, title_key, artist_key, duration):
            return entry

    # Older downloads predate the index file. Their filenames follow the same
    # "Artist - Title.m4a" / "Title.m4a" convention, so match those too.
    expected_stems = set()
    if artist_key and artist_key != _normalize_match_text("YouTube Music"):
        expected_stems.add(
            _normalize_match_text(_sanitize_filename(f"{artist} - {title}"))
        )
    expected_stems.add(_normalize_match_text(_sanitize_filename(title)))
    expected_stems.discard("")
    if not expected_stems:
        return None

    known_paths: set[Path] = set()
    for entry in entries.values():
        raw = entry.get("path")
        if isinstance(raw, str) and raw:
            try:
                known_paths.add(Path(raw).resolve())
            except OSError:
                pass
    try:
        files = sorted(directory.iterdir())
    except OSError:
        return None
    for path in files:
        if (
            not path.is_file()
            or path.name.startswith(".")
            or path.suffix.lower() not in _DOWNLOAD_AUDIO_SUFFIXES
        ):
            continue
        try:
            if path.resolve() in known_paths:
                continue
        except OSError:
            continue
        stem = re.sub(r"\s*\(\d+\)$", "", path.stem)
        if _normalize_match_text(stem) not in expected_stems:
            continue
        try:
            downloaded_at = int(path.stat().st_mtime * 1000)
        except OSError:
            downloaded_at = 0
        entry = {
            "videoId": video_id,
            "path": str(path),
            "fileName": path.name,
            "title": title,
            "artist": artist,
            "album": album,
            "year": year,
            "duration": duration,
            "downloadedAt": downloaded_at,
        }
        entries[video_id] = entry
        return entry
    return None


def _handle_list_downloads(params: dict[str, Any]) -> dict[str, Any]:
    raw_dir = params.get("outputDir")
    if raw_dir is None or (isinstance(raw_dir, str) and not raw_dir.strip()):
        return {"songs": []}
    try:
        out_dir = _require_download_dir(raw_dir)
    except ValueError:
        return {"songs": []}
    if not out_dir.is_dir():
        return {"songs": []}
    entries = _load_download_index(out_dir)

    def downloaded_at(item: dict[str, Any]) -> int:
        try:
            return int(item.get("downloadedAt") or 0)
        except (TypeError, ValueError):
            return 0

    songs = sorted(entries.values(), key=downloaded_at, reverse=True)
    return {"songs": songs}


def _upgrade_thumbnail_url(url: str | None) -> str | None:
    if not url:
        return None
    return THUMBNAIL_SIZE_RE.sub("=w1200-h1200", url)


def _collect_song_metadata(yt: YTMusic, video_id: str) -> dict[str, Any]:
    title: str | None = None
    artist = ""
    album: str | None = None
    year: str | None = None
    duration: float | None = None
    video_thumb: str | None = None
    track_thumb: str | None = None

    try:
        watch = yt.get_watch_playlist(video_id, limit=1)
        tracks = watch.get("tracks") if isinstance(watch, dict) else None
        track = next(
            (
                t
                for t in (tracks or [])
                if isinstance(t, dict) and t.get("videoId") == video_id
            ),
            None,
        )
        if track is None and isinstance(tracks, list) and tracks:
            track = tracks[0] if isinstance(tracks[0], dict) else None
        if isinstance(track, dict):
            title = track.get("title") or title
            artist = _join_artists(track) or artist
            album_obj = track.get("album")
            if isinstance(album_obj, dict) and album_obj.get("name"):
                album = str(album_obj["name"])
            elif isinstance(album_obj, str) and album_obj:
                album = album_obj
            if track.get("year"):
                year = str(track["year"])
            if isinstance(track.get("duration_seconds"), (int, float)):
                duration = float(track["duration_seconds"])
            track_thumb = _pick_thumbnail(track)
    except Exception as exc:  # noqa: BLE001 - metadata lookup falls back to get_song
        _log(f"get_watch_playlist gagal untuk {video_id}: {type(exc).__name__}: {exc}")

    try:
        song = yt.get_song(video_id)
        details = song.get("videoDetails") if isinstance(song, dict) else None
        if isinstance(details, dict):
            title = title or (str(details["title"]) if details.get("title") else None)
            artist = artist or str(details.get("author") or "")
            raw_duration = details.get("lengthSeconds")
            if duration is None and raw_duration is not None:
                try:
                    duration = float(raw_duration)
                except (TypeError, ValueError):
                    pass
            video_thumb = _pick_thumbnail(details)
    except Exception as exc:  # noqa: BLE001 - download continues with partial metadata
        _log(f"get_song gagal untuk {video_id}: {type(exc).__name__}: {exc}")

    return {
        "title": title,
        "artist": artist,
        "album": album,
        "year": year,
        "duration": duration,
        "thumbnail": _upgrade_thumbnail_url(video_thumb or track_thumb)
        or _ytimg_fallback(video_id),
    }


def _download_cover(url: str | None, dest: Path, fallback_url: str | None = None) -> bool:
    headers = {"User-Agent": BROWSER_USER_AGENT}
    for candidate in (url, fallback_url):
        current = _normalize_thumbnail_url(candidate)
        if not current or not _is_allowed_image_url(current):
            continue
        for _ in range(_MAX_IMAGE_REDIRECTS + 1):
            try:
                resp = requests.get(
                    current,
                    headers=headers,
                    timeout=15,
                    allow_redirects=False,
                    stream=True,
                )
            except requests.RequestException as exc:
                _log(f"gagal mengunduh cover {current}: {exc}")
                break
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("Location")
                resp.close()
                if not location:
                    break
                next_url = _normalize_thumbnail_url(urljoin(current, location))
                if not next_url or not _is_allowed_image_url(next_url):
                    break
                current = next_url
                continue
            content_type = resp.headers.get("Content-Type", "").lower()
            if resp.status_code == 200 and content_type.startswith("image/"):
                chunks: list[bytes] = []
                total = 0
                try:
                    for chunk in resp.iter_content(64 * 1024):
                        if not chunk:
                            continue
                        total += len(chunk)
                        if total > _MAX_COVER_BYTES:
                            chunks.clear()
                            break
                        chunks.append(chunk)
                except requests.RequestException:
                    chunks.clear()
                finally:
                    resp.close()
                if chunks:
                    dest.write_bytes(b"".join(chunks))
                    return True
            else:
                resp.close()
            break
    return False


def _run_ffmpeg(
    source: Path,
    cover: Path | None,
    output: Path,
    meta: dict[str, Any],
    video_id: str,
    ffmpeg_path: str | None = None,
) -> None:
    binary = _resolve_ffmpeg(ffmpeg_path)
    metadata_args = [
        "-metadata",
        f"title={meta['title']}",
        "-metadata",
        f"artist={meta['artist']}",
        "-metadata",
        f"album={meta['album']}",
        "-metadata",
        f"album_artist={meta['artist']}",
    ]
    if meta.get("year"):
        metadata_args += ["-metadata", f"date={meta['year']}"]
    metadata_args += ["-metadata", f"comment=https://music.youtube.com/watch?v={video_id}"]

    def build(with_cover: bool) -> list[str]:
        cmd = [binary, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source)]
        if with_cover and cover is not None:
            cmd += ["-i", str(cover), "-map", "0:a:0", "-map", "1:v:0", "-c:a", "copy"]
            cmd += ["-c:v", "mjpeg", "-disposition:v:0", "attached_pic"]
            cmd += ["-metadata:s:v:0", "title=Album cover", "-metadata:s:v:0", "comment=Cover (front)"]
        else:
            cmd += ["-map", "0:a:0", "-c:a", "copy"]
        return cmd + metadata_args + ["-movflags", "+faststart", str(output)]

    attempts = [True, False] if cover is not None and cover.is_file() else [False]
    last_error = ""
    for with_cover in attempts:
        proc = subprocess.run(
            build(with_cover),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            check=False,
            **_subprocess_kwargs(),
        )
        if proc.returncode == 0 and output.is_file() and output.stat().st_size > 0:
            return
        stderr_lines = [line.strip() for line in (proc.stderr or "").splitlines() if line.strip()]
        last_error = stderr_lines[-1] if stderr_lines else f"kode keluar {proc.returncode}"
        _log(f"ffmpeg gagal (cover={with_cover}): {last_error}")
        if output.exists():
            try:
                output.unlink()
            except OSError:
                pass
    raise ValueError(f"Gagal memproses audio dengan ffmpeg: {last_error[:200]}")


def _handle_download_song(params: dict[str, Any]) -> dict[str, Any]:
    video_id = _require_video_id(params.get("videoId"))
    out_dir = _require_download_dir(params.get("outputDir"))
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ValueError(f"Tidak dapat membuat folder unduhan: {exc}") from exc
    if not out_dir.is_dir():
        raise ValueError("Folder tujuan unduhan tidak valid.")

    # The index lets an already-downloaded video be detected instantly, even
    # before metadata/network or ffmpeg availability is checked.
    entries = _load_download_index(out_dir)
    exact = entries.get(video_id)
    if exact is not None and str(exact.get("videoId") or video_id) == video_id:
        existing_path = Path(exact["path"])
        _log(f"duplikat: {video_id} -> {existing_path.name}")
        return {
            "path": str(existing_path),
            "fileName": existing_path.name,
            "title": str(exact.get("title") or video_id),
            "artist": str(exact.get("artist") or "YouTube Music"),
            "album": str(exact.get("album") or "YouTube Music"),
            "year": exact.get("year"),
            "duration": exact.get("duration"),
            "duplicate": True,
        }

    ffmpeg_path = _resolve_ffmpeg(params.get("ffmpegPath"))

    yt = _build_client()
    raw_meta = _collect_song_metadata(yt, video_id)
    title = str(raw_meta.get("title") or "").strip() or video_id
    artist = str(raw_meta.get("artist") or "").strip() or "YouTube Music"
    album = str(raw_meta.get("album") or "").strip() or "YouTube Music"
    year = raw_meta.get("year")
    duration = raw_meta.get("duration")
    thumbnail = raw_meta.get("thumbnail")

    existing = _find_existing_download(
        out_dir, entries, video_id, title, artist, album, year, duration
    )
    if existing is not None:
        existing_video_id = str(existing.get("videoId") or "")
        if entries.get(video_id) is not existing or existing_video_id != video_id:
            alias = dict(existing)
            alias.update(
                {
                    "videoId": video_id,
                    "title": title,
                    "artist": artist,
                    "album": album,
                    "year": year,
                    "duration": duration,
                }
            )
            entries[video_id] = alias
        # Persist even when the match came from a legacy file on disk so the
        # next lookup is an instant index hit.
        _save_download_index(out_dir, entries)
        existing_path = Path(existing["path"])
        _log(f"duplikat: {video_id} -> {existing_path.name}")
        return {
            "path": str(existing_path),
            "fileName": existing_path.name,
            "title": title,
            "artist": artist,
            "album": album,
            "year": year,
            "duration": duration,
            "duplicate": True,
        }

    with tempfile.TemporaryDirectory(prefix="hibiki-ytdl-") as tmp:
        tmp_dir = Path(tmp)
        cmd = _yt_dlp_command()
        cmd += ["--ffmpeg-location", ffmpeg_path]
        cmd += [
            "-f",
            "bestaudio/best",
            "-x",
            "--audio-format",
            "m4a",
            "--audio-quality",
            "0",
            "--no-playlist",
            "--no-progress",
            "--no-warnings",
            "--retries",
            "3",
            "-o",
            str(tmp_dir / "source.%(ext)s"),
            f"https://music.youtube.com/watch?v={video_id}",
        ]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=180,
                check=False,
                **_subprocess_kwargs(
                    include_auth=cmd[0] == sys.executable and "--yt-dlp" in cmd
                ),
            )
        except FileNotFoundError as exc:
            raise ValueError(
                "yt-dlp tidak ditemukan. Pasang yt-dlp agar lagu bisa diunduh."
            ) from exc
        except subprocess.TimeoutExpired as exc:
            raise ValueError("Waktu habis saat mengunduh lagu dari YouTube Music.") from exc

        if proc.returncode != 0:
            lines = [line.strip() for line in (proc.stderr or "").splitlines() if line.strip()]
            last = lines[-1] if lines else "yt-dlp gagal mengunduh audio."
            raise ValueError(f"Gagal mengunduh lagu: {last[:240]}")

        source = tmp_dir / "source.m4a"
        if not source.is_file():
            candidates = sorted(
                p for p in tmp_dir.iterdir() if p.is_file() and p.stem == "source"
            )
            if not candidates:
                raise ValueError("yt-dlp tidak menghasilkan file audio.")
            source = candidates[0]

        cover_path: Path | None = None
        if thumbnail:
            cover_file = tmp_dir / "cover.jpg"
            if _download_cover(
                thumbnail, cover_file, f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
            ):
                cover_path = cover_file

        filename_stem = (
            f"{artist} - {title}" if artist != "YouTube Music" else title
        )
        final_path = _unique_output_path(out_dir, _sanitize_filename(filename_stem))
        _run_ffmpeg(
            source,
            cover_path,
            final_path,
            {"title": title, "artist": artist, "album": album, "year": year},
            video_id,
            ffmpeg_path,
        )
        _log(f"terunduh: {video_id} -> {final_path.name}")

    entries = _load_download_index(out_dir)
    entries[video_id] = {
        "videoId": video_id,
        "path": str(final_path),
        "fileName": final_path.name,
        "title": title,
        "artist": artist,
        "album": album,
        "year": year,
        "duration": duration,
        "downloadedAt": int(time.time() * 1000),
    }
    _save_download_index(out_dir, entries)

    return {
        "path": str(final_path),
        "fileName": final_path.name,
        "title": title,
        "artist": artist,
        "album": album,
        "year": year,
        "duration": duration,
        "duplicate": False,
    }


METHODS = {
    "ping": lambda _p: {"ok": True},
    "search": _handle_search,
    "get_home": _handle_get_home,
    "get_mood_categories": _handle_get_mood_categories,
    "get_mood_playlists": _handle_get_mood_playlists,
    "get_playlist": _handle_get_playlist,
    "get_album": _handle_get_album,
    "get_stream": _handle_get_stream,
    "download_song": _handle_download_song,
    "list_downloads": _handle_list_downloads,
}


def _protocol_streams() -> tuple[Any, Any]:
    """Use the raw byte streams so no locale encoding is involved."""
    return getattr(sys.stdin, "buffer", sys.stdin), getattr(sys.stdout, "buffer", sys.stdout)


def _read_request_line(stream: Any) -> str | None:
    raw = stream.readline(_MAX_REQUEST_BYTES + 1)
    if not raw:
        return None
    if len(raw) > _MAX_REQUEST_BYTES:
        raise ValueError("Permintaan sidecar terlalu besar.")
    if isinstance(raw, bytes):
        return raw.decode("utf-8", "replace")
    return str(raw)


def _write_response(stream: Any, resp: dict[str, Any]) -> None:
    payload = json.dumps(resp, ensure_ascii=False) + "\n"
    try:
        stream.write(payload.encode("utf-8", "replace"))
    except TypeError:
        # Text stream fallback (should not happen with the byte streams above).
        stream.write(payload)
    stream.flush()


def _handle_line(line: str) -> dict[str, Any]:
    req_id: Any = None
    try:
        req = json.loads(line)
        if not isinstance(req, dict):
            raise ValueError("Format permintaan sidecar tidak valid.")
        parsed_id = req.get("id")
        if parsed_id is not None and (
            not isinstance(parsed_id, int)
            or isinstance(parsed_id, bool)
            or parsed_id < 0
        ):
            raise ValueError("ID permintaan sidecar tidak valid.")
        req_id = parsed_id

        token = req.get("token")
        if (
            not _AUTH_TOKEN
            or not isinstance(token, str)
            or not hmac.compare_digest(token.lower(), _AUTH_TOKEN)
        ):
            return {
                "id": req_id,
                "result": None,
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "Sidecar tidak terautentikasi.",
                },
            }

        method = req.get("method")
        if not isinstance(method, str) or len(method) > 64 or method not in METHODS:
            return {
                "id": req_id,
                "result": None,
                "error": {
                    "code": "UNKNOWN_METHOD",
                    "message": f"Method tidak dikenal: {str(method)[:64]}",
                },
            }
        raw_params = req.get("params")
        if raw_params is None:
            params: dict[str, Any] = {}
        elif isinstance(raw_params, dict):
            params = raw_params
        else:
            raise ValueError("Parameter permintaan sidecar harus berupa objek.")
        result = METHODS[method](params)
        return {"id": req_id, "result": result, "error": None}
    except ValueError as exc:
        return {
            "id": req_id,
            "result": None,
            "error": {"code": "INVALID_REQUEST", "message": str(exc)},
        }
    except Exception as exc:  # noqa: BLE001
        _log(f"error in request {req_id}: {type(exc).__name__}: {exc}")
        return {
            "id": req_id,
            "result": None,
            "error": {"code": "YTMUSIC_ERROR", "message": str(exc)},
        }


def main() -> None:
    stdin, stdout = _protocol_streams()
    if stdin is None or stdout is None:
        _log("stdin/stdout tidak tersedia; sidecar tidak dapat berjalan")
        return
    _log("started")
    while True:
        try:
            raw_line = _read_request_line(stdin)
        except (OSError, ValueError) as exc:
            _log(f"gagal membaca stdin: {exc}")
            break
        if raw_line is None:
            break
        line = raw_line.strip()
        if not line:
            continue
        resp = _handle_line(line)
        try:
            _write_response(stdout, resp)
        except (OSError, ValueError) as exc:
            _log(f"gagal menulis respons: {exc}")
            break
    _log("stopped")


if __name__ == "__main__":
    _configure_stdio()
    try:
        _enforce_launch_security()
        if len(sys.argv) > 1 and sys.argv[1] == "--yt-dlp":
            import yt_dlp

            sys.argv = [sys.argv[0], *sys.argv[2:]]
            yt_dlp.main()
        else:
            main()
    except SystemExit:
        raise
    except BaseException:  # noqa: BLE001 - never die silently
        _log("fatal:\n" + traceback.format_exc())
        raise

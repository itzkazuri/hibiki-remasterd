"""Shared validation, text normalization, filename, and tool discovery helpers."""

from __future__ import annotations

import os
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any

from . import runtime
from .constants import (
    BROWSE_ID_RE,
    DUPLICATE_DURATION_TOLERANCE,
    INVALID_FILENAME_CHARS,
    MOOD_PARAMS_RE,
    PLAYLIST_ID_RE,
    VIDEO_ID_RE,
)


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
    return abs(a - b) <= DUPLICATE_DURATION_TOLERANCE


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


def _require_video_id(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError("Invalid YouTube Music video ID.")
    video_id = value.strip()
    if not VIDEO_ID_RE.fullmatch(video_id):
        raise ValueError("Invalid YouTube Music video ID.")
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
        raise ValueError("Download destination folder is unavailable.")
    raw = value.strip()
    if not raw or len(raw) > 4096 or "\x00" in raw:
        raise ValueError("Invalid download destination folder.")
    candidate = Path(raw).expanduser()
    if not candidate.is_absolute():
        raise ValueError("Download destination folder must be an absolute path.")
    try:
        resolved = candidate.resolve(strict=False)
        home = Path.home().resolve(strict=True)
    except OSError as exc:
        raise ValueError("Could not verify the download destination folder.") from exc
    if resolved.name.lower() != "hibiki" or not resolved.is_relative_to(home):
        raise ValueError("Download destination folder is outside the allowed folder.")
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
    base = runtime.LAUNCHER_EXECUTABLE.parent if runtime.LAUNCHER_EXECUTABLE else None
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
    raise ValueError("ffmpeg was not found. Install ffmpeg so songs can be processed.")


def _yt_dlp_command() -> list[str]:
    if getattr(sys, "frozen", False):
        return [sys.executable, "--yt-dlp"]
    return [sys.executable, "-m", "yt_dlp"]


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

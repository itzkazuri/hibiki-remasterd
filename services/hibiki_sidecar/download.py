"""Offline download management (yt-dlp + ffmpeg + download index)."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from ytmusicapi import YTMusic

from .constants import (
    DOWNLOAD_AUDIO_SUFFIXES,
    DOWNLOAD_INDEX_FILE,
    DOWNLOAD_INDEX_VERSION,
)
from .helpers import (
    _durations_close,
    _join_artists,
    _normalize_match_text,
    _require_download_dir,
    _require_video_id,
    _resolve_ffmpeg,
    _sanitize_filename,
    _unique_output_path,
    _yt_dlp_command,
)
from .media import (
    _download_cover,
    _pick_thumbnail,
    _upgrade_thumbnail_url,
    _ytimg_fallback,
)
from .metadata import _build_client
from .runtime import _log, _subprocess_kwargs


def _load_download_index(directory: Path) -> dict[str, dict[str, Any]]:
    index_path = directory / DOWNLOAD_INDEX_FILE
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
    target = directory / DOWNLOAD_INDEX_FILE
    temp = directory / f"{DOWNLOAD_INDEX_FILE}.tmp"
    try:
        temp.write_text(
            json.dumps(
                {"version": DOWNLOAD_INDEX_VERSION, "downloads": entries},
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
            or path.suffix.lower() not in DOWNLOAD_AUDIO_SUFFIXES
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

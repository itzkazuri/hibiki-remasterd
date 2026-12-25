#!/usr/bin/env python3
"""
Hibiki 2.0 YouTube Music JSON-RPC sidecar.

Communicates over stdin/stdout (one JSON object per line). All diagnostic logs
go to stderr so stdout stays strictly protocol-only. Uses the unofficial
`ytmusicapi` for metadata/search and `yt-dlp` + `ffmpeg` for downloads.

The implementation lives in the `hibiki_sidecar` package, split into cohesive
modules (runtime security/logging, metadata, streaming, downloads, protocol).
This file keeps the original entry point and re-exports the previous symbols so
existing scripts, packaging, and imports keep working unchanged.
"""

from __future__ import annotations

from hibiki_sidecar.constants import (
    AUTH_TOKEN_RE,
    BROWSER_USER_AGENT,
    BROWSE_ID_RE,
    DOWNLOAD_AUDIO_SUFFIXES as _DOWNLOAD_AUDIO_SUFFIXES,
    DOWNLOAD_INDEX_FILE as _DOWNLOAD_INDEX_FILE,
    DOWNLOAD_INDEX_VERSION as _DOWNLOAD_INDEX_VERSION,
    DUPLICATE_DURATION_TOLERANCE as _DUPLICATE_DURATION_TOLERANCE,
    INVALID_FILENAME_CHARS,
    MAX_COVER_BYTES as _MAX_COVER_BYTES,
    MAX_IMAGE_REDIRECTS as _MAX_IMAGE_REDIRECTS,
    MAX_LOG_BYTES as _MAX_LOG_BYTES,
    MAX_PLAYLIST_LIMIT as _MAX_PLAYLIST_LIMIT,
    MAX_REQUEST_BYTES as _MAX_REQUEST_BYTES,
    MAX_SEARCH_QUERY_CHARS as _MAX_SEARCH_QUERY_CHARS,
    MAX_STREAM_CACHE_ENTRIES as _MAX_STREAM_CACHE_ENTRIES,
    MOOD_PARAMS_RE,
    PLAYLIST_ID_RE,
    STREAM_CACHE_TTL_SECONDS as _STREAM_CACHE_TTL_SECONDS,
    THUMBNAIL_SIZE_RE,
    VALID_SEARCH_FILTERS as _VALID_SEARCH_FILTERS,
    VIDEO_ID_RE,
)
from hibiki_sidecar.download import (
    _collect_song_metadata,
    _download_entry_matches,
    _find_existing_download,
    _handle_download_song,
    _handle_list_downloads,
    _load_download_index,
    _run_ffmpeg,
    _save_download_index,
)
from hibiki_sidecar.helpers import (
    _as_duration,
    _clamp_int,
    _clean_id,
    _clean_text,
    _durations_close,
    _ffmpeg_executable_name,
    _join_artists,
    _managed_ffmpeg_candidates,
    _normalize_match_text,
    _require_download_dir,
    _require_matching_id,
    _require_video_id,
    _resolve_ffmpeg,
    _sanitize_filename,
    _unique_output_path,
    _yt_dlp_command,
)
from hibiki_sidecar.media import (
    _best_thumbnail_from_list,
    _download_cover,
    _is_allowed_image_host,
    _is_allowed_image_url,
    _normalize_thumbnail_url,
    _pick_thumbnail,
    _upgrade_thumbnail_url,
    _ytimg_fallback,
)
from hibiki_sidecar.feed import _handle_get_home
from hibiki_sidecar.metadata import (
    _build_client,
    _handle_get_album,
    _handle_get_mood_categories,
    _handle_get_mood_playlists,
    _handle_get_playlist,
    _handle_search,
    _normalize_categories,
    _normalize_item,
)
from hibiki_sidecar.protocol import (
    METHODS,
    _handle_line,
    _protocol_streams,
    _read_request_line,
    _write_response,
    main,
    run,
)
from hibiki_sidecar.runtime import (
    AUTH_TOKEN as _AUTH_TOKEN,
    LAUNCHER_EXECUTABLE as _LAUNCHER_EXECUTABLE,
    _clean_child_env,
    _configure_stdio,
    _enforce_launch_security,
    _ensure_auth_token,
    _launcher_executable,
    _log,
    _log_path,
    _process_executable_path,
    _process_parent_pid,
    _subprocess_kwargs,
    verify_auth_token,
)
from hibiki_sidecar.stream import (
    _handle_get_stream,
    _is_googlevideo_url,
    _resolve_stream_url,
    _stream_cache,
    _warm_stream_url,
)


if __name__ == "__main__":
    run()

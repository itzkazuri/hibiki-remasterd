"""YouTube Music metadata queries, IP-region detection, and result normalization."""

from __future__ import annotations

import json
import re
from typing import Any

import requests
from ytmusicapi import YTMusic

from .constants import (
    BROWSE_ID_RE,
    BROWSER_USER_AGENT,
    MAX_PLAYLIST_LIMIT,
    MAX_SEARCH_QUERY_CHARS,
    MOOD_PARAMS_RE,
    PLAYLIST_ID_RE,
    VALID_SEARCH_FILTERS,
)
from .helpers import (
    _clamp_int,
    _clean_id,
    _clean_text,
    _join_artists,
    _require_matching_id,
)
from .media import _pick_thumbnail
from .runtime import _log

try:
    from ytmusicapi.helpers import SUPPORTED_LOCATIONS as _SUPPORTED_LOCATIONS
except ImportError:  # pragma: no cover - guarded against ytmusicapi changes
    _SUPPORTED_LOCATIONS = set()

_REGION_CODE_RE = re.compile(r"^[A-Z]{2}$")
_REGION_SW_DATA_URL = "https://music.youtube.com/sw.js_data"
_REGION_HOME_URL = "https://music.youtube.com/"
_REGION_HEADERS = {
    "User-Agent": BROWSER_USER_AGENT,
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
}
_REGION_HTML_HEADERS = {
    "User-Agent": BROWSER_USER_AGENT,
    "Accept": "text/html,application/xhtml+xml",
    "Accept-Language": "en-US,en;q=0.9",
}

_yt_client: YTMusic | None = None
_yt_client_location: str | None = None
_region_cache = ""
_region_loaded = False


def _looks_like_region_code(value: Any) -> bool:
    return isinstance(value, str) and bool(_REGION_CODE_RE.fullmatch(value))


def _find_region_code(value: Any, depth: int = 0) -> str | None:
    if depth > 8:
        return None
    if isinstance(value, list):
        if len(value) >= 2 and value[0] == "id" and _looks_like_region_code(value[1]):
            return value[1]
        for entry in value:
            found = _find_region_code(entry, depth + 1)
            if found:
                return found
    elif isinstance(value, dict):
        for entry in value.values():
            found = _find_region_code(entry, depth + 1)
            if found:
                return found
    return None


def _region_from_sw_data(text: str) -> str:
    start = text.find("[")
    if start >= 0:
        try:
            payload = json.loads(text[start:])
        except ValueError:
            payload = None
        if isinstance(payload, list):
            for entry in payload:
                if (
                    isinstance(entry, list)
                    and entry
                    and entry[0] == "yt.sw.adr"
                ):
                    found = _find_region_code(entry)
                    if found:
                        return found
    match = re.search(r'"id"\s*,\s*"([A-Z]{2})"', text)
    return match.group(1) if match else ""


def _detect_region() -> str:
    """Resolve the YouTube Music country from the user's current IP.

    YouTube serves `sw.js_data` (and the homepage ytcfg) using the request's
    network location, so no third-party IP lookup service is contacted and the
    IP itself is never logged or stored.
    """
    global _region_cache, _region_loaded
    if _region_loaded:
        return _region_cache

    region = ""
    try:
        response = requests.get(
            _REGION_SW_DATA_URL,
            headers=_REGION_HEADERS,
            timeout=6,
        )
        response.raise_for_status()
        region = _region_from_sw_data(response.text)
    except (requests.RequestException, ValueError) as exc:
        _log(f"Failed to resolve YouTube Music region from sw.js_data: {exc}")

    if not region:
        try:
            response = requests.get(
                _REGION_HOME_URL,
                headers=_REGION_HTML_HEADERS,
                timeout=8,
            )
            response.raise_for_status()
            match = re.search(r'"GL"\s*:\s*"([A-Z]{2})"', response.text)
            if match:
                region = match.group(1)
        except requests.RequestException as exc:
            _log(f"Failed to resolve YouTube Music region from homepage: {exc}")

    _region_cache = region
    if region:
        _region_loaded = True
        _log(f"Resolved YouTube Music region from IP: {region}")
    else:
        _log("Using YouTube Music's IP-default region.")
    return region


def _is_supported_location(country: str) -> bool:
    if not _looks_like_region_code(country):
        return False
    return not _SUPPORTED_LOCATIONS or country in _SUPPORTED_LOCATIONS


def _region_for_charts() -> str:
    country = _detect_region()
    return country if _is_supported_location(country) else "ZZ"


def _build_client() -> YTMusic:
    global _yt_client, _yt_client_location
    region = _detect_region()
    location = region if _is_supported_location(region) else ""
    if _yt_client is not None and _yt_client_location == location:
        return _yt_client

    if _yt_client is not None:
        _log(
            "Rebuilding YouTube Music client for "
            f"region {location or 'IP default'}."
        )

    if location:
        try:
            _yt_client = YTMusic(location=location)
            _yt_client_location = location
            _log(f"YouTube Music client initialized for region {location}.")
            return _yt_client
        except Exception as exc:  # noqa: BLE001 - ytmusicapi validates locations
            _log(f"Could not initialize YouTube Music with region {location}: {exc}")

    _yt_client = YTMusic()
    _yt_client_location = ""
    _log("YouTube Music client initialized with IP-default region.")
    return _yt_client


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
        "title": _clean_text(item.get("title")) or _clean_text(item.get("name")) or "Untitled",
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
        raise ValueError("Invalid search query.")
    query = raw_query.strip()
    if not query:
        return {"items": []}
    if len(query) > MAX_SEARCH_QUERY_CHARS or any(
        ord(char) < 32 and char not in "\t\n\r" for char in query
    ):
        raise ValueError("Invalid search query.")
    raw_filter = params.get("filter")
    if raw_filter is not None and not isinstance(raw_filter, str):
        raise ValueError("Invalid search filter.")
    filter_type = _clean_text(raw_filter)
    filter_type = filter_type if filter_type in VALID_SEARCH_FILTERS else None
    limit = _clamp_int(params.get("limit"), default=20, minimum=1, maximum=100)
    yt = _build_client()
    raw = yt.search(query, filter=filter_type, limit=limit)
    items = [_normalize_item(x) for x in (raw or []) if isinstance(x, dict)]
    return {"items": items}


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
        raise ValueError("Invalid mood category.")
    mood_params = mood_params_value.strip()
    if not MOOD_PARAMS_RE.fullmatch(mood_params):
        raise ValueError("Invalid mood category.")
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
        "Invalid YouTube Music playlist ID.",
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
        limit = min(parsed_limit, MAX_PLAYLIST_LIMIT)
    yt = _build_client()
    res = yt.get_playlist(playlist_id, limit=limit)
    if not isinstance(res, dict):
        raise ValueError("Could not read the YouTube Music playlist.")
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
        "Invalid YouTube Music album ID.",
    )
    yt = _build_client()
    res = yt.get_album(browse_id)
    if not isinstance(res, dict):
        raise ValueError("Could not read the YouTube Music album.")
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

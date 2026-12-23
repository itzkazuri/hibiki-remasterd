"""YouTube Music metadata queries and result normalization."""

from __future__ import annotations

from typing import Any

from ytmusicapi import YTMusic

from .constants import (
    BROWSE_ID_RE,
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

_yt_client: YTMusic | None = None


def _build_client() -> YTMusic:
    global _yt_client
    if _yt_client is None:
        _yt_client = YTMusic()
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
    if len(query) > MAX_SEARCH_QUERY_CHARS or any(
        ord(char) < 32 and char not in "\t\n\r" for char in query
    ):
        raise ValueError("Kata kunci pencarian tidak valid.")
    raw_filter = params.get("filter")
    if raw_filter is not None and not isinstance(raw_filter, str):
        raise ValueError("Filter pencarian tidak valid.")
    filter_type = _clean_text(raw_filter)
    filter_type = filter_type if filter_type in VALID_SEARCH_FILTERS else None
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
        limit = min(parsed_limit, MAX_PLAYLIST_LIMIT)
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

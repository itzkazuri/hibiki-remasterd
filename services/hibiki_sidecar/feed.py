"""Automatic YouTube Music home feed built from the user's IP-based region."""

from __future__ import annotations

from typing import Any, Callable

from .helpers import _clamp_int, _clean_id, _clean_text
from .media import _pick_thumbnail
from .metadata import _build_client, _normalize_item, _region_for_charts
from .runtime import _log

_SECTION_NEW_RELEASES = "New releases"
_SECTION_TRENDING = "Trending on YouTube Music"
_SECTION_NEW_VIDEOS = "New music videos"
_SECTION_TOP_CHARTS = "Top charts"


def _normalize_items(
    values: Any,
    fallback_thumbnail: str | None = None,
) -> list[dict[str, Any]]:
    if not isinstance(values, list):
        return []
    return [
        _normalize_item(item, fallback_thumbnail=fallback_thumbnail)
        for item in values
        if isinstance(item, dict)
    ]


def _item_key(item: dict[str, Any]) -> str:
    if item.get("videoId"):
        return f"video:{item['videoId']}"
    if item.get("playlistId"):
        return f"playlist:{item['playlistId']}"
    if item.get("browseId"):
        return f"browse:{item['browseId']}"
    return f"title:{item.get('title', '')}|{item.get('artists', '')}"


def _regional_chart_section(
    yt: Any,
    country: str,
) -> tuple[str, list[dict[str, Any]]] | None:
    charts = yt.get_charts(country)
    if not isinstance(charts, dict):
        return None
    playlists = [
        entry
        for entry in (charts.get("videos") or [])
        if isinstance(entry, dict) and _clean_id(entry.get("playlistId"))
    ]
    if not playlists:
        return None

    selected = next(
        (
            entry
            for entry in playlists
            if "trending" in (_clean_text(entry.get("title")) or "").lower()
        ),
        playlists[0],
    )
    title = _clean_text(selected.get("title")) or _SECTION_TOP_CHARTS
    playlist_id = _clean_id(selected.get("playlistId"))
    if playlist_id:
        try:
            playlist = yt.get_playlist(playlist_id, limit=20)
            if isinstance(playlist, dict):
                playlist_title = _clean_text(playlist.get("title")) or title
                items = [
                    item
                    for item in _normalize_items(
                        playlist.get("tracks") or [],
                        fallback_thumbnail=_pick_thumbnail(selected),
                    )
                    if item.get("videoId")
                ]
                if items:
                    return playlist_title, items
        except Exception as exc:  # noqa: BLE001 - fall back to chart playlist cards
            _log(
                f"Failed to load chart playlist '{title}' ({playlist_id}): "
                f"{type(exc).__name__}: {exc}"
            )

    fallback_items = _normalize_items(playlists[:10])
    if fallback_items:
        return _SECTION_TOP_CHARTS, fallback_items
    return None


def _home_sections(yt: Any, limit: int) -> list[tuple[str, list[dict[str, Any]]]]:
    raw_sections = yt.get_home(limit=limit)
    sections: list[tuple[str, list[dict[str, Any]]]] = []
    for section in raw_sections or []:
        if not isinstance(section, dict):
            continue
        title = _clean_text(section.get("title")) or "Recommendations"
        items = _normalize_items(section.get("contents") or [])
        if items:
            sections.append((title, items))
    return sections


def _handle_get_home(params: dict[str, Any]) -> dict[str, Any]:
    limit = _clamp_int(params.get("limit"), default=8, minimum=1, maximum=50)
    yt = _build_client()
    country = _region_for_charts()

    sections: list[dict[str, Any]] = []
    seen_items: set[str] = set()
    seen_titles: set[str] = set()
    first_error: Exception | None = None

    def attempt(
        label: str,
        callback: Callable[[], Any],
    ) -> Any:
        nonlocal first_error
        try:
            return callback()
        except Exception as exc:  # noqa: BLE001 - keep partial feed available
            if first_error is None:
                first_error = exc
            _log(f"Failed to load {label}: {type(exc).__name__}: {exc}")
            return None

    def add_section(title: str, raw_items: list[dict[str, Any]]) -> None:
        key = title.strip().casefold()
        if not key or key in seen_titles:
            return
        fresh: list[dict[str, Any]] = []
        pending_keys: set[str] = set()
        for item in raw_items:
            item_key = _item_key(item)
            if not item_key or item_key in seen_items or item_key in pending_keys:
                continue
            pending_keys.add(item_key)
            fresh.append(item)
        if not fresh or (len(fresh) < 2 and len(raw_items) >= 2):
            return
        seen_titles.add(key)
        seen_items.update(pending_keys)
        sections.append({"title": title, "items": fresh})

    chart = attempt(
        f"YouTube Music charts for region {country}",
        lambda: _regional_chart_section(yt, country),
    )
    if chart:
        add_section(chart[0], chart[1])

    for title, items in attempt(
        "YouTube Music home recommendations",
        lambda: _home_sections(yt, limit),
    ) or []:
        add_section(title, items)

    explore = attempt("YouTube Music explore feed", lambda: yt.get_explore())
    if isinstance(explore, dict):
        add_section(_SECTION_NEW_RELEASES, _normalize_items(explore.get("new_releases")))
        trending = explore.get("trending")
        if isinstance(trending, dict):
            add_section(_SECTION_TRENDING, _normalize_items(trending.get("items")))
        add_section(_SECTION_NEW_VIDEOS, _normalize_items(explore.get("new_videos")))

    if not sections and first_error is not None:
        raise first_error
    return {"sections": sections}

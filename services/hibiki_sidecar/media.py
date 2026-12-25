"""Thumbnail normalization, selection, and album-cover download helpers."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

import requests

from .constants import (
    BROWSER_USER_AGENT,
    MAX_COVER_BYTES,
    MAX_IMAGE_REDIRECTS,
    THUMBNAIL_SIZE_RE,
    VIDEO_ID_RE,
)
from .helpers import _clean_id
from .runtime import _log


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


def _upgrade_thumbnail_url(url: str | None) -> str | None:
    if not url:
        return None
    return THUMBNAIL_SIZE_RE.sub("=w1200-h1200", url)


def _download_cover(url: str | None, dest: Path, fallback_url: str | None = None) -> bool:
    headers = {"User-Agent": BROWSER_USER_AGENT}
    for candidate in (url, fallback_url):
        current = _normalize_thumbnail_url(candidate)
        if not current or not _is_allowed_image_url(current):
            continue
        for _ in range(MAX_IMAGE_REDIRECTS + 1):
            try:
                resp = requests.get(
                    current,
                    headers=headers,
                    timeout=15,
                    allow_redirects=False,
                    stream=True,
                )
            except requests.RequestException as exc:
                _log(f"failed to download cover {current}: {exc}")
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
                        if total > MAX_COVER_BYTES:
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

"""Sidecar constants, protocol limits, and validation patterns."""

from __future__ import annotations

import re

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
DOWNLOAD_INDEX_FILE = ".hibiki-downloads.json"
DOWNLOAD_INDEX_VERSION = 1
DOWNLOAD_AUDIO_SUFFIXES = {
    ".m4a", ".mp3", ".aac", ".flac", ".wav", ".ogg", ".oga", ".opus", ".webm",
}
DUPLICATE_DURATION_TOLERANCE = 5.0

STREAM_CACHE_TTL_SECONDS = 20 * 60
MAX_STREAM_CACHE_ENTRIES = 64

VALID_SEARCH_FILTERS = {
    "songs",
    "videos",
    "albums",
    "artists",
    "playlists",
    "community_playlists",
    "featured_playlists",
}

MAX_IMAGE_REDIRECTS = 3
MAX_LOG_BYTES = 512 * 1024
MAX_REQUEST_BYTES = 256 * 1024
MAX_SEARCH_QUERY_CHARS = 256
MAX_PLAYLIST_LIMIT = 5000
MAX_COVER_BYTES = 8 * 1024 * 1024

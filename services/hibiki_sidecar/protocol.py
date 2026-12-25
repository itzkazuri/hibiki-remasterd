"""JSON-RPC line protocol dispatch and sidecar entry point."""

from __future__ import annotations

import hmac
import json
import sys
import traceback
from typing import Any

from . import runtime
from .constants import MAX_REQUEST_BYTES
from .download import _handle_download_song, _handle_list_downloads
from .feed import _handle_get_home
from .metadata import (
    _handle_get_album,
    _handle_get_mood_categories,
    _handle_get_mood_playlists,
    _handle_get_playlist,
    _handle_search,
)
from .stream import _handle_get_stream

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
    raw = stream.readline(MAX_REQUEST_BYTES + 1)
    if not raw:
        return None
    if len(raw) > MAX_REQUEST_BYTES:
        raise ValueError("Sidecar request is too large.")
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
            raise ValueError("Invalid sidecar request format.")
        parsed_id = req.get("id")
        if parsed_id is not None and (
            not isinstance(parsed_id, int)
            or isinstance(parsed_id, bool)
            or parsed_id < 0
        ):
            raise ValueError("Invalid sidecar request ID.")
        req_id = parsed_id

        token = req.get("token")
        if (
            not runtime.AUTH_TOKEN
            or not isinstance(token, str)
            or not hmac.compare_digest(token.lower(), runtime.AUTH_TOKEN)
        ):
            return {
                "id": req_id,
                "result": None,
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "Sidecar is not authenticated.",
                },
            }

        method = req.get("method")
        if not isinstance(method, str) or len(method) > 64 or method not in METHODS:
            return {
                "id": req_id,
                "result": None,
                "error": {
                    "code": "UNKNOWN_METHOD",
                    "message": f"Unknown method: {str(method)[:64]}",
                },
            }
        raw_params = req.get("params")
        if raw_params is None:
            params: dict[str, Any] = {}
        elif isinstance(raw_params, dict):
            params = raw_params
        else:
            raise ValueError("Sidecar request parameters must be an object.")
        result = METHODS[method](params)
        return {"id": req_id, "result": result, "error": None}
    except ValueError as exc:
        return {
            "id": req_id,
            "result": None,
            "error": {"code": "INVALID_REQUEST", "message": str(exc)},
        }
    except Exception as exc:  # noqa: BLE001
        runtime._log(
            f"request {req_id} failed: {type(exc).__name__}: {exc}\n"
            f"{traceback.format_exc()}"
        )
        return {
            "id": req_id,
            "result": None,
            "error": {"code": "YTMUSIC_ERROR", "message": str(exc)},
        }


def main() -> None:
    stdin, stdout = _protocol_streams()
    if stdin is None or stdout is None:
        runtime._log("stdin/stdout unavailable; sidecar cannot run")
        return
    runtime._log("started")
    while True:
        try:
            raw_line = _read_request_line(stdin)
        except (OSError, ValueError) as exc:
            runtime._log(f"failed to read stdin: {exc}")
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
            runtime._log(f"failed to write response: {exc}")
            break
    runtime._log("stopped")


def run() -> None:
    runtime._configure_stdio()
    try:
        runtime._enforce_launch_security()
        if len(sys.argv) > 1 and sys.argv[1] == "--yt-dlp":
            import yt_dlp

            sys.argv = [sys.argv[0], *sys.argv[2:]]
            yt_dlp.main()
        else:
            main()
    except SystemExit:
        raise
    except BaseException:  # noqa: BLE001 - never die silently
        runtime._log("fatal:\n" + traceback.format_exc())
        raise

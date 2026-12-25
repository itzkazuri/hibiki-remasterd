"""Process launch security, subprocess environment, and sidecar logging."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from .constants import AUTH_TOKEN_RE, MAX_LOG_BYTES

AUTH_TOKEN = ""
LAUNCHER_EXECUTABLE: Path | None = None


def _clean_child_env() -> dict[str, str]:
    env = os.environ.copy()
    env.pop("HIBIKI_SIDECAR_TOKEN", None)
    return env


def _subprocess_kwargs(include_auth: bool = False) -> dict[str, Any]:
    env = _clean_child_env()
    if include_auth and AUTH_TOKEN:
        env["HIBIKI_SIDECAR_TOKEN"] = AUTH_TOKEN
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


def _ensure_auth_token(raw_token: str | None) -> str:
    global AUTH_TOKEN
    token = raw_token.strip().lower() if isinstance(raw_token, str) else ""
    if not AUTH_TOKEN_RE.fullmatch(token):
        _log("startup rejected: sidecar authentication token is missing or invalid")
        raise SystemExit(2)
    AUTH_TOKEN = token
    return token


def _enforce_launch_security() -> None:
    global LAUNCHER_EXECUTABLE
    raw_token = os.environ.pop("HIBIKI_SIDECAR_TOKEN", "")
    _ensure_auth_token(raw_token)
    LAUNCHER_EXECUTABLE = _launcher_executable()

    # Packaged sidecars only run as children of the Hibiki app (or of another
    # sidecar process for the embedded yt-dlp helper). A standalone launch is
    # rejected before any protocol line is read.
    if getattr(sys, "frozen", False):
        launcher_name = (LAUNCHER_EXECUTABLE.name if LAUNCHER_EXECUTABLE else "").lower()
        if not (
            launcher_name in {"hibiki", "hibiki.exe"}
            or launcher_name.startswith("hibiki_lib")
        ):
            _log(
                "startup rejected: parent process is not allowed "
                f"({launcher_name or 'unknown'})"
            )
            raise SystemExit(2)


def verify_auth_token(token: Any) -> bool:
    import hmac

    return (
        bool(AUTH_TOKEN)
        and isinstance(token, str)
        and hmac.compare_digest(token.lower(), AUTH_TOKEN)
    )


def _log_path() -> Path | None:
    """Best-effort log file so startup failures survive a missing stderr.

    GUI apps on Windows launch this sidecar without a console, so `sys.stderr`
    can be `None`. Logging to a file keeps those failures diagnosable. The
    desktop app passes `HIBIKI_LOG_DIR` so all components share one log folder.
    """
    try:
        log_dir = os.environ.get("HIBIKI_LOG_DIR")
        if log_dir:
            return Path(log_dir) / "ytpmusic.log"
        override = os.environ.get("HIBIKI_CACHE_ROOT")
        if override:
            return Path(override) / "logs" / "ytpmusic.log"
        if sys.platform == "win32":
            base = os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()
            return Path(base) / "hibiki" / "logs" / "ytpmusic.log"
        base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
        return Path(base) / "hibiki" / "logs" / "ytpmusic.log"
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
        if path.is_file() and path.stat().st_size > MAX_LOG_BYTES:
            path.replace(path.with_suffix(".log.old"))
        with path.open("a", encoding="utf-8", errors="replace") as handle:
            handle.write(
                f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} {line}\n"
            )
    except Exception:  # noqa: BLE001 - logging must never crash the sidecar
        pass


def _configure_stdio() -> None:
    """Force UTF-8 on the protocol pipes.

    Windows pipes default to the ANSI code page, which raises
    `UnicodeEncodeError` as soon as a response contains Japanese text. That
    killed the sidecar mid-response and surfaced in the app as "the sidecar
    closed the connection without responding".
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

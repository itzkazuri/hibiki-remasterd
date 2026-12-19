"""Build the YouTube Music sidecar as a self-contained native executable."""

from __future__ import annotations

import subprocess
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
WORK = ROOT / ".pyinstaller"
APP_NAME = "hibiki-ytmusic-sidecar"


def main() -> None:
    DIST.mkdir(exist_ok=True)
    windows_executable = DIST / f"{APP_NAME}.exe"
    if os.environ.get("HIBIKI_SKIP_SIDECAR_BUILD") == "1":
        if not windows_executable.is_file():
            raise FileNotFoundError(
                "Cross-build expects the Windows sidecar at "
                f"{windows_executable}. Download it from the Windows build artifact first."
            )
        print(f"Using Windows sidecar: {windows_executable}")
        return

    command = [
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean",
        "--onefile", "--console", "--name", APP_NAME,
        "--distpath", str(DIST), "--workpath", str(WORK),
        "--specpath", str(WORK), "--collect-all", "ytmusicapi",
        "--collect-all", "yt_dlp",
        str(ROOT / "ytmusic_sidecar.py"),
    ]
    subprocess.run(command, check=True)
    executable = DIST / f"{APP_NAME}{'.exe' if sys.platform == 'win32' else ''}"
    if not executable.is_file():
        raise FileNotFoundError(f"PyInstaller did not produce {executable}")
    print(f"Built sidecar: {executable}")


if __name__ == "__main__":
    main()

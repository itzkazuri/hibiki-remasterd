# Build dependencies

Hibiki's release contains a compiled YouTube Music sidecar embedded directly
inside the app executable. The distributed app does not need Python installed.
Python is needed only on the build machine to create that sidecar executable;
use [`uv`](https://docs.astral.sh/uv/) to install the pinned toolchain and
dependencies (`services/.python-version` + `services/uv.lock`).

## Linux build

Install Rust, Bun, `uv`, FFmpeg, and the Tauri Linux system dependencies, then
build a single self-contained app binary. On Fedora the native build headers
are:

```bash
sudo dnf install -y gcc gcc-c++ make pkgconf-pkg-config \
  gtk3-devel webkit2gtk4.1-devel libsoup3-devel librsvg2-devel \
  openssl-devel alsa-lib-devel dbus-devel
```

Equivalent package lists for Debian/Ubuntu, Arch, openSUSE, Void, Gentoo,
NixOS, and Alpine are in the README and are printed by `./build.sh --check`.
The recommended Linux path is `./build.sh` (or `./build.sh --user`), which
builds the sidecar, frontend, and release binary, then installs or atomically
upgrades the app without creating distro packages. `./build.sh --repair`
(or `--replace`) forces a clean rebuild, replaces the app files, and clears
webview caches while keeping playlists/settings/database, which fixes a blank
white window. `./build.sh --uninstall` removes detected installations, and
`./build.sh --clean-dev-cache` deletes the isolated development data/cache
sandbox.

To build manually:

```bash
bun install
# Single executable only:
bun run tauri build --no-bundle
# Output: src-tauri/target/release/hibiki

# With .deb and .rpm packages (registers audio file associations):
bun run tauri build --bundles deb rpm
```

Tauri runs `bun run build:sidecar`, which uses `uv` to create
`services/.venv`, compiles `services/ytmusic_sidecar.py` with PyInstaller, and
embeds the resulting sidecar into the Rust binary at compile time. The final
`hibiki` executable extracts and runs the sidecar from the user cache dir on
demand, so no separate sidecar file is shipped. FFmpeg is still required on the
end-user machine for downloads and audio conversion.

Development builds (`bun run tauri dev`) redirect app data, config, webview
storage, cache, logs, artwork, and sidecar files into a separate `hibiki-dev`
sandbox under the user's XDG/LocalAppData directories so they never collide
with an installed release. Remove that sandbox with
`./build.sh --clean-dev-cache`. Hibiki uses WebKitGTK's GPU/DMA-BUF renderer by
default for smooth scrolling. If a driver or compositor cannot composite
DMA-BUF buffers, launch it with `WEBKIT_DISABLE_DMABUF_RENDERER=1` to fall back
to software rendering.

### Linux runtime dependencies

Hibiki requires GTK 3 and WebKitGTK 4.1 (WebKit2GTK 4.1). The `.deb` and `.rpm`
packages declare these dependencies, so installing the package pulls in
WebKitGTK automatically. When running the standalone `hibiki` binary or an
AppImage, install WebKitGTK 4.1 manually:

```bash
# Fedora
sudo dnf install gtk3 webkit2gtk4.1
# Debian / Ubuntu
sudo apt install libgtk-3-0 libwebkit2gtk-4.1-0
# Arch Linux
sudo pacman -S gtk3 webkit2gtk-4.1
```

### Linux audio file associations

The `.deb` and `.rpm` packages install a `.desktop` entry with the supported
audio MIME types and `Exec=... %F`, so Hibiki appears in **Open With** and can
be selected as the default music app. If you run the standalone `hibiki`
binary or an AppImage instead, open **Pengaturan → Integrasi sistem** and click
**Daftarkan & jadikan default**; Hibiki writes a user desktop entry and calls
`xdg-mime` to register the audio formats. Opening a file from the file manager
forwards its path to the running window and starts playback.

## Windows build dependencies

Hibiki's Windows release contains a compiled YouTube Music sidecar embedded
inside the app executable. The distributed app does not need Python installed.
Python and `uv` are needed on the build machine to create that sidecar
executable.

## Install on the Windows build machine

Use 64-bit Windows and install:

- [Rust stable with the MSVC target](https://rustup.rs/)
- [Visual Studio Build Tools](https://visualstudio.microsoft.com/downloads/),
  with **Desktop development with C++** and the Windows 10/11 SDK
- [Bun](https://bun.sh/)
- [Python 3.10 or newer, 64-bit](https://www.python.org/downloads/), with
  **Add Python to PATH** enabled
- Microsoft Edge WebView2 Runtime (normally already installed on Windows 10/11)

You do not need to install FFmpeg on the build machine or bundle it into the
installer. On supported Windows versions, Hibiki downloads FFmpeg from the
[gyan.dev FFmpeg builds](https://www.gyan.dev/ffmpeg/builds/) page from
**Settings → Tools** after accepting the FFmpeg license terms (requires an
internet connection). Automatic download requires Windows 10 version 1803 or
newer. On Linux, install FFmpeg through your distribution's package manager and
accept its license terms there.

In PowerShell, install the Rust Windows target and project dependencies:

```powershell
rustup default stable-x86_64-pc-windows-msvc
rustup target add x86_64-pc-windows-msvc
bun install
python -m pip install --upgrade pip
python -m pip install --upgrade uv
uv sync --project services --extra build
```

## Build the Windows installer

From the repository root, run the build script:

```powershell
./scripts/build-windows.ps1
```

The script builds the sidecar and NSIS installer. To build manually, run:

```powershell
bun run tauri build --bundles nsis
```

Tauri runs `build:tauri` before packaging. That command compiles
`services/ytmusic_sidecar.py` and its Python dependencies into the standalone
`ytpmusic.exe`, embeds it into the Rust app executable during the
Rust build, then builds the frontend. The installer is written
under `src-tauri/target/release/bundle/nsis/` as an `.exe`. The app executable is
under `src-tauri/target/release/hibiki.exe`.

PyInstaller builds native binaries, so create the Windows `.exe` on Windows;
building the same script on Linux produces a Linux executable instead. The
generated sidecar from `services/dist/` is embedded in the app executable and
extracted to the user cache dir on demand. It includes `ytmusicapi`, `requests`,
and `yt-dlp`; a Python installation is not required on end-user machines.

The NSIS installer uses the custom template at `src-tauri/nsis/installer.nsi`.
Hibiki requires Windows 10 or Windows 11: on Windows 7/8.1 the installer shows
an unsupported-OS notice and stops because current Microsoft Edge WebView2
runtimes no longer support those versions. If Microsoft Edge WebView2 Runtime is
not installed, the installer shows a **WebView2** requirement page with a button
to open the official [WebView2 download page](https://developer.microsoft.com/microsoft-edge/webview2/)
and a re-check button; installation continues once WebView2 is detected. Silent
or passive installs stop with an error message pointing to the same page when
WebView2 is missing. The window uses an opaque native frame on Windows: Windows
11 gets DWM rounded corners without transparent corner cutouts, and Windows 10
uses square corners without the default undecorated white border.

FFmpeg can be downloaded in **Pengaturan → Peralatan** on Windows 10 version
1803 or later after accepting its license terms. Hibiki stores the executable in
the user's local data folder. On older Windows versions, or if the download is
skipped or fails, Hibiki checks for `ffmpeg.exe` in `PATH`. On Linux, install
FFmpeg with the distribution package manager and accept the package's license
terms there.

The installer registers an uninstaller (`uninstall.exe`, plus Add/Remove
Programs entry) that removes the app, shortcuts, and audio file
associations. Open **Windows Settings → Apps → Installed apps → Hibiki →
Uninstall** or run `%LOCALAPPDATA%\hibiki\uninstall.exe`.

### Windows audio file associations

The NSIS installer registers Hibiki as an **Open with** handler for the
supported audio formats (MP3, FLAC, WAV, M4A, OGG, Opus, WMA, AIFF, MIDI, and
others). On Windows 10/11 the user can confirm Hibiki as the default music app
from **Pengaturan → Integrasi sistem → Buka pengaturan aplikasi default** (or
Windows Settings → Apps → Default apps). Opening a file while Hibiki is already
running forwards the path to the existing window through the single-instance
plugin and starts playback.

Hibiki prefers an FFmpeg managed by Hibiki, then checks the app's resource
folders and `PATH`. **Pengaturan → Peralatan** reports detection status and
provides the Windows download when supported. Restart Hibiki after installing
FFmpeg or changing `PATH`.

## Start a Windows build from Linux

Tauri's Linux cross-build uses the MSVC target and `cargo-xwin`; MinGW alone is
not the target linker setup Tauri documents. Install the target, `cargo-xwin`,
NSIS, LLVM/LLD, and `llvm-rc`. Check that `makensis`, `lld-link`, and `llvm-rc`
are available on `PATH`.

PyInstaller must create the Windows sidecar on Windows. Push the workflow and
source branch to GitHub and start the Windows build from Linux:

```bash
gh workflow run windows-build.yml --ref "$(git branch --show-current)"
RUN_ID="$(gh run list --workflow windows-build.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
gh run watch "$RUN_ID" --exit-status
gh run download "$RUN_ID" --name hibiki-windows --dir dist/windows
cp dist/windows/ytpmusic.exe services/dist/
```

Then cross-compile the Windows app and NSIS installer locally:

```bash
rustup target add x86_64-pc-windows-msvc
cargo install --locked cargo-xwin
HIBIKI_SKIP_SIDECAR_BUILD=1 bun run tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --config src-tauri/tauri.windows.conf.json
```

The Windows installer is written to
`src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`. The downloaded
Windows sidecar must be present before the cross-build; the skip flag prevents
PyInstaller from replacing it with a Linux binary. These commands require the
GitHub CLI to be authenticated and the branch containing the workflow to be
pushed. Tauri documents NSIS cross-compilation as possible with caveats, and
MSI generation remains Windows-only.

## Optional development fallback

When no compiled sidecar exists, a development build can run the Python script
directly. Install its runtime dependencies with:

```powershell
uv sync --project services
```

(or `python -m pip install -e .\services` without `uv`).

The fallback requires Python on `PATH`; packaged builds use the compiled
sidecar. `yt-dlp` is embedded in the sidecar for packaged builds. For direct
script development, install `yt-dlp` from `services` as part of the service
dependencies.

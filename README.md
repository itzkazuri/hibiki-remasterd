<div align="center">

# Hibiki

**Local music player and YouTube Music client for Linux & Windows desktops**

[Bahasa Indonesia](README.id.md) · **English** · [日本語](README.ja.md)

**Public release: v1.1.0.0**

![Hibiki preview with dark mode on the left and light mode on the right](assets/preview.png)

</div>

## About Hibiki

Hibiki is a lightweight desktop music player built with **Tauri 2**, **React 19**, and **Rust**, featuring a **Material 3 Expressive** interface. It reads your local music library straight from folders on your device, automatically loads lyrics from LRCLIB, and connects to YouTube Music for search, streaming, and offline downloads.

All library data, playlists, history, and settings are stored locally (SQLite + JSON caches). No Hibiki account or server is required.

> The preview above combines `dark.png` (left) and `light.png` (right) using ImageMagick.

## Features

### Local music library
- Scans one or more music folders and reads titles, artists, albums, artwork, and durations.
- Home dashboard with library summary, last played track, albums, and artists.
- Music view with multilingual search (diacritic-, punctuation-, and romanization-aware), filters, virtualized lists/grids, and album/artist navigation.
- Opens audio files from the file manager and forwards them to the running Hibiki window.

### Audio player
- Native Rust audio engine (Rodio + Symphonia) supporting MP3, FLAC, AAC/M4A, ALAC, Vorbis, WAV, AIFF, CAF, and MIDI.
- Play/pause, seek, volume/mute, queue, shuffle, and repeat (off / all / one).
- Native **gapless playback** and **equal-power crossfade** (0–12 seconds), configurable in **Settings → Playback**.
- Restores the last playback position and integrates with **MPRIS** media controls on Linux.
- Audio file associations on Linux and Windows.

### LRCLIB lyrics
- Lyrics load automatically when the lyrics panel opens and apply directly to the playing track.
- Prefers **synced** lyrics; falls back to plain text when synced lyrics are unavailable.
- Fallback search appears only when lyrics are not found yet or via the **“Not this song's lyrics?”** prompt.
- Automatic candidate detection: the user picks the right result and the choice is saved per track.
- Click a synced lyric line to jump to that part of the song.
- Word-by-word karaoke highlight follows enhanced LRC word timestamps when present and smoothly interpolates timing for line-synced lyrics.

### YouTube Music (unofficial)
- Automatically builds a Home feed from the user's IP-based region: regional trending charts, YouTube Music recommendations, new releases, trending songs, new music videos, and mood/genre categories.
- Search songs, browse Home, mood categories, album details, and playlists.
- Audio streaming through Hibiki's local proxy.
- Offline downloads via `yt-dlp` + FFmpeg, including metadata and artwork.
- The Python sidecar is compiled into a native executable and embedded in the app binary, so end users do not need Python installed.

### Playlists & statistics
- Local SQLite playlists: create, rename, delete, add, and remove tracks.
- Listening statistics: total time, play history, and top tracks.

### Appearance, languages & integration
- Light, dark, and system color modes; dynamic desktop theme support (GTK/KDE/Matugen).
- Custom Material 3 colors (seed/hex), corner shape controls, and motion/reduced-motion settings.
- Interface languages: **Bahasa Indonesia**, **English**, and **日本語**.
- Custom title bar across desktop environments, FFmpeg detection, and file association management in **Settings → System**.
- On Windows, FFmpeg can be downloaded directly from **Settings → Tools**.
- Clear rendered image and webview caches from WebKit (Linux) and Microsoft Edge WebView2 (Windows) in **Settings → User data**, with automatic cleanup at startup and periodically.
- Optional **Discord Rich Presence** shows the current song, album art, and playback state on your Discord profile and can be turned on or off in **Settings → Playback**.

## Build & install on Linux (cross-distro, no `.deb`/`.rpm`)

`build.sh` builds the frontend, the YouTube Music sidecar, and the release Tauri binary, then installs the app directly into the system together with a desktop launcher. You do not need to create `.deb`, `.rpm`, AppImage, or any other package.

### 1. Install build tools

Install these tools once:

- **Rust stable + Cargo** — <https://rustup.rs>
- **Bun** (recommended) or **Node.js + npm** — <https://bun.sh>
- **uv** — <https://docs.astral.sh/uv/getting-started/installation/>
  `uv` manages Python 3.12 and the sidecar dependencies according to `services/.python-version` and `services/uv.lock`.

Quick install commands on Linux:

```bash
# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Bun
curl -fsSL https://bun.sh/install | bash

# uv
curl -LsSf https://astral.sh/uv/install.sh | sh
```

> After installing Rust/Bun/uv, open a new terminal or source the environment file suggested by the installer so the commands are available on `PATH`.

### 2. Install system dependencies

Choose the commands for your distribution:

**Fedora / RHEL family**

```bash
sudo dnf install -y gcc gcc-c++ make pkgconf-pkg-config \
  gtk3-devel webkit2gtk4.1-devel libsoup3-devel librsvg2-devel \
  openssl-devel alsa-lib-devel dbus-devel
```

**Debian / Ubuntu**

```bash
sudo apt update
sudo apt install -y build-essential pkg-config \
  libgtk-3-dev libwebkit2gtk-4.1-dev libsoup-3.0-dev librsvg2-dev \
  libssl-dev libasound2-dev libdbus-1-dev
```

**Arch Linux / Manjaro**

```bash
sudo pacman -S --needed base-devel pkgconf gtk3 webkit2gtk-4.1 \
  libsoup3 librsvg openssl alsa-lib dbus
```

**openSUSE**

```bash
sudo zypper install -y -t pattern devel_basis
sudo zypper install -y pkg-config gtk3-devel webkit2gtk4.1-devel \
  libsoup-3_0-devel librsvg-devel libopenssl-devel alsa-devel dbus-1-devel
```

**Void Linux**

```bash
sudo xbps-install -Su base-devel pkg-config gtk+3-devel \
  webkit2gtk4.1-devel libsoup3-devel librsvg-devel openssl-devel \
  alsa-lib-devel dbus-devel
```

**Gentoo**

```bash
sudo emerge --ask sys-devel/gcc sys-devel/make dev-util/pkgconf \
  x11-libs/gtk+:3 net-libs/webkit-gtk:4.1 net-libs/libsoup:3 \
  gnome-base/librsvg dev-libs/openssl media-libs/alsa-lib sys-apps/dbus
```

**NixOS / Nix**

```bash
nix-shell -p pkg-config gtk3 webkitgtk_4_1 libsoup_3 librsvg openssl \
  alsa-lib dbus gcc rustc cargo bun uv nodejs
```

**Alpine Linux**

```bash
sudo apk add build-base pkgconf gtk+3.0-dev webkit2gtk-4.1-dev \
  libsoup3-dev librsvg-dev openssl-dev alsa-lib-dev dbus-dev
```

For other distributions, install the equivalent development packages for GTK 3, WebKitGTK 4.1, libsoup 3, librsvg, OpenSSL, ALSA, D-Bus, `pkg-config`, and a C/C++ compiler.

Optional but recommended:

```bash
# Fedora
sudo dnf install -y ffmpeg-free desktop-file-utils xdg-utils

# Debian / Ubuntu
sudo apt install -y ffmpeg desktop-file-utils xdg-utils

# Arch
sudo pacman -S --needed ffmpeg desktop-file-utils xdg-utils
```

`ffmpeg` is required for downloading/converting YouTube Music tracks. `desktop-file-utils`/`xdg-utils` help refresh the application menu and file associations.

### 3. Check dependencies

```bash
./build.sh --check
```

If anything is missing, the script prints the missing libraries and package commands for your detected distribution.

### 4. Build and install

```bash
chmod +x build.sh

# Build + install/upgrade to /usr/local. Re-running upgrades an existing
# installation atomically and auto-detects an existing ~/.local install.
# sudo is only used when writing to system directories.
./build.sh

# Build + install/upgrade to ~/.local without sudo
./build.sh --user

# Build + install to another location (can be combined with --user)
./build.sh --prefix /opt/hibiki
./build.sh --user --prefix "$HOME/.local/share/hibiki"

# Build only without installing
./build.sh --build-only

# Repair a blank/white window or replace a broken installation: rebuilds cleanly,
# replaces the app files, and clears webview/artwork caches while keeping
# playlists, settings, and the database
./build.sh --repair
./build.sh --replace            # alias for --repair
./build.sh --user --repair

# Uninstall detected installations (or target a specific one)
./build.sh --uninstall
./build.sh --user --uninstall
./build.sh --prefix /opt/hibiki --uninstall

# Remove the isolated development data and cache directories
./build.sh --clean-dev-cache
```

Re-running `./build.sh` over an existing installation upgrades it in place and replaces the binary atomically, so a running Hibiki process does not block the update. Installation and uninstall also remove legacy `hibiki-20` binaries, desktop entries, and icons. Uninstall deletes only the installed app files; your playlists, settings, and database are left untouched.

Installed files:

- `<prefix>/bin/hibiki`
- `<prefix>/share/applications/hibiki.desktop`
- `<prefix>/share/icons/hicolor/{32x32,128x128,256x256,512x512}/apps/hibiki.png`

Hibiki then appears in your desktop application menu (no `.rpm`/`.deb` package needed) and is ready to open audio files. You can also set default file associations from **Settings → System → Register & set as default**.

### 5. Runtime dependencies (for another computer)

If you move the built binary to another Linux machine, that machine still needs the GTK 3, WebKitGTK 4.1, ALSA, and FFmpeg runtime libraries:

```bash
# Fedora
sudo dnf install -y gtk3 webkit2gtk4.1 alsa-lib ffmpeg-free

# Debian / Ubuntu
sudo apt install -y libgtk-3-0 libwebkit2gtk-4.1-0 libasound2 ffmpeg
# Ubuntu 24.04+: if the ALSA package name changed, use libasound2t64

# Arch
sudo pacman -S --needed gtk3 webkit2gtk-4.1 alsa-lib ffmpeg

# openSUSE
sudo zypper install -y gtk3 webkit2gtk4.1 alsa ffmpeg

# Void
sudo xbps-install -S gtk+3 webkit2gtk4.1 alsa-lib ffmpeg

# Gentoo
sudo emerge --ask x11-libs/gtk+:3 net-libs/webkit-gtk:4.1 net-libs/libsoup:3 \
  media-libs/alsa-lib media-video/ffmpeg

# NixOS
nix-shell -p gtk3 webkitgtk_4_1 libsoup_3 alsa-lib ffmpeg

# Alpine
sudo apk add gtk+3.0 webkit2gtk-4.1 alsa-lib ffmpeg
```

Hibiki uses the webview's GPU/DMA-BUF renderer by default so scrolling stays smooth on Wayland and X11. The app window is rendered with an opaque surface on Linux, avoiding transparent first-paint frames. If a driver or compositor cannot composite DMA-BUF buffers, launch Hibiki with `WEBKIT_DISABLE_DMABUF_RENDERER=1` to fall back to software rendering. If an existing installation opens as a plain white window, run `./build.sh --repair` (or `./build.sh --user --repair` for a user install) to rebuild with the bundled frontend embedded and replace the binary.

## Manual build (optional)

To run the build steps manually:

```bash
bun install --frozen-lockfile
uv sync --project services --extra build --locked
uv run --project services --extra build --locked python services/build_sidecar.py
bun run build
cargo build --release --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml
```

The binary is written to `src-tauri/target/release/hibiki`. The YouTube Music sidecar is already embedded in that binary.

## Discord Rich Presence

Discord Rich Presence is enabled by default with Hibiki's public Discord application ID; no client secret is needed because Rich Presence uses Discord's local IPC. The GitHub workflows also define `HIBIKI_DISCORD_CLIENT_ID`, and local builds can override it before building:

```bash
HIBIKI_DISCORD_CLIENT_ID=your_application_id ./build.sh --build-only
```

On Windows with PowerShell:

```powershell
$env:HIBIKI_DISCORD_CLIENT_ID = "your_application_id"
./scripts/build-windows.ps1
```

The variable can also be passed to `bun run tauri build` or the manual Cargo build. The Discord desktop app must be running, and the feature can be toggled in **Settings → Playback**.

Hibiki shows the current track's album art in Rich Presence whenever artwork is available. Public HTTPS covers are used directly; local cover art (such as embedded artwork from MP3/FLAC files) is temporarily uploaded to an anonymous public image host (`atm.rip`, `litterbox.catbox.moe`, or `kappa.gay`) so Discord can display it, and the resulting URL is cached in memory while Hibiki runs. Only the downscaled cover image is uploaded. If no usable artwork exists or all uploads fail, the artwork is omitted so Discord falls back to the app image.

## Gapless playback & crossfade

Hibiki's native desktop audio engine preloads the next track in the background instead of waiting for the current one to end. In **Settings → Playback** you can:

- Keep **Gapless playback** on (default) so consecutive songs continue at the exact sample boundary with no silence.
- Drag **Crossfade** from 0 to 12 seconds to overlap the end of the current song with the start of the next using an equal-power fade. A value of 0 disables crossfading.

Both options persist between launches and follow the active queue, shuffle mode, and repeat mode (including repeat-one). Local files and YouTube Music streams are prepared automatically; MIDI tracks continue to use the MIDI synth player.

## Development (isolated data & cache)

Running `bun run tauri dev` uses a dedicated `hibiki-dev` sandbox, so development sessions never touch an installed release's playlists, settings, login data, webview storage, or caches. The development build also uses its own single-instance ID.

- Linux data: `~/.local/share/hibiki-dev` (or `$XDG_DATA_HOME/hibiki-dev`)
- Linux cache/logs: `~/.cache/hibiki-dev` (or `$XDG_CACHE_HOME/hibiki-dev`)
- Linux config: `~/.config/hibiki-dev` (or `$XDG_CONFIG_HOME/hibiki-dev`)
- Windows: `%LOCALAPPDATA%\hibiki-dev` for app/webview data and `%LOCALAPPDATA%\Hibiki-dev` for the managed FFmpeg download

These directories include the embedded sidecar cache, extracted sidecar files, artwork cache, and WebKit/WebView2 profile data. Delete the whole development sandbox with:

```bash
./build.sh --clean-dev-cache
```

## Build on Windows

On Windows, use PowerShell:

```powershell
./scripts/build-windows.ps1
```

The script builds the Windows sidecar (`ytpmusic.exe`) and the NSIS installer. Full Windows prerequisites (Rust MSVC, Visual Studio Build Tools, Bun, Python/uv, WebView2) are listed in [`deps.md`](deps.md).

## Notes & credits

- Developer: **itzkazuri** — <https://github.com/itzkazuri>
- Repository: <https://github.com/itzkazuri/hibiki-remasterd>
- YouTube Music integration uses the unofficial `ytmusicapi` and `yt-dlp` libraries; it is not an official Google/YouTube API. Respect the terms of service and content copyrights.
- FFmpeg is licensed separately. The FFmpeg build downloaded by Hibiki on Windows uses GPLv3; on Linux, follow your distribution package's license.

## License

Hibiki is released under the MIT License. See [`LICENSE`](LICENSE).

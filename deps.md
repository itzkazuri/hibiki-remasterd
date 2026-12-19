# Windows build dependencies

Hibiki's Windows release contains a compiled YouTube Music sidecar. The
distributed app does not need Python installed. Python is needed on the build
machine to create that sidecar executable.

## Install on the Windows build machine

Use 64-bit Windows and install:

- [Rust stable with the MSVC target](https://rustup.rs/)
- [Visual Studio Build Tools](https://visualstudio.microsoft.com/downloads/),
  with **Desktop development with C++** and the Windows 10/11 SDK
- [Bun](https://bun.sh/)
- [Python 3.10 or newer, 64-bit](https://www.python.org/downloads/), with
  **Add Python to PATH** enabled
- [FFmpeg](https://ffmpeg.org/download.html), added to `PATH` (needed for
  YouTube Music downloads and audio conversion)
- Microsoft Edge WebView2 Runtime (normally already installed on Windows 10/11)

In PowerShell, install the Rust Windows target and project dependencies:

```powershell
rustup default stable-x86_64-pc-windows-msvc
rustup target add x86_64-pc-windows-msvc
bun install
python -m pip install --upgrade pip
python -m pip install -e ".\services[build]"
```

## Build the Windows installer

From the repository root, run:

```powershell
bun run tauri build --bundles nsis
```

Tauri runs `build:tauri` before packaging. That command compiles
`services/ytmusic_sidecar.py` and its Python dependencies into the standalone
`hibiki-ytmusic-sidecar.exe`, then builds the frontend. The installer is written
under `src-tauri/target/release/bundle/nsis/` as an `.exe`. The app executable is
under `src-tauri/target/release/hibiki-20.exe`.

PyInstaller builds native binaries, so create the Windows `.exe` on Windows;
building the same script on Linux produces a Linux executable instead. The
generated sidecar is bundled from `services/dist/` and is launched directly by
the Rust app. It includes `ytmusicapi`, `requests`, and `yt-dlp`; a Python
installation is not required on end-user machines. FFmpeg must be installed on
the end-user machine and available on `PATH` for download/conversion features.
Hibiki checks `PATH` in **Pengaturan → Peralatan** and stops a download early
with an FFmpeg message if the executable is unavailable. Restart Hibiki after
installing FFmpeg or changing `PATH`.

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
cp dist/windows/hibiki-ytmusic-sidecar.exe services/dist/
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
python -m pip install -e .\services
```

The fallback requires Python on `PATH`; packaged builds use the compiled
sidecar. `yt-dlp` is embedded in the sidecar for packaged builds. For direct
script development, install `yt-dlp` from `services` as part of the service
dependencies.

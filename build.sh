#!/usr/bin/env bash
# Hibiki Linux build & install script.
# Builds the Tauri app with its embedded Python sidecar and installs it
# directly to the system (or a user prefix) without creating .deb/.rpm files.
set -euo pipefail

APP_NAME="hibiki"
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

PREFIX="/usr/local"
PREFIX_SET=0
USER_INSTALL=0
BUILD_ONLY=0
DO_UNINSTALL=0
CHECK_ONLY=0

info() { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
ok() { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Hibiki Linux build/install helper (no .deb/.rpm packages)

Usage:
  ./build.sh                     Build and install to /usr/local (sudo only for install)
  ./build.sh --user              Build and install to ~/.local (no sudo)
  ./build.sh --prefix DIR        Build and install to DIR
  ./build.sh --build-only        Build only, without installing
  ./build.sh --uninstall         Remove the installation from /usr/local
  ./build.sh --user --uninstall  Remove the installation from ~/.local
  ./build.sh --check             Check build dependencies and show missing packages
  ./build.sh --help              Show this help

Installed files:
  <prefix>/bin/hibiki
  <prefix>/share/applications/hibiki.desktop
  <prefix>/share/icons/hicolor/{32x32,128x128,256x256,512x512}/apps/hibiki.png
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --user)
      USER_INSTALL=1
      PREFIX="${HOME}/.local"
      PREFIX_SET=1
      shift
      ;;
    --prefix)
      [[ $# -ge 2 ]] || die "--prefix requires a directory path."
      PREFIX="$2"
      PREFIX_SET=1
      shift 2
      ;;
    --prefix=*)
      PREFIX="${1#*=}"
      PREFIX_SET=1
      shift
      ;;
    --build-only|--no-install)
      BUILD_ONLY=1
      shift
      ;;
    --uninstall)
      DO_UNINSTALL=1
      shift
      ;;
    --check)
      CHECK_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown argument: $1 (use --help)"
      ;;
  esac
done

# Normalize prefix (remove trailing slashes except root).
while [[ "$PREFIX" != "/" && "$PREFIX" == */ ]]; do
  PREFIX="${PREFIX%/}"
done
[[ -n "$PREFIX" ]] || die "Prefix must not be empty."

VERSION="$(sed -n 's/^[[:space:]]*"version": "\([^"]*\)".*/\1/p' package.json | head -n1)"
VERSION="${VERSION:-1.0.0}"

OS_ID=""
OS_LIKE=""
OS_PRETTY=""
if [[ -r /etc/os-release ]]; then
  while IFS='=' read -r key value; do
    value="${value%$'\n'}"
    value="${value#\"}"
    value="${value%\"}"
    case "$key" in
      ID) OS_ID="${value,,}" ;;
      ID_LIKE) OS_LIKE="${value,,}" ;;
      PRETTY_NAME) OS_PRETTY="$value" ;;
    esac
  done < /etc/os-release
fi

DISTRO_FAMILY="generic"
case " ${OS_ID} ${OS_LIKE} " in
  *" fedora "*|*" rhel "*|*" centos "*|*" rocky "*|*" alma "*|*" nobara "*|*" bazzite "*) DISTRO_FAMILY="fedora" ;;
  *" debian "*|*" ubuntu "*|*" linuxmint "*|*" pop "*|*" elementary "*) DISTRO_FAMILY="debian" ;;
  *" arch "*|*" manjaro "*|*" endeavouros "*|*" cachyos "*) DISTRO_FAMILY="arch" ;;
  *" opensuse "*|*" suse "*|*" sles "*) DISTRO_FAMILY="suse" ;;
  *" void "*) DISTRO_FAMILY="void" ;;
esac

print_package_hint() {
  printf '\nSystem build packages for %s:\n' "${OS_PRETTY:-this Linux distribution}"
  case "$DISTRO_FAMILY" in
    fedora)
      cat <<'EOF'
  sudo dnf install -y gcc gcc-c++ make pkgconf-pkg-config \
    gtk3-devel webkit2gtk4.1-devel libsoup3-devel librsvg2-devel \
    openssl-devel alsa-lib-devel dbus-devel
EOF
      ;;
    debian)
      cat <<'EOF'
  sudo apt update
  sudo apt install -y build-essential pkg-config \
    libgtk-3-dev libwebkit2gtk-4.1-dev libsoup-3.0-dev librsvg2-dev \
    libssl-dev libasound2-dev libdbus-1-dev
EOF
      ;;
    arch)
      cat <<'EOF'
  sudo pacman -S --needed base-devel pkgconf gtk3 webkit2gtk-4.1 \
    libsoup3 librsvg openssl alsa-lib dbus
EOF
      ;;
    suse)
      cat <<'EOF'
  sudo zypper install -y -t pattern devel_basis
  sudo zypper install -y pkg-config gtk3-devel webkit2gtk4.1-devel \
    libsoup-3_0-devel librsvg-devel libopenssl-devel alsa-devel dbus-1-devel
EOF
      ;;
    void)
      cat <<'EOF'
  sudo xbps-install -Su base-devel pkg-config gtk+3-devel \
    webkit2gtk4.1-devel libsoup3-devel librsvg-devel openssl-devel \
    alsa-lib-devel dbus-devel
EOF
      ;;
    *)
      cat <<'EOF'
  Install the development packages for: GTK 3, WebKitGTK 4.1, libsoup 3,
  librsvg, OpenSSL, ALSA, D-Bus, pkg-config, and a C/C++ compiler.
EOF
      ;;
  esac
  cat <<'EOF'

Required build tools:
  - Rust stable + Cargo : https://rustup.rs
  - Bun (recommended) or Node.js + npm : https://bun.sh
  - uv                  : https://docs.astral.sh/uv/getting-started/installation/

Optional:
  - ffmpeg              : needed to download/convert YouTube Music tracks
  - desktop-file-utils  : refreshes the application menu right after install
EOF
}

check_requirements() {
  local missing_tools=()
  local missing_pc=()
  local cmd pc

  if [[ "$(uname -s)" != "Linux" ]]; then
    die "This script is for Linux only."
  fi

  for cmd in cargo rustc pkg-config uv; do
    command -v "$cmd" >/dev/null 2>&1 || missing_tools+=("$cmd")
  done
  if ! command -v cc >/dev/null 2>&1 && ! command -v gcc >/dev/null 2>&1; then
    missing_tools+=("gcc/cc")
  fi
  if ! command -v bun >/dev/null 2>&1 && ! command -v npm >/dev/null 2>&1; then
    missing_tools+=("bun or npm")
  fi

  if command -v pkg-config >/dev/null 2>&1; then
    for pc in gtk+-3.0 webkit2gtk-4.1 libsoup-3.0 librsvg-2.0 alsa dbus-1; do
      pkg-config --exists "$pc" 2>/dev/null || missing_pc+=("$pc")
    done
  fi

  if ((${#missing_tools[@]} > 0 || ${#missing_pc[@]} > 0)); then
    warn "Build dependencies are incomplete."
    if ((${#missing_tools[@]} > 0)); then
      printf '  Missing tools    : %s\n' "${missing_tools[*]}"
    fi
    if ((${#missing_pc[@]} > 0)); then
      printf '  Missing libraries: %s\n' "${missing_pc[*]}"
    fi
    print_package_hint
    return 1
  fi

  if ! command -v ffmpeg >/dev/null 2>&1; then
    warn "ffmpeg is not installed; the app can still be built, but YouTube Music downloads need it."
  fi
  ok "Build dependencies are complete (${OS_PRETTY:-Linux})."
  return 0
}

determine_sudo() {
  SUDO=""
  if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
    return 0
  fi
  local path probe
  for path in "$BIN_DIR" "$APP_DIR" "$ICON_BASE"; do
    probe="$path"
    while [[ ! -e "$probe" ]]; do
      local parent
      parent="$(dirname -- "$probe")"
      [[ "$parent" == "$probe" ]] && break
      probe="$parent"
    done
    if [[ ! -w "$probe" ]]; then
      command -v sudo >/dev/null 2>&1 || die "Write access to $path is required, but sudo is not available. Use --user or run as root."
      SUDO="sudo"
      return 0
    fi
  done
}

privileged() {
  if [[ -n "${SUDO:-}" ]]; then
    "$SUDO" "$@"
  else
    "$@"
  fi
}

escape_desktop_exec() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//\`/\\\`}"
  value="${value//\$/\\\$}"
  value="${value//%/%%}"
  printf '%s' "$value"
}

BUILT_BIN="$ROOT/src-tauri/target/release/$APP_NAME"
BIN_DIR="$PREFIX/bin"
APP_DIR="$PREFIX/share/applications"
ICON_BASE="$PREFIX/share/icons/hicolor"
BIN_PATH="$BIN_DIR/$APP_NAME"
DESKTOP_PATH="$APP_DIR/$APP_NAME.desktop"

install_app() {
  [[ -x "$BUILT_BIN" ]] || die "Built binary not found: $BUILT_BIN"
  info "Installing Hibiki $VERSION to $PREFIX..."
  determine_sudo

  local escaped_exec desktop_tmp icon_spec size source
  escaped_exec="$(escape_desktop_exec "$BIN_PATH")"
  desktop_tmp="$(mktemp)"
  trap 'rm -f "$desktop_tmp"' EXIT

  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == Exec=* ]]; then
      printf 'Exec="%s" %%F\n' "$escaped_exec"
    else
      printf '%s\n' "$line"
    fi
  done < "$ROOT/packaging/$APP_NAME.desktop" > "$desktop_tmp"

  privileged install -d -m 0755 \
    "$BIN_DIR" \
    "$APP_DIR" \
    "$ICON_BASE/32x32/apps" \
    "$ICON_BASE/128x128/apps" \
    "$ICON_BASE/256x256/apps" \
    "$ICON_BASE/512x512/apps"

  privileged install -m 0755 "$BUILT_BIN" "$BIN_PATH"
  privileged install -m 0644 "$desktop_tmp" "$DESKTOP_PATH"

  for icon_spec in \
    "32x32:src-tauri/icons/32x32.png" \
    "128x128:src-tauri/icons/128x128.png" \
    "256x256:src-tauri/icons/128x128@2x.png" \
    "512x512:src-tauri/icons/icon.png"; do
    size="${icon_spec%%:*}"
    source="${icon_spec#*:}"
    privileged install -m 0644 "$ROOT/$source" "$ICON_BASE/$size/apps/$APP_NAME.png"
  done

  if command -v update-desktop-database >/dev/null 2>&1; then
    privileged update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    privileged gtk-update-icon-cache -q -t -f "$ICON_BASE" >/dev/null 2>&1 || true
  fi

  rm -f "$desktop_tmp"
  trap - EXIT
  ok "Hibiki $VERSION installed at $BIN_PATH"
  ok "Desktop launcher: $DESKTOP_PATH"
  if [[ "$USER_INSTALL" -eq 1 ]]; then
    printf '  You can open the app from the desktop application menu.\n'
    printf '  To run it from a terminal, make sure %s is on your PATH.\n' "$BIN_DIR"
  else
    printf '  Launch it from the application menu or run: %s\n' "$APP_NAME"
  fi
}

uninstall_app() {
  info "Removing Hibiki from $PREFIX..."
  determine_sudo

  privileged rm -f \
    "$BIN_PATH" \
    "$DESKTOP_PATH" \
    "$ICON_BASE/32x32/apps/$APP_NAME.png" \
    "$ICON_BASE/128x128/apps/$APP_NAME.png" \
    "$ICON_BASE/256x256/apps/$APP_NAME.png" \
    "$ICON_BASE/512x512/apps/$APP_NAME.png"

  if command -v update-desktop-database >/dev/null 2>&1; then
    privileged update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    privileged gtk-update-icon-cache -q -t -f "$ICON_BASE" >/dev/null 2>&1 || true
  fi

  ok "Hibiki installation in $PREFIX removed. User data and playlists were not touched."
}

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  info "Checking Hibiki $VERSION build dependencies for ${OS_PRETTY:-Linux}..."
  if check_requirements; then
    printf '\nReady to build with ./build.sh\n'
    exit 0
  fi
  exit 1
fi

if [[ "$DO_UNINSTALL" -eq 1 ]]; then
  uninstall_app
  exit 0
fi

if [[ "$PREFIX_SET" -eq 0 && "$USER_INSTALL" -eq 0 ]]; then
  PREFIX="/usr/local"
fi

check_requirements || exit 1

info "Installing frontend dependencies..."
if command -v bun >/dev/null 2>&1; then
  bun install --frozen-lockfile
else
  npm install --no-package-lock --no-audit --no-fund
fi

info "Syncing Python/sidecar environment (uv)..."
uv sync --project services --extra build --locked

info "Building the YouTube Music sidecar (PyInstaller)..."
uv run --project services --extra build --locked python services/build_sidecar.py

info "Building the frontend..."
if command -v bun >/dev/null 2>&1; then
  bun run build
else
  npm run build
fi

info "Building the Rust/Tauri app (release)..."
cargo build --release --locked --manifest-path src-tauri/Cargo.toml

[[ -x "$BUILT_BIN" ]] || die "Build finished but the binary was not found: $BUILT_BIN"
ok "Build complete: $BUILT_BIN (Hibiki $VERSION)"

if [[ "$BUILD_ONLY" -eq 1 ]]; then
  printf 'Mode --build-only: install skipped.\n'
  exit 0
fi

install_app

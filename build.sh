#!/usr/bin/env bash
# Hibiki Linux build, install, upgrade, and uninstall helper.
# Builds the Tauri app with its embedded Python sidecar and installs it
# directly to the system (or a user prefix) without creating .deb/.rpm files.
set -euo pipefail

APP_NAME="hibiki"
LEGACY_APP_NAMES=("hibiki-20")
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

PREFIX=""
PREFIX_SET=0
USER_INSTALL=0
BUILD_ONLY=0
DO_UNINSTALL=0
CHECK_ONLY=0
CLEAN_DEV_CACHE=0
REPAIR=0

TEMP_FILES=()
cleanup_temp_files() {
  local path
  for path in "${TEMP_FILES[@]:-}"; do
    [[ -n "$path" ]] && rm -f -- "$path" 2>/dev/null || true
  done
}
trap cleanup_temp_files EXIT

info() { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
ok() { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Hibiki Linux build/install helper (no .deb/.rpm packages)

Usage:
  ./build.sh                     Build and install to /usr/local (upgrades an
                                 existing ~/.local install automatically)
  ./build.sh --user              Build and install to ~/.local (no sudo)
  ./build.sh --prefix DIR        Build and install to DIR
  ./build.sh --user --prefix DIR Install to DIR with user-install messaging
  ./build.sh --build-only        Build only, without installing
  ./build.sh --repair            Rebuild and replace the detected installation,
                                 clearing webview caches (keeps playlists/settings)
  ./build.sh --user --repair     Repair a user installation in ~/.local
  ./build.sh --prefix DIR --repair
                                 Repair an installation in DIR
  ./build.sh --uninstall         Remove detected user/system installations
  ./build.sh --user --uninstall  Remove the installation from ~/.local
  ./build.sh --prefix DIR --uninstall
                                 Remove the installation from DIR
  ./build.sh --check             Check build dependencies and show missing packages
  ./build.sh --clean-dev-cache   Delete development data and cache directories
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
    --repair|--replace)
      REPAIR=1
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
    --clean-dev-cache)
      CLEAN_DEV_CACHE=1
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

normalize_prefix() {
  local value="$1"
  while [[ "$value" != "/" && "$value" == */ ]]; do
    value="${value%/}"
  done
  printf '%s' "$value"
}

if [[ "$PREFIX_SET" -eq 1 ]]; then
  PREFIX="$(normalize_prefix "$PREFIX")"
  [[ -n "$PREFIX" ]] || die "Prefix must not be empty."
elif [[ "$USER_INSTALL" -eq 1 ]]; then
  PREFIX="${HOME}/.local"
  PREFIX_SET=1
fi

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
  *" gentoo "*|*" funtoo "*|*" calculate "*) DISTRO_FAMILY="gentoo" ;;
  *" nixos "*|*" nix "*) DISTRO_FAMILY="nixos" ;;
  *" alpine "*) DISTRO_FAMILY="alpine" ;;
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
    gentoo)
      cat <<'EOF'
  sudo emerge --ask sys-devel/gcc sys-devel/make dev-util/pkgconf \
    x11-libs/gtk+:3 net-libs/webkit-gtk:4.1 net-libs/libsoup:3 \
    gnome-base/librsvg dev-libs/openssl media-libs/alsa-lib sys-apps/dbus
EOF
      ;;
    nixos)
      cat <<'EOF'
  nix-shell -p pkg-config gtk3 webkitgtk_4_1 libsoup_3 librsvg openssl \
    alsa-lib dbus gcc rustc cargo bun uv nodejs
EOF
      ;;
    alpine)
      cat <<'EOF'
  sudo apk add build-base pkgconf gtk+3.0-dev webkit2gtk-4.1-dev \
    libsoup3-dev librsvg-dev openssl-dev alsa-lib-dev dbus-dev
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

SUDO=""
determine_sudo_for_prefix() {
  local prefix="$1"
  SUDO=""
  if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
    return 0
  fi

  local path probe parent
  for path in "$prefix/bin" "$prefix/share/applications" "$prefix/share/icons/hicolor"; do
    probe="$path"
    while [[ ! -e "$probe" && ! -L "$probe" ]]; do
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

prefix_has_binary() {
  local prefix="$1"
  local leg
  [[ -e "$prefix/bin/$APP_NAME" ]] && return 0
  for leg in "${LEGACY_APP_NAMES[@]}"; do
    [[ -e "$prefix/bin/$leg" ]] && return 0
  done
  return 1
}

prefix_has_legacy_items() {
  local prefix="$1"
  local leg size
  for leg in "${LEGACY_APP_NAMES[@]}"; do
    [[ -e "$prefix/bin/$leg" ]] && return 0
    [[ -e "$prefix/share/applications/$leg.desktop" ]] && return 0
    for size in 32x32 128x128 256x256 512x512; do
      [[ -e "$prefix/share/icons/hicolor/$size/apps/$leg.png" ]] && return 0
    done
  done
  return 1
}

prefix_has_artifacts() {
  local prefix="$1"
  local size
  prefix_has_legacy_items "$prefix" && return 0
  [[ -e "$prefix/bin/$APP_NAME" ]] && return 0
  [[ -e "$prefix/share/applications/$APP_NAME.desktop" ]] && return 0
  for size in 32x32 128x128 256x256 512x512; do
    [[ -e "$prefix/share/icons/hicolor/$size/apps/$APP_NAME.png" ]] && return 0
  done
  return 1
}

BUILT_BIN="$ROOT/src-tauri/target/release/$APP_NAME"
BIN_DIR=""
APP_DIR=""
ICON_BASE=""
BIN_PATH=""
DESKTOP_PATH=""

set_prefix_paths() {
  local prefix="$1"
  BIN_DIR="$prefix/bin"
  APP_DIR="$prefix/share/applications"
  ICON_BASE="$prefix/share/icons/hicolor"
  BIN_PATH="$BIN_DIR/$APP_NAME"
  DESKTOP_PATH="$APP_DIR/$APP_NAME.desktop"
}

atomic_install_file() {
  local source="$1"
  local destination="$2"
  local mode="$3"
  local dir base temporary
  dir="$(dirname -- "$destination")"
  base="$(basename -- "$destination")"
  temporary="$dir/.${base}.new.$$"

  if ! privileged install -m "$mode" "$source" "$temporary"; then
    privileged rm -f -- "$temporary" >/dev/null 2>&1 || true
    return 1
  fi
  if ! privileged mv -f -- "$temporary" "$destination"; then
    privileged rm -f -- "$temporary" >/dev/null 2>&1 || true
    return 1
  fi
}

remove_legacy_files_in_prefix() {
  local prefix="$1"
  local files=()
  local leg size

  for leg in "${LEGACY_APP_NAMES[@]}"; do
    files+=("$prefix/bin/$leg" "$prefix/share/applications/$leg.desktop")
    for size in 32x32 128x128 256x256 512x512; do
      files+=("$prefix/share/icons/hicolor/$size/apps/$leg.png")
    done
  done

  ((${#files[@]} > 0)) && privileged rm -f -- "${files[@]}"
}

clean_legacy_installations() {
  local target_prefix="$1"
  local user_data_home="${XDG_DATA_HOME:-$HOME/.local/share}"

  if prefix_has_legacy_items "$target_prefix"; then
    info "Removing legacy hibiki-20 files from $target_prefix..."
    remove_legacy_files_in_prefix "$target_prefix"
  fi

  # Also clear stale user-level legacy launchers/icons when upgrading a
  # system installation.
  if [[ "$target_prefix" != "$HOME/.local" ]]; then
    local user_files=()
    local leg size
    for leg in "${LEGACY_APP_NAMES[@]}"; do
      [[ -e "$HOME/.local/bin/$leg" ]] && user_files+=("$HOME/.local/bin/$leg")
      [[ -e "$user_data_home/applications/$leg.desktop" ]] && user_files+=("$user_data_home/applications/$leg.desktop")
      for size in 32x32 128x128 256x256 512x512; do
        [[ -e "$user_data_home/icons/hicolor/$size/apps/$leg.png" ]] && user_files+=("$user_data_home/icons/hicolor/$size/apps/$leg.png")
      done
    done
    if ((${#user_files[@]} > 0)); then
      info "Removing legacy hibiki-20 user files..."
      rm -f -- "${user_files[@]}" 2>/dev/null || warn "Some legacy hibiki-20 user files could not be removed."
    fi
  fi
}

refresh_desktop_caches() {
  local app_dir="$1"
  local icon_base="$2"
  if command -v update-desktop-database >/dev/null 2>&1 && [[ -d "$app_dir" ]]; then
    privileged update-desktop-database "$app_dir" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1 && [[ -d "$icon_base" ]]; then
    privileged gtk-update-icon-cache -q -t -f "$icon_base" >/dev/null 2>&1 || true
  fi
}

cleanup_user_registration_for_prefix() {
  local removed_prefix="$1"
  local user_data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
  local entry="$user_data_home/applications/$APP_NAME.desktop"

  [[ "$entry" == "$removed_prefix/share/applications/$APP_NAME.desktop" ]] && return 0
  if [[ -f "$entry" ]] && grep -Fq "$removed_prefix/bin/$APP_NAME" "$entry"; then
    rm -f -- "$entry" 2>/dev/null || true
    rm -f -- "$user_data_home/icons/hicolor/256x256/apps/$APP_NAME.png" 2>/dev/null || true
    if command -v update-desktop-database >/dev/null 2>&1; then
      update-desktop-database "$user_data_home/applications" >/dev/null 2>&1 || true
    fi
    ok "Removed user desktop registration for $removed_prefix"
  fi
}

clear_runtime_caches() {
  local data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
  local cache_home="${XDG_CACHE_HOME:-$HOME/.cache}"
  local targets=(
    "$data_home/com.itzkazuri.hibiki/WebKitCache"
    "$cache_home/hibiki/media-artwork"
  )
  local path
  for path in "${targets[@]}"; do
    if [[ -e "$path" || -L "$path" ]]; then
      rm -rf -- "$path" 2>/dev/null || warn "Could not remove cache: $path"
    fi
  done
}

install_app() {
  [[ -x "$BUILT_BIN" ]] || die "Built binary not found: $BUILT_BIN"
  set_prefix_paths "$PREFIX"
  determine_sudo_for_prefix "$PREFIX"

  local upgrading=0
  if prefix_has_binary "$PREFIX" || prefix_has_artifacts "$PREFIX"; then
    upgrading=1
  fi

  if [[ "$REPAIR" -eq 1 ]]; then
    info "Repairing Hibiki installation in $PREFIX (replacing app files)..."
    if command -v pgrep >/dev/null 2>&1 && pgrep -x "$APP_NAME" >/dev/null 2>&1; then
      warn "Hibiki is still running; close it and launch the repaired build again."
    fi
    clear_runtime_caches
    ok "Cleared webview and artwork caches (playlists, settings, and database kept)."
  elif [[ "$upgrading" -eq 1 ]]; then
    info "Upgrading existing Hibiki installation in $PREFIX..."
  else
    info "Installing Hibiki $VERSION to $PREFIX..."
  fi

  local escaped_exec desktop_tmp
  escaped_exec="$(escape_desktop_exec "$BIN_PATH")"
  desktop_tmp="$(mktemp)"
  TEMP_FILES+=("$desktop_tmp")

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

  # Replace files atomically so an already-running Hibiki process never
  # blocks an upgrade or leaves a half-written executable behind.
  atomic_install_file "$BUILT_BIN" "$BIN_PATH" 0755
  atomic_install_file "$desktop_tmp" "$DESKTOP_PATH" 0644

  local icon_spec size source
  for icon_spec in \
    "32x32:src-tauri/icons/32x32.png" \
    "128x128:src-tauri/icons/128x128.png" \
    "256x256:src-tauri/icons/128x128@2x.png" \
    "512x512:src-tauri/icons/icon.png"; do
    size="${icon_spec%%:*}"
    source="${icon_spec#*:}"
    atomic_install_file "$ROOT/$source" "$ICON_BASE/$size/apps/$APP_NAME.png" 0644
  done

  rm -f -- "$desktop_tmp"
  TEMP_FILES=()

  clean_legacy_installations "$PREFIX"
  refresh_desktop_caches "$APP_DIR" "$ICON_BASE"

  ok "Hibiki $VERSION installed at $BIN_PATH"
  ok "Desktop launcher: $DESKTOP_PATH"
  if [[ "$REPAIR" -eq 1 ]]; then
    printf '  Installation repaired. Launch Hibiki again to verify the window renders.\n'
  elif [[ "$upgrading" -eq 1 ]]; then
    printf '  Existing installation upgraded. Restart Hibiki if it is currently running.\n'
  fi
  if [[ "$USER_INSTALL" -eq 1 ]]; then
    printf '  You can open the app from the desktop application menu.\n'
    printf '  To run it from a terminal, make sure %s is on your PATH.\n' "$BIN_DIR"
  else
    printf '  Launch it from the application menu or run: %s\n' "$APP_NAME"
  fi
}

UNINSTALL_PREFIXES=()
add_unique_prefix() {
  local candidate
  candidate="$(normalize_prefix "$1")"
  local existing
  for existing in "${UNINSTALL_PREFIXES[@]:-}"; do
    [[ "$existing" == "$candidate" ]] && return 0
  done
  UNINSTALL_PREFIXES+=("$candidate")
}

collect_uninstall_prefixes() {
  UNINSTALL_PREFIXES=()
  if [[ "$PREFIX_SET" -eq 1 || "$USER_INSTALL" -eq 1 ]]; then
    add_unique_prefix "$PREFIX"
    return 0
  fi

  add_unique_prefix "/usr/local"
  add_unique_prefix "/usr"
  add_unique_prefix "$HOME/.local"

  local command_name resolved
  for command_name in "$APP_NAME" "${LEGACY_APP_NAMES[@]}"; do
    resolved="$(command -v "$command_name" 2>/dev/null || true)"
    if [[ -n "$resolved" && "$resolved" == */bin/* ]]; then
      add_unique_prefix "$(dirname -- "$(dirname -- "$resolved")")"
    fi
  done
}

uninstall_prefix() {
  local prefix="$1"
  set_prefix_paths "$prefix"
  determine_sudo_for_prefix "$prefix"

  info "Removing Hibiki from $prefix..."

  local files=(
    "$BIN_PATH"
    "$DESKTOP_PATH"
  )
  local size leg
  for size in 32x32 128x128 256x256 512x512; do
    files+=("$ICON_BASE/$size/apps/$APP_NAME.png")
  done
  for leg in "${LEGACY_APP_NAMES[@]}"; do
    files+=("$prefix/bin/$leg" "$prefix/share/applications/$leg.desktop")
    for size in 32x32 128x128 256x256 512x512; do
      files+=("$ICON_BASE/$size/apps/$leg.png")
    done
  done

  privileged rm -f -- "${files[@]}"
  cleanup_user_registration_for_prefix "$prefix"
  refresh_desktop_caches "$APP_DIR" "$ICON_BASE"

  ok "Hibiki installation in $prefix removed. User data and playlists were not touched."
}

uninstall_flow() {
  collect_uninstall_prefixes
  local found=0
  local prefix
  for prefix in "${UNINSTALL_PREFIXES[@]}"; do
    if prefix_has_artifacts "$prefix"; then
      uninstall_prefix "$prefix"
      found=1
    fi
  done
  if [[ "$found" -eq 0 ]]; then
    info "No Hibiki installation found in: ${UNINSTALL_PREFIXES[*]}"
    printf 'Specify a location with --prefix DIR or --user if installed elsewhere.\n'
  fi
}

clean_dev_cache() {
  local cache_home="${XDG_CACHE_HOME:-$HOME/.cache}"
  local data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
  local config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
  local paths=(
    "$cache_home/hibiki-dev"
    "$data_home/hibiki-dev"
    "$config_home/hibiki-dev"
  )
  info "Cleaning Hibiki development data and cache..."
  local path
  for path in "${paths[@]}"; do
    if [[ -e "$path" ]]; then
      rm -rf -- "$path"
      ok "Removed $path"
    fi
  done
  ok "Hibiki development data and cache cleaned."
}

if [[ "$CLEAN_DEV_CACHE" -eq 1 ]]; then
  clean_dev_cache
  exit 0
fi

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  info "Checking Hibiki $VERSION build dependencies for ${OS_PRETTY:-Linux}..."
  if check_requirements; then
    printf '\nReady to build with ./build.sh\n'
    exit 0
  fi
  exit 1
fi

if [[ "$DO_UNINSTALL" -eq 1 ]]; then
  uninstall_flow
  exit 0
fi

if [[ "$PREFIX_SET" -eq 0 ]]; then
  # Upgrade an existing user install when no explicit system prefix was
  # requested and /usr/local has no installation to upgrade.
  if prefix_has_binary "/usr/local"; then
    PREFIX="/usr/local"
  elif prefix_has_binary "$HOME/.local"; then
    PREFIX="$HOME/.local"
    USER_INSTALL=1
    info "Detected an existing installation in $PREFIX; upgrading it."
  else
    PREFIX="/usr/local"
  fi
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

if [[ "$REPAIR" -eq 1 ]]; then
  info "Cleaning cached release artifacts so the frontend is re-embedded..."
  cargo clean --release -p hibiki --manifest-path src-tauri/Cargo.toml
fi

info "Building the Rust/Tauri app (release)..."
# `custom-protocol` embeds dist/ into the binary. Without it Tauri treats the
# build as development and tries to load http://localhost:1420 (white window).
cargo build --release --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml

[[ -x "$BUILT_BIN" ]] || die "Build finished but the binary was not found: $BUILT_BIN"
ok "Build complete: $BUILT_BIN (Hibiki $VERSION)"

if [[ "$BUILD_ONLY" -eq 1 ]]; then
  printf 'Mode --build-only: install skipped.\n'
  exit 0
fi

install_app

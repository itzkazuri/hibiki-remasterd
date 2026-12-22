{ pkgs ? import <nixpkgs> {}, src ? ../. }:

let
  inherit (pkgs) lib;
in
pkgs.stdenv.mkDerivation rec {
  pname = "hibiki-20";
  version = "0.1.0";

  inherit src;

  nativeBuildInputs = with pkgs; [
    cargo
    nodejs
    pnpm
    pkg-config
    rustc
    uv
  ];

  buildInputs = with pkgs; [
    alsa-lib
    ffmpeg
    glib
    gtk3
    libsoup_3
    librsvg
    libayatana-appindicator
    libxdo
    webkitgtk_4_1
  ];

  # JavaScript and Python dependencies must be available in the source/cache;
  # Nix builders cannot download dependencies during the build.
  dontConfigure = true;

  buildPhase = ''
    runHook preBuild
    if [ -x node_modules/.bin/tauri ]; then
      node_modules/.bin/tauri build
    else
      pnpm install --offline
      pnpm exec tauri build
    fi
    cargo build --manifest-path src-tauri/Cargo.toml --release --locked
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    install -Dm755 src-tauri/target/release/hibiki-20 $out/bin/hibiki-20
    install -Dm644 packaging/hibiki-20.desktop $out/share/applications/hibiki-20.desktop
    install -Dm644 src-tauri/icons/128x128.png $out/share/icons/hicolor/128x128/apps/hibiki-20.png
    install -Dm644 src-tauri/icons/32x32.png $out/share/icons/hicolor/32x32/apps/hibiki-20.png
    runHook postInstall
  '';

  meta = with lib; {
    description = "Pemutar musik lokal dan YouTube Music";
    homepage = "https://github.com/itzkazuri/hibiki-remasterd";
    license = licenses.mit;
    platforms = [ "x86_64-linux" "aarch64-linux" ];
    mainProgram = "hibiki-20";
  };
}

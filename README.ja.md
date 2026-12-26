<div align="center">

# Hibiki

**Linux & Windows デスクトップ向けのローカル音楽プレーヤー兼 YouTube Music クライアント**

[Bahasa Indonesia](README.id.md) · [English](README.md) · **日本語**

**公開リリース: v1.1.0.0**

![左側がダークモード、右側がライトモードの Hibiki プレビュー](assets/preview.png)

</div>

## Hibiki について

Hibiki は **Tauri 2**、**React 19**、**Rust** で作られた軽量なデスクトップ音楽プレーヤーで、**Material 3 Expressive** のインターフェースを備えています。デバイス上のフォルダからローカル音楽ライブラリを直接読み込み、LRCLIB から歌詞を自動取得し、YouTube Music の検索、ストリーミング、オフラインダウンロードにも対応します。

ライブラリ、プレイリスト、再生履歴、設定はすべてローカル（SQLite + JSON キャッシュ）に保存されます。Hibiki のアカウントやサーバーは必要ありません。

> 上のプレビュー画像は、`dark.png`（左）と `light.png`（右）を ImageMagick で結合したものです。

## 機能

### ローカル音楽ライブラリ
- 1 つまたは複数の音楽フォルダをスキャンし、タイトル、アーティスト、アルバム、カバーアート、再生時間を読み取ります。
- ライブラリ概要、最後に再生した曲、アルバム、アーティストを表示するホーム画面。
- 多言語検索（ダイアクリティックス、区切り記号、ローマ字表記に対応）、フィルター、仮想化リスト/グリッド、アルバム/アーティスト間の移動を備えたミュージック画面。
- ファイルマネージャーから音声ファイルを開き、起動中の Hibiki ウィンドウへ渡します。

### オーディオプレーヤー
- ネイティブ Rust オーディオエンジン（Rodio + Symphonia）。MP3、FLAC、AAC/M4A、ALAC、Vorbis、WAV、AIFF、CAF、MIDI に対応。
- 再生/一時停止、シーク、音量/ミュート、キュー、シャッフル、リピート（オフ / 全曲 / 1 曲）。
- ネイティブの **ギャップレス再生** と **イコールパワークロスフェード**（0〜12 秒）。**設定 → 再生** から変更できます。
- 最後の再生位置の復元と、Linux の **MPRIS** メディアコントロール連携。
- Linux と Windows での音声ファイル関連付け。

### LRCLIB 歌詞
- 歌詞パネルを開くと自動で歌詞を取得し、再生中の曲にそのまま適用します。
- **同期歌詞**を優先し、同期歌詞がない場合はプレーンテキストを使用します。
- 代替検索は、歌詞が見つからない場合や **「別の曲の歌詞ですか？」** のプロンプトから開いた場合にのみ表示されます。
- 候補の自動検出：ユーザーが正しい結果を選ぶと、曲ごとに選択内容が保存されます。
- 同期歌詞の行をクリックすると、その位置へジャンプします。
- 単語ごとのカラオケハイライトは、拡張 LRC の単語タイムスタンプがある場合はそれに従い、行単位の同期歌詞ではタイミングを滑らかに補間します。

### YouTube Music（非公式）
- IP ベースの地域に合わせてホームを自動生成：地域のトレンドチャート、YouTube Music のおすすめ、新着リリース、トレンド曲、新しいミュージックビデオ、気分/ジャンルのカテゴリー。
- 曲の検索、ホーム、気分カテゴリー、アルバム詳細、プレイリスト閲覧。
- Hibiki のローカルプロキシ経由での音声ストリーミング。
- `yt-dlp` + FFmpeg によるオフラインダウンロード（メタデータとカバーアート付き）。
- Python サイドカーはネイティブ実行ファイルにコンパイルされアプリ本体に埋め込まれるため、エンドユーザーは Python をインストールする必要がありません。

### プレイリストと統計
- ローカル SQLite のプレイリスト：作成、名前変更、削除、曲の追加・削除。
- 視聴統計：合計時間、再生履歴、よく聴く曲。

### 外観・言語・統合
- ライト、ダーク、システム連動のカラーモード。デスクトップテーマの動的連携（GTK/KDE/Matugen）。
- Material 3 のカスタムカラー（シード/HEX）、角丸の形状設定、モーション/視差効果を減らす設定。
- 表示言語：**Bahasa Indonesia**、**English**、**日本語**。
- すべてのデスクトップ環境で使えるカスタムタイトルバー、FFmpeg 検出、**設定 → システム** でのファイル関連付け管理。
- Windows では **設定 → ツール** から FFmpeg を直接ダウンロードできます。
- **設定 → ユーザーデータ** から WebKit（Linux）と Microsoft Edge WebView2（Windows）の描画画像・WebView キャッシュを削除できます。起動時と定期的に自動でも削除されます。
- オプションの **Discord Rich Presence** は再生中の曲、アルバムアート、再生状態を Discord プロフィールに表示し、**設定 → 再生** でオン／オフを切り替えられます。

## Linux でのビルドとインストール（ディストロ共通、`.deb`/`.rpm` 不要）

`build.sh` はフロントエンド、YouTube Music サイドカー、Tauri のリリースバイナリをビルドし、デスクトップランチャーと一緒にアプリをシステムへ直接インストールします。`.deb`、`.rpm`、AppImage などのパッケージを作る必要はありません。

### 1. ビルドツールの準備

以下のツールを一度インストールしてください：

- **Rust stable + Cargo** — <https://rustup.rs>
- **Bun**（推奨）または **Node.js + npm** — <https://bun.sh>
- **uv** — <https://docs.astral.sh/uv/getting-started/installation/>
  `uv` が `services/.python-version` と `services/uv.lock` に従って Python 3.12 とサイドカーの依存関係を管理します。

Linux でのクイックインストール例：

```bash
# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Bun
curl -fsSL https://bun.sh/install | bash

# uv
curl -LsSf https://astral.sh/uv/install.sh | sh
```

> Rust/Bun/uv のインストール後、新しいターミナルを開くか、インストーラーが案内する環境ファイルを `source` してコマンドを `PATH` に通してください。

### 2. システム依存パッケージのインストール

ディストリビューションに合わせて実行してください：

**Fedora / RHEL 系**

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

その他のディストリビューションでは、GTK 3、WebKitGTK 4.1、libsoup 3、librsvg、OpenSSL、ALSA、D-Bus、`pkg-config`、C/C++ コンパイラの同等の開発パッケージをインストールしてください。

任意（推奨）：

```bash
# Fedora
sudo dnf install -y ffmpeg-free desktop-file-utils xdg-utils

# Debian / Ubuntu
sudo apt install -y ffmpeg desktop-file-utils xdg-utils

# Arch
sudo pacman -S --needed ffmpeg desktop-file-utils xdg-utils
```

`ffmpeg` は YouTube Music 楽曲のダウンロード/変換に必要です。`desktop-file-utils`/`xdg-utils` はアプリケーションメニューやファイル関連付けの更新に役立ちます。

### 3. 依存関係の確認

```bash
./build.sh --check
```

不足がある場合、スクリプトは足りないライブラリ名と検出したディストリビューション向けのパッケージコマンドを表示します。

### 4. ビルドとインストール

```bash
chmod +x build.sh

# ビルドして /usr/local にインストール/アップグレード。再実行すると既存の
# インストールをアトミックに更新し、既存の ~/.local インストールも自動検出。
# sudo はシステムディレクトリへの書き込み時のみ使用。
./build.sh

# sudo なしで ~/.local にビルド・インストール/アップグレード
./build.sh --user

# 別の場所にインストール（--user と併用可能）
./build.sh --prefix /opt/hibiki
./build.sh --user --prefix "$HOME/.local/share/hibiki"

# インストールせずビルドのみ
./build.sh --build-only

# 真っ白/空のウィンドウを修復、または壊れたインストールを置き換え:
# クリーンに再ビルドしてアプリファイルを置き換え、プレイリスト・設定・
# データベースを残したまま webview/アートワークキャッシュを削除
./build.sh --repair
./build.sh --replace            # --repair の別名
./build.sh --user --repair

# 検出したインストールを削除（特定の場所も指定可能）
./build.sh --uninstall
./build.sh --user --uninstall
./build.sh --prefix /opt/hibiki --uninstall

# 隔離された開発用データとキャッシュを削除
./build.sh --clean-dev-cache
```

既存のインストールに対して `./build.sh` を再実行するとその場でアップグレードし、バイナリをアトミックに置き換えるため、実行中の Hibiki プロセスが更新を妨げません。インストールとアンインストールでは旧 `hibiki-20` のバイナリ、デスクトップエントリ、アイコンも削除します。アンインストールはインストールされたアプリファイルのみを削除し、プレイリスト、設定、データベースは残ります。

インストールされるファイル：

- `<prefix>/bin/hibiki`
- `<prefix>/share/applications/hibiki.desktop`
- `<prefix>/share/icons/hicolor/{32x32,128x128,256x256,512x512}/apps/hibiki.png`

これで Hibiki はデスクトップのアプリケーションメニューに表示され（`.rpm`/`.deb` パッケージ不要）、音声ファイルを開く準備が整います。**設定 → システム → 登録してデフォルトに設定** からデフォルトのファイル関連付けを設定することもできます。

### 5. ランタイム依存関係（別のコンピューターで使う場合）

ビルドしたバイナリを別の Linux マシンへ移す場合、そのマシンには GTK 3、WebKitGTK 4.1、ALSA、FFmpeg のランタイムライブラリが必要です：

```bash
# Fedora
sudo dnf install -y gtk3 webkit2gtk4.1 alsa-lib ffmpeg-free

# Debian / Ubuntu
sudo apt install -y libgtk-3-0 libwebkit2gtk-4.1-0 libasound2 ffmpeg
# Ubuntu 24.04 以降で ALSA パッケージ名が異なる場合は libasound2t64 を使用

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

Hibiki は Wayland と X11 でスクロールを滑らかに保つため、WebView の GPU/DMA-BUF レンダラーを既定で使用します。Linux では不透明なサーフェスでウィンドウを描画し、初回描画時の透明フレームを避けます。ドライバーやコンポジターが DMA-BUF バッファーを合成できない場合は、`WEBKIT_DISABLE_DMABUF_RENDERER=1` を付けて Hibiki を起動するとソフトウェアレンダリングにフォールバックします。既存のインストールが真っ白なウィンドウのまま開く場合は、`./build.sh --repair`（ユーザーインストールなら `./build.sh --user --repair`）を実行すると、同梱フロントエンドを埋め込んで再ビルドしバイナリを置き換えます。

## 手動ビルド（任意）

ビルド手順を個別に実行する場合：

```bash
bun install --frozen-lockfile
uv sync --project services --extra build --locked
uv run --project services --extra build --locked python services/build_sidecar.py
bun run build
cargo build --release --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml
```

生成されるバイナリは `src-tauri/target/release/hibiki` です。YouTube Music サイドカーはそのバイナリに埋め込まれています。

## Discord Rich Presence

Discord Rich Presence は Hibiki の公開 Discord アプリケーション ID で既定で有効になります。Rich Presence は Discord のローカル IPC を使うため、クライアントシークレットは不要です。GitHub ワークフローでも `HIBIKI_DISCORD_CLIENT_ID` を定義しており、ローカルビルドではビルド前に上書きできます：

```bash
HIBIKI_DISCORD_CLIENT_ID=your_application_id ./build.sh --build-only
```

PowerShell の場合：

```powershell
$env:HIBIKI_DISCORD_CLIENT_ID = "your_application_id"
./scripts/build-windows.ps1
```

`bun run tauri build` や手動 Cargo ビルドにも同じ変数を渡せます。Discord デスクトップアプリの起動が必要で、機能は **設定 → 再生** からオン／オフできます。

Hibiki はアートワークが利用できる場合、再生中の曲のアルバムアートを Rich Presence に表示します。公開 HTTPS のアートワークはそのまま使用し、ローカルのカバー画像（MP3/FLAC の埋め込みアートワークなど）は Discord で表示できるよう、匿名の一時的な公開画像ホスト（`atm.rip`、`litterbox.catbox.moe`、`kappa.gay`）へ一時アップロードし、その URL を Hibiki の起動中はメモリにキャッシュします。アップロードされるのは縮小済みのカバー画像のみです。利用できるアートワークがない場合やアップロードがすべて失敗した場合はアートワークを省略し、Discord がアプリ画像にフォールバックします。

## ギャップレス再生とクロスフェード

Hibiki のネイティブデスクトップオーディオエンジンは、現在の曲の終了を待たずに次の曲をバックグラウンドで準備します。**設定 → 再生** から次の設定ができます：

- **ギャップレス再生**（既定で有効）：曲間を無音にせず、次の曲をサンプル境界でそのままつなげます。
- **クロスフェード** を 0〜12 秒で調整：現在の曲の終わりと次の曲の始まりをイコールパワーのフェードで重ねます。0 にするとクロスフェードは無効になります。

どちらの設定も起動をまたいで保存され、現在のキュー、シャッフル、リピート（1 曲リピートを含む）に従います。ローカルファイルと YouTube Music のストリームは自動で準備され、MIDI 曲は引き続き MIDI シンセプレーヤーを使用します。

## 開発（隔離されたデータとキャッシュ）

`bun run tauri dev` は専用の `hibiki-dev` サンドボックスを使用するため、開発セッションがインストール済みリリースのプレイリスト、設定、ログインデータ、WebView ストレージ、キャッシュに触れることはありません。開発ビルドは独自の単一インスタンス ID も使用します。

- Linux データ: `~/.local/share/hibiki-dev`（または `$XDG_DATA_HOME/hibiki-dev`）
- Linux キャッシュ/ログ: `~/.cache/hibiki-dev`（または `$XDG_CACHE_HOME/hibiki-dev`）
- Linux 設定: `~/.config/hibiki-dev`（または `$XDG_CONFIG_HOME/hibiki-dev`）
- Windows: アプリ/WebView データは `%LOCALAPPDATA%\hibiki-dev`、管理対象 FFmpeg のダウンロード先は `%LOCALAPPDATA%\Hibiki-dev`

これらのディレクトリには埋め込みサイドカーのキャッシュ、展開されたサイドカー、アートワークキャッシュ、WebKit/WebView2 のプロファイルデータが含まれます。開発サンドボックス全体は次のコマンドで削除できます：

```bash
./build.sh --clean-dev-cache
```

## Windows でのビルド

Windows では PowerShell を使用します：

```powershell
./scripts/build-windows.ps1
```

このスクリプトは Windows 用サイドカー（`ytpmusic.exe`）と NSIS インストーラーをビルドします。Windows の詳しい前提条件（Rust MSVC、Visual Studio Build Tools、Bun、Python/uv、WebView2）は [`deps.md`](deps.md) を参照してください。

## 注記・クレジット

- 開発者：**itzkazuri** — <https://github.com/itzkazuri>
- リポジトリ：<https://github.com/itzkazuri/hibiki-remasterd>
- YouTube Music 連携は非公式ライブラリ `ytmusicapi` と `yt-dlp` を使用しており、Google/YouTube の公式 API ではありません。利用規約とコンテンツの著作権を尊重してください。
- FFmpeg は独自のライセンスで提供されています。Windows で Hibiki がダウンロードする FFmpeg ビルドは GPLv3 です。Linux では各ディストリビューションのパッケージライセンスに従ってください。

## ライセンス

Hibiki は MIT ライセンスで公開されています。[`LICENSE`](LICENSE) を参照してください。

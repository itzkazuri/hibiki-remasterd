<div align="center">

# Hibiki

**Linux & Windows デスクトップ向けのローカル音楽プレーヤー兼 YouTube Music クライアント**

[Bahasa Indonesia](README.id.md) · [English](README.md) · **日本語**

**公開リリース: v1.0.0**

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
- 検索、フィルター、仮想化リスト/グリッド、アルバム/アーティスト間の移動を備えたライブラリ・ミュージック画面。
- ファイルマネージャーから音声ファイルを開き、起動中の Hibiki ウィンドウへ渡します。

### オーディオプレーヤー
- ネイティブ Rust オーディオエンジン（Rodio + Symphonia）。MP3、FLAC、AAC/M4A、ALAC、Vorbis、WAV、AIFF、CAF、MIDI に対応。
- 再生/一時停止、シーク、音量/ミュート、キュー、シャッフル、リピート（オフ / 全曲 / 1 曲）。
- 最後の再生位置の復元と、Linux の **MPRIS** メディアコントロール連携。
- Linux と Windows での音声ファイル関連付け。

### LRCLIB 歌詞
- 歌詞パネルを開くと自動で歌詞を取得し、再生中の曲にそのまま適用します。
- **同期歌詞**を優先し、同期歌詞がない場合はプレーンテキストを使用します。
- 代替検索は、歌詞が見つからない場合や **「別の曲の歌詞ですか？」** のプロンプトから開いた場合にのみ表示されます。
- 候補の自動検出：ユーザーが正しい結果を選ぶと、曲ごとに選択内容が保存されます。
- 同期歌詞の行をクリックすると、その位置へジャンプします。

### YouTube Music（非公式）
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

# ビルドして /usr/local にインストール（sudo はファイルコピー時のみ）
./build.sh

# sudo なしで ~/.local にビルド・インストール
./build.sh --user

# インストールせずビルドのみ
./build.sh --build-only

# 別の場所にインストール
./build.sh --prefix /opt/hibiki

# アンインストール
./build.sh --uninstall
./build.sh --user --uninstall
```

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
```

## 手動ビルド（任意）

ビルド手順を個別に実行する場合：

```bash
bun install --frozen-lockfile
uv sync --project services --extra build --locked
uv run --project services --extra build --locked python services/build_sidecar.py
bun run build
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
```

生成されるバイナリは `src-tauri/target/release/hibiki` です。YouTube Music サイドカーはそのバイナリに埋め込まれています。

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

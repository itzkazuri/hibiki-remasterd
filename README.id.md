<div align="center">

# Hibiki

**Pemutar musik lokal dan YouTube Music untuk desktop Linux & Windows**

**Bahasa Indonesia** · [English](README.md) · [日本語](README.ja.md)

**Rilis publik: v1.0.0**

![Pratinjau Hibiki mode gelap di kiri dan mode terang di kanan](assets/preview.png)

</div>

## Tentang Hibiki

Hibiki adalah pemutar musik desktop ringan berbahan **Tauri 2**, **React 19**, dan **Rust** dengan antarmuka **Material 3 Expressive**. Hibiki membaca koleksi musik lokal langsung dari folder di perangkatmu, menampilkan lirik dari LRCLIB secara otomatis, dan terhubung ke YouTube Music untuk pencarian, streaming, serta unduhan offline.

Semua data pustaka, playlist, riwayat, dan pengaturan disimpan secara lokal di perangkat (SQLite + cache JSON). Tidak ada akun atau server Hibiki yang diperlukan.

> Pratinjau di atas menggabungkan `dark.png` (kiri) dan `light.png` (kanan) menggunakan ImageMagick.

## Fitur

### Pustaka musik lokal
- Memindai satu atau beberapa folder musik dan membaca judul, artis, album, sampul, serta durasi.
- Beranda dengan ringkasan pustaka, lagu terakhir diputar, album, dan artis.
- Tampilan Pustaka dan Musik dengan pencarian, filter, daftar/grid virtual, serta navigasi album/artis.
- Membuka berkas audio dari file manager dan meneruskannya ke jendela Hibiki yang sedang berjalan.

### Pemutar audio
- Mesin audio native Rust (Rodio + Symphonia) dengan dukungan MP3, FLAC, AAC/M4A, ALAC, Vorbis, WAV, AIFF, CAF, dan MIDI.
- Play/pause, seek, volume/mute, antrean, acak (shuffle), dan ulangi (off / semua / satu lagu).
- Melanjutkan posisi terakhir lagu dan kontrol media sistem **MPRIS** di Linux.
- Integrasi asosiasi berkas audio di Linux dan Windows.

### Lirik LRCLIB
- Lirik diambil otomatis saat panel lirik dibuka dan langsung diterapkan ke lagu yang sedang diputar.
- Mengutamakan lirik **tersinkron**; jika tidak tersedia, teks biasa tetap dipakai.
- Pencarian cadangan muncul hanya saat lirik belum ditemukan atau lewat prompt **“Bukan lirik lagu ini?”**.
- Deteksi kandidat otomatis: pengguna memilih hasil yang benar, lalu pilihan disimpan per lagu.
- Klik baris lirik tersinkron untuk melompat ke bagian lagu tersebut.

### YouTube Music (tidak resmi)
- Pencarian lagu, beranda, kategori suasana hati (mood), detail album, dan playlist.
- Streaming audio melalui proxy lokal Hibiki.
- Unduhan offline dengan `yt-dlp` + FFmpeg, lengkap dengan metadata dan sampul.
- Sidecar Python dikompilasi menjadi executable dan ditanam di dalam binary aplikasi, jadi pengguna akhir tidak perlu memasang Python.

### Playlist & statistik
- Playlist lokal di SQLite: buat, ubah nama, hapus, tambah, dan hapus lagu.
- Statistik mendengarkan: total waktu, riwayat putar, dan lagu terpopuler.

### Tampilan, bahasa & integrasi
- Mode terang, gelap, dan mengikuti sistem; tema dinamis desktop (GTK/KDE/Matugen).
- Warna Material 3 kustom (seed/hex), pengaturan bentuk sudut, serta opsi gerakan/reduced motion.
- Bahasa antarmuka: **Bahasa Indonesia**, **English**, dan **日本語**.
- Title bar kustom di semua desktop environment, FFmpeg detector, dan integrasi asosiasi berkas di **Pengaturan → Sistem**.
- Di Windows, FFmpeg dapat diunduh langsung dari **Pengaturan → Peralatan**.

## Build & install di Linux (lintas distro, tanpa `.deb`/`.rpm`)

`build.sh` membangun frontend, sidecar YouTube Music, dan binary Tauri release, lalu memasang aplikasi langsung ke sistem beserta launcher desktop. Tidak perlu membuat paket `.deb`, `.rpm`, AppImage, atau sejenisnya.

### 1. Siapkan alat build

Pasang alat berikut (sekali saja):

- **Rust stable + Cargo** — <https://rustup.rs>
- **Bun** (disarankan) atau **Node.js + npm** — <https://bun.sh>
- **uv** — <https://docs.astral.sh/uv/getting-started/installation/>
  `uv` akan menyiapkan Python 3.12 dan dependensi sidecar sesuai `services/.python-version` dan `services/uv.lock`.

Contoh pemasangan cepat di Linux:

```bash
# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Bun
curl -fsSL https://bun.sh/install | bash

# uv
curl -LsSf https://astral.sh/uv/install.sh | sh
```

> Setelah memasang Rust/Bun/uv, buka terminal baru atau `source` file environment yang disarankan installer agar perintah tersedia di `PATH`.

### 2. Pasang dependensi sistem

Pilih perintah sesuai distro kamu:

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

Untuk distro lain, pasang paket development yang setara untuk GTK 3, WebKitGTK 4.1, libsoup 3, librsvg, OpenSSL, ALSA, D-Bus, `pkg-config`, dan compiler C/C++.

Opsional tetapi disarankan:

```bash
# Fedora
sudo dnf install -y ffmpeg-free desktop-file-utils xdg-utils

# Debian / Ubuntu
sudo apt install -y ffmpeg desktop-file-utils xdg-utils

# Arch
sudo pacman -S --needed ffmpeg desktop-file-utils xdg-utils
```

`ffmpeg` dibutuhkan untuk unduh/konversi lagu YouTube Music. `desktop-file-utils`/`xdg-utils` membantu memperbarui menu aplikasi dan asosiasi berkas.

### 3. Cek dependensi

```bash
./build.sh --check
```

Jika ada yang kurang, script akan menampilkan nama library yang hilang beserta perintah paket untuk distro yang terdeteksi.

### 4. Build dan install

```bash
chmod +x build.sh

# Build + install ke /usr/local (sudo hanya dipakai saat menyalin file)
./build.sh

# Build + install ke ~/.local tanpa sudo
./build.sh --user

# Build saja tanpa install
./build.sh --build-only

# Install ke lokasi lain
./build.sh --prefix /opt/hibiki

# Hapus instalasi
./build.sh --uninstall
./build.sh --user --uninstall
```

Yang dipasang:

- `<prefix>/bin/hibiki`
- `<prefix>/share/applications/hibiki.desktop`
- `<prefix>/share/icons/hicolor/{32x32,128x128,256x256,512x512}/apps/hibiki.png`

Setelah itu Hibiki muncul di menu aplikasi desktop (tanpa perlu paket `.rpm`/`.deb`) dan siap dipakai sebagai pemutar berkas audio. Kamu juga bisa mengatur asosiasi berkas default dari **Pengaturan → Sistem → Daftarkan & jadikan default**.

### 5. Dependensi runtime (untuk komputer lain)

Jika binary hasil build dipindahkan ke mesin Linux lain, mesin tersebut tetap membutuhkan library runtime GTK 3, WebKitGTK 4.1, ALSA, dan FFmpeg:

```bash
# Fedora
sudo dnf install -y gtk3 webkit2gtk4.1 alsa-lib ffmpeg-free

# Debian / Ubuntu
sudo apt install -y libgtk-3-0 libwebkit2gtk-4.1-0 libasound2 ffmpeg
# Ubuntu 24.04+: jika nama paket ALSA berubah, gunakan libasound2t64

# Arch
sudo pacman -S --needed gtk3 webkit2gtk-4.1 alsa-lib ffmpeg

# openSUSE
sudo zypper install -y gtk3 webkit2gtk4.1 alsa ffmpeg

# Void
sudo xbps-install -S gtk+3 webkit2gtk4.1 alsa-lib ffmpeg
```

## Build manual (opsional)

Jika ingin menjalankan langkah build satu per satu:

```bash
bun install --frozen-lockfile
uv sync --project services --extra build --locked
uv run --project services --extra build --locked python services/build_sidecar.py
bun run build
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
```

Hasil binary ada di `src-tauri/target/release/hibiki`. Sidecar YouTube Music sudah tertanam di dalam binary tersebut.

## Build Windows

Di Windows, gunakan PowerShell:

```powershell
./scripts/build-windows.ps1
```

Script tersebut membangun sidecar Windows (`ytpmusic.exe`) dan installer NSIS. Prasyarat lengkap Windows (Rust MSVC, Visual Studio Build Tools, Bun, Python/uv, WebView2) ada di [`deps.md`](deps.md).

## Catatan & kredit

- Pengembang: **itzkazuri** — <https://github.com/itzkazuri>
- Repositori: <https://github.com/itzkazuri/hibiki-remasterd>
- Integrasi YouTube Music memakai pustaka tidak resmi `ytmusicapi` dan `yt-dlp`; bukan API resmi Google/YouTube. Hormati ketentuan layanan dan hak cipta konten.
- FFmpeg memiliki lisensi tersendiri. Build FFmpeg yang diunduh Hibiki di Windows memakai GPLv3; di Linux ikuti lisensi paket distribusi masing-masing.

## Lisensi

Hibiki dirilis di bawah Lisensi MIT. Lihat [`LICENSE`](LICENSE).

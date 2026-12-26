<div align="center">

# Hibiki

**Pemutar musik lokal dan YouTube Music untuk desktop Linux & Windows**

**Bahasa Indonesia** · [English](README.md) · [日本語](README.ja.md)

**Rilis publik: v1.1.0.0**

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
- Tampilan Musik dengan pencarian multibahasa (toleran diakritik, tanda baca, dan romanisasi), filter, daftar/grid virtual, serta navigasi album/artis.
- Membuka berkas audio dari file manager dan meneruskannya ke jendela Hibiki yang sedang berjalan.

### Pemutar audio
- Mesin audio native Rust (Rodio + Symphonia) dengan dukungan MP3, FLAC, AAC/M4A, ALAC, Vorbis, WAV, AIFF, CAF, dan MIDI.
- Play/pause, seek, volume/mute, antrean, acak (shuffle), dan ulangi (off / semua / satu lagu).
- **Gapless playback** dan **crossfade equal-power** (0–12 detik) native, dapat diatur di **Pengaturan → Pemutaran**.
- Melanjutkan posisi terakhir lagu dan kontrol media sistem **MPRIS** di Linux.
- Integrasi asosiasi berkas audio di Linux dan Windows.

### Lirik LRCLIB
- Lirik diambil otomatis saat panel lirik dibuka dan langsung diterapkan ke lagu yang sedang diputar.
- Mengutamakan lirik **tersinkron**; jika tidak tersedia, teks biasa tetap dipakai.
- Pencarian cadangan muncul hanya saat lirik belum ditemukan atau lewat prompt **“Bukan lirik lagu ini?”**.
- Deteksi kandidat otomatis: pengguna memilih hasil yang benar, lalu pilihan disimpan per lagu.
- Klik baris lirik tersinkron untuk melompat ke bagian lagu tersebut.
- Sorotan karaoke kata per kata mengikuti timestamp kata LRC enhanced bila tersedia dan menginterpolasi waktu secara halus untuk lirik tersinkron per baris.

### YouTube Music (tidak resmi)
- Beranda otomatis mengikuti wilayah berbasis IP: tangga lagu trending setempat, rekomendasi YouTube Music, rilis baru, lagu trending, video musik baru, serta kategori suasana hati dan genre.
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
- Bersihkan cache gambar dan webview dari WebKit (Linux) serta Microsoft Edge WebView2 (Windows) di **Pengaturan → Data pengguna**, dengan pembersihan otomatis saat mulai dan secara berkala.
- **Discord Rich Presence** opsional menampilkan lagu, sampul album, dan status pemutaran di profil Discord dan dapat dinyalakan atau dimatikan di **Pengaturan → Pemutaran**.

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

# Build + install/upgrade ke /usr/local. Menjalankan ulang akan meng-upgrade
# instalasi yang ada secara atomik dan mendeteksi instalasi ~/.local lama.
# sudo hanya dipakai saat menulis ke direktori sistem.
./build.sh

# Build + install/upgrade ke ~/.local tanpa sudo
./build.sh --user

# Build + install ke lokasi lain (bisa digabung dengan --user)
./build.sh --prefix /opt/hibiki
./build.sh --user --prefix "$HOME/.local/share/hibiki"

# Build saja tanpa install
./build.sh --build-only

# Perbaiki jendela putih/kosong atau ganti instalasi rusak: build ulang bersih,
# ganti berkas aplikasi, dan hapus cache webview/artwork tanpa menghapus
# playlist, pengaturan, dan database
./build.sh --repair
./build.sh --replace            # alias untuk --repair
./build.sh --user --repair

# Hapus instalasi yang terdeteksi (atau target tertentu)
./build.sh --uninstall
./build.sh --user --uninstall
./build.sh --prefix /opt/hibiki --uninstall

# Hapus direktori data dan cache pengembangan yang terisolasi
./build.sh --clean-dev-cache
```

Menjalankan `./build.sh` lagi di atas instalasi lama akan meng-upgrade di tempat dan mengganti binary secara atomik, sehingga proses Hibiki yang sedang berjalan tidak menghalangi pembaruan. Instalasi dan uninstal juga membersihkan binary, entri desktop, dan ikon lama `hibiki-20`. Uninstall hanya menghapus berkas aplikasi yang terpasang; playlist, pengaturan, dan database tetap aman.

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

# Gentoo
sudo emerge --ask x11-libs/gtk+:3 net-libs/webkit-gtk:4.1 net-libs/libsoup:3 \
  media-libs/alsa-lib media-video/ffmpeg

# NixOS
nix-shell -p gtk3 webkitgtk_4_1 libsoup_3 alsa-lib ffmpeg

# Alpine
sudo apk add gtk+3.0 webkit2gtk-4.1 alsa-lib ffmpeg
```

Hibiki menggunakan renderer GPU/DMA-BUF webview secara default agar scroll tetap mulus di Wayland dan X11. Jendela aplikasi di Linux dirender dengan permukaan opak agar bingkai transparan tidak muncul saat render pertama. Jika driver atau compositor tidak dapat mengomposisikan buffer DMA-BUF, jalankan Hibiki dengan `WEBKIT_DISABLE_DMABUF_RENDERER=1` untuk beralih ke rendering software. Jika instalasi yang ada terbuka sebagai jendela putih polos, jalankan `./build.sh --repair` (atau `./build.sh --user --repair` untuk instalasi pengguna) agar frontend tertanam dibangun ulang dan binary diganti.

## Build manual (opsional)

Jika ingin menjalankan langkah build satu per satu:

```bash
bun install --frozen-lockfile
uv sync --project services --extra build --locked
uv run --project services --extra build --locked python services/build_sidecar.py
bun run build
cargo build --release --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml
```

Hasil binary ada di `src-tauri/target/release/hibiki`. Sidecar YouTube Music sudah tertanam di dalam binary tersebut.

## Discord Rich Presence

Discord Rich Presence aktif secara default dengan ID aplikasi publik Hibiki; client secret tidak diperlukan karena Rich Presence memakai IPC lokal Discord. Workflow GitHub juga menetapkan `HIBIKI_DISCORD_CLIENT_ID`, dan build lokal dapat menggantinya sebelum build:

```bash
HIBIKI_DISCORD_CLIENT_ID=your_application_id ./build.sh --build-only
```

Di Windows dengan PowerShell:

```powershell
$env:HIBIKI_DISCORD_CLIENT_ID = "your_application_id"
./scripts/build-windows.ps1
```

Variabel ini juga dapat diberikan ke `bun run tauri build` atau build Cargo manual. Aplikasi desktop Discord harus sedang berjalan, dan fitur ini dapat dinyalakan atau dimatikan di **Pengaturan → Pemutaran**.

Hibiki menampilkan sampul album lagu yang sedang diputar di Rich Presence setiap kali sampul tersedia. Sampul HTTPS publik dipakai langsung; sampul lokal (seperti artwork tertanam dari berkas MP3/FLAC) diunggah sementara ke layanan gambar publik anonim (`atm.rip`, `litterbox.catbox.moe`, atau `kappa.gay`) agar dapat ditampilkan Discord, lalu URL hasilnya disimpan di cache memori selama Hibiki berjalan. Hanya gambar sampul yang sudah diperkecil yang diunggah. Jika tidak ada sampul yang dapat dipakai atau semua unggahan gagal, sampul tidak disertakan sehingga Discord kembali menampilkan gambar aplikasi.

## Gapless playback & crossfade

Mesin audio desktop native Hibiki memuat lagu berikutnya di latar belakang tanpa menunggu lagu saat ini selesai. Di **Pengaturan → Pemutaran** kamu dapat mengatur:

- **Gapless playback** (aktif secara default) agar lagu berikutnya langsung bersambung tepat di batas sampel tanpa hening.
- Geser **Crossfade** dari 0 hingga 12 detik untuk menumpuk akhir lagu saat ini dengan awal lagu berikutnya memakai fade equal-power. Nilai 0 mematikan crossfade.

Kedua opsi tersimpan antar sesi dan mengikuti antrean aktif, mode acak, serta mode ulangi (termasuk ulangi satu lagu). Berkas lokal dan stream YouTube Music disiapkan otomatis; lagu MIDI tetap memakai pemutar sintesis MIDI.

## Pengembangan (data & cache terisolasi)

Menjalankan `bun run tauri dev` memakai sandbox khusus `hibiki-dev`, sehingga sesi pengembangan tidak pernah menyentuh playlist, pengaturan, data login, penyimpanan webview, atau cache instalasi release. Build pengembangan juga memakai ID single-instance sendiri.

- Data Linux: `~/.local/share/hibiki-dev` (atau `$XDG_DATA_HOME/hibiki-dev`)
- Cache/log Linux: `~/.cache/hibiki-dev` (atau `$XDG_CACHE_HOME/hibiki-dev`)
- Konfigurasi Linux: `~/.config/hibiki-dev` (atau `$XDG_CONFIG_HOME/hibiki-dev`)
- Windows: `%LOCALAPPDATA%\hibiki-dev` untuk data aplikasi/webview dan `%LOCALAPPDATA%\Hibiki-dev` untuk unduhan FFmpeg terkelola

Direktori ini mencakup cache sidecar tertanam, berkas sidecar yang diekstrak, cache sampul, dan data profil WebKit/WebView2. Hapus seluruh sandbox pengembangan dengan:

```bash
./build.sh --clean-dev-cache
```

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

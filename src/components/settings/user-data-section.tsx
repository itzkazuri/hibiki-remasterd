import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { SettingsCard } from "@/components/settings/settings-card";
import { useLibraryStore } from "@/lib/library-store";
import { usePlaylistStore } from "@/lib/playlist-store";
import { getLyricsCachePath, getStoragePath } from "@/lib/user-settings";
import { formatTotalDuration } from "@/lib/media";

export function UserDataSection() {
  const navigate = useNavigate();
  const desktop = isTauri();

  const folders = useLibraryStore((state) => state.folders);
  const tracks = useLibraryStore((state) => state.tracks);
  const loading = useLibraryStore((state) => state.loading);
  const libraryError = useLibraryStore((state) => state.error);
  const scan = useLibraryStore((state) => state.scan);
  const pickFolder = useLibraryStore((state) => state.pickFolder);
  const removeFolder = useLibraryStore((state) => state.removeFolder);

  const playlists = usePlaylistStore((state) => state.playlists);
  const clearAllPlaylists = usePlaylistStore((state) => state.clearAll);

  const [storagePath, setStoragePath] = useState<string | null>(null);
  const [lyricsCachePath, setLyricsCachePath] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void getStoragePath()
      .then((path) => {
        if (active) setStoragePath(path);
      })
      .catch(() => {
        // Path display is informational only.
      });
    void getLyricsCachePath()
      .then((path) => {
        if (active) setLyricsCachePath(path);
      })
      .catch(() => {
        // Path display is informational only.
      });
    return () => {
      active = false;
    };
  }, [desktop]);

  const albumCount = new Set(tracks.map((track) => track.album)).size;
  const artistCount = new Set(tracks.map((track) => track.artist)).size;
  const totalDuration = tracks.reduce((total, track) => total + track.duration, 0);

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        title="Folder musik"
        description="Sumber lagu yang dipindai Hibiki — bisa lebih dari satu folder"
        icon="folder_open"
      >
        <div className="flex flex-col gap-3">
          <p className="text-body-medium text-on-surface-variant">
            {folders.length > 0
              ? `${folders.length} folder terdaftar • ${tracks.length} lagu • ${albumCount} album • ${artistCount} artis${totalDuration > 0 ? ` • ${formatTotalDuration(totalDuration)}` : ""}`
              : "Belum ada folder musik yang dipilih."}
          </p>

          {folders.length > 0 && (
            <ul className="flex flex-col gap-2">
              {folders.map((item, index) => (
                <li
                  key={item}
                  className="flex items-center gap-2.5 rounded-2xl bg-surface-container-highest px-3 py-2.5"
                >
                  <Icon name="folder_open" className="shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-title-small" title={item}>
                      {item}
                    </p>
                    <p className="text-label-small text-on-surface-variant">
                      Folder musik {index + 1}
                    </p>
                  </div>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={loading}
                    aria-label={`Hapus folder ${item} dari pustaka`}
                    title="Hapus folder dari pustaka"
                    onClick={() => void removeFolder(item)}
                  >
                    <Icon name="close" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {libraryError && (
            <div
              role="alert"
              className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
            >
              {libraryError}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="tonal"
              disabled={loading || folders.length === 0}
              onClick={() => void scan()}
            >
              <Icon name={loading ? "sync" : "refresh"} />
              Pindai ulang
            </Button>
            <Button disabled={loading} onClick={() => void pickFolder()}>
              <Icon name="add" />
              Tambah folder
            </Button>
          </div>

          {folders.length > 0 && (
            <p className="text-label-medium text-on-surface-variant">
              Menghapus folder hanya mengeluarkan lagunya dari pustaka. File di perangkatmu
              tidak ikut terhapus.
            </p>
          )}

          {!desktop && (
            <p className="text-body-small text-on-surface-variant">
              Pemindaian folder tersedia saat Hibiki dijalankan sebagai aplikasi desktop
              (<span className="font-mono">bun tauri dev</span>).
            </p>
          )}
        </div>
      </SettingsCard>

      <SettingsCard
        title="Playlist"
        description="Daftar putar yang tersimpan di perangkat"
        icon="queue_music"
      >
        <div className="flex flex-col gap-3">
          <p className="text-body-medium text-on-surface-variant">
            {playlists.length === 0
              ? "Belum ada playlist tersimpan. Buat playlist di halaman Music lalu tambahkan lagu dari kartu lagu."
              : `${playlists.length} playlist tersimpan: ${playlists.map((playlist) => playlist.name).join(", ")}`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="tonal" onClick={() => void navigate({ to: "/music" })}>
              <Icon name="queue_music" />
              Kelola playlist
            </Button>
            {playlists.length > 0 && (
              <Button
                variant="outlined"
                className="text-error"
                onClick={() => setConfirmOpen(true)}
              >
                <Icon name="delete" />
                Hapus semua playlist
              </Button>
            )}
          </div>
        </div>

        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Hapus semua playlist?"
          description="Semua playlist beserta daftar lagu di dalamnya akan dihapus permanen. File musik dan folder musik tidak ikut terhapus."
          confirmLabel="Hapus semua"
          onConfirm={async () => {
            const success = await clearAllPlaylists();
            return success
              ? null
              : (usePlaylistStore.getState().error ?? "Gagal menghapus playlist.");
          }}
        />
      </SettingsCard>

      <SettingsCard
        title="Penyimpanan data"
        description="Data pengguna disimpan lokal di perangkat ini"
        icon="database"
      >
        <p className="text-body-medium text-on-surface-variant">
          Folder musik, preferensi pemutar, playlist, dan statistik mendengarkan disimpan dalam
          basis data SQLite lokal. Lirik yang pernah diambil disimpan di satu file cache JSON
          di folder data pengguna, jadi Hibiki tidak perlu menghubungi LRCLIB berulang kali.
        </p>
        <div className="mt-3 flex flex-col gap-3 rounded-2xl bg-surface-container-highest px-4 py-3">
          <div>
            <p className="text-label-medium text-on-surface-variant">Lokasi basis data</p>
            <p className="mt-0.5 font-mono text-body-medium break-all text-on-surface">
              {storagePath ?? (desktop ? "Memuat lokasi…" : "Tersedia di aplikasi desktop")}
            </p>
          </div>
          <div>
            <p className="text-label-medium text-on-surface-variant">File cache lirik</p>
            <p className="mt-0.5 font-mono text-body-medium break-all text-on-surface">
              {lyricsCachePath ??
                (desktop ? "Memuat lokasi…" : "Tersedia di aplikasi desktop")}
            </p>
          </div>
        </div>
      </SettingsCard>
    </div>
  );
}

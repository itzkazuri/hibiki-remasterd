import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/m3e/button";
import { FilterChip } from "@/components/m3e/chip";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/m3e/empty";
import { TrackCard } from "@/components/home/track-card";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PlaylistNameDialog } from "@/components/playlist/playlist-name-dialog";
import { useLibraryStore } from "@/lib/library-store";
import { usePlayerStore } from "@/lib/player-store";
import { usePlaylistStore, type Playlist } from "@/lib/playlist-store";
import { formatTotalDuration, type Track } from "@/lib/media";
import {
  OTHER_LETTER,
  availableLetters,
  filterTracks,
  trackLetter,
  type TrackSortOrder,
} from "@/lib/track-filter";

type NameDialogState =
  | { mode: "create" }
  | { mode: "rename"; playlistId: string }
  | null;

export function MusicPage() {
  const folders = useLibraryStore((state) => state.folders);
  const tracks = useLibraryStore((state) => state.tracks);
  const loading = useLibraryStore((state) => state.loading);
  const error = useLibraryStore((state) => state.error);
  const scan = useLibraryStore((state) => state.scan);
  const pickFolder = useLibraryStore((state) => state.pickFolder);

  const playlists = usePlaylistStore((state) => state.playlists);
  const playlistError = usePlaylistStore((state) => state.error);
  const initPlaylists = usePlaylistStore((state) => state.init);
  const createPlaylist = usePlaylistStore((state) => state.create);
  const renamePlaylist = usePlaylistStore((state) => state.rename);
  const removePlaylist = usePlaylistStore((state) => state.remove);

  const playTrack = usePlayerStore((state) => state.playTrack);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [nameDialog, setNameDialog] = useState<NameDialogState>(null);
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);
  const [query, setQuery] = useState("");
  const [letter, setLetter] = useState<string | null>(null);
  const [order, setOrder] = useState<TrackSortOrder>("az");

  useEffect(() => {
    void initPlaylists();
  }, [initPlaylists]);

  const trackByPath = useMemo(() => new Map(tracks.map((track) => [track.path, track])), [tracks]);

  const selectedPlaylist = selectedId
    ? (playlists.find((playlist) => playlist.id === selectedId) ?? null)
    : null;

  const playlistTracks = useMemo<Track[]>(() => {
    if (!selectedPlaylist) return [];
    return selectedPlaylist.tracks
      .map((path) => trackByPath.get(path))
      .filter((track): track is Track => Boolean(track));
  }, [selectedPlaylist, trackByPath]);

  const displayTracks = selectedPlaylist ? playlistTracks : tracks;
  const letterCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const track of displayTracks) {
      const key = trackLetter(track);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [displayTracks]);
  const chipLetters = useMemo(() => {
    const letters = new Set(availableLetters(displayTracks));
    if (letter) letters.add(letter);
    return [...letters].sort((a, b) =>
      a === OTHER_LETTER ? 1 : b === OTHER_LETTER ? -1 : a.localeCompare(b),
    );
  }, [displayTracks, letter]);
  const filteredTracks = useMemo(
    () => filterTracks(displayTracks, { query, letter, order }),
    [displayTracks, query, letter, order],
  );
  const filtersActive = query.trim().length > 0 || letter !== null;
  const clearFilters = () => {
    setQuery("");
    setLetter(null);
  };
  const selectPlaylist = (id: string | null) => {
    setSelectedId(id);
    clearFilters();
  };
  const missingCount = selectedPlaylist
    ? selectedPlaylist.tracks.length - playlistTracks.length
    : 0;
  const totalDuration = tracks.reduce((total, track) => total + track.duration, 0);

  const renameTarget =
    nameDialog?.mode === "rename"
      ? playlists.find((playlist) => playlist.id === nameDialog.playlistId)
      : undefined;

  const alertMessage = error ?? playlistError;

  return (
    <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-label-large text-primary">Koleksi musik</p>
          <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
            Music
          </h1>
          <p
            className="mt-1 max-w-2xl truncate text-body-medium text-on-surface-variant"
            title={folders.join("\n")}
          >
            {folders.length > 0
              ? `${tracks.length} lagu • ${formatTotalDuration(totalDuration)} • ${folders.length} folder`
              : "Belum ada folder musik yang dipilih"}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {folders.length > 0 && (
            <Button
              variant="tonal"
              disabled={loading}
              onClick={() => void scan()}
            >
              <Icon name={loading ? "sync" : "refresh"} />
              Pindai ulang
            </Button>
          )}
          <Button disabled={loading} onClick={() => void pickFolder()}>
            <Icon name={folders.length > 0 ? "add" : "folder_open"} />
            {folders.length > 0 ? "Tambah folder" : "Pilih folder musik"}
          </Button>
        </div>
      </header>

      {alertMessage && (
        <div
          role="alert"
          className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
        >
          {alertMessage}
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center gap-4 rounded-4xl bg-surface-container-low px-6 py-20 text-center">
          <LoadingIndicator size={56} />
          <p className="text-title-medium">Memindai folder musik…</p>
          {folders.length > 0 && (
            <p
              className="max-w-lg truncate text-body-medium text-on-surface-variant"
              title={folders.join("\n")}
            >
              {folders.join(" • ")}
            </p>
          )}
        </div>
      ) : tracks.length === 0 ? (
        <Empty className="rounded-4xl bg-surface-container-low py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon" className="size-14 rounded-2xl">
              <Icon name="library_music" size={28} />
            </EmptyMedia>
            <EmptyTitle>Belum ada musik</EmptyTitle>
            <EmptyDescription>
              Pilih folder berisi lagu-lagu di perangkatmu. Hibiki akan membaca judul,
              artis, album, dan durasi secara otomatis.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="md" onClick={() => void pickFolder()}>
              <Icon name="folder_open" />
              Pilih folder musik
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <section className="flex flex-col gap-3 rounded-3xl bg-surface-container-low p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
                  <Icon name="queue_music" size={20} />
                </span>
                <h2 className="text-title-medium">Playlist</h2>
                <span className="rounded-full bg-surface-container-highest px-2 py-0.5 text-label-medium text-on-surface-variant">
                  {playlists.length}
                </span>
              </div>
              <Button
                size="sm"
                variant="tonal"
                onClick={() => setNameDialog({ mode: "create" })}
              >
                <Icon name="add" />
                Playlist baru
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <FilterChip
                icon="library_music"
                pressed={!selectedPlaylist}
                onPressedChange={(pressed) => {
                  if (pressed) selectPlaylist(null);
                }}
              >
                Semua lagu
              </FilterChip>
              {playlists.map((playlist) => (
                <FilterChip
                  key={playlist.id}
                  icon="queue_music"
                  pressed={selectedPlaylist?.id === playlist.id}
                  onPressedChange={(pressed) => {
                    if (pressed) selectPlaylist(playlist.id);
                  }}
                >
                  <span className="max-w-48 truncate">{playlist.name}</span>
                  <span className="text-label-medium opacity-70">{playlist.tracks.length}</span>
                </FilterChip>
              ))}
            </div>

            {playlists.length === 0 && (
              <p className="text-body-medium text-on-surface-variant">
                Belum ada playlist. Buat playlist, lalu tambahkan lagu lewat tombol opsi (⋮)
                pada kartu lagu.
              </p>
            )}
          </section>

          <section
            aria-label="Saring dan urutkan lagu"
            className="flex flex-col gap-3 rounded-3xl bg-surface-container-low p-4"
          >
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex h-12 min-w-56 flex-1 items-center gap-3 rounded-full bg-surface-container-high px-4 text-on-surface-variant transition-shadow focus-within:shadow-elevation-1 focus-within:ring-2 focus-within:ring-primary">
                <Icon name="search" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Cari judul, artis, atau album"
                  aria-label="Cari lagu"
                  className="min-w-0 flex-1 bg-transparent text-body-large text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian"
                    onClick={() => setQuery("")}
                    className="state-layer relative inline-grid size-8 shrink-0 cursor-pointer place-items-center rounded-full focus-ring"
                  >
                    <Icon name="close" size={20} />
                  </button>
                )}
              </label>
              <Button
                variant="outlined"
                size="sm"
                aria-label={order === "az" ? "Urutkan Z–A" : "Urutkan A–Z"}
                title={
                  order === "az"
                    ? "Urutan judul A–Z (klik untuk Z–A)"
                    : "Urutan judul Z–A (klik untuk A–Z)"
                }
                onClick={() => setOrder((current) => (current === "az" ? "za" : "az"))}
              >
                <Icon name="sort_by_alpha" />
                {order === "az" ? "A–Z" : "Z–A"}
              </Button>
            </div>

            <div
              role="group"
              aria-label="Filter huruf awal judul"
              className="flex flex-wrap items-center gap-1.5"
            >
              <FilterChip
                pressed={letter === null}
                onPressedChange={(pressed) => {
                  if (pressed) setLetter(null);
                }}
              >
                Semua
              </FilterChip>
              {chipLetters.map((item) => {
                const count = letterCounts.get(item) ?? 0;
                const label = item === OTHER_LETTER ? "angka atau simbol" : item;
                return (
                  <FilterChip
                    key={item}
                    pressed={letter === item}
                    disabled={count === 0 && letter !== item}
                    title={
                      count > 0
                        ? `${count} lagu berawalan ${label}`
                        : `Tidak ada lagu berawalan ${label}`
                    }
                    onPressedChange={(pressed) => setLetter(pressed ? item : null)}
                    className="min-w-10 justify-center px-2"
                  >
                    {item}
                  </FilterChip>
                );
              })}
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-title-large">
                {selectedPlaylist ? selectedPlaylist.name : "Semua lagu"}
              </h2>
              <p className="text-body-medium text-on-surface-variant">
                {filtersActive
                  ? `${filteredTracks.length} dari ${displayTracks.length} lagu ditampilkan`
                  : selectedPlaylist
                    ? `${playlistTracks.length} lagu di playlist`
                    : `${tracks.length} lagu siap diputar`}
                {missingCount > 0 && ` • ${missingCount} lagu tidak ditemukan di folder saat ini`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedPlaylist && (
                <>
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() =>
                      setNameDialog({ mode: "rename", playlistId: selectedPlaylist.id })
                    }
                  >
                    <Icon name="edit" />
                    Ganti nama
                  </Button>
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => setDeleteTarget(selectedPlaylist)}
                  >
                    <Icon name="delete" />
                    Hapus
                  </Button>
                </>
              )}
              <Button
                size="sm"
                disabled={filteredTracks.length === 0}
                onClick={() => {
                  if (filteredTracks[0]) playTrack(filteredTracks[0], filteredTracks);
                }}
              >
                <Icon name="play_arrow" fill />
                Putar {selectedPlaylist ? "playlist" : "semua"}
              </Button>
            </div>
          </div>

          {selectedPlaylist && playlistTracks.length === 0 ? (
            <Empty className="rounded-4xl bg-surface-container-low py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="size-14 rounded-2xl">
                  <Icon name="queue_music" size={28} />
                </EmptyMedia>
                <EmptyTitle>Playlist ini masih kosong</EmptyTitle>
                <EmptyDescription>
                  Tambahkan lagu dari daftar semua lagu lewat tombol opsi (⋮) di kartu lagu.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="tonal" onClick={() => setSelectedId(null)}>
                  <Icon name="library_music" />
                  Tampilkan semua lagu
                </Button>
              </EmptyContent>
            </Empty>
          ) : filteredTracks.length === 0 ? (
            <Empty className="rounded-4xl bg-surface-container-low py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="size-14 rounded-2xl">
                  <Icon name="search_off" size={28} />
                </EmptyMedia>
                <EmptyTitle>Tidak ada lagu yang cocok</EmptyTitle>
                <EmptyDescription>
                  Coba kata kunci lain atau pilih huruf awal yang berbeda.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="tonal" onClick={clearFilters}>
                  <Icon name="filter_alt_off" />
                  Hapus filter
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
              {filteredTracks.map((track) => (
                <TrackCard
                  key={track.id}
                  track={track}
                  queue={filteredTracks}
                  inPlaylistId={selectedPlaylist?.id}
                />
              ))}
            </div>
          )}
        </>
      )}

      <PlaylistNameDialog
        open={nameDialog !== null}
        mode={nameDialog?.mode ?? "create"}
        initialName={renameTarget?.name ?? ""}
        onOpenChange={(open) => {
          if (!open) setNameDialog(null);
        }}
        onSubmit={async (name) => {
          if (!nameDialog) return null;
          if (nameDialog.mode === "create") {
            const created = await createPlaylist(name);
            if (!created) {
              return usePlaylistStore.getState().error ?? "Gagal membuat playlist.";
            }
            selectPlaylist(created.id);
            return null;
          }
          const updated = await renamePlaylist(nameDialog.playlistId, name);
          return updated
            ? null
            : (usePlaylistStore.getState().error ?? "Gagal mengganti nama playlist.");
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`Hapus playlist “${deleteTarget?.name ?? ""}”?`}
        description="Playlist akan dihapus permanen. File musik di perangkatmu tidak ikut terhapus."
        confirmLabel="Hapus playlist"
        onConfirm={async () => {
          if (!deleteTarget) return null;
          const targetId = deleteTarget.id;
          const removed = await removePlaylist(targetId);
          if (!removed) {
            return usePlaylistStore.getState().error ?? "Gagal menghapus playlist.";
          }
          if (selectedId === targetId) setSelectedId(null);
          return null;
        }}
      />
    </div>
  );
}

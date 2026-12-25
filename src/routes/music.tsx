import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearch } from "@tanstack/react-router";
import { Button } from "@/components/m3e/button";
import { FilterChip } from "@/components/m3e/chip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/m3e/dropdown-menu";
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
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { CollectionCard } from "@/components/music/collection-card";
import { VirtualTrackGrid } from "@/components/music/virtual-track-grid";
import { VirtualTrackList } from "@/components/music/virtual-track-list";
import { PlaylistNameDialog } from "@/components/playlist/playlist-name-dialog";
import { useLibraryStore } from "@/lib/library-store";
import { usePlayerStore } from "@/lib/player-store";
import { usePlaylistStore, type Playlist } from "@/lib/playlist-store";
import { useLibraryLayout } from "@/lib/use-library-layout";
import { formatTotalDuration, type Track } from "@/lib/media";
import { groupAlbums, groupArtists, sortGroups } from "@/lib/music-groups";
import {
  OTHER_LETTER,
  filterTracks,
  matchesText,
  nameLetter,
  normalizeText,
  trackLetter,
  type TrackSortField,
  type TrackSortOrder,
} from "@/lib/track-filter";

type NameDialogState =
  | { mode: "create" }
  | { mode: "rename"; playlistId: string }
  | null;

type BrowseMode = "songs" | "albums" | "artists";
type CollectionSelection = { kind: "album" | "artist"; key: string } | null;

const SORT_FIELDS = [
  { value: "title", labelKey: "filters.sortByTitle" },
  { value: "artist", labelKey: "filters.sortByArtist" },
  { value: "album", labelKey: "filters.sortByAlbum" },
] as const satisfies readonly { value: TrackSortField; labelKey: string }[];

const BROWSE_MODES = [
  { value: "songs", icon: "library_music", labelKey: "browse.songs" },
  { value: "albums", icon: "album", labelKey: "browse.albums" },
  { value: "artists", icon: "person", labelKey: "browse.artists" },
] as const satisfies readonly { value: BrowseMode; icon: string; labelKey: string }[];

export function MusicPage() {
  const { t } = useTranslation(["music", "errors", "common"]);
  const search = useSearch({ from: "/music" });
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
  const deferredQuery = useDeferredValue(query);
  const [letter, setLetter] = useState<string | null>(null);
  const [order, setOrder] = useState<TrackSortOrder>("az");
  const [sortField, setSortField] = useState<TrackSortField>("title");
  const [browse, setBrowse] = useState<BrowseMode>(search.tab ?? "songs");
  const [layout, setLayout] = useLibraryLayout();
  const [selection, setSelection] = useState<CollectionSelection>(null);
  const appliedSearchRef = useRef<string | null>(null);

  useEffect(() => {
    void initPlaylists();
  }, [initPlaylists]);

  const trackByPath = useMemo(
    () => new Map(tracks.map((track) => [track.path, track])),
    [tracks],
  );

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

  const albumGroups = useMemo(() => groupAlbums(displayTracks), [displayTracks]);
  const artistGroups = useMemo(() => groupArtists(displayTracks), [displayTracks]);

  // Open the album/artist requested by a link from the Home page once its
  // tracks are available. The ref prevents re-opening after the user closes it.
  useEffect(() => {
    const key = search.album
      ? `album:${search.album}\u0000${search.artist ?? ""}`
      : search.artist
        ? `artist:${search.artist}`
        : null;
    if (!key || appliedSearchRef.current === key) return;

    if (search.album) {
      const name = normalizeText(search.album);
      const artist = search.artist ? normalizeText(search.artist) : null;
      const group = albumGroups.find(
        (item) =>
          normalizeText(item.name) === name &&
          (artist === null || normalizeText(item.artist) === artist),
      );
      if (!group) return;
      appliedSearchRef.current = key;
      setSelectedId(null);
      setQuery("");
      setLetter(null);
      setBrowse("albums");
      setSelection({ kind: "album", key: group.key });
      return;
    }

    if (search.artist) {
      const name = normalizeText(search.artist);
      const group = artistGroups.find(
        (item) => normalizeText(item.name) === name,
      );
      if (!group) return;
      appliedSearchRef.current = key;
      setSelectedId(null);
      setQuery("");
      setLetter(null);
      setBrowse("artists");
      setSelection({ kind: "artist", key: group.key });
    }
  }, [search.album, search.artist, albumGroups, artistGroups]);

  const letterSource = useMemo(() => {
    if (browse === "albums") return albumGroups.map((group) => nameLetter(group.name));
    if (browse === "artists") return artistGroups.map((group) => nameLetter(group.name));
    return displayTracks.map(trackLetter);
  }, [browse, albumGroups, artistGroups, displayTracks]);

  const letterCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const key of letterSource) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  }, [letterSource]);

  const chipLetters = useMemo(() => {
    const letters = new Set(letterCounts.keys());
    if (letter) letters.add(letter);
    return [...letters].sort((a, b) =>
      a === OTHER_LETTER ? 1 : b === OTHER_LETTER ? -1 : a.localeCompare(b),
    );
  }, [letterCounts, letter]);

  const filteredTracks = useMemo(
    () =>
      filterTracks(displayTracks, {
        query: deferredQuery,
        letter,
        order,
        sortBy: sortField,
      }),
    [displayTracks, deferredQuery, letter, order, sortField],
  );

  const albumItems = useMemo(() => {
    let items = albumGroups;
    if (deferredQuery.trim()) {
      items = items.filter((group) =>
        matchesText(`${group.name} ${group.artist}`, deferredQuery),
      );
    }
    if (letter) items = items.filter((group) => nameLetter(group.name) === letter);
    return sortGroups(items, order);
  }, [albumGroups, deferredQuery, letter, order]);

  const artistItems = useMemo(() => {
    let items = artistGroups;
    if (deferredQuery.trim()) {
      items = items.filter((group) => matchesText(group.name, deferredQuery));
    }
    if (letter) items = items.filter((group) => nameLetter(group.name) === letter);
    return sortGroups(items, order);
  }, [artistGroups, deferredQuery, letter, order]);

  const selectedGroup = useMemo(() => {
    if (!selection) return null;
    return selection.kind === "album"
      ? (albumGroups.find((group) => group.key === selection.key) ?? null)
      : (artistGroups.find((group) => group.key === selection.key) ?? null);
  }, [selection, albumGroups, artistGroups]);

  const detailTracks = useMemo(
    () =>
      selectedGroup
        ? filterTracks(selectedGroup.tracks, {
            query: deferredQuery,
            order,
            sortBy: sortField,
          })
        : [],
    [selectedGroup, deferredQuery, order, sortField],
  );

  const filtersActive = query.trim().length > 0 || letter !== null;
  const clearFilters = () => {
    setQuery("");
    setLetter(null);
  };
  const selectPlaylist = (id: string | null) => {
    setSelectedId(id);
    setSelection(null);
    setBrowse("songs");
    clearFilters();
  };
  const changeBrowse = (next: BrowseMode) => {
    setBrowse(next);
    setSelection(null);
    setLetter(null);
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
  const isAlbumSelection = selection?.kind === "album";
  const sortLabel =
    SORT_FIELDS.find((field) => field.value === sortField)?.labelKey ??
    "filters.sortByTitle";

  const playCollection = (collection: { tracks: Track[]; name: string }) => {
    const first = collection.tracks[0];
    if (first) playTrack(first, collection.tracks);
  };

  function renderTracks(tracksToShow: Track[], playlistId?: string) {
    return layout === "grid" ? (
      <VirtualTrackGrid tracks={tracksToShow} playlistId={playlistId} />
    ) : (
      <VirtualTrackList tracks={tracksToShow} playlistId={playlistId} />
    );
  }

  return (
    <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-label-large text-primary">{t("header.eyebrow")}</p>
          <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
            {t("header.title")}
          </h1>
          <p
            className="mt-1 max-w-2xl truncate text-body-medium text-on-surface-variant"
            title={folders.join("\n")}
          >
            {folders.length > 0
              ? t("header.summary", {
                  count: tracks.length,
                  tracks: tracks.length,
                  duration: formatTotalDuration(totalDuration),
                  folders: folders.length,
                })
              : t("header.noFolders")}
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
              {t("actions.rescan")}
            </Button>
          )}
          <Button disabled={loading} onClick={() => void pickFolder()}>
            <Icon name={folders.length > 0 ? "add" : "folder_open"} />
            {folders.length > 0
              ? t("actions.addFolder")
              : t("actions.chooseFolder")}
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
          <p className="text-title-medium">{t("loading.scanning")}</p>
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
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>{t("empty.description")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="md" onClick={() => void pickFolder()}>
              <Icon name="folder_open" />
              {t("actions.chooseFolder")}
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
                <h2 className="text-title-medium">{t("playlists.title")}</h2>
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
                {t("playlists.new")}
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
                {t("playlists.allSongs")}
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
                {t("playlists.emptyHint")}
              </p>
            )}
          </section>

          <section
            aria-label={t("filters.sectionAria")}
            className="flex flex-col gap-3 rounded-3xl bg-surface-container-low p-4"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label={t("browse.aria")}
                className="flex flex-wrap items-center gap-1.5"
              >
                {BROWSE_MODES.map((item) => (
                  <FilterChip
                    key={item.value}
                    icon={item.icon}
                    pressed={browse === item.value}
                    onPressedChange={(pressed) => {
                      if (pressed) changeBrowse(item.value);
                    }}
                  >
                    {t(item.labelKey)}
                  </FilterChip>
                ))}
              </div>

              <label className="flex h-12 min-w-56 flex-1 items-center gap-3 rounded-full bg-surface-container-high px-4 text-on-surface-variant transition-shadow focus-within:shadow-elevation-1 focus-within:ring-2 focus-within:ring-primary">
                <Icon name="search" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("filters.searchPlaceholder")}
                  aria-label={t("filters.searchAria")}
                  className="min-w-0 flex-1 bg-transparent text-body-large text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button
                    type="button"
                    aria-label={t("common:actions.clearSearch")}
                    onClick={() => setQuery("")}
                    className="state-layer relative inline-grid size-8 shrink-0 cursor-pointer place-items-center rounded-full focus-ring"
                  >
                    <Icon name="close" size={20} />
                  </button>
                )}
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                {(browse === "songs" || Boolean(selectedGroup)) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="outlined"
                          size="sm"
                          aria-label={t("filters.sortFieldAria")}
                          title={t("filters.sortFieldAria")}
                        />
                      }
                    >
                      <Icon name="sort_by_alpha" />
                      {t(sortLabel)}
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-40">
                      {SORT_FIELDS.map((field) => (
                        <DropdownMenuItem
                          key={field.value}
                          onClick={() => setSortField(field.value)}
                        >
                          <Icon
                            name={sortField === field.value ? "check" : "sort_by_alpha"}
                          />
                          {t(field.labelKey)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}

                <Button
                  variant="outlined"
                  size="sm"
                  aria-label={
                    order === "az" ? t("filters.sortAzAria") : t("filters.sortZaAria")
                  }
                  title={
                    order === "az"
                      ? t("filters.sortAzTitle")
                      : t("filters.sortZaTitle")
                  }
                  onClick={() => setOrder((current) => (current === "az" ? "za" : "az"))}
                >
                  <Icon name="sort_by_alpha" />
                  {order === "az" ? "A–Z" : "Z–A"}
                </Button>

                {(browse === "songs" || Boolean(selectedGroup)) && (
                  <div
                    role="group"
                    aria-label={t("filters.layoutAria")}
                    className="flex items-center gap-1"
                  >
                    <Button
                      variant={layout === "grid" ? "tonal" : "outlined"}
                      size="icon-sm"
                      aria-label={t("filters.gridView")}
                      aria-pressed={layout === "grid"}
                      title={t("filters.gridView")}
                      onClick={() => setLayout("grid")}
                    >
                      <Icon name="grid_view" />
                    </Button>
                    <Button
                      variant={layout === "list" ? "tonal" : "outlined"}
                      size="icon-sm"
                      aria-label={t("filters.listView")}
                      aria-pressed={layout === "list"}
                      title={t("filters.listView")}
                      onClick={() => setLayout("list")}
                    >
                      <Icon name="view_list" />
                    </Button>
                  </div>
                )}
              </div>
            </div>

            {!selectedGroup && (
              <div
                role="group"
                aria-label={t("filters.letterGroupAria")}
                className="flex flex-wrap items-center gap-1.5"
              >
                <FilterChip
                  pressed={letter === null}
                  onPressedChange={(pressed) => {
                    if (pressed) setLetter(null);
                  }}
                >
                  {t("filters.allLetters")}
                </FilterChip>
                {chipLetters.map((item) => {
                  const count = letterCounts.get(item) ?? 0;
                  const label = item === OTHER_LETTER ? t("filters.other") : item;
                  return (
                    <FilterChip
                      key={item}
                      pressed={letter === item}
                      disabled={count === 0 && letter !== item}
                      title={
                        count > 0
                          ? t("filters.letterWithCount", { count, letter: label })
                          : t("filters.letterEmpty", { letter: label })
                      }
                      onPressedChange={(pressed) => setLetter(pressed ? item : null)}
                      className="min-w-10 justify-center px-2"
                    >
                      {item}
                    </FilterChip>
                  );
                })}
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-title-large">
                {selectedGroup
                  ? selectedGroup.name
                  : selectedPlaylist
                    ? selectedPlaylist.name
                    : browse === "albums"
                      ? t("browse.albums")
                      : browse === "artists"
                        ? t("browse.artists")
                        : t("trackList.allSongs")}
              </h2>
              <p className="text-body-medium text-on-surface-variant">
                {selectedGroup ? (
                  isAlbumSelection && "artist" in selectedGroup ? (
                    <>
                      {selectedGroup.artist} •{" "}
                      {t("collection.albumMeta", {
                        count: selectedGroup.tracks.length,
                        duration: formatTotalDuration(selectedGroup.duration),
                      })}
                    </>
                  ) : "albumCount" in selectedGroup ? (
                    t("collection.artistMeta", {
                      count: selectedGroup.albumCount,
                      tracks: selectedGroup.tracks.length,
                    })
                  ) : null
                ) : browse === "albums" ? (
                  t("trackList.albumsCount", { count: albumItems.length })
                ) : browse === "artists" ? (
                  t("trackList.artistsCount", { count: artistItems.length })
                ) : filtersActive ? (
                  t("trackList.filteredCount", {
                    count: filteredTracks.length,
                    shown: filteredTracks.length,
                    total: displayTracks.length,
                  })
                ) : selectedPlaylist ? (
                  t("trackList.inPlaylist", { count: playlistTracks.length })
                ) : (
                  t("trackList.ready", { count: tracks.length })
                )}
                {!selectedGroup &&
                  browse === "songs" &&
                  missingCount > 0 &&
                  ` • ${t("trackList.missing", { count: missingCount })}`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedGroup && (
                <Button
                  variant="outlined"
                  size="sm"
                  onClick={() => setSelection(null)}
                >
                  <Icon name="arrow_back" />
                  {t("trackList.back")}
                </Button>
              )}
              {!selectedGroup && selectedPlaylist && (
                <>
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() =>
                      setNameDialog({ mode: "rename", playlistId: selectedPlaylist.id })
                    }
                  >
                    <Icon name="edit" />
                    {t("trackList.rename")}
                  </Button>
                  <Button
                    variant="outlined"
                    size="sm"
                    onClick={() => setDeleteTarget(selectedPlaylist)}
                  >
                    <Icon name="delete" />
                    {t("trackList.delete")}
                  </Button>
                </>
              )}
              {(selectedGroup ||
                browse === "songs") && (
                <Button
                  size="sm"
                  disabled={
                    selectedGroup
                      ? detailTracks.length === 0
                      : filteredTracks.length === 0
                  }
                  onClick={() => {
                    if (selectedGroup) {
                      playCollection({
                        tracks: detailTracks,
                        name: selectedGroup.name,
                      });
                    } else if (filteredTracks[0]) {
                      playTrack(filteredTracks[0], filteredTracks);
                    }
                  }}
                >
                  <Icon name="play_arrow" fill />
                  {selectedGroup
                    ? t("trackList.playAll")
                    : selectedPlaylist
                      ? t("trackList.playPlaylist")
                      : t("trackList.playAll")}
                </Button>
              )}
            </div>
          </div>

          {selectedGroup ? (
            detailTracks.length > 0 ? (
              renderTracks(detailTracks, selectedPlaylist?.id)
            ) : (
              <Empty className="rounded-4xl bg-surface-container-low py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon" className="size-14 rounded-2xl">
                    <Icon name="search_off" size={28} />
                  </EmptyMedia>
                  <EmptyTitle>{t("noMatches.title")}</EmptyTitle>
                  <EmptyDescription>{t("noMatches.description")}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )
          ) : browse === "albums" ? (
            albumItems.length === 0 ? (
              <Empty className="rounded-4xl bg-surface-container-low py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon" className="size-14 rounded-2xl">
                    <Icon name="search_off" size={28} />
                  </EmptyMedia>
                  <EmptyTitle>{t("noMatches.title")}</EmptyTitle>
                  <EmptyDescription>{t("noMatches.description")}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="tonal" onClick={clearFilters}>
                    <Icon name="filter_alt_off" />
                    {t("noMatches.clearFilters")}
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                {albumItems.map((group) => (
                  <CollectionCard
                    key={group.key}
                    title={group.name}
                    subtitle={`${group.artist} • ${t("collection.albumMeta", {
                      count: group.tracks.length,
                      duration: formatTotalDuration(group.duration),
                    })}`}
                    coverTrack={group.coverTrack}
                    kicker="album"
                    openLabel={t("collection.openAlbum", { name: group.name })}
                    playLabel={t("collection.playAlbum", { name: group.name })}
                    onOpen={() => {
                      clearFilters();
                      setSelection({ kind: "album", key: group.key });
                    }}
                    onPlay={() => playCollection(group)}
                  />
                ))}
              </div>
            )
          ) : browse === "artists" ? (
            artistItems.length === 0 ? (
              <Empty className="rounded-4xl bg-surface-container-low py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon" className="size-14 rounded-2xl">
                    <Icon name="search_off" size={28} />
                  </EmptyMedia>
                  <EmptyTitle>{t("noMatches.title")}</EmptyTitle>
                  <EmptyDescription>{t("noMatches.description")}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="tonal" onClick={clearFilters}>
                    <Icon name="filter_alt_off" />
                    {t("noMatches.clearFilters")}
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                {artistItems.map((group) => (
                  <CollectionCard
                    key={group.key}
                    title={group.name}
                    subtitle={t("collection.artistMeta", {
                      count: group.albumCount,
                      tracks: group.tracks.length,
                    })}
                    coverTrack={group.coverTrack}
                    kicker="artist"
                    openLabel={t("collection.openArtist", { name: group.name })}
                    playLabel={t("collection.playArtist", { name: group.name })}
                    onOpen={() => {
                      clearFilters();
                      setSelection({ kind: "artist", key: group.key });
                    }}
                    onPlay={() => playCollection(group)}
                  />
                ))}
              </div>
            )
          ) : selectedPlaylist && playlistTracks.length === 0 ? (
            <Empty className="rounded-4xl bg-surface-container-low py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="size-14 rounded-2xl">
                  <Icon name="queue_music" size={28} />
                </EmptyMedia>
                <EmptyTitle>{t("playlistEmpty.title")}</EmptyTitle>
                <EmptyDescription>{t("playlistEmpty.description")}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="tonal" onClick={() => setSelectedId(null)}>
                  <Icon name="library_music" />
                  {t("playlistEmpty.showAll")}
                </Button>
              </EmptyContent>
            </Empty>
          ) : filteredTracks.length === 0 ? (
            <Empty className="rounded-4xl bg-surface-container-low py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon" className="size-14 rounded-2xl">
                  <Icon name="search_off" size={28} />
                </EmptyMedia>
                <EmptyTitle>{t("noMatches.title")}</EmptyTitle>
                <EmptyDescription>{t("noMatches.description")}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="tonal" onClick={clearFilters}>
                  <Icon name="filter_alt_off" />
                  {t("noMatches.clearFilters")}
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            renderTracks(filteredTracks, selectedPlaylist?.id)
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
              return (
                usePlaylistStore.getState().error ??
                t("errors:playlist.createFailed")
              );
            }
            selectPlaylist(created.id);
            return null;
          }
          const updated = await renamePlaylist(nameDialog.playlistId, name);
          return updated
            ? null
            : (usePlaylistStore.getState().error ??
                t("errors:playlist.renameFailed"));
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={t("deleteDialog.title", { name: deleteTarget?.name ?? "" })}
        description={t("deleteDialog.description")}
        confirmLabel={t("deleteDialog.confirm")}
        onConfirm={async () => {
          if (!deleteTarget) return null;
          const targetId = deleteTarget.id;
          const removed = await removePlaylist(targetId);
          if (!removed) {
            return (
              usePlaylistStore.getState().error ??
              t("errors:playlist.deleteFailed")
            );
          }
          if (selectedId === targetId) setSelectedId(null);
          return null;
        }}
      />
    </div>
  );
}

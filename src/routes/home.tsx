import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "@tanstack/react-router";
import { HibikiLogo } from "@/components/brand/hibiki-logo";
import { Button } from "@/components/m3e/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/m3e/card";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import { FeaturedTrack } from "@/components/home/featured-track";
import { TrackCard } from "@/components/home/track-card";
import { CollectionCard } from "@/components/music/collection-card";
import { TrackRow } from "@/components/music/track-row";
import { formatTotalDuration, type Track } from "@/lib/media";
import { listeningStatToTrack } from "@/lib/listening-stats";
import { useLibraryStore } from "@/lib/library-store";
import { usePlayerStore } from "@/lib/player-store";
import { useStatsStore } from "@/lib/stats-store";
import { groupAlbums, groupArtists, sortGroups } from "@/lib/music-groups";
import { matchesText } from "@/lib/track-filter";
import { useLibraryLayout } from "@/lib/use-library-layout";

function SectionHeader({
  title,
  description,
  to,
  search,
  children,
}: {
  title: string;
  description: string;
  to: "/music";
  search?: {
    tab?: "songs" | "albums" | "artists";
    album?: string;
    artist?: string;
  };
  children?: ReactNode;
}) {
  const { t } = useTranslation("common");
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-title-large">{title}</h2>
        <p className="truncate text-body-medium text-on-surface-variant">{description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {children}
        <Link
          to={to}
          search={search ?? {}}
          className="state-layer relative inline-flex h-8 shrink-0 items-center gap-1 overflow-hidden rounded-full px-3 text-label-large text-primary outline-none focus-ring"
        >
          {t("actions.seeAll")}
          <Icon name="arrow_forward" size={18} />
        </Link>
      </div>
    </div>
  );
}

export function HomePage() {
  const { t } = useTranslation(["home", "music"]);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [trackLayout, setTrackLayout] = useLibraryLayout();
  const folders = useLibraryStore((state) => state.folders);
  const tracks = useLibraryStore((state) => state.tracks);
  const loading = useLibraryStore((state) => state.loading);
  const error = useLibraryStore((state) => state.error);
  const scan = useLibraryStore((state) => state.scan);
  const pickFolder = useLibraryStore((state) => state.pickFolder);
  const lastPlayed = useStatsStore((state) => state.lastPlayed);
  const playTrack = usePlayerStore((state) => state.playTrack);

  const hour = new Date().getHours();
  const greetingKey =
    hour < 11
      ? "greeting.morning"
      : hour < 15
        ? "greeting.afternoon"
        : hour < 18
          ? "greeting.evening"
          : "greeting.night";

  const lastPlayedTrack = useMemo(
    () => (lastPlayed ? listeningStatToTrack(lastPlayed, tracks) : null),
    [lastPlayed, tracks],
  );

  const q = query.trim();
  const isSearching = q.length > 0;

  const visibleTracks = useMemo(() => {
    if (!isSearching) return tracks;
    return tracks.filter((track) =>
      matchesText(`${track.title} ${track.artist} ${track.album}`, q),
    );
  }, [isSearching, q, tracks]);

  const albumGroups = useMemo(() => sortGroups(groupAlbums(tracks), "az"), [tracks]);
  const artistGroups = useMemo(() => sortGroups(groupArtists(tracks), "az"), [tracks]);

  const albumItems = useMemo(() => {
    if (!isSearching) return albumGroups.slice(0, 6);
    return albumGroups
      .filter((group) => matchesText(`${group.name} ${group.artist}`, q))
      .slice(0, 6);
  }, [albumGroups, isSearching, q]);

  const artistItems = useMemo(() => {
    if (!isSearching) return artistGroups.slice(0, 6);
    return artistGroups
      .filter((group) => matchesText(group.name, q))
      .slice(0, 6);
  }, [artistGroups, isSearching, q]);

  const featuredTrack = lastPlayedTrack ?? visibleTracks[0];
  const featuredQueue =
    lastPlayedTrack && !visibleTracks.some((track) => track.id === lastPlayedTrack.id)
      ? [lastPlayedTrack, ...visibleTracks]
      : visibleTracks;

  const totalDuration = tracks.reduce((total, track) => total + track.duration, 0);
  const stats = [
    { label: t("summary.songs"), value: tracks.length, icon: "library_music" },
    { label: t("summary.albums"), value: albumGroups.length, icon: "album" },
    { label: t("summary.artists"), value: artistGroups.length, icon: "person" },
  ] as const;

  const playCollection = (group: { tracks: Track[] }) => {
    const first = group.tracks[0];
    if (first) playTrack(first, group.tracks);
  };

  const openAlbum = (group: { name: string; artist: string }) => {
    void navigate({
      to: "/music",
      search: { tab: "albums", album: group.name, artist: group.artist },
    });
  };

  const openArtist = (group: { name: string }) => {
    void navigate({
      to: "/music",
      search: { tab: "artists", artist: group.name },
    });
  };

  const noSearchMatch =
    isSearching &&
    visibleTracks.length === 0 &&
    albumItems.length === 0 &&
    artistItems.length === 0;

  return (
    <div className="flex w-full flex-col gap-6 px-6 py-6 lg:gap-8 lg:px-10 lg:py-8">
      <header className="flex flex-col gap-5 rounded-[var(--md-sys-shape-corner-extra-large)] bg-surface-container-low p-5 sm:p-6 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-secondary-container/70 px-3 py-1.5 text-label-large text-on-secondary-container">
            <HibikiLogo className="size-5" />
            <span>Hibiki</span>
          </div>
          <p className="text-title-medium text-primary">{t(greetingKey)}</p>
          <h1 className="mt-1 text-headline-large-emphasized sm:text-display-small">
            {t("header.title")}
          </h1>
        </div>

        {tracks.length > 0 && (
          <label className="flex h-14 w-full items-center gap-3 rounded-full border border-outline-variant/50 bg-surface-container-high px-5 text-on-surface-variant transition-shadow focus-within:border-primary focus-within:shadow-elevation-1 focus-within:ring-2 focus-within:ring-primary xl:w-[420px]">
            <Icon name="search" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("search.placeholder")}
              aria-label={t("search.aria")}
              className="min-w-0 flex-1 bg-transparent text-body-large text-on-surface outline-none placeholder:text-on-surface-variant"
            />
          </label>
        )}
      </header>

      {loading && tracks.length === 0 ? (
        <div style={{ borderRadius: "var(--md-sys-shape-corner-extra-extra-large)" }} className="flex flex-col items-center gap-4 bg-surface-container-low px-6 py-20 text-center">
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
        <section style={{ borderRadius: "var(--md-sys-shape-corner-extra-extra-large)" }} className="flex flex-col items-center gap-4 bg-surface-container-low px-6 py-16 text-center">
          <div className="flex size-16 items-center justify-center rounded-3xl bg-primary-container text-on-primary-container">
            <Icon name="library_music" size={32} fill />
          </div>
          <div className="max-w-md">
            <h2 className="text-headline-small">{t("empty.title")}</h2>
            <p className="mt-2 text-body-large text-on-surface-variant">
              {t("empty.description")}
            </p>
          </div>
          {error && (
            <div className="max-w-lg rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container">
              {error}
            </div>
          )}
          <Button size="md" onClick={() => void pickFolder()} disabled={loading}>
            <Icon name="folder_open" />
            {t("empty.chooseFolder")}
          </Button>
        </section>
      ) : (
        <>
          {error && (
            <div className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container">
              {error}
            </div>
          )}

          {!isSearching && (
            <section className="grid gap-5 xl:grid-cols-[minmax(0,1.8fr)_minmax(19rem,0.9fr)]">
              <FeaturedTrack
                track={featuredTrack}
                queue={featuredQueue}
                label={
                  lastPlayedTrack ? t("featured.lastPlayed") : t("featured.continueListening")
                }
              />

              <div className="flex flex-col gap-4">
                <Card variant="elevated" style={{ borderRadius: "var(--md-sys-shape-corner-large)" }} className="flex-1 bg-surface-container-low p-1 shadow-elevation-1">
                  <CardHeader>
                    <CardTitle>{t("summary.title")}</CardTitle>
                    <CardDescription>{t("summary.description")}</CardDescription>
                  </CardHeader>
                  <CardContent className="grid grid-cols-3 gap-2.5">
                    {stats.map((stat) => (
                      <div
                        key={stat.label}
                        style={{ borderRadius: "var(--md-sys-shape-corner-medium)" }}
                        className="flex min-w-0 flex-col items-center gap-1.5 bg-surface-container-highest px-2 py-4 text-center transition-colors hover:bg-secondary-container/60"
                      >
                        <Icon name={stat.icon} className="text-primary" fill />
                        <span className="text-title-large">{stat.value}</span>
                        <span className="text-label-medium text-on-surface-variant">
                          {stat.label}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card variant="outlined" style={{ borderRadius: "var(--md-sys-shape-corner-large)" }} className="border-outline-variant/60 bg-surface-container-low p-1">
                  <CardContent className="flex flex-col gap-3 px-1">
                    <div className="flex items-start gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tertiary-container text-on-tertiary-container">
                        <Icon name="folder_open" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-title-medium">{t("folders.title")}</p>
                        <p className="text-body-medium text-on-surface-variant">
                          {folders.length > 0
                            ? t("folders.activeCount", { count: folders.length })
                            : t("folders.none")}
                        </p>
                        <p className="mt-0.5 text-label-medium text-on-surface-variant">
                          {t("folders.stats", {
                            count: tracks.length,
                            duration: formatTotalDuration(totalDuration),
                          })}
                        </p>
                      </div>
                    </div>

                    {folders.length > 0 && (
                      <ul className="flex max-h-36 flex-col gap-1.5 overflow-y-auto pr-0.5">
                        {folders.map((item) => (
                          <li
                            key={item}
                            style={{ borderRadius: "var(--md-sys-shape-corner-small)" }}
                            className="flex items-center gap-2 bg-surface-container-highest px-3 py-2"
                            title={item}
                          >
                            <Icon name="folder_open" size={18} className="shrink-0 text-primary" />
                            <span className="min-w-0 flex-1 truncate text-body-small">
                              {item}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={loading || folders.length === 0}
                        onClick={() => void scan()}
                      >
                        <Icon name={loading ? "sync" : "refresh"} />
                        {t("folders.rescan")}
                      </Button>
                      <Button
                        variant="outlined"
                        size="sm"
                        disabled={loading}
                        onClick={() => void pickFolder()}
                      >
                        <Icon name="add" />
                        {t("folders.add")}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </section>
          )}

          {noSearchMatch ? (
            <div style={{ borderRadius: "var(--md-sys-shape-corner-extra-extra-large)" }} className="flex flex-col items-center gap-2 bg-surface-container-low px-6 py-16 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
                <Icon name="search_off" size={28} />
              </div>
              <h2 className="mt-2 text-title-large">{t("noResults.title")}</h2>
              <p className="max-w-sm text-body-medium text-on-surface-variant">
                {t("noResults.description", { query })}
              </p>
            </div>
          ) : (
            <>
              {albumItems.length > 0 && (
                <section className="flex flex-col gap-3">
                  <SectionHeader
                    title={t("sections.albums")}
                    description={t("sections.albumsDescription", {
                      count: isSearching ? albumItems.length : albumGroups.length,
                    })}
                    to="/music"
                    search={{ tab: "albums" }}
                  />
                  <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                    {albumItems.map((group) => (
                      <CollectionCard
                        key={group.key}
                        title={group.name}
                        subtitle={`${group.artist} • ${t("music:collection.albumMeta", {
                          count: group.tracks.length,
                          duration: formatTotalDuration(group.duration),
                        })}`}
                        coverTrack={group.coverTrack}
                        kicker="album"
                        openLabel={t("music:collection.openAlbum", { name: group.name })}
                        playLabel={t("music:collection.playAlbum", { name: group.name })}
                        onOpen={() => openAlbum(group)}
                        onPlay={() => playCollection(group)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {artistItems.length > 0 && (
                <section className="flex flex-col gap-3">
                  <SectionHeader
                    title={t("sections.artists")}
                    description={t("sections.artistsDescription", {
                      count: isSearching ? artistItems.length : artistGroups.length,
                    })}
                    to="/music"
                    search={{ tab: "artists" }}
                  />
                  <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                    {artistItems.map((group) => (
                      <CollectionCard
                        key={group.key}
                        title={group.name}
                        subtitle={t("music:collection.artistMeta", {
                          count: group.albumCount,
                          tracks: group.tracks.length,
                        })}
                        coverTrack={group.coverTrack}
                        kicker="artist"
                        openLabel={t("music:collection.openArtist", { name: group.name })}
                        playLabel={t("music:collection.playArtist", { name: group.name })}
                        onOpen={() => openArtist(group)}
                        onPlay={() => playCollection(group)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {visibleTracks.length > 0 && (
                <section className="flex flex-col gap-3">
                  <SectionHeader
                    title={isSearching ? t("sections.searchResults") : t("sections.newestTracks")}
                    description={
                      isSearching
                        ? t("sections.foundCount", { count: visibleTracks.length })
                        : t("sections.fromFolders", { count: tracks.length })
                    }
                    to="/music"
                    search={{ tab: "songs" }}
                  >
                    <div
                      role="group"
                      aria-label={t("music:filters.layoutAria")}
                      className="flex items-center gap-1"
                    >
                      <Button
                        variant={trackLayout === "grid" ? "tonal" : "outlined"}
                        size="icon-sm"
                        aria-label={t("music:filters.gridView")}
                        aria-pressed={trackLayout === "grid"}
                        title={t("music:filters.gridView")}
                        onClick={() => setTrackLayout("grid")}
                      >
                        <Icon name="grid_view" />
                      </Button>
                      <Button
                        variant={trackLayout === "list" ? "tonal" : "outlined"}
                        size="icon-sm"
                        aria-label={t("music:filters.listView")}
                        aria-pressed={trackLayout === "list"}
                        title={t("music:filters.listView")}
                        onClick={() => setTrackLayout("list")}
                      >
                        <Icon name="view_list" />
                      </Button>
                    </div>
                  </SectionHeader>
                  {trackLayout === "grid" ? (
                    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                      {visibleTracks.slice(0, 12).map((track) => (
                        <TrackCard key={track.id} track={track} queue={visibleTracks} />
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {visibleTracks.slice(0, 12).map((track, index) => (
                        <TrackRow
                          key={track.id}
                          track={track}
                          index={index}
                          queue={visibleTracks}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

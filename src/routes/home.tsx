import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/m3e/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/m3e/card";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import { FeaturedTrack } from "@/components/home/featured-track";
import { TrackCard } from "@/components/home/track-card";
import { formatTotalDuration } from "@/lib/media";
import { listeningStatToTrack } from "@/lib/listening-stats";
import { useLibraryStore } from "@/lib/library-store";
import { useStatsStore } from "@/lib/stats-store";

function SectionHeader({
  title,
  description,
  to,
}: {
  title: string;
  description: string;
  to: "/music";
}) {
  const { t } = useTranslation("common");
  return (
    <div className="flex items-end justify-between gap-4">
      <div>
        <h2 className="text-title-large">{title}</h2>
        <p className="text-body-medium text-on-surface-variant">{description}</p>
      </div>
      <Link
        to={to}
        className="state-layer relative inline-flex h-8 shrink-0 items-center gap-1 overflow-hidden rounded-full px-3 text-label-large text-primary outline-none focus-ring"
      >
        {t("actions.seeAll")}
        <Icon name="arrow_forward" size={18} />
      </Link>
    </div>
  );
}

export function HomePage() {
  const { t } = useTranslation("home");
  const [query, setQuery] = useState("");
  const folders = useLibraryStore((state) => state.folders);
  const tracks = useLibraryStore((state) => state.tracks);
  const loading = useLibraryStore((state) => state.loading);
  const error = useLibraryStore((state) => state.error);
  const scan = useLibraryStore((state) => state.scan);
  const pickFolder = useLibraryStore((state) => state.pickFolder);
  const lastPlayed = useStatsStore((state) => state.lastPlayed);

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

  const q = query.trim().toLowerCase();
  const isSearching = q.length > 0;

  const visibleTracks = isSearching
    ? tracks.filter((track) =>
        `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(q),
      )
    : tracks;

  const featuredTrack = lastPlayedTrack ?? visibleTracks[0];
  const featuredQueue =
    lastPlayedTrack && !visibleTracks.some((track) => track.id === lastPlayedTrack.id)
      ? [lastPlayedTrack, ...visibleTracks]
      : visibleTracks;

  const totalDuration = tracks.reduce((total, track) => total + track.duration, 0);
  const stats = [
    { label: t("summary.songs"), value: tracks.length, icon: "library_music" },
    { label: t("summary.albums"), value: new Set(tracks.map((track) => track.album)).size, icon: "album" },
    { label: t("summary.artists"), value: new Set(tracks.map((track) => track.artist)).size, icon: "person" },
  ] as const;

  return (
    <div className="flex w-full flex-col gap-8 px-6 py-6 lg:px-10 lg:py-8">
      <header className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-label-large text-primary">{t(greetingKey)}</p>
          <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
            {t("header.title")}
          </h1>
        </div>

        {tracks.length > 0 && (
          <label className="flex h-14 w-full items-center gap-3 rounded-full bg-surface-container-high px-5 text-on-surface-variant transition-shadow focus-within:shadow-elevation-1 focus-within:ring-2 focus-within:ring-primary xl:w-[380px]">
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
        <section className="flex flex-col items-center gap-4 rounded-4xl bg-surface-container-low px-6 py-16 text-center">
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
            <section className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <FeaturedTrack
                track={featuredTrack}
                queue={featuredQueue}
                label={
                  lastPlayedTrack ? t("featured.lastPlayed") : t("featured.continueListening")
                }
              />

              <div className="flex flex-col gap-4">
                <Card variant="filled" className="flex-1 bg-surface-container-low">
                  <CardHeader>
                    <CardTitle>{t("summary.title")}</CardTitle>
                    <CardDescription>{t("summary.description")}</CardDescription>
                  </CardHeader>
                  <CardContent className="grid grid-cols-3 gap-2">
                    {stats.map((stat) => (
                      <div
                        key={stat.label}
                        className="flex flex-col items-center gap-1 rounded-2xl bg-surface-container-highest px-2 py-4 text-center"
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

                <Card variant="filled" className="bg-surface-container-low">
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
                            className="flex items-center gap-2 rounded-xl bg-surface-container-highest px-3 py-2"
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

          {isSearching && visibleTracks.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-4xl bg-surface-container-low px-6 py-16 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
                <Icon name="search_off" size={28} />
              </div>
              <h2 className="mt-2 text-title-large">{t("noResults.title")}</h2>
              <p className="max-w-sm text-body-medium text-on-surface-variant">
                {t("noResults.description", { query })}
              </p>
            </div>
          ) : (
            <section className="flex flex-col gap-3">
              <SectionHeader
                title={isSearching ? t("sections.searchResults") : t("sections.newestTracks")}
                description={
                  isSearching
                    ? t("sections.foundCount", { count: visibleTracks.length })
                    : t("sections.fromFolders", { count: tracks.length })
                }
                to="/music"
              />
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                {visibleTracks.slice(0, 12).map((track) => (
                  <TrackCard key={track.id} track={track} queue={visibleTracks} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

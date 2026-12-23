import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import { StatsSummary } from "@/components/stats/summary-cards";
import { TopTracks } from "@/components/stats/top-tracks";
import { useLibraryStore } from "@/lib/library-store";
import type { ListeningStats } from "@/lib/listening-stats";
import { usePlayerStore } from "@/lib/player-store";
import { useStatsStore } from "@/lib/stats-store";

const EMPTY_STATS: ListeningStats = {
  totalPlays: 0,
  totalSeconds: 0,
  uniqueTracks: 0,
  topTracks: [],
};

export function StatsPage() {
  const { t } = useTranslation("stats");
  const desktop = isTauri();
  const navigate = useNavigate();

  const folders = useLibraryStore((state) => state.folders);
  const tracks = useLibraryStore((state) => state.tracks);
  const stats = useStatsStore((state) => state.stats);
  const loading = useStatsStore((state) => state.loading);
  const error = useStatsStore((state) => state.error);
  const revision = useStatsStore((state) => state.revision);
  const loadStats = useStatsStore((state) => state.loadStats);

  const current = usePlayerStore((state) => state.current);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playTrack = usePlayerStore((state) => state.playTrack);

  useEffect(() => {
    void loadStats(folders);
  }, [folders, revision, loadStats]);

  if (!desktop) {
    return (
      <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
        <header>
          <p className="text-label-large text-primary">{t("header.eyebrow")}</p>
          <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
            {t("header.title")}
          </h1>
        </header>
        <div className="rounded-3xl bg-surface-container-low p-6 text-body-medium text-on-surface-variant">
          {t("desktopOnly")}
        </div>
      </div>
    );
  }

  const displayStats = stats ?? EMPTY_STATS;
  const topTracks = displayStats.topTracks;
  const initialLoading = loading && !stats;
  const activeId = current?.id ?? null;

  const emptyTitle = folders.length === 0
    ? t("empty.noFoldersTitle")
    : displayStats.totalPlays > 0
      ? t("empty.noPlaysTitle")
      : t("empty.noHistoryTitle");
  const emptyDescription = folders.length === 0
    ? t("empty.noFoldersDescription")
    : displayStats.totalPlays > 0
      ? t("empty.noPlaysDescription")
      : t("empty.noHistoryDescription");

  return (
    <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
      <header>
        <p className="text-label-large text-primary">{t("header.eyebrow")}</p>
        <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
          {t("header.title")}
        </h1>
        <p className="mt-1 max-w-2xl text-body-large text-on-surface-variant">
          {t("header.description")}
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
        >
          {error}
        </div>
      )}

      {initialLoading ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl bg-surface-container-low px-6 py-16 text-center">
          <LoadingIndicator size={48} />
          <p className="text-body-medium text-on-surface-variant">
            {t("loading")}
          </p>
        </div>
      ) : (
        <>
          <StatsSummary stats={displayStats} />

          <section
            aria-label={t("topSectionAria")}
            className="flex flex-col gap-4 rounded-3xl bg-surface-container-low p-4 sm:p-5"
          >
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary-container text-on-primary-container">
                  <Icon name="bar_chart" fill />
                </span>
                <div>
                  <h2 className="text-title-large">{t("topTitle")}</h2>
                  <p className="text-body-medium text-on-surface-variant">
                    {t("topDescription")}
                  </p>
                </div>
              </div>
              <Button
                variant="outlined"
                size="sm"
                onClick={() => void navigate({ to: "/music" })}
              >
                <Icon name="folder_open" />
                {t("manage")}
              </Button>
            </header>

            <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface-container-highest px-4 py-2.5">
              <Icon name="folder_open" size={18} className="shrink-0 text-primary" />
              <span className="shrink-0 text-label-medium text-on-surface-variant">
                {folders.length > 1
                  ? t("activeFolders", { count: folders.length })
                  : t("activeFolder")}
              </span>
              <span
                className="min-w-0 flex-1 truncate text-body-medium"
                title={folders.join("\n")}
              >
                {folders.length > 0 ? folders.join(" • ") : t("noFolders")}
              </span>
              <span className="shrink-0 text-label-medium text-on-surface-variant">
                {t("songCount", { count: tracks.length })}
              </span>
            </div>

            {topTracks.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-3xl bg-surface-container-highest/60 px-6 py-10 text-center">
                <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
                  <Icon name="bar_chart" size={26} />
                </div>
                <h3 className="mt-1 text-title-medium">{emptyTitle}</h3>
                <p className="max-w-md text-body-medium text-on-surface-variant">
                  {emptyDescription}
                </p>
                <Button
                  variant="tonal"
                  size="sm"
                  className="mt-2"
                  onClick={() => void navigate({ to: "/music" })}
                >
                  <Icon name="library_music" />
                  {t("openMusic")}
                </Button>
              </div>
            ) : (
              <TopTracks
                items={topTracks}
                tracks={tracks}
                activeId={activeId}
                isPlaying={isPlaying}
                onPlay={(track, queue) => playTrack(track, queue)}
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}

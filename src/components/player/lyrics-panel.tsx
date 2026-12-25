import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import { cn } from "@/lib/m3e/cn";
import { useLyricsStore } from "@/lib/lyrics-store";
import { usePlayerStore } from "@/lib/player-store";
import { formatDuration } from "@/lib/media";
import { displayArtist, displayTrackMeta } from "@/lib/track-display";
import type { LyricsLine } from "@/lib/lyrics-core";
import { resolveLineWords } from "@/lib/lyrics-karaoke";

/** Smoothly interpolates coarse player-clock updates for karaoke highlighting. */
function useSmoothCurrentTime(active: boolean) {
  const currentTime = usePlayerStore((state) => state.currentTime);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const loading = usePlayerStore((state) => state.loading);
  const trackId = usePlayerStore((state) => state.current?.id ?? null);
  const [smoothTime, setSmoothTime] = useState(currentTime);
  const anchorRef = useRef({ time: currentTime, at: performance.now() });

  useEffect(() => {
    anchorRef.current = { time: currentTime, at: performance.now() };
    if (active) setSmoothTime(currentTime);
  }, [active, currentTime, isPlaying, loading, trackId]);

  useEffect(() => {
    if (!active || !isPlaying || loading) return;
    let frame = 0;
    let lastPaint = 0;
    const step = (now: number) => {
      const anchor = anchorRef.current;
      const state = usePlayerStore.getState();
      let next = anchor.time + Math.min(1, Math.max(0, (now - anchor.at) / 1000));
      if (state.duration > 0) next = Math.min(next, state.duration);
      if (now - lastPaint >= 30) {
        lastPaint = now;
        setSmoothTime(next);
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [active, isPlaying, loading, trackId]);

  return smoothTime;
}

type SyncedLyricLineProps = {
  index: number;
  line: LyricsLine;
  nextTime: number | undefined;
  duration: number;
  active: boolean;
  past: boolean;
  activeTime: number | undefined;
  lineTitle: string;
  onSeek: (time: number) => void;
  registerLine: (index: number, node: HTMLButtonElement | null) => void;
};

const SyncedLyricLine = memo(function SyncedLyricLine({
  index,
  line,
  nextTime,
  duration,
  active,
  past,
  activeTime,
  lineTitle,
  onSeek,
  registerLine,
}: SyncedLyricLineProps) {
  const words = useMemo(
    () => resolveLineWords(line, nextTime, duration),
    [line, nextTime, duration],
  );
  const wordsMatchLine =
    words.length > 0 && words.map((word) => word.text).join("") === line.text;
  const setRef = useCallback(
    (node: HTMLButtonElement | null) => registerLine(index, node),
    [index, registerLine],
  );

  return (
    <button
      ref={setRef}
      type="button"
      onClick={() => onSeek(line.time)}
      aria-current={active ? "true" : undefined}
      title={lineTitle}
      className={cn(
        "rounded-xl px-3 py-2 text-left text-title-medium leading-snug transition-colors outline-none hover:bg-on-surface/8 focus-visible:ring-2 focus-visible:ring-primary",
        active
          ? "bg-primary/12"
          : past
            ? "text-on-surface-variant/60"
            : "text-on-surface-variant",
      )}
    >
      {active && wordsMatchLine ? (
        words.map((word, wordIndex) => {
          const span = Math.max(0.05, word.end - word.start);
          const progress =
            activeTime === undefined
              ? 0
              : Math.max(0, Math.min(1, (activeTime - word.start) / span));
          const done = progress >= 1;
          const current = progress > 0 && progress < 1;
          const fill = Math.round(progress * 1000) / 10;
          return (
            <span
              key={`${word.start}-${wordIndex}`}
              className={cn(
                done
                  ? "text-primary"
                  : current
                    ? ""
                    : "text-on-surface-variant/65",
              )}
              style={
                current
                  ? {
                      backgroundImage: `linear-gradient(90deg, var(--md-sys-color-primary) ${fill}%, color-mix(in srgb, var(--md-sys-color-on-surface-variant) 65%, transparent) ${fill}%)`,
                      WebkitBackgroundClip: "text",
                      backgroundClip: "text",
                      color: "transparent",
                    }
                  : undefined
              }
            >
              {word.text}
            </span>
          );
        })
      ) : (
        <span className={active ? "text-primary" : undefined}>{line.text}</span>
      )}
    </button>
  );
});

function SyncedLyricsList({ synced, open }: { synced: LyricsLine[]; open: boolean }) {
  const { t } = useTranslation("player");
  const duration = usePlayerStore((state) => state.duration);
  const seek = usePlayerStore((state) => state.seek);
  const smoothTime = useSmoothCurrentTime(open);

  const activeIndex = useMemo(() => {
    let index = -1;
    for (let i = 0; i < synced.length; i += 1) {
      if (synced[i].time <= smoothTime + 0.08) index = i;
      else break;
    }
    return index;
  }, [synced, smoothTime]);

  const lineRefs = useRef(new Map<number, HTMLButtonElement>());
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    lineRefs.current.get(activeIndex)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [open, activeIndex, synced]);

  const registerLine = useCallback((index: number, node: HTMLButtonElement | null) => {
    if (node) lineRefs.current.set(index, node);
    else lineRefs.current.delete(index);
  }, []);
  const lineTitle = t("lyrics.lineTitle");

  return (
    <div className="flex flex-col gap-0.5 pb-[35%]">
      {synced.map((line, index) => (
        <SyncedLyricLine
          key={`${line.time}-${index}`}
          index={index}
          line={line}
          nextTime={synced[index + 1]?.time}
          duration={duration}
          active={index === activeIndex}
          past={index < activeIndex}
          activeTime={index === activeIndex ? smoothTime : undefined}
          lineTitle={lineTitle}
          onSeek={seek}
          registerLine={registerLine}
        />
      ))}
    </div>
  );
}

/** Right-side lyrics drawer; stays above the player bar so transport keeps working. */
export function LyricsPanel() {
  const { t } = useTranslation(["player", "common"]);
  const open = useLyricsStore((state) => state.open);
  const status = useLyricsStore((state) => state.status);
  const result = useLyricsStore((state) => state.result);
  const candidates = useLyricsStore((state) => state.candidates);
  const error = useLyricsStore((state) => state.error);
  const query = useLyricsStore((state) => state.query);
  const searchOpen = useLyricsStore((state) => state.searchOpen);
  const closePanel = useLyricsStore((state) => state.closePanel);
  const load = useLyricsStore((state) => state.load);
  const setQuery = useLyricsStore((state) => state.setQuery);
  const showSearch = useLyricsStore((state) => state.showSearch);
  const hideSearch = useLyricsStore((state) => state.hideSearch);
  const search = useLyricsStore((state) => state.search);
  const chooseCandidate = useLyricsStore((state) => state.chooseCandidate);
  const backToCandidates = useLyricsStore((state) => state.backToCandidates);

  const current = usePlayerStore((state) => state.current);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusSearchOnOpenRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closePanel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closePanel]);

  // Fetch only while the panel is visible; applied lyrics take precedence,
  // otherwise LRCLIB is queried automatically from the track metadata.
  useEffect(() => {
    if (!open || !current) return;
    void load(current);
  }, [open, current, load]);

  const openSearch = () => {
    focusSearchOnOpenRef.current = true;
    showSearch();
  };

  useEffect(() => {
    if (!searchOpen || !focusSearchOnOpenRef.current) return;
    focusSearchOnOpenRef.current = false;
    const input = searchInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [searchOpen]);

  const synced = result?.synced ?? [];
  const plainLines = useMemo(
    () => (result?.plain ? result.plain.replace(/\r\n/g, "\n") : ""),
    [result],
  );
  const hasSynced = synced.length > 0;
  const hasAnyLyrics = hasSynced || plainLines.trim().length > 0;
  const canHideSearch = Boolean(result) || candidates.length > 0;

  return (
    <aside
      aria-label={t("lyrics.aria")}
      aria-hidden={!open}
      inert={!open}
      className={cn(
        "absolute inset-y-0 right-0 z-20 flex w-full max-w-[26rem] flex-col border-l border-outline-variant/60 bg-surface-container shadow-elevation-2 transition-transform duration-300 ease-spatial-fast",
        open ? "translate-x-0" : "pointer-events-none translate-x-full",
      )}
    >
      <header className="flex items-start justify-between gap-3 border-b border-outline-variant/50 px-5 py-4">
        <div className="min-w-0">
          <p className="text-label-large text-primary">{t("lyrics.eyebrow")}</p>
          <h2 className="truncate text-title-large" title={current?.title}>
            {current ? current.title : t("lyrics.noTrack")}
          </h2>
          {current && (
            <p
              className="truncate text-body-medium text-on-surface-variant"
              title={displayArtist(current.artist)}
            >
              {displayArtist(current.artist)}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("lyrics.close")}
          title={t("lyrics.close")}
          onClick={closePanel}
        >
          <Icon name="close" />
        </Button>
      </header>

      <div className="relative min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {!current ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
              <Icon name="lyrics" size={28} />
            </span>
            <p className="text-title-medium text-on-surface">{t("lyrics.emptyTitle")}</p>
            <p className="text-body-medium text-on-surface-variant">
              {t("lyrics.emptyDescription")}
            </p>
          </div>
        ) : (
          <>
            {searchOpen && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void search();
                }}
                className="mb-5 flex items-center gap-2"
              >
                <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-outline-variant/60 bg-surface-container-high px-3.5 text-on-surface-variant transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary">
                  <Icon name="search" size={20} className="shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t("lyrics.searchPlaceholder")}
                    aria-label={t("lyrics.searchAria")}
                    className="min-w-0 flex-1 bg-transparent text-body-medium text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:hidden"
                  />
                  {query && (
                    <button
                      type="button"
                      aria-label={t("common:actions.clearSearch")}
                      onClick={() => setQuery("")}
                      className="state-layer grid size-7 shrink-0 cursor-pointer place-items-center rounded-full outline-none focus-ring"
                    >
                      <Icon name="close" size={18} />
                    </button>
                  )}
                </label>
                <Button
                  type="submit"
                  variant="filled"
                  size="sm"
                  disabled={status === "loading" || !query.trim()}
                >
                  <Icon name="search" />
                  {t("lyrics.searchButton")}
                </Button>
                {canHideSearch && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("lyrics.closeSearch")}
                    title={t("lyrics.closeSearch")}
                    onClick={hideSearch}
                  >
                    <Icon name="close" />
                  </Button>
                )}
              </form>
            )}

            {status === "idle" || status === "loading" ? (
              <div role="status" className="flex flex-col items-center justify-center gap-4 px-4 py-16 text-center">
                <LoadingIndicator size={48} />
                <p className="text-body-large text-on-surface-variant">
                  {t("lyrics.searching")}
                </p>
              </div>
            ) : status === "error" ? (
              <div role="alert" className="flex flex-col items-center justify-center gap-4 px-4 py-16 text-center">
                <span className="flex size-14 items-center justify-center rounded-2xl bg-error-container text-on-error-container">
                  <Icon name="cloud_off" size={28} />
                </span>
                <p className="text-title-medium text-on-surface">{t("lyrics.errorTitle")}</p>
                <p className="text-body-medium text-on-surface-variant">
                  {error ?? t("lyrics.errorFallback")}
                </p>
                <Button variant="tonal" size="sm" onClick={() => void search()}>
                  <Icon name="refresh" />
                  {t("lyrics.retry")}
                </Button>
              </div>
            ) : status === "not-found" ? (
              <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
                <span className="flex size-14 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
                  <Icon name="lyrics" size={28} />
                </span>
                <p className="text-title-medium text-on-surface">{t("lyrics.notFoundTitle")}</p>
                <p className="text-body-medium text-on-surface-variant">
                  {t("lyrics.notFoundDescription")}
                </p>
                <Button variant="tonal" size="sm" onClick={() => void search()}>
                  <Icon name="refresh" />
                  {t("lyrics.searchAgain")}
                </Button>
              </div>
            ) : status === "candidates" ? (
              <div className="flex flex-col gap-4">
                <div className="rounded-2xl bg-secondary-container px-4 py-3 text-on-secondary-container">
                  <p className="text-title-medium">{t("lyrics.candidatesTitle")}</p>
                  <p className="mt-0.5 text-body-medium">
                    {t("lyrics.candidatesDescription", { count: candidates.length })}
                  </p>
                </div>

                <ul className="flex flex-col gap-2">
                  {candidates.map((candidate, index) => {
                    const snippet =
                      candidate.synced[0]?.text ??
                      (candidate.plain ?? "").split(/\r?\n/)[0] ??
                      "";
                    const subtitle = displayTrackMeta(
                      candidate.artistName,
                      candidate.albumName,
                    );
                    return (
                      <li key={`${candidate.recordId ?? "result"}-${index}`}>
                        <button
                          type="button"
                          onClick={() => chooseCandidate(index)}
                          className="w-full rounded-2xl bg-surface-container-highest px-4 py-3 text-left transition-colors outline-none hover:bg-surface-container-highest/80 focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="truncate text-title-small" title={candidate.trackName}>
                                {candidate.trackName || current.title}
                              </p>
                              <p
                                className="truncate text-body-small text-on-surface-variant"
                                title={subtitle}
                              >
                                {subtitle}
                              </p>
                            </div>
                            <span className="shrink-0 text-label-small text-on-surface-variant tabular-nums">
                              {candidate.duration > 0 ? formatDuration(candidate.duration) : ""}
                            </span>
                          </div>
                          <div className="mt-2 flex items-center gap-2">
                            <span className="shrink-0 rounded-full bg-primary/12 px-2 py-0.5 text-label-small text-primary">
                              {candidate.instrumental
                                ? t("lyrics.badgeInstrumental")
                                : candidate.synced.length > 0
                                  ? t("lyrics.badgeSynced")
                                  : t("lyrics.badgePlain")}
                            </span>
                            {snippet && (
                              <span className="min-w-0 flex-1 truncate text-label-small text-on-surface-variant">
                                {snippet}
                              </span>
                            )}
                            <span className="inline-flex shrink-0 items-center gap-1 text-label-medium text-primary">
                              <Icon name="check" size={18} />
                              {t("lyrics.apply")}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : status === "ready" && result ? (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  {candidates.length > 1 ? (
                    <span className="min-w-0 flex-1 truncate text-label-medium text-on-surface-variant">
                      {t("lyrics.lrclibResults", { count: candidates.length })}
                    </span>
                  ) : (
                    <span />
                  )}
                  <button
                    type="button"
                    onClick={openSearch}
                    className="shrink-0 rounded-full px-2 py-1 text-label-medium text-primary outline-none transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {t("lyrics.wrongLyricsPrompt")}
                  </button>
                </div>
                {candidates.length > 1 && (
                  <div className="mb-4 flex items-center justify-end">
                    <Button variant="text" size="sm" onClick={backToCandidates}>
                      <Icon name="arrow_back" />
                      {t("lyrics.chooseOther")}
                    </Button>
                  </div>
                )}

                {result.instrumental ? (
                  <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
                    <span className="flex size-14 items-center justify-center rounded-2xl bg-secondary-container text-on-secondary-container">
                      <Icon name="graphic_eq" size={28} />
                    </span>
                    <p className="text-title-medium text-on-surface">{t("lyrics.instrumentalTitle")}</p>
                    <p className="text-body-medium text-on-surface-variant">
                      {t("lyrics.instrumentalDescription")}
                    </p>
                  </div>
                ) : hasSynced ? (
                  <SyncedLyricsList synced={synced} open={open} />
                ) : hasAnyLyrics ? (
                  <p className="whitespace-pre-line px-1 pb-8 text-body-large leading-relaxed text-on-surface-variant">
                    {plainLines}
                  </p>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
                    <span className="flex size-14 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
                      <Icon name="lyrics" size={28} />
                    </span>
                    <p className="text-title-medium text-on-surface">{t("lyrics.unavailableTitle")}</p>
                    <p className="text-body-medium text-on-surface-variant">
                      {t("lyrics.unavailableDescription")}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
                <span className="flex size-14 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
                  <Icon name="lyrics" size={28} />
                </span>
                <p className="text-title-medium text-on-surface">{t("lyrics.unavailableTitle")}</p>
                <p className="text-body-medium text-on-surface-variant">
                  {t("lyrics.unavailableDescription")}
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {status === "ready" && result && !result.instrumental && hasAnyLyrics && (
        <footer className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-outline-variant/50 px-5 py-2.5 text-label-medium text-on-surface-variant">
          <span>{hasSynced ? t("lyrics.footerSynced") : t("lyrics.footerPlain")}</span>
          <span aria-hidden>•</span>
          <span>{t("lyrics.footerSource")}</span>
        </footer>
      )}
    </aside>
  );
}

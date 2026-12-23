import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import { cn } from "@/lib/m3e/cn";
import { useLyricsStore } from "@/lib/lyrics-store";
import { usePlayerStore } from "@/lib/player-store";
import { formatDuration } from "@/lib/media";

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
  const currentTime = usePlayerStore((state) => state.currentTime);
  const seek = usePlayerStore((state) => state.seek);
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
  const activeIndex = useMemo(() => {
    if (!result || result.instrumental || synced.length === 0) return -1;
    let index = -1;
    for (let i = 0; i < synced.length; i += 1) {
      if (synced[i].time <= currentTime + 0.2) index = i;
      else break;
    }
    return index;
  }, [result, synced, currentTime]);

  const lineRefs = useRef(new Map<number, HTMLButtonElement>());
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    lineRefs.current.get(activeIndex)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [open, activeIndex, result]);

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
            <p className="truncate text-body-medium text-on-surface-variant" title={current.artist}>
              {current.artist}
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
                    const subtitle = [candidate.artistName, candidate.albumName]
                      .filter(Boolean)
                      .join(" • ");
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
                                {subtitle || t("lyrics.unknownArtist")}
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
                  <div className="flex flex-col gap-0.5 pb-[35%]">
                    {synced.map((line, index) => {
                      const active = index === activeIndex;
                      return (
                        <button
                          key={`${line.time}-${index}`}
                          ref={(node) => {
                            if (node) lineRefs.current.set(index, node);
                            else lineRefs.current.delete(index);
                          }}
                          type="button"
                          onClick={() => seek(line.time)}
                          aria-current={active ? "true" : undefined}
                          title={t("lyrics.lineTitle")}
                          className={cn(
                            "rounded-xl px-3 py-2 text-left text-title-medium leading-snug transition-colors outline-none hover:bg-on-surface/8 focus-visible:ring-2 focus-visible:ring-primary",
                            active
                              ? "bg-primary/12 text-primary"
                              : index < activeIndex
                                ? "text-on-surface-variant/60"
                                : "text-on-surface-variant",
                          )}
                        >
                          {line.text}
                        </button>
                      );
                    })}
                  </div>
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

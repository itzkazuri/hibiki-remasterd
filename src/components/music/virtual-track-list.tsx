import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { CoverArt } from "@/components/common/cover-art";
import { Icon } from "@/components/m3e/icon";
import { TrackMenu } from "@/components/music/track-menu";
import { cn } from "@/lib/m3e/cn";
import { formatDuration, type Track } from "@/lib/media";
import { usePlayerStore } from "@/lib/player-store";

const ESTIMATED_ROW_HEIGHT = 76;

function TrackListRow({
  track,
  index,
  queue,
  playlistId,
}: {
  track: Track;
  index: number;
  queue: Track[];
  playlistId?: string;
}) {
  const { t } = useTranslation(["music", "common"]);
  const currentId = usePlayerStore((state) => state.current?.id);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const loading = usePlayerStore((state) => state.loading);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlay = usePlayerStore((state) => state.togglePlay);

  const isCurrent = currentId === track.id;
  const showPause = isCurrent && isPlaying;

  function handlePlay() {
    if (isCurrent) togglePlay();
    else playTrack(track, queue);
  }

  return (
    <div
      className={cn(
        "group/row flex items-center gap-2 rounded-2xl bg-surface-container-low px-2 py-2 transition-colors hover:bg-surface-container sm:gap-3 sm:px-3",
        isCurrent && "ring-1 ring-primary/60",
      )}
    >
      <span className="hidden w-7 shrink-0 text-right text-label-medium tabular-nums text-on-surface-variant sm:block">
        {index + 1}
      </span>

      <div className="relative size-12 shrink-0 overflow-hidden rounded-xl">
        <CoverArt track={track} iconSize={24} className="size-full rounded-xl" />
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-title-small" title={track.title}>
          {track.title}
        </p>
        <p
          className="truncate text-body-small text-on-surface-variant"
          title={`${track.artist} • ${track.album}`}
        >
          {track.artist}
          <span className="mx-1 opacity-60">•</span>
          {track.album}
        </p>
      </div>

      <span className="hidden w-12 shrink-0 text-right text-label-medium tabular-nums text-on-surface-variant md:block">
        {formatDuration(track.duration)}
      </span>

      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={
          showPause
            ? t("common:actions.pauseTitle", { title: track.title })
            : t("common:actions.playTitle", { title: track.title })
        }
        title={showPause ? t("common:actions.pause") : t("common:actions.play")}
        onClick={handlePlay}
        className={cn(
          isCurrent &&
            "bg-secondary-container text-on-secondary-container hover:bg-secondary-container",
        )}
      >
        <Icon
          name={showPause ? (loading ? "progress_activity" : "pause") : "play_arrow"}
          fill={!(showPause && loading)}
          className={cn(showPause && loading && "animate-spin")}
        />
      </Button>

      <TrackMenu
        track={track}
        inPlaylistId={playlistId}
        triggerClassName="text-on-surface-variant"
      />
    </div>
  );
}

/**
 * Windowed song list for the Music page. Uses the same scroll container and
 * virtualization approach as `VirtualTrackGrid`, keeping DOM nodes bounded.
 */
export function VirtualTrackList({
  tracks,
  playlistId,
}: {
  tracks: Track[];
  playlistId?: string;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const scroll = wrapper.closest("main");
    if (scroll instanceof HTMLElement) {
      setScrollElement((current) => (current === scroll ? current : scroll));
    }

    const update = () => {
      if (scroll instanceof HTMLElement) {
        const next =
          wrapper.getBoundingClientRect().top -
          scroll.getBoundingClientRect().top +
          scroll.scrollTop;
        setScrollMargin((current) =>
          Math.abs(current - next) > 0.5 ? next : current,
        );
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrapper);
    if (scroll instanceof HTMLElement) observer.observe(scroll);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const rowVirtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: 6,
    scrollMargin,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [tracks, rowVirtualizer]);

  const virtualRows = rowVirtualizer.getVirtualItems();

  return (
    <div
      ref={wrapperRef}
      className="relative w-full"
      style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
    >
      {virtualRows.map((virtualRow) => {
        const track = tracks[virtualRow.index];
        if (!track) return null;
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={rowVirtualizer.measureElement}
            className="absolute top-0 left-0 w-full pb-2"
            style={{
              transform: `translateY(${virtualRow.start - scrollMargin}px)`,
            }}
          >
            <TrackListRow
              track={track}
              index={virtualRow.index}
              queue={tracks}
              playlistId={playlistId}
            />
          </div>
        );
      })}
    </div>
  );
}

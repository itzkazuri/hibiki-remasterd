import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { TrackCard } from "@/components/home/track-card";
import type { Track } from "@/lib/media";

const GRID_CLASS =
  "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6";
const GAP = 16;
/** Approximate space below the square cover: card padding, gap and three text lines. */
const ESTIMATED_CARD_CHROME = 112;

function columnsForViewport() {
  if (typeof window === "undefined") return 2;
  if (window.matchMedia("(min-width: 1536px)").matches) return 6;
  if (window.matchMedia("(min-width: 1024px)").matches) return 4;
  if (window.matchMedia("(min-width: 768px)").matches) return 3;
  return 2;
}

function useGridColumns() {
  const [columns, setColumns] = useState(columnsForViewport);
  useEffect(() => {
    const queries = [
      window.matchMedia("(min-width: 1536px)"),
      window.matchMedia("(min-width: 1024px)"),
      window.matchMedia("(min-width: 768px)"),
    ];
    const update = () => setColumns(columnsForViewport());
    queries.forEach((query) => query.addEventListener("change", update));
    window.addEventListener("resize", update);
    update();
    return () => {
      queries.forEach((query) => query.removeEventListener("change", update));
      window.removeEventListener("resize", update);
    };
  }, []);
  return columns;
}

/**
 * Windowed song grid for the Music page. Large libraries can contain thousands
 * of tracks; only the visible rows (plus overscan) are mounted, keeping DOM and
 * decoded cover-image memory bounded while scrolling.
 */
export function VirtualTrackGrid({
  tracks,
  playlistId,
}: {
  tracks: Track[];
  playlistId?: string;
}) {
  const columns = useGridColumns();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const scroll = wrapper.closest("main");
    if (scroll instanceof HTMLElement) {
      setScrollElement((current) => (current === scroll ? current : scroll));
    }

    const update = () => {
      const width = wrapper.clientWidth;
      setContainerWidth((current) => (current === width ? current : width));
      if (scroll instanceof HTMLElement) {
        const next =
          wrapper.getBoundingClientRect().top -
          scroll.getBoundingClientRect().top +
          scroll.scrollTop;
        setScrollMargin((current) => (Math.abs(current - next) > 0.5 ? next : current));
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
  }, [tracks, columns]);

  const rowCount = Math.ceil(tracks.length / columns);
  const cardWidth =
    containerWidth > 0 ? (containerWidth - GAP * (columns - 1)) / columns : 240;
  const estimatedRowHeight = Math.max(220, Math.round(cardWidth + ESTIMATED_CARD_CHROME));

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollElement,
    estimateSize: () => estimatedRowHeight,
    overscan: 2,
    scrollMargin,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [columns, containerWidth, rowVirtualizer]);

  const virtualRows = rowVirtualizer.getVirtualItems();

  return (
    <div
      ref={wrapperRef}
      className="relative w-full"
      style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
    >
      {virtualRows.map((virtualRow) => {
        const start = virtualRow.index * columns;
        const rowTracks = tracks.slice(start, start + columns);
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={rowVirtualizer.measureElement}
            className="absolute top-0 left-0 w-full pb-4"
            style={{ transform: `translateY(${virtualRow.start - scrollMargin}px)` }}
          >
            <div className={GRID_CLASS}>
              {rowTracks.map((track) => (
                <TrackCard
                  key={track.id}
                  track={track}
                  queue={tracks}
                  inPlaylistId={playlistId}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

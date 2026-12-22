import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { TrackRow } from "@/components/music/track-row";
import type { Track } from "@/lib/media";

const ESTIMATED_ROW_HEIGHT = 76;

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
            <TrackRow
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

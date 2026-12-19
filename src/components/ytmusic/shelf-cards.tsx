import { SquareCard } from "@/components/ytmusic/square-card";
import type { YtMusicItem } from "@/lib/ytmusic";

export function ShelfCards({
  items,
  activeVideoId,
  isPlaying,
  onOpen,
}: {
  items: YtMusicItem[];
  activeVideoId: string | null;
  isPlaying: boolean;
  onOpen: (item: YtMusicItem) => void;
}) {
  return (
    <div className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((item, idx) => {
        const active = Boolean(item.videoId && item.videoId === activeVideoId);
        return (
          <SquareCard
            key={`${item.videoId ?? item.playlistId ?? item.browseId ?? item.title}-${idx}`}
            item={item}
            active={active}
            isPlaying={isPlaying}
            onOpen={() => onOpen(item)}
          />
        );
      })}
    </div>
  );
}

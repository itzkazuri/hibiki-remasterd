import { SquareCard } from "@/components/ytmusic/square-card";
import type { YtMusicItem } from "@/lib/ytmusic";

export function CardGrid({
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
    <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {items.map((item, idx) => {
        const active = Boolean(item.videoId && item.videoId === activeVideoId);
        return (
          <SquareCard
            key={`${item.videoId ?? item.playlistId ?? item.browseId ?? item.title}-${idx}`}
            item={item}
            active={active}
            isPlaying={isPlaying}
            onOpen={() => onOpen(item)}
            fluid
          />
        );
      })}
    </div>
  );
}

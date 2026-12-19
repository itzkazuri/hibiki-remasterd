import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import { isYtCollectionLike, ytSectionLabel } from "@/lib/ytmusic-display";
import { isYtPlayable, type YtHomeSection, type YtMusicItem } from "@/lib/ytmusic";
import type { YtDownloadProps } from "@/components/ytmusic/download-button";
import { ShelfCards } from "@/components/ytmusic/shelf-cards";
import { SongRow } from "@/components/ytmusic/song-row";

export function HomeSectionView({
  section,
  activeVideoId,
  isPlaying,
  onPlay,
  onOpen,
  downloadingId,
  downloaded,
  onDownload,
}: {
  section: YtHomeSection;
  activeVideoId: string | null;
  isPlaying: boolean;
  onPlay: (item: YtMusicItem, list: YtMusicItem[]) => void;
  onOpen: (item: YtMusicItem, list: YtMusicItem[]) => void;
} & YtDownloadProps) {
  const title = ytSectionLabel(section.title);
  const lower = section.title.toLowerCase();
  const isListenAgain = lower === "listen again";
  const isMixSection = lower === "song mixes";
  const asCards = section.items.some(isYtCollectionLike);

  if (!asCards) {
    const playable = section.items.filter(isYtPlayable);
    const prominent = isMixSection || isListenAgain;
    return (
      <section className="flex flex-col gap-3">
        <header className="flex items-center gap-3">
          {prominent && (
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-linear-to-br from-primary to-tertiary text-on-primary shadow-elevation-1">
              <Icon name={isListenAgain ? "history" : "music_note"} fill />
            </span>
          )}
          <h2
            className={cn(
              prominent ? "text-headline-large-emphasized" : "text-title-large",
              "text-on-surface",
            )}
          >
            {title}
          </h2>
        </header>
        <div className="grid gap-x-6 gap-y-0.5 md:grid-cols-2 xl:grid-cols-3">
          {playable.map((item, idx) => {
            const active = Boolean(item.videoId && item.videoId === activeVideoId);
            return (
              <SongRow
                key={`${item.videoId ?? idx}-${idx}`}
                item={item}
                active={active}
                isPlaying={isPlaying}
                onPlay={() => onPlay(item, playable)}
                downloadingId={downloadingId}
                downloaded={downloaded}
                onDownload={onDownload}
              />
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <header className="flex items-center gap-3">
        {isListenAgain && (
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-linear-to-br from-primary to-tertiary text-on-primary shadow-elevation-1">
            <Icon name="history" fill />
          </span>
        )}
        <div className="min-w-0">
          {isListenAgain && (
            <p className="text-label-medium uppercase tracking-wide text-on-surface-variant">
              YouTube Music
            </p>
          )}
          <h2
            className={cn(
              isListenAgain ? "text-headline-large-emphasized" : "text-title-large",
              "text-on-surface",
            )}
          >
            {title}
          </h2>
        </div>
      </header>
      <ShelfCards
        items={section.items}
        activeVideoId={activeVideoId}
        isPlaying={isPlaying}
        onOpen={(item) => onOpen(item, section.items)}
      />
    </section>
  );
}

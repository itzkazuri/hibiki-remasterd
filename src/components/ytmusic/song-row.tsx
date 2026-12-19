import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import { ytRowSubtitle } from "@/lib/ytmusic-display";
import type { YtMusicItem } from "@/lib/ytmusic";
import {
  DownloadButton,
  type YtDownloadProps,
} from "@/components/ytmusic/download-button";

export function SongRow({
  item,
  active,
  isPlaying,
  onPlay,
  downloadingId,
  downloaded,
  onDownload,
}: {
  item: YtMusicItem;
  active: boolean;
  isPlaying: boolean;
  onPlay: () => void;
} & YtDownloadProps) {
  return (
    <div
      className={cn(
        "group flex items-center gap-1 rounded-2xl pr-1.5 transition-colors",
        active ? "bg-secondary-container/60" : "hover:bg-surface-container",
      )}
    >
      <button
        type="button"
        onClick={onPlay}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 text-left outline-none focus-ring"
      >
        <span className="relative block size-12 shrink-0 overflow-hidden rounded-xl bg-surface-container-highest">
          {item.thumbnail ? (
            <img
              src={item.thumbnail}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="size-full object-cover"
            />
          ) : (
            <span className="grid size-full place-items-center text-on-surface-variant">
              <Icon name="music_note" />
            </span>
          )}
          <span
            className={cn(
              "absolute inset-0 grid place-items-center bg-black/45 text-white transition-opacity",
              active ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            <Icon name={active && isPlaying ? "graphic_eq" : "play_arrow"} fill />
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-title-small",
              active ? "text-on-secondary-container" : "text-on-surface",
            )}
          >
            {item.title}
          </span>
          <span
            className={cn(
              "block truncate text-body-small",
              active
                ? "text-on-secondary-container/80"
                : "text-on-surface-variant",
            )}
          >
            {ytRowSubtitle(item)}
          </span>
        </span>
      </button>
      <DownloadButton
        item={item}
        downloadingId={downloadingId}
        downloaded={downloaded}
        onDownload={onDownload}
      />
    </div>
  );
}

import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import { ytCardSubtitle } from "@/lib/ytmusic-display";
import { isYtPlayable, type YtMusicItem } from "@/lib/ytmusic";

export function SquareCard({
  item,
  active,
  isPlaying,
  onOpen,
  fluid = false,
}: {
  item: YtMusicItem;
  active: boolean;
  isPlaying: boolean;
  onOpen: () => void;
  fluid?: boolean;
}) {
  const subtitle = ytCardSubtitle(item);
  const playable = isYtPlayable(item);
  const icon = playable
    ? active && isPlaying
      ? "graphic_eq"
      : "play_arrow"
    : item.playlistId
      ? "queue_music"
      : item.browseId?.startsWith("MPRE")
        ? "album"
        : "open_in_new";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "group flex flex-col gap-2 rounded-2xl text-left outline-none focus-ring",
        fluid ? "w-full" : "w-40 shrink-0 snap-start sm:w-44 lg:w-48",
      )}
    >
      <span className="relative block aspect-square w-full overflow-hidden rounded-2xl bg-surface-container-highest shadow-elevation-1">
        {item.thumbnail ? (
          <img
            src={item.thumbnail}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <span className="grid size-full place-items-center text-on-surface-variant">
            <Icon name="music_note" size={40} />
          </span>
        )}
        <span
          className={cn(
            "absolute inset-0 grid place-items-center bg-black/35 transition-opacity",
            active ? "opacity-100" : "opacity-0 group-hover:opacity-100",
          )}
        >
          <span className="grid size-12 place-items-center rounded-full bg-surface/90 text-on-surface shadow-elevation-2">
            <Icon name={icon} fill />
          </span>
        </span>
      </span>
      <span className="block min-w-0 px-0.5">
        <span
          className={cn(
            "line-clamp-2 text-title-small",
            active ? "text-primary" : "text-on-surface",
          )}
        >
          {item.title}
        </span>
        {subtitle && (
          <span className="mt-0.5 line-clamp-2 block text-body-small text-on-surface-variant">
            {subtitle}
          </span>
        )}
      </span>
    </button>
  );
}

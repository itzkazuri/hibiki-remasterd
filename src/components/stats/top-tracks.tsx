import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { CoverArt } from "@/components/common/cover-art";
import { cn } from "@/lib/m3e/cn";
import {
  formatListeningDuration,
  type ListeningTrackStat,
} from "@/lib/listening-stats";
import type { Track } from "@/lib/media";
import { displayTrackMeta } from "@/lib/track-display";

export function TopTracks({
  items,
  tracks,
  activeId,
  isPlaying,
  onPlay,
}: {
  items: ListeningTrackStat[];
  tracks: Track[];
  activeId: string | null;
  isPlaying: boolean;
  onPlay: (track: Track, queue: Track[]) => void;
}) {
  const { t } = useTranslation("stats");
  const trackByPath = new Map(tracks.map((track) => [track.path, track]));
  const queue = items
    .map((item) => trackByPath.get(item.path))
    .filter((track): track is Track => Boolean(track));

  return (
    <ol className="flex flex-col gap-1">
      {items.map((item, index) => {
        const meta = displayTrackMeta(item.artist, item.album);
        const libraryTrack = trackByPath.get(item.path);
        const coverTrack: Track = libraryTrack ?? {
          id: item.path,
          path: item.path,
          title: item.title,
          artist: item.artist,
          album: item.album,
          duration: item.duration,
          source: item.source,
        };
        const active = Boolean(libraryTrack && activeId === libraryTrack.id);
        const rankTone =
          index === 0
            ? "bg-primary text-on-primary"
            : index === 1
              ? "bg-secondary-container text-on-secondary-container"
              : index === 2
                ? "bg-tertiary-container text-on-tertiary-container"
                : "bg-surface-container-highest text-on-surface-variant";

        return (
          <li
            key={item.path}
            className={cn(
              "flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors",
              active ? "bg-secondary-container/60" : "hover:bg-surface-container-highest/70",
            )}
          >
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-full text-label-large tabular-nums",
                rankTone,
              )}
            >
              {index + 1}
            </span>
            <CoverArt
              track={coverTrack}
              iconSize={24}
              className="size-12 shrink-0 rounded-xl"
            />
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  "truncate text-title-small",
                  active ? "text-on-secondary-container" : "text-on-surface",
                )}
                title={item.title}
              >
                {item.title}
              </p>
              <p className="truncate text-body-small text-on-surface-variant" title={meta}>
                {meta}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="whitespace-nowrap text-label-large tabular-nums">
                {t("topTracks.playCount", { count: item.playCount })}
              </p>
              <p className="mt-0.5 hidden text-body-small text-on-surface-variant tabular-nums sm:block">
                {formatListeningDuration(item.listenedSeconds)}
              </p>
            </div>
            <Button
              size="icon-sm"
              variant={active ? "filled" : "tonal"}
              disabled={!libraryTrack}
              aria-label={
                active && isPlaying
                  ? t("topTracks.playAriaNow", { title: item.title })
                  : t("topTracks.playAria", { title: item.title })
              }
              title={libraryTrack ? t("topTracks.playTitle") : t("topTracks.missingTitle")}
              onClick={() => {
                if (libraryTrack) onPlay(libraryTrack, queue);
              }}
              className="ml-1 shrink-0"
            >
              <Icon
                name={active && isPlaying ? "graphic_eq" : "play_arrow"}
                fill={!(active && isPlaying)}
              />
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

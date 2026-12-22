import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { CoverArt } from "@/components/common/cover-art";
import { Icon } from "@/components/m3e/icon";
import { TrackMenu } from "@/components/music/track-menu";
import { cn } from "@/lib/m3e/cn";
import { formatDuration, type Track } from "@/lib/media";
import { usePlayerStore } from "@/lib/player-store";

/**
 * Compact song row shared by the Music page list view and the Home page.
 * Keeps card/list markup and playback state in one place.
 */
export function TrackRow({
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
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        if (
          event.target.closest(
            "button, a, input, select, textarea, [role='menu'], [role='menuitem'], [role='dialog']",
          )
        ) {
          return;
        }
        handlePlay();
      }}
      className={cn(
        "group/row flex min-w-0 cursor-pointer items-center gap-2 rounded-2xl bg-surface-container-low px-2 py-2 transition-colors hover:bg-surface-container sm:gap-3 sm:px-3",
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

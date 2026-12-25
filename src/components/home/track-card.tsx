import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Card } from "@/components/m3e/card";
import { CoverArt } from "@/components/common/cover-art";
import { Icon } from "@/components/m3e/icon";
import { TrackMenu } from "@/components/music/track-menu";
import { usePlayerStore } from "@/lib/player-store";
import { cn } from "@/lib/m3e/cn";
import { formatDuration, type Track } from "@/lib/media";
import { displayAlbum, displayArtist } from "@/lib/track-display";

type TrackCardProps = {
  track: Track;
  /** Queue used when this card starts playback (defaults to just this track). */
  queue?: Track[];
  /** When shown inside a playlist view, enables the "Remove from this playlist" action. */
  inPlaylistId?: string;
};

export function TrackCard({ track, queue, inPlaylistId }: TrackCardProps) {
  const { t } = useTranslation(["music", "common"]);
  const currentId = usePlayerStore((state) => state.current?.id);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const loading = usePlayerStore((state) => state.loading);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlay = usePlayerStore((state) => state.togglePlay);

  const isCurrent = currentId === track.id;
  const showPause = isCurrent && isPlaying;
  const artist = displayArtist(track.artist);
  const album = displayAlbum(track.album);
  const duration = formatDuration(track.duration);
  const albumLine = `${album} • ${duration}`;

  function handlePlay() {
    if (isCurrent) {
      togglePlay();
    } else {
      playTrack(track, queue);
    }
  }

  return (
    <Card
      variant="filled"
      className={cn(
        "gap-3 bg-surface-container-low p-3 transition-shadow duration-200 hover:shadow-elevation-1",
        isCurrent && "ring-2 ring-primary",
      )}
    >
      <div className="relative aspect-square overflow-hidden rounded-xl">
        <CoverArt track={track} iconSize={56} className="size-full rounded-xl" />

        <TrackMenu
          track={track}
          inPlaylistId={inPlaylistId}
          triggerClassName="absolute top-1.5 right-1.5 bg-surface-container-highest/95 text-on-surface hover:bg-surface-container-highest"
        />

        <Button
          size="icon-md"
          variant="filled"
          aria-label={
            showPause
              ? t("common:actions.pauseTitle", { title: track.title })
              : t("common:actions.playTitle", { title: track.title })
          }
          title={showPause ? t("common:actions.pause") : t("common:actions.play")}
          className="absolute right-2 bottom-2 shadow-elevation-2"
          onClick={handlePlay}
        >
          <Icon
            name={showPause ? (loading ? "progress_activity" : "pause") : "play_arrow"}
            fill={!(showPause && loading)}
            className={cn(showPause && loading && "animate-spin")}
          />
        </Button>
      </div>

      <div className="min-w-0 px-1 pb-1">
        <p className="truncate text-title-medium" title={track.title}>
          {track.title}
        </p>
        <p className="truncate text-body-medium text-on-surface-variant" title={artist}>
          {artist}
        </p>
        <p
          className="mt-1 truncate text-label-medium text-on-surface-variant"
          title={albumLine}
        >
          {albumLine}
        </p>
      </div>
    </Card>
  );
}

import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Card } from "@/components/m3e/card";
import { CoverArt } from "@/components/common/cover-art";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/m3e/dropdown-menu";
import { Icon } from "@/components/m3e/icon";
import { usePlayerStore } from "@/lib/player-store";
import { usePlaylistStore } from "@/lib/playlist-store";
import { cn } from "@/lib/m3e/cn";
import { formatDuration, type Track } from "@/lib/media";

type TrackCardProps = {
  track: Track;
  /** Queue used when this card starts playback (defaults to just this track). */
  queue?: Track[];
  /** When shown inside a playlist view, enables "Hapus dari playlist ini". */
  inPlaylistId?: string;
};

export function TrackCard({ track, queue, inPlaylistId }: TrackCardProps) {
  const { t } = useTranslation(["music", "common"]);
  const currentId = usePlayerStore((state) => state.current?.id);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const loading = usePlayerStore((state) => state.loading);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlay = usePlayerStore((state) => state.togglePlay);

  const playlists = usePlaylistStore((state) => state.playlists);
  const addTrack = usePlaylistStore((state) => state.addTrack);
  const removeTrack = usePlaylistStore((state) => state.removeTrack);

  const isCurrent = currentId === track.id;
  const showPause = isCurrent && isPlaying;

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

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("trackCard.menuAria", { title: track.title })}
                title={t("trackCard.menuTitle")}
                className="absolute top-1.5 right-1.5 bg-surface-container-highest/95 text-on-surface hover:bg-surface-container-highest"
              />
            }
          >
            <Icon name="more_vert" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("trackCard.addToPlaylist")}</DropdownMenuLabel>
              {playlists.length === 0 ? (
                <DropdownMenuItem disabled>
                  <Icon name="playlist_add" />
                  {t("trackCard.noPlaylists")}
                </DropdownMenuItem>
              ) : (
                playlists.map((playlist) => {
                  const alreadyAdded = playlist.tracks.includes(track.path);
                  return (
                    <DropdownMenuItem
                      key={playlist.id}
                      disabled={alreadyAdded}
                      onClick={() => {
                        if (!alreadyAdded) void addTrack(playlist.id, track.path);
                      }}
                    >
                      <Icon name={alreadyAdded ? "check" : "playlist_add"} />
                      <span className="min-w-0 flex-1 truncate">{playlist.name}</span>
                      {alreadyAdded && (
                        <span className="text-label-medium text-on-surface-variant">
                          {t("trackCard.added")}
                        </span>
                      )}
                    </DropdownMenuItem>
                  );
                })
              )}
            </DropdownMenuGroup>
            {inPlaylistId && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => void removeTrack(inPlaylistId, track.path)}
                >
                  <Icon name="playlist_remove" />
                  {t("trackCard.removeFromPlaylist")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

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
        <p className="truncate text-body-medium text-on-surface-variant" title={track.artist}>
          {track.artist}
        </p>
        <p className="mt-1 truncate text-label-medium text-on-surface-variant" title={track.album}>
          {track.album} • {formatDuration(track.duration)}
        </p>
      </div>
    </Card>
  );
}

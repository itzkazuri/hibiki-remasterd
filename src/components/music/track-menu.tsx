import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/m3e/dropdown-menu";
import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import type { Track } from "@/lib/media";
import { usePlaylistStore } from "@/lib/playlist-store";

export function TrackMenu({
  track,
  inPlaylistId,
  triggerClassName,
}: {
  track: Track;
  inPlaylistId?: string;
  triggerClassName?: string;
}) {
  const { t } = useTranslation(["music", "common"]);
  const playlists = usePlaylistStore((state) => state.playlists);
  const addTrack = usePlaylistStore((state) => state.addTrack);
  const removeTrack = usePlaylistStore((state) => state.removeTrack);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("trackCard.menuAria", { title: track.title })}
            title={t("trackCard.menuTitle")}
            className={cn(triggerClassName)}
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
  );
}

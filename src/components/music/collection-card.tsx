import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Card } from "@/components/m3e/card";
import { CoverArt } from "@/components/common/cover-art";
import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import type { Track } from "@/lib/media";

type CollectionCardProps = {
  title: string;
  subtitle: string;
  coverTrack: Track;
  kicker?: string;
  playLabel: string;
  openLabel?: string;
  onOpen?: () => void;
  onPlay: () => void;
  isPlaying?: boolean;
  onTogglePlay?: () => void;
};

/**
 * Square album/artist tile used on the Home and Music pages. The cover stays
 * bitmapped and free of filters so scrolling a large collection does not
 * trigger expensive blur/compositing work.
 */
export function CollectionCard({
  title,
  subtitle,
  coverTrack,
  kicker,
  playLabel,
  openLabel,
  onOpen,
  onPlay,
  isPlaying = false,
  onTogglePlay,
}: CollectionCardProps) {
  const { t } = useTranslation("common");
  const handlePlay = onTogglePlay ?? onPlay;

  return (
    <Card
      variant="filled"
      className="gap-3 bg-surface-container-low p-3 transition-shadow duration-200 hover:shadow-elevation-1"
    >
      <div className="relative aspect-square overflow-hidden rounded-xl">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            aria-label={openLabel ?? title}
            className="absolute inset-0 block size-full cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
          >
            <CoverArt track={coverTrack} iconSize={56} className="size-full rounded-xl" />
          </button>
        ) : (
          <CoverArt track={coverTrack} iconSize={56} className="size-full rounded-xl" />
        )}

        {kicker && (
          <span className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-surface-container-highest/95 px-2 py-1 text-label-small text-on-surface">
            <Icon name={kicker === "artist" ? "person" : "album"} size={14} />
            {kicker === "artist" ? t("collection.artist") : t("collection.album")}
          </span>
        )}

        <Button
          size="icon-md"
          variant="filled"
          aria-label={isPlaying ? t("actions.pauseTitle", { title }) : playLabel}
          title={isPlaying ? t("actions.pause") : t("actions.play")}
          className={cn("absolute right-2 bottom-2 shadow-elevation-2")}
          onClick={handlePlay}
        >
          <Icon name={isPlaying ? "pause" : "play_arrow"} fill={!isPlaying} />
        </Button>
      </div>

      <div className="min-w-0 px-1 pb-1">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            title={title}
            className="block w-full cursor-pointer truncate text-left text-title-medium outline-none focus-visible:underline"
          >
            {title}
          </button>
        ) : (
          <p className="truncate text-title-medium" title={title}>
            {title}
          </p>
        )}
        <p
          className="mt-0.5 line-clamp-2 text-body-medium text-on-surface-variant"
          title={subtitle}
        >
          {subtitle}
        </p>
      </div>
    </Card>
  );
}

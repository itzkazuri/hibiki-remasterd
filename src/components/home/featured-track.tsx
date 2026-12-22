import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { CoverArt } from "@/components/common/cover-art";
import { SeekSlider } from "@/components/player/seek-slider";
import { cn } from "@/lib/m3e/cn";
import { formatDuration, type Track } from "@/lib/media";
import { usePlayerStore } from "@/lib/player-store";

function shuffledCopy(queue: Track[]) {
  const items = [...queue];
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [items[index], items[swap]] = [items[swap], items[index]];
  }
  return items;
}

export function FeaturedTrack({
  track,
  queue,
  label,
}: {
  track: Track;
  queue: Track[];
  label?: string;
}) {
  const { t } = useTranslation(["home", "common"]);
  const currentId = usePlayerStore((state) => state.current?.id);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const loading = usePlayerStore((state) => state.loading);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const playTrack = usePlayerStore((state) => state.playTrack);
  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const seek = usePlayerStore((state) => state.seek);

  const isCurrent = currentId === track.id;
  const showPause = isCurrent && isPlaying;
  const shownDuration = isCurrent && duration > 0 ? duration : track.duration;
  const shownTime = isCurrent ? currentTime : 0;
  const shownLabel = label ?? t("home:featured.continueListening");

  function handlePlay() {
    if (isCurrent) {
      togglePlay();
    } else {
      playTrack(track, queue);
    }
  }

  function handleShuffle() {
    const shuffled = shuffledCopy(queue.length > 0 ? queue : [track]);
    if (shuffled[0]) playTrack(shuffled[0], shuffled);
  }

  return (
    <article style={{ borderRadius: "var(--md-sys-shape-corner-extra-extra-large)" }} className="group relative overflow-hidden bg-primary-container p-6 text-on-primary-container shadow-elevation-2 sm:p-8 lg:p-10">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-16 size-80"
        style={{
          background:
            "radial-gradient(closest-side, color-mix(in srgb, var(--md-sys-color-primary) 26%, transparent), transparent)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-28 right-28 size-64"
        style={{
          background:
            "radial-gradient(closest-side, color-mix(in srgb, var(--md-sys-color-tertiary) 30%, transparent), transparent)",
        }}
      />

      <div className="relative flex h-full flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-3 py-1 text-label-large">
            <Icon name="history" size={18} />
            {shownLabel}
          </span>
          {isCurrent && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-3 py-1 text-label-large">
              <Icon name={showPause ? "graphic_eq" : "pause"} size={18} />
              {showPause ? t("home:featured.nowPlaying") : t("home:featured.paused")}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-6 sm:flex-row sm:items-end">
          <CoverArt
            track={track}
            iconSize={64}
            lazy={false}
            style={{ borderRadius: "var(--md-sys-shape-corner-extra-large-increased)" }}
            className="aspect-square w-40 shrink-0 shadow-elevation-3 ring-1 ring-on-primary-container/10 sm:w-52"
          />

          <div className="min-w-0 flex-1">
            <p className="truncate text-label-large opacity-80">{track.album}</p>
            <h2 className="mt-1 line-clamp-2 text-headline-large-emphasized sm:text-display-small-emphasized">
              {track.title}
            </h2>
            <p className="mt-1 truncate text-title-medium opacity-80">{track.artist}</p>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button
                size="md"
                variant="filled"
                aria-label={
                  showPause
                    ? t("common:actions.pauseTitle", { title: track.title })
                    : t("common:actions.playTitle", { title: track.title })
                }
                onClick={handlePlay}
              >
                <Icon
                  name={showPause ? (loading ? "progress_activity" : "pause") : "play_arrow"}
                  fill={!(showPause && loading)}
                  className={cn(showPause && loading && "animate-spin")}
                />
                {showPause ? t("common:actions.pause") : t("common:actions.play")}
              </Button>
              <Button
                variant="tonal"
                size="icon-md"
                aria-label={t("home:featured.shuffleTitle")}
                title={t("home:featured.shuffleTitle")}
                onClick={handleShuffle}
              >
                <Icon name="shuffle" />
              </Button>
              <span className="text-label-large opacity-80">
                {t("common:actions.queueCount", { count: queue.length })}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-auto flex flex-col gap-1 pt-2">
          <SeekSlider
            value={shownTime}
            max={Math.max(shownDuration, 1)}
            onSeek={seek}
            disabled={!isCurrent}
            isPlaying={showPause}
            ariaLabel={t("home:featured.seekAria")}
          />
          <div className="flex justify-between text-label-medium tabular-nums opacity-80">
            <span>{formatDuration(shownTime)}</span>
            <span>{formatDuration(shownDuration)}</span>
          </div>
        </div>
      </div>
    </article>
  );
}

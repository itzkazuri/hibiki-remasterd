import { useState } from "react";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { Slider } from "@/components/m3e/slider";
import { SeekSlider } from "@/components/player/seek-slider";
import { cn } from "@/lib/m3e/cn";
import { formatDuration, trackArt, trackIcon } from "@/lib/media";
import { useLyricsStore } from "@/lib/lyrics-store";
import { usePlayerStore } from "@/lib/player-store";

const REPEAT_LABELS = {
  off: "Ulangi: mati",
  all: "Ulangi: semua lagu",
  one: "Ulangi: satu lagu",
} as const;

export function PlayerBar() {
  const current = usePlayerStore((state) => state.current);
  const queue = usePlayerStore((state) => state.queue);
  const index = usePlayerStore((state) => state.index);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const loading = usePlayerStore((state) => state.loading);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const volume = usePlayerStore((state) => state.volume);
  const muted = usePlayerStore((state) => state.muted);
  const shuffle = usePlayerStore((state) => state.shuffle);
  const repeat = usePlayerStore((state) => state.repeat);
  const cover = usePlayerStore((state) => state.cover);
  const error = usePlayerStore((state) => state.error);
  const errorDetail = usePlayerStore((state) => state.errorDetail);

  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const seek = usePlayerStore((state) => state.seek);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);

  const lyricsOpen = useLyricsStore((state) => state.open);
  const toggleLyrics = useLyricsStore((state) => state.togglePanel);

  const [dragVolume, setDragVolume] = useState<number | null>(null);

  const trackDuration = current ? duration || current.duration : 0;
  const icon = current ? trackIcon(current.id) : "music_note";
  const art = current ? trackArt(current.id) : "";
  const volumeLevel = muted ? 0 : volume;
  const volumeIcon = volumeLevel === 0 ? "volume_off" : volumeLevel < 0.5 ? "volume_down" : "volume_up";

  return (
    <section
      aria-label="Pemutar musik"
      className="relative z-20 flex w-full shrink-0 flex-col gap-1.5 border-t border-outline-variant/60 bg-surface-container px-4 py-3 md:px-6"
    >
      <div className="grid items-center gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(280px,1.5fr)_minmax(0,1fr)]">
        {/* Now playing */}
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={cn(
              "relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-linear-to-br shadow-elevation-1",
              !cover && (current ? art : "bg-surface-container-highest text-on-surface-variant"),
            )}
          >
            {cover ? (
              <img
                src={cover}
                alt={`Sampul album ${current?.album ?? ""}`}
                className="size-full object-cover"
              />
            ) : (
              <Icon name={icon} size={28} fill={Boolean(current)} />
            )}
          </div>
          <div className="min-w-0">
            {current ? (
              <>
                <p className="truncate text-title-medium" title={current.title}>
                  {current.title}
                </p>
                <p
                  className="truncate text-body-medium text-on-surface-variant"
                  title={`${current.artist} • ${current.album}`}
                >
                  {current.artist}
                  <span className="mx-1 opacity-60">•</span>
                  {current.album}
                </p>
                <p className="hidden truncate text-label-medium text-on-surface-variant/80 lg:block">
                  {queue.length > 1 ? `Antrean ${index + 1} dari ${queue.length}` : "Satu lagu"}
                </p>
              </>
            ) : (
              <>
                <p className="text-title-medium text-on-surface">Belum ada lagu diputar</p>
                <p className="line-clamp-2 text-body-medium text-on-surface-variant">
                  Pilih lagu di Beranda atau Music untuk mulai mendengarkan.
                </p>
              </>
            )}
          </div>
        </div>

        {/* Transport + progress */}
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center justify-center gap-1 sm:gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={shuffle ? "Matikan mode acak" : "Aktifkan mode acak"}
              aria-pressed={shuffle}
              title={shuffle ? "Matikan mode acak" : "Mode acak"}
              onClick={toggleShuffle}
              className={cn(
                shuffle &&
                  "bg-secondary-container text-on-secondary-container hover:bg-secondary-container",
              )}
            >
              <Icon name="shuffle" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Lagu sebelumnya"
              title="Sebelumnya"
              disabled={!current}
              onClick={previous}
            >
              <Icon name="skip_previous" fill />
            </Button>
            <Button
              variant="filled"
              size="icon"
              className="size-12 [&_svg:not([class*='size-'])]:size-7"
              aria-label={isPlaying ? "Jeda" : "Putar"}
              title={isPlaying ? "Jeda" : "Putar"}
              disabled={!current}
              onClick={togglePlay}
            >
              <Icon
                name={isPlaying ? (loading ? "progress_activity" : "pause") : "play_arrow"}
                fill={!(isPlaying && loading)}
                className={cn(isPlaying && loading && "animate-spin")}
              />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Lagu berikutnya"
              title="Berikutnya"
              disabled={!current}
              onClick={next}
            >
              <Icon name="skip_next" fill />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={REPEAT_LABELS[repeat]}
              aria-pressed={repeat !== "off"}
              title={REPEAT_LABELS[repeat]}
              onClick={cycleRepeat}
              className={cn(
                repeat !== "off" &&
                  "bg-secondary-container text-on-secondary-container hover:bg-secondary-container",
              )}
            >
              <Icon name={repeat === "one" ? "repeat_one" : "repeat"} />
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-right text-label-medium tabular-nums text-on-surface-variant">
              {formatDuration(current ? currentTime : 0)}
            </span>
            <SeekSlider
              value={current ? currentTime : 0}
              max={current ? Math.max(trackDuration, 1) : 1}
              disabled={!current}
              isPlaying={isPlaying}
              onSeek={seek}
              ariaLabel="Posisi pemutaran"
            />
            <span className="w-10 shrink-0 text-label-medium tabular-nums text-on-surface-variant">
              {formatDuration(current ? trackDuration : 0)}
            </span>
          </div>
        </div>

        {/* Volume */}
        <div className="flex items-center justify-end gap-1.5">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={volumeLevel === 0 ? "Bunyikan" : "Bisukan"}
            title={volumeLevel === 0 ? "Bunyikan" : "Bisukan"}
            onClick={toggleMute}
          >
            <Icon name={volumeIcon} />
          </Button>
          <div className="w-24 lg:w-28 2xl:w-36">
            <Slider
              aria-label="Volume"
              value={dragVolume ?? Math.round(volumeLevel * 100)}
              min={0}
              max={100}
              step={1}
              onValueChange={(nextValue) => {
                const value = typeof nextValue === "number" ? nextValue : nextValue[0];
                if (typeof value === "number") setDragVolume(value);
              }}
              onValueCommitted={(nextValue) => {
                const value = typeof nextValue === "number" ? nextValue : nextValue[0];
                setDragVolume(null);
                if (typeof value === "number") setVolume(value / 100);
              }}
            />
          </div>
          <span className="hidden w-9 text-right text-label-medium tabular-nums text-on-surface-variant 2xl:inline">
            {Math.round(volumeLevel * 100)}%
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={lyricsOpen ? "Sembunyikan lirik" : "Tampilkan lirik"}
            aria-pressed={lyricsOpen}
            title={lyricsOpen ? "Sembunyikan lirik" : "Lirik"}
            onClick={toggleLyrics}
            className={cn(
              "ml-1",
              lyricsOpen &&
                "bg-secondary-container text-on-secondary-container hover:bg-secondary-container",
            )}
          >
            <Icon name="lyrics" />
          </Button>
        </div>
      </div>

      {error && (
        <p className="text-body-small text-error" role="alert">
          {error}
          {errorDetail && (
            <span className="ml-2 font-mono text-on-surface-variant opacity-70">
              {errorDetail}
            </span>
          )}
        </p>
      )}
    </section>
  );
}

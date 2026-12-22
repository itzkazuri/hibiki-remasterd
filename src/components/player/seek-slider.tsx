import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { wavePath } from "@/components/m3e/progress";
import { cn } from "@/lib/m3e/cn";
import { useMotionEnabled } from "@/components/m3e/m3-theme-provider";

const TRACK_HEIGHT = 4;
const WAVE_AMPLITUDE = 1.75;
const WAVE_LENGTH = 40;

type SeekSliderProps = {
  value: number;
  max: number;
  onSeek: (seconds: number) => void;
  disabled?: boolean;
  isPlaying?: boolean;
  ariaLabel?: string;
};

/**
 * M3 Expressive wavy progress bar wired for playback scrubbing: shows a gentle
 * animated wave while playing, flattens when paused, and uses a round thumb.
 */
export function SeekSlider({
  value,
  max,
  onSeek,
  disabled = false,
  isPlaying = true,
  ariaLabel,
}: SeekSliderProps) {
  const { t } = useTranslation("player");
  const trackRef = useRef<HTMLDivElement>(null);
  const motionEnabled = useMotionEnabled();
  const [width, setWidth] = useState(0);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const safeMax = max > 0 ? max : 1;
  const shown = Math.min(Math.max(dragValue ?? value, 0), safeMax);
  const fraction = shown / safeMax;
  const dragging = dragValue !== null;
  const wavy =
    motionEnabled && isPlaying && !disabled && fraction > 0 && fraction < 1;
  const svgHeight = TRACK_HEIGHT + WAVE_AMPLITUDE * 2;

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const secondsFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return shown;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(ratio * safeMax);
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel ?? t("bar.seekAria")}
      aria-valuemin={0}
      aria-valuemax={Math.round(safeMax)}
      aria-valuenow={Math.round(shown)}
      aria-disabled={disabled || undefined}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragValue(secondsFromClientX(event.clientX));
      }}
      onPointerMove={(event) => {
        if (!dragging || disabled) return;
        setDragValue(secondsFromClientX(event.clientX));
      }}
      onPointerUp={(event) => {
        if (!dragging) return;
        const next = secondsFromClientX(event.clientX);
        setDragValue(null);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        onSeek(next);
      }}
      onPointerCancel={() => {
        if (dragging) setDragValue(null);
      }}
      onKeyDown={(event) => {
        if (disabled) return;
        let next: number | null = null;
        if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min(safeMax, shown + 5);
        else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max(0, shown - 5);
        else if (event.key === "PageUp") next = Math.min(safeMax, shown + 15);
        else if (event.key === "PageDown") next = Math.max(0, shown - 15);
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = safeMax;
        if (next === null) return;
        event.preventDefault();
        onSeek(Math.round(next));
      }}
      className={cn(
        "group/seek relative flex h-8 min-w-0 flex-1 touch-none items-center rounded-full select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-secondary",
        disabled ? "cursor-default opacity-50" : "cursor-pointer",
      )}
    >
      {/* Inactive track */}
      <div
        aria-hidden
        className="pointer-events-none h-1 w-full rounded-full bg-secondary-container"
      />

      {/* Active track (gentle wave when playing, flat when paused) */}
      {fraction > 0 && (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-1/2 left-0 -translate-y-1/2 overflow-hidden rounded-full",
            !dragging &&
              "transition-[width] duration-(--md-sys-motion-spring-default-effects-duration) ease-effects-default",
          )}
          style={{ width: `${fraction * 100}%`, height: svgHeight }}
        >
          {wavy ? (
            <svg
              width={fraction * width + WAVE_LENGTH * 3}
              height={svgHeight}
              className="block animate-[m3-wave-slide_1.6s_linear_infinite]"
            >
              <path
                d={wavePath(
                  fraction * width + WAVE_LENGTH * 2,
                  WAVE_LENGTH,
                  WAVE_AMPLITUDE,
                  TRACK_HEIGHT,
                )}
                className="fill-none stroke-primary"
                strokeWidth={TRACK_HEIGHT}
                strokeLinecap="round"
                transform={`translate(${TRACK_HEIGHT / 2} 0)`}
              />
            </svg>
          ) : (
            <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-primary" />
          )}
        </div>
      )}

      {/* Round thumb */}
      <span
        aria-hidden
        style={{ left: `${fraction * 100}%` }}
        className={cn(
          "pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-xs transition-transform motion-spatial-fast",
          !disabled && "group-hover/seek:scale-115",
          dragging && "scale-125 transition-none",
          disabled && "bg-on-surface/38",
        )}
      />
    </div>
  );
}

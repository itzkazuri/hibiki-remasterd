import type { Track } from "@/lib/media";
import type { PlayerState } from "./types";
import { resolveNextQueueMove } from "./queue";

export const GAPLESS_SETTING = "player_gapless";
export const CROSSFADE_SETTING = "player_crossfade";
export const DEFAULT_GAPLESS = true;
export const DEFAULT_CROSSFADE = 0;
export const MAX_CROSSFADE_SECONDS = 12;

export type TransitionState = Pick<
  PlayerState,
  | "current"
  | "queue"
  | "index"
  | "shuffle"
  | "repeat"
  | "shuffleOrder"
  | "shufflePosition"
  | "gapless"
  | "crossfade"
>;

export type NativeNextTarget = {
  trackId: string;
  track: Track;
  index: number;
  shuffleOrder: number[];
  shufflePosition: number;
};

export function clampCrossfade(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CROSSFADE;
  const clamped = Math.min(MAX_CROSSFADE_SECONDS, Math.max(0, value));
  return Math.round(clamped * 2) / 2;
}

export function isTransitionEnabled(state: Pick<TransitionState, "gapless" | "crossfade">) {
  return state.gapless || state.crossfade > 0;
}

/** Computes the deck that should be preloaded after the current track. */
export function resolveNativeNextTarget(state: TransitionState): NativeNextTarget | null {
  const current = state.current;
  if (!current || state.queue.length === 0 || !isTransitionEnabled(state)) return null;

  let currentIndex = state.index;
  if (currentIndex < 0 || currentIndex >= state.queue.length) {
    currentIndex = state.queue.findIndex((track) => track.id === current.id);
  }
  if (currentIndex < 0) return null;

  if (state.repeat === "one") {
    return {
      trackId: current.id,
      track: current,
      index: currentIndex,
      shuffleOrder: state.shuffleOrder,
      shufflePosition: state.shuffle ? state.shufflePosition : -1,
    };
  }

  const move = resolveNextQueueMove(state, { manual: false });
  if (move.kind !== "play") return null;
  const track = state.queue[move.index];
  if (!track) return null;
  return {
    trackId: track.id,
    track,
    index: move.index,
    shuffleOrder: move.shuffleOrder,
    shufflePosition: move.shufflePosition,
  };
}

/**
 * Resolves metadata/navigation for a track id reported by the native engine.
 * Prefers the exact target that was preloaded, then falls back to the queue.
 */
export function resolveTransitionTarget(
  state: TransitionState,
  trackId: string,
  preloaded?: NativeNextTarget | null,
): NativeNextTarget | null {
  if (preloaded?.trackId === trackId) return preloaded;
  const next = resolveNativeNextTarget(state);
  if (next?.trackId === trackId) return next;

  if (state.current?.id === trackId) {
    const index =
      state.index >= 0 && state.index < state.queue.length
        ? state.index
        : Math.max(0, state.queue.findIndex((track) => track.id === trackId));
    return {
      trackId,
      track: state.current,
      index,
      shuffleOrder: state.shuffleOrder,
      shufflePosition: state.shuffle ? state.shufflePosition : -1,
    };
  }

  const index = state.queue.findIndex((track) => track.id === trackId);
  if (index < 0) return null;
  const track = state.queue[index];
  const shufflePosition = state.shuffle ? state.shuffleOrder.indexOf(index) : -1;
  return {
    trackId,
    track,
    index,
    shuffleOrder: state.shuffle ? state.shuffleOrder : [],
    shufflePosition,
  };
}

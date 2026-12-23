import { setSetting } from "@/lib/user-settings";
import { clamp } from "./helpers";
import { usePlayerStore } from "./store";

export const RESUME_POSITIONS_SETTING = "player_resume_positions";
const MAX_RESUME_POSITIONS = 400;

let resumePositions: Record<string, number> = {};
let resumePersistChain: Promise<void> = Promise.resolve();
let resumePersistTimer: ReturnType<typeof setTimeout> | undefined;
let resumeFlushTimer: ReturnType<typeof setInterval> | undefined;

function parseResumePositions(raw: string | null): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const positions: Record<string, number> = {};
    for (const [trackId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        !trackId ||
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0.5
      ) {
        continue;
      }
      positions[trackId] = Math.round(value * 10) / 10;
    }
    return positions;
  } catch {
    return {};
  }
}

export function initializeResumePositions(raw: string | null) {
  resumePositions = parseResumePositions(raw);
}

function persistResumePositions() {
  const snapshot = JSON.stringify(resumePositions);
  resumePersistChain = resumePersistChain
    .catch(() => undefined)
    .then(() => setSetting(RESUME_POSITIONS_SETTING, snapshot))
    .catch(() => undefined);
}

function scheduleResumePositionsPersist() {
  if (resumePersistTimer) clearTimeout(resumePersistTimer);
  resumePersistTimer = setTimeout(() => {
    resumePersistTimer = undefined;
    persistResumePositions();
  }, 250);
}

export function flushResumePositions() {
  if (resumePersistTimer) {
    clearTimeout(resumePersistTimer);
    resumePersistTimer = undefined;
  }
  persistResumePositions();
}

export function clearResumePosition(trackId: string) {
  if (!trackId || !(trackId in resumePositions)) return;
  delete resumePositions[trackId];
  scheduleResumePositionsPersist();
}

export function setResumePosition(trackId: string, seconds: number) {
  if (!trackId) return;
  if (!Number.isFinite(seconds) || seconds < 0.5) {
    clearResumePosition(trackId);
    return;
  }
  const rounded = Math.round(seconds * 10) / 10;
  if (resumePositions[trackId] === rounded) return;
  // Re-insert so the object's key order doubles as recency for pruning.
  delete resumePositions[trackId];
  resumePositions[trackId] = rounded;
  const keys = Object.keys(resumePositions);
  if (keys.length > MAX_RESUME_POSITIONS) {
    for (const key of keys.slice(0, keys.length - MAX_RESUME_POSITIONS)) {
      delete resumePositions[key];
    }
  }
  scheduleResumePositionsPersist();
}

export function getResumePosition(trackId: string, duration = 0): number {
  const raw = resumePositions[trackId];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0.5) return 0;
  if (duration > 0) return clamp(raw, 0, Math.max(0, duration - 0.25));
  return raw;
}

/** Saves the current playhead for pause/exit and periodic crash recovery. */
export function rememberCurrentPosition() {
  const state = usePlayerStore.getState();
  if (!state.current) return;
  const duration = state.duration > 0 ? state.duration : state.current.duration;
  if (!Number.isFinite(state.currentTime) || state.currentTime < 0.5) return;
  // A finished track has already been cleared and must restart from zero.
  if (duration > 0 && state.currentTime >= duration - 0.25) return;
  setResumePosition(state.current.id, state.currentTime);
}

export function ensureResumeFlushTimer() {
  if (resumeFlushTimer) return;
  resumeFlushTimer = setInterval(() => {
    const state = usePlayerStore.getState();
    if (!state.isPlaying || !state.current) return;
    if (!Number.isFinite(state.currentTime) || state.currentTime < 0.5) return;
    setResumePosition(state.current.id, state.currentTime);
  }, 5000);
}

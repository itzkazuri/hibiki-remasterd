import { addListeningTime, recordTrackPlay } from "@/lib/listening-stats";
import type { Track } from "@/lib/media";
import { useStatsStore } from "@/lib/stats-store";
import { isNativeAudioActive, runtime } from "./runtime";
import { usePlayerStore } from "./store";

// Listening statistics session: track which item is currently producing audio
// and accumulate wall-clock time only while it is actually playing.
let statsTrack: Track | null = null;
let statsClockStartedAt: number | null = null;
let statsPendingSeconds = 0;
let statsPlayRecorded = false;
let statsFlushTimer: ReturnType<typeof setInterval> | undefined;

function accumulateStatsClock() {
  if (statsClockStartedAt === null) return;
  const elapsed = (performance.now() - statsClockStartedAt) / 1000;
  statsClockStartedAt = null;
  if (Number.isFinite(elapsed) && elapsed > 0) {
    // Cap a single segment so a suspended machine does not add hours of silence.
    statsPendingSeconds += Math.min(elapsed, 300);
  }
}

function flushStatsTime(force = false) {
  if (!statsTrack) return;
  if (statsPendingSeconds < (force ? 0.25 : 4)) return;
  const trackPath = statsTrack.path;
  const seconds = Math.round(statsPendingSeconds * 1000) / 1000;
  statsPendingSeconds = 0;
  if (seconds <= 0 || seconds > 86_400) return;
  void addListeningTime(trackPath, seconds)
    .then(() => useStatsStore.getState().touch())
    .catch(() => {
      // Listening stats are best-effort and must never interrupt playback.
    });
}

export function ensureStatsFlushTimer() {
  if (statsFlushTimer) return;
  statsFlushTimer = setInterval(() => {
    if (statsClockStartedAt === null) return;
    accumulateStatsClock();
    flushStatsTime(false);
    if (!statsTrack) return;
    const state = usePlayerStore.getState();
    const stillPlaying = isNativeAudioActive()
      ? runtime.nativePlaying
      : runtime.activeEngine === "midi"
        ? state.isPlaying && !state.loading
        : Boolean(runtime.audio && !runtime.audio.paused && !runtime.audio.ended);
    if (stillPlaying) statsClockStartedAt = performance.now();
  }, 5000);
}

export function stopStatsClock(forceFlush = true) {
  accumulateStatsClock();
  if (forceFlush) flushStatsTime(true);
}

export function resetStatsPlayRecorded() {
  statsPlayRecorded = false;
}

export function endStatsSession() {
  accumulateStatsClock();
  flushStatsTime(true);
  statsTrack = null;
  statsPendingSeconds = 0;
  statsPlayRecorded = false;
}

export function handleStatsPlaying() {
  const current = usePlayerStore.getState().current;
  if (!current) return;
  if (!statsTrack || statsTrack.path !== current.path) {
    statsTrack = current;
    statsPendingSeconds = 0;
    statsPlayRecorded = false;
    statsClockStartedAt = null;
  }
  if (!statsPlayRecorded) {
    statsPlayRecorded = true;
    useStatsStore.getState().notifyPlayed(current);
    void recordTrackPlay(current).catch(() => {
      // A failed stats write must not affect playback.
    });
  }
  if (statsClockStartedAt === null) {
    statsClockStartedAt = performance.now();
  }
}

import { invoke } from "@tauri-apps/api/core";
import { mediaErrorMessage } from "./helpers";
import { handleNativeTrackTransition, handleTrackEnded } from "./playback";
import {
  invalidateNativePreload,
  isNativeAudioActive,
  runtime,
  USE_NATIVE_AUDIO,
} from "./runtime";
import { resetStatsPlayRecorded, stopStatsClock } from "./stats-clock";
import { usePlayerStore } from "./store";
import type { NativePlaybackStatus, PlayerState } from "./types";

let nativePollTimer: ReturnType<typeof setInterval> | undefined;
let nativePollInFlight = false;

export function ensureNativePolling() {
  if (!USE_NATIVE_AUDIO || nativePollTimer) return;
  nativePollTimer = setInterval(() => {
    void pollNativeStatus();
  }, 200);
}

async function pollNativeStatus() {
  if (
    !isNativeAudioActive() ||
    !runtime.loadedTrackId ||
    runtime.nativePendingPlayId ||
    nativePollInFlight
  ) {
    return;
  }
  const expectedTrackId = runtime.loadedTrackId;
  nativePollInFlight = true;
  try {
    const status = await invoke<NativePlaybackStatus>("playback_status");
    if (!isNativeAudioActive() || runtime.loadedTrackId !== expectedTrackId) return;
    const revisionChanged =
      typeof status.revision === "number" &&
      runtime.nativeRevision !== null &&
      status.revision !== runtime.nativeRevision;
    if (revisionChanged) {
      if (!status.trackId || !handleNativeTrackTransition(status)) {
        if (typeof status.revision === "number") runtime.nativeRevision = status.revision;
        if (status.trackId) {
          // The engine handed over to a track the frontend no longer knows
          // (for example its queue was removed mid-preload). Stop the stale
          // deck instead of polling a track with no metadata forever.
          stopStatsClock(true);
          runtime.nativePlaying = false;
          runtime.loadedTrackId = null;
          await stopNativePlayback();
          usePlayerStore.setState({ isPlaying: false, loading: false });
        }
        return;
      }
    } else if (status.trackId !== expectedTrackId) {
      return;
    }

    const currentTrackId = status.trackId;
    if (!currentTrackId) return;
    const state = usePlayerStore.getState();
    if (state.current?.id !== currentTrackId) return;
    if (status.ended && runtime.nativeEndedTrackId === currentTrackId) return;

    const patch: Partial<PlayerState> = {};
    if (Number.isFinite(status.position)) patch.currentTime = Math.max(0, status.position);
    if (Number.isFinite(status.duration) && status.duration > 0 && status.duration !== state.duration) {
      patch.duration = status.duration;
    }
    runtime.nativePlaying = status.playing && !status.ended && !status.error;
    if (Object.keys(patch).length > 0) usePlayerStore.setState(patch);

    if (status.error) {
      if (runtime.nativeEndedTrackId !== currentTrackId) {
        runtime.nativeEndedTrackId = currentTrackId;
        invalidateNativePreload();
        stopStatsClock(true);
        runtime.loadedTrackId = null;
        runtime.nativePlaying = false;
        usePlayerStore.setState({
          isPlaying: false,
          loading: false,
          error: mediaErrorMessage(),
          errorDetail: status.error,
        });
      }
      return;
    }
    if (status.ended) {
      runtime.nativeEndedTrackId = currentTrackId;
      runtime.nativePlaying = false;
      stopStatsClock(true);
      resetStatsPlayRecorded();
      handleTrackEnded();
    }
  } catch {
    // Status polling is best-effort; a later tick will recover.
  } finally {
    nativePollInFlight = false;
  }
}

export async function stopNativePlayback() {
  if (!USE_NATIVE_AUDIO) return;
  runtime.nativePlaying = false;
  runtime.nativeEndedTrackId = null;
  runtime.nativePendingPlayId = null;
  const playToken = ++runtime.nativePlayRequestId;
  const token = invalidateNativePreload();
  try {
    await invoke("playback_stop", { token, playToken });
  } catch {
    // Stopping is best-effort when switching engines.
  }
}

export function syncNativeAudioSettings(volume: number, muted: boolean) {
  if (!USE_NATIVE_AUDIO) return;
  void invoke("playback_set_volume", { volume }).catch(() => {
    // The native engine may not be ready yet; settings are re-synced on play.
  });
  void invoke("playback_set_muted", { muted }).catch(() => {
    // Ignore transient IPC failures for best-effort setting sync.
  });
}

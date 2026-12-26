import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCachedCover, loadCoverArt } from "@/lib/cover-cache";
import { translate } from "@/lib/i18n";
import { logError } from "@/lib/logger";
import type { Track } from "@/lib/media";
import { isMidiTrack } from "@/lib/midi-player";
import { syncMediaControls } from "@/lib/media-controls";
import { prepareYtStream } from "@/lib/ytmusic";
import { ensureAudio } from "./audio";
import { clamp, mediaErrorMessage, SOURCE_UNAVAILABLE } from "./helpers";
import { updateMediaSession, updatePositionState } from "./media-session";
import { disposeMidiIfUnused, ensureMidiPlayer } from "./midi";
import { ensureNativePolling, stopNativePlayback } from "./native-audio";
import { resolveNextQueueMove } from "./queue";
import { clearResumePosition, setResumePosition } from "./resume";
import {
  invalidateNativePreload,
  isNativeAudioActive,
  runtime,
  USE_NATIVE_AUDIO,
} from "./runtime";
import {
  endStatsSession,
  ensureStatsFlushTimer,
  handleStatsPlaying,
} from "./stats-clock";
import { usePlayerStore } from "./store";
import { resolveTransitionTarget } from "./transitions-core";
import { syncNativePreload } from "./transitions";
import type { NativePlaybackStatus } from "./types";

async function resolveTrackUrl(track: Track): Promise<{ url: string; duration?: number }> {
  if (isTauri() && track.source === "youtube") {
    if (!track.videoId) {
      throw new Error(translate("errors:player.videoIdMissing"));
    }
    const stream = await prepareYtStream(track.id, track.videoId);
    return { url: stream.url, duration: stream.duration ?? undefined };
  }
  if (isTauri()) {
    return { url: await invoke<string>("audio_url", { trackId: track.id }) };
  }
  return { url: track.path };
}

/**
 * Points the audio element (or lightweight Tone.js MIDI player for .mid/.midi)
 * at the track's stream. Returns `false` when a newer track request superseded this one.
 */
async function loadAudioSource(track: Track): Promise<boolean> {
  const isMidi = track.source !== "youtube" && isMidiTrack(track.path);
  const requestId = ++runtime.sourceRequestId;

  if (isMidi) {
    runtime.pendingAudioSeek = null;
    if (runtime.audio) {
      runtime.audio.pause();
      runtime.audio.removeAttribute("src");
      runtime.audio.load();
    }
    const player = ensureMidiPlayer();
    if (runtime.loadedTrackId === track.id && runtime.activeEngine === "midi") return true;

    if (USE_NATIVE_AUDIO) {
      await stopNativePlayback();
      if (requestId !== runtime.sourceRequestId) return false;
      runtime.loadedTrackId = null;
    }

    const { url } = await resolveTrackUrl(track);
    if (requestId !== runtime.sourceRequestId) return false;
    await player.load(url);
    if (requestId !== runtime.sourceRequestId) return false;
    runtime.activeEngine = "midi";
    runtime.loadedTrackId = track.id;
    return true;
  }

  disposeMidiIfUnused();
  runtime.activeEngine = "audio";

  if (USE_NATIVE_AUDIO) {
    if (runtime.loadedTrackId === track.id) return true;
    await stopNativePlayback();
    if (requestId !== runtime.sourceRequestId) return false;
    runtime.loadedTrackId = null;

    if (track.source === "youtube") {
      if (!track.videoId) {
        throw new Error(translate("errors:player.videoIdMissing"));
      }
      const stream = await prepareYtStream(track.id, track.videoId);
      if (requestId !== runtime.sourceRequestId) return false;
      const state = usePlayerStore.getState();
      if (
        state.current?.id === track.id &&
        typeof stream.duration === "number" &&
        stream.duration > 0 &&
        !(state.duration > 0)
      ) {
        usePlayerStore.setState({ duration: stream.duration });
        updatePositionState();
      }
    }

    runtime.loadedTrackId = track.id;
    runtime.nativeEndedTrackId = null;
    return true;
  }

  const element = ensureAudio();
  if (runtime.loadedTrackId === track.id && element.getAttribute("src")) return true;

  runtime.pendingAudioSeek = null;
  element.pause();

  const resolved = await resolveTrackUrl(track);
  if (requestId !== runtime.sourceRequestId) return false;
  if (track.source === "youtube") {
    const state = usePlayerStore.getState();
    if (
      state.current?.id === track.id &&
      typeof resolved.duration === "number" &&
      resolved.duration > 0 &&
      !(state.duration > 0)
    ) {
      usePlayerStore.setState({ duration: resolved.duration });
      updatePositionState();
    }
  }

  element.src = resolved.url;
  element.load();
  runtime.loadedTrackId = track.id;
  return true;
}

export async function startPlayback(track: Track, startAt = 0) {
  const startPosition =
    Number.isFinite(startAt) && startAt > 0 ? startAt : 0;
  usePlayerStore.setState({ isPlaying: true, loading: true, error: null });

  let ready: boolean;
  try {
    ready = await loadAudioSource(track);
  } catch (error) {
    if (usePlayerStore.getState().current?.id !== track.id) return;
    const detail = error instanceof Error ? error.message : String(error);
    logError("web:player", error, `Failed to load audio for track '${track.id}'`);
    if (track.source === "youtube") {
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error:
          detail || translate("errors:player.youtubeFailed"),
        errorDetail: null,
      });
    } else {
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error: translate(SOURCE_UNAVAILABLE),
        errorDetail: detail,
      });
    }
    return;
  }
  if (!ready || usePlayerStore.getState().current?.id !== track.id) return;

  if (runtime.activeEngine === "midi") {
    try {
      const player = ensureMidiPlayer();
      if (startPosition > 0 && runtime.loadedTrackId === track.id) {
        if (Math.abs(player.getCurrentTime() - startPosition) > 0.05) {
          player.seek(startPosition);
        }
        usePlayerStore.setState({ currentTime: startPosition });
        syncMediaControls();
      }
      await player.play();
      if (usePlayerStore.getState().current?.id !== track.id) return;
      usePlayerStore.setState({ isPlaying: true, loading: false, error: null, errorDetail: null });
      handleStatsPlaying();
    } catch (error) {
      if (usePlayerStore.getState().current?.id !== track.id) return;
      logError("web:player", error, `Failed to play MIDI track '${track.id}'`);
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error: mediaErrorMessage(),
        errorDetail: String(error),
      });
    }
    return;
  }

  if (USE_NATIVE_AUDIO) {
    const token = invalidateNativePreload();
    const playRequestId = ++runtime.nativePlayRequestId;
    runtime.nativePendingPlayId = track.id;
    try {
      const status = await invoke<NativePlaybackStatus>("playback_play", {
        trackId: track.id,
        position: startPosition > 0 ? startPosition : null,
        token,
        playToken: playRequestId,
      });
      // A newer play, stop, or engine switch superseded this response.
      if (runtime.nativePlayRequestId !== playRequestId) return;
      runtime.nativePendingPlayId = null;
      if (usePlayerStore.getState().current?.id !== track.id) return;
      if (Number.isFinite(status.duration) && status.duration > 0) {
        usePlayerStore.setState({ duration: status.duration });
      }
      runtime.nativePlaying = !status.ended && !status.error;
      runtime.nativeEndedTrackId = null;
      runtime.nativeRevision =
        typeof status.revision === "number" ? status.revision : null;
      usePlayerStore.setState({
        currentTime: Number.isFinite(status.position)
          ? Math.max(0, status.position)
          : startPosition,
        isPlaying: true,
        loading: false,
        error: null,
        errorDetail: null,
      });
      ensureStatsFlushTimer();
      ensureNativePolling();
      handleStatsPlaying();
      syncNativePreload(usePlayerStore.getState());
    } catch (error) {
      if (runtime.nativePlayRequestId !== playRequestId) return;
      runtime.nativePendingPlayId = null;
      if (usePlayerStore.getState().current?.id !== track.id) return;
      const detail = error instanceof Error ? error.message : String(error);
      logError("web:player", error, `Native playback failed for track '${track.id}'`);
      runtime.nativePlaying = false;
      let message = mediaErrorMessage();
      if (detail.includes("Audio unavailable")) {
        message = translate("errors:player.audioUnavailable");
      } else if (detail.includes("Track not found in the current library")) {
        message = translate(SOURCE_UNAVAILABLE);
      }
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error: message,
        errorDetail: detail,
      });
    }
    return;
  }

  let element: HTMLAudioElement;
  try {
    element = ensureAudio();
  } catch (error) {
    logError("web:player", error, `Failed to initialize the audio engine for track '${track.id}'`);
    usePlayerStore.setState({
      isPlaying: false,
      loading: false,
      error: String(error),
    });
    return;
  }

  if (startPosition > 0) {
    runtime.pendingAudioSeek = startPosition;
    if (element.readyState >= 1) {
      const target =
        Number.isFinite(element.duration) && element.duration > 0
          ? clamp(startPosition, 0, element.duration)
          : startPosition;
      try {
        element.currentTime = target;
        runtime.pendingAudioSeek = null;
        usePlayerStore.setState({ currentTime: target });
      } catch {
        // Keep pendingAudioSeek so loadedmetadata retries the restore.
      }
    }
  }

  try {
    const promise = element.play();
    if (promise) {
      promise.catch((error: unknown) => {
        const name = (error as { name?: string } | null)?.name;
        // AbortError is expected when the user switches tracks quickly.
        if (name === "AbortError") return;
        if (usePlayerStore.getState().current?.id !== track.id) return;
        logError("web:player", error, `Audio playback failed for track '${track.id}'`);
        usePlayerStore.setState({
          isPlaying: false,
          loading: false,
          error: mediaErrorMessage(),
          errorDetail: String(error),
        });
      });
    }
  } catch (error) {
    logError("web:player", error, `Audio playback failed to start for track '${track.id}'`);
    usePlayerStore.setState({
      isPlaying: false,
      loading: false,
      error: mediaErrorMessage(),
      errorDetail: String(error),
    });
  }
}

/** Returns the cached cover immediately and fetches it in the background if needed. */
export function resolveLocalCover(track: Track, requestId: number): string | null {
  const cached = getCachedCover(track.path);
  if (cached !== undefined || !isTauri()) return cached ?? null;

  void loadCoverArt(track.path)
    .then((cover) => {
      const state = usePlayerStore.getState();
      if (requestId !== runtime.coverRequestId || state.current?.id !== track.id) return;
      usePlayerStore.setState({ cover });
      updateMediaSession();
    })
    .catch(() => {
      // Cover art is optional; the gradient artwork stays as fallback.
    });
  return null;
}

export type QueueNavigation = {
  shuffleOrder: number[];
  shufflePosition: number;
};

export function loadTrack(
  track: Track,
  index: number,
  queue: Track[],
  navigation: QueueNavigation,
) {
  endStatsSession();
  runtime.coverRequestId += 1;
  const requestId = runtime.coverRequestId;
  const cover =
    track.source === "youtube"
      ? (track.thumbnail ?? null)
      : resolveLocalCover(track, requestId);
  // Saved positions are only for restoring the last-played song at startup.
  // A track the user picks (or skips to) always starts from the beginning.
  clearResumePosition(track.id);
  usePlayerStore.setState({
    current: track,
    queue,
    index,
    shuffleOrder: navigation.shuffleOrder,
    shufflePosition: navigation.shufflePosition,
    currentTime: 0,
    duration: track.duration,
    cover,
    error: null,
    errorDetail: null,
  });
  updateMediaSession();
  // The store subscription skips snapshots whose signature did not change
  // (for example repeat-all replaying a one-track queue), so push the reset
  // position explicitly for native MPRIS / media session progress bars.
  syncMediaControls();

  startPlayback(track, 0);
}

export function handleTrackEnded() {
  const state = usePlayerStore.getState();
  if (!state.current) return;

  // A finished song should start from the beginning next time it is played.
  clearResumePosition(state.current.id);

  if (state.repeat === "one") {
    if (runtime.activeEngine === "midi" && runtime.midiPlayer) {
      runtime.midiPlayer.seek(0);
    } else if (runtime.audio && !isNativeAudioActive()) {
      runtime.audio.currentTime = 0;
    }
    usePlayerStore.setState({ currentTime: 0 });
    // Repeat-one keeps the same track key/playing state, so notify native
    // media controls of the jump back to 0 instead of leaving progress at end.
    syncMediaControls();
    startPlayback(state.current, 0);
    return;
  }

  if (state.queue.length === 0) {
    usePlayerStore.setState({ isPlaying: false, loading: false });
    return;
  }

  const move = resolveNextQueueMove(state, { manual: false });
  if (move.kind === "stop") {
    usePlayerStore.setState({ isPlaying: false, loading: false });
    return;
  }

  loadTrack(state.queue[move.index], move.index, state.queue, {
    shuffleOrder: move.shuffleOrder,
    shufflePosition: move.shufflePosition,
  });
}

/**
 * Applies an automatic native deck handover (gapless or crossfade). The Rust
 * engine kept the old/new audio contiguous, so the frontend only updates
 * metadata, statistics, cover art, and queues the following preload.
 */
export function handleNativeTrackTransition(status: NativePlaybackStatus): boolean {
  if (!status.trackId) return false;
  const state = usePlayerStore.getState();
  const preloaded =
    runtime.nativePreloadTarget?.trackId === status.trackId
      ? runtime.nativePreloadTarget
      : runtime.nativePreloadHistory[status.trackId];
  const target = resolveTransitionTarget(state, status.trackId, preloaded ?? null);
  if (!target) return false;

  runtime.nativeRevision =
    typeof status.revision === "number" ? status.revision : runtime.nativeRevision;
  invalidateNativePreload();
  runtime.nativeEndedTrackId = null;
  runtime.loadedTrackId = target.trackId;

  endStatsSession();
  if (state.current) clearResumePosition(state.current.id);
  clearResumePosition(target.trackId);

  runtime.coverRequestId += 1;
  const coverRequestId = runtime.coverRequestId;
  const cover =
    target.track.source === "youtube"
      ? (target.track.thumbnail ?? null)
      : resolveLocalCover(target.track, coverRequestId);
  const playing = !status.ended && !status.error && status.playing;

  usePlayerStore.setState({
    current: target.track,
    index: target.index,
    shuffleOrder: target.shuffleOrder,
    shufflePosition: target.shufflePosition,
    currentTime: Number.isFinite(status.position) ? Math.max(0, status.position) : 0,
    duration:
      Number.isFinite(status.duration) && status.duration > 0
        ? status.duration
        : target.track.duration,
    cover,
    isPlaying: playing,
    loading: false,
    error: null,
    errorDetail: null,
  });
  runtime.nativePlaying = playing;
  updateMediaSession();
  syncMediaControls();
  if (!status.error) {
    ensureStatsFlushTimer();
    if (playing) {
      handleStatsPlaying();
    } else if (!status.ended && Number.isFinite(status.position)) {
      setResumePosition(target.trackId, Math.max(0, status.position));
    }
  }
  syncNativePreload(usePlayerStore.getState());
  return true;
}

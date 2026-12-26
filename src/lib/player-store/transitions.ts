import { invoke } from "@tauri-apps/api/core";
import { logError } from "@/lib/logger";
import type { Track } from "@/lib/media";
import { isMidiTrack } from "@/lib/midi-player";
import { prepareYtStream } from "@/lib/ytmusic";
import { runtime, USE_NATIVE_AUDIO } from "./runtime";
import { isTransitionEnabled, resolveNativeNextTarget } from "./transitions-core";
import type { PlayerState } from "./types";

type TransitionStore = {
  getState: () => PlayerState;
  subscribe: (listener: (state: PlayerState) => void) => () => void;
};

function rememberNativeTarget(target: NonNullable<typeof runtime.nativePreloadTarget>) {
  runtime.nativePreloadHistory[target.trackId] = target;
  const keys = Object.keys(runtime.nativePreloadHistory);
  for (const key of keys.slice(0, Math.max(0, keys.length - 8))) {
    delete runtime.nativePreloadHistory[key];
  }
}

function isNativePlayable(track: Track | null): track is Track {
  if (!track) return false;
  if (track.source === "youtube") return Boolean(track.videoId);
  return !isMidiTrack(track.path);
}

/** Sends gapless/crossfade preferences to the native audio engine. */
export async function syncNativeTransitionSettings(state: PlayerState): Promise<void> {
  if (!USE_NATIVE_AUDIO) return;
  try {
    await invoke("playback_set_transition", {
      gapless: state.gapless,
      crossfadeSecs: state.crossfade,
    });
  } catch (error) {
    logError("web:player", error, "Failed to sync gapless/crossfade settings");
  }
}

/**
 * Tells the native engine which track to open next. The engine keeps that
 * deck buffered/inactive until the current song ends (gapless) or reaches the
 * crossfade window, so the handover happens without an IPC round-trip gap.
 */
export function syncNativePreload(state: PlayerState, force = false) {
  if (!USE_NATIVE_AUDIO) return;
  // An explicit play owns the engine and cancels old preloads itself; sending
  // preload commands meanwhile could also advance past the pending play token.
  if (runtime.nativePendingPlayId) return;

  const current = state.current;
  const candidate = resolveNativeNextTarget(state);
  const target =
    isNativePlayable(current) && candidate && isNativePlayable(candidate.track)
      ? candidate
      : null;
  const enabled = Boolean(
    target &&
      isTransitionEnabled(state) &&
      runtime.activeEngine === "audio" &&
      runtime.loadedTrackId === current?.id,
  );
  const key = [
    enabled ? "1" : "0",
    runtime.nativeRevision ?? "",
    runtime.loadedTrackId ?? "",
    current?.id ?? "",
    target?.trackId ?? "",
    target?.index ?? "",
    target?.shufflePosition ?? "",
    target?.shuffleOrder.join(",") ?? "",
  ].join("|");
  if (!force && key === runtime.nativePreloadKey) return;
  runtime.nativePreloadKey = key;
  const requestId = ++runtime.nativePreloadRequestId;

  if (!enabled || !target) {
    runtime.nativePreloadTarget = null;
    void invoke("playback_preload", { trackId: null, token: requestId }).catch(() => {
      // Detaching a preload is best-effort; the engine also clears stale
      // preloads when a new track starts.
    });
    return;
  }

  const targetId = target.trackId;
  const targetTrack = target.track;
  const prepare = async () => {
    if (targetTrack.source === "youtube" && targetTrack.videoId) {
      // Keep any already-installed deck resolvable while the remote stream is
      // negotiated; only replace the target once the new preload is sent.
      await prepareYtStream(targetTrack.id, targetTrack.videoId);
      if (requestId !== runtime.nativePreloadRequestId) return;
    }
    if (requestId !== runtime.nativePreloadRequestId) return;
    runtime.nativePreloadTarget = target;
    rememberNativeTarget(target);
    await invoke("playback_preload", { trackId: targetId, token: requestId });
  };
  void prepare().catch((error) => {
    if (requestId !== runtime.nativePreloadRequestId) return;
    logError("web:player", error, `Failed to preload track '${targetId}'`);
    if (runtime.nativePreloadTarget?.trackId === targetId) {
      runtime.nativePreloadTarget = null;
    }
    runtime.nativePreloadKey = "";
  });
}

/** Re-checks the preload target whenever queue, shuffle, repeat, or track changes. */
export function setupNativeTransitions(store: TransitionStore) {
  if (!USE_NATIVE_AUDIO) return;
  let lastSignature = "";
  store.subscribe((state) => {
    const target = resolveNativeNextTarget(state);
    const signature = [
      state.current?.id ?? "",
      state.gapless ? "1" : "0",
      state.crossfade,
      state.shuffle ? "1" : "0",
      state.repeat,
      runtime.nativeRevision ?? "",
      runtime.loadedTrackId ?? "",
      target?.trackId ?? "",
      target?.index ?? "",
      target?.shufflePosition ?? "",
      target?.shuffleOrder.join(",") ?? "",
    ].join("|");
    if (signature === lastSignature) return;
    lastSignature = signature;
    syncNativePreload(state);
  });
  // Keep TypeScript aware that the getter is part of the store contract while
  // the actual preload is driven by explicit playback events and subscriptions.
  void store.getState;
}

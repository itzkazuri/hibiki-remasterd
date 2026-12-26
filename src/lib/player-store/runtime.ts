import { isTauri } from "@tauri-apps/api/core";
import type { MidiPlayer } from "@/lib/midi-player";
import type { NativeNextTarget } from "./transitions-core";
import type { EngineKind } from "./types";

/** Shared mutable playback state used across the player modules. */
export const runtime = {
  audio: null as HTMLAudioElement | null,
  midiPlayer: null as MidiPlayer | null,
  activeEngine: "audio" as EngineKind,
  coverRequestId: 0,
  sourceRequestId: 0,
  loadedTrackId: null as string | null,
  pendingAudioSeek: null as number | null,
  nativePlaying: false,
  nativeEndedTrackId: null as string | null,
  /** Last native status revision observed by the frontend. */
  nativeRevision: null as number | null,
  /** Track id while an explicit playback_play request is in flight. */
  nativePendingPlayId: null as string | null,
  /** Monotonic id for explicit play/stop requests (ignores preload refreshes). */
  nativePlayRequestId: 0,
  /** Next deck requested from playback_preload, awaiting a native handover. */
  nativePreloadTarget: null as NativeNextTarget | null,
  /** Recent preloaded targets so late handovers still resolve their metadata. */
  nativePreloadHistory: {} as Record<string, NativeNextTarget>,
  nativePreloadKey: "",
  nativePreloadRequestId: 0,
};

export const USE_NATIVE_AUDIO = isTauri();

/**
 * Invalidates in-flight native preload/play requests and returns a newer
 * operation token so late IPC responses cannot override the latest action.
 */
export function invalidateNativePreload(): number {
  runtime.nativePreloadRequestId += 1;
  runtime.nativePreloadTarget = null;
  runtime.nativePreloadKey = "";
  return runtime.nativePreloadRequestId;
}

export function isNativeAudioActive() {
  return USE_NATIVE_AUDIO && runtime.activeEngine === "audio";
}

import { isTauri } from "@tauri-apps/api/core";
import type { MidiPlayer } from "@/lib/midi-player";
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
};

export const USE_NATIVE_AUDIO = isTauri();

export function isNativeAudioActive() {
  return USE_NATIVE_AUDIO && runtime.activeEngine === "audio";
}

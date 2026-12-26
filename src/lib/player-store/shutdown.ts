import { invoke } from "@tauri-apps/api/core";
import { flushResumePositions, rememberCurrentPosition } from "./resume";
import { invalidateNativePreload, runtime, USE_NATIVE_AUDIO } from "./runtime";

let shutdownHooksInstalled = false;

function cleanupPlaybackForExit() {
  rememberCurrentPosition();
  flushResumePositions();
  if (runtime.midiPlayer) {
    runtime.midiPlayer.pause();
    runtime.midiPlayer.dispose();
    runtime.midiPlayer = null;
  }
  if (runtime.audio) {
    runtime.audio.pause();
    runtime.audio.removeAttribute("src");
    runtime.loadedTrackId = null;
  }
  runtime.nativePlaying = false;
  runtime.nativeEndedTrackId = null;
  if (USE_NATIVE_AUDIO) {
    runtime.nativePendingPlayId = null;
    const playToken = ++runtime.nativePlayRequestId;
    const token = invalidateNativePreload();
    void invoke("playback_stop", { token, playToken }).catch(() => {
      // The Rust exit hook also shuts down the native engine.
    });
  }
}

export function installShutdownHooks() {
  if (shutdownHooksInstalled || typeof window === "undefined") return;
  shutdownHooksInstalled = true;
  window.addEventListener("pagehide", cleanupPlaybackForExit);
  window.addEventListener("beforeunload", cleanupPlaybackForExit);
}

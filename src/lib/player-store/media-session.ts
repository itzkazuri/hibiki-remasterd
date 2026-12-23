import { usePlayerStore } from "./store";
import { clamp } from "./helpers";

// On Linux, WebKitGTK exports its own MPRIS player that lacks `SetPosition` and
// mishandles `Seek`. Hibiki's native MPRIS service (`src-tauri/src/media_controls.rs`)
// replaces it: an empty Media Session metadata block stops WebKitGTK from
// registering its duplicate player (it otherwise falls back to the page title).
export const WEB_MEDIA_SESSION_ENABLED =
  typeof navigator !== "undefined" && !/Linux/i.test(navigator.userAgent);

export function suppressWebKitMpris() {
  if (WEB_MEDIA_SESSION_ENABLED) return;
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  if (typeof MediaMetadata === "undefined") return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: "" });
  } catch {
    // If this fails WebKitGTK may still show a second player; native controls keep working.
  }
}

export function updateMediaSession() {
  if (!WEB_MEDIA_SESSION_ENABLED || !("mediaSession" in navigator)) return;
  const { current, cover } = usePlayerStore.getState();
  try {
    if (!current || typeof MediaMetadata === "undefined") {
      navigator.mediaSession.metadata = null;
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.title,
      artist: current.artist,
      album: current.album,
      artwork: cover
        ? [{ src: cover, sizes: "512x512", type: "image/jpeg" }]
        : [],
    });
  } catch {
    // Media Session metadata is optional polish.
  }
}

export function updatePositionState() {
  if (!WEB_MEDIA_SESSION_ENABLED || !("mediaSession" in navigator)) return;
  const { duration } = usePlayerStore.getState();
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState?.({
      duration,
      playbackRate: 1,
      position: clamp(usePlayerStore.getState().currentTime, 0, duration),
    });
  } catch {
    // Ignore unsupported position state.
  }
}

export function setupMediaSession() {
  if (!WEB_MEDIA_SESSION_ENABLED || !("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const register = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      // Some actions are not supported by every webview/desktop environment.
    }
  };

  register("play", () => {
    const state = usePlayerStore.getState();
    if (!state.isPlaying) state.togglePlay();
  });
  register("pause", () => {
    const state = usePlayerStore.getState();
    if (state.isPlaying) state.togglePlay();
  });
  register("previoustrack", () => usePlayerStore.getState().previous());
  register("nexttrack", () => usePlayerStore.getState().next());
  register("seekto", (details) => {
    if (typeof details.seekTime === "number") usePlayerStore.getState().seek(details.seekTime);
  });
}

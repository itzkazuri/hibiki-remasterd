import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { usePlayerStore } from "@/lib/player-store";

type PlayerStore = typeof usePlayerStore;

type MediaControlEvent = {
  action: "play" | "pause" | "playpause" | "next" | "previous" | "stop" | "seek";
  position?: number;
};

type MediaUpdate = {
  hasTrack: boolean;
  trackKey: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  position: number;
  playing: boolean;
  shuffle: boolean;
  repeat: string;
  volume: number;
};

let pushNow: (() => void) | null = null;

function buildUpdate(store: PlayerStore): MediaUpdate {
  const state = store.getState();
  const current = state.current;
  return {
    hasTrack: Boolean(current),
    trackKey: current?.id ?? "",
    title: current?.title ?? "",
    artist: current?.artist ?? "",
    album: current?.album ?? "",
    duration: state.duration > 0 ? state.duration : (current?.duration ?? 0),
    position: state.currentTime,
    playing: state.isPlaying,
    shuffle: state.shuffle,
    repeat: state.repeat,
    volume: state.muted ? 0 : state.volume,
  };
}

function signature(store: PlayerStore) {
  const state = store.getState();
  const current = state.current;
  return [
    current?.id ?? "",
    current?.title ?? "",
    current?.artist ?? "",
    current?.album ?? "",
    current?.duration ?? 0,
    state.duration,
    state.isPlaying ? 1 : 0,
    state.volume,
    state.muted ? 1 : 0,
    state.shuffle ? 1 : 0,
    state.repeat,
  ].join("|");
}

/** Push the current playback snapshot to the native MPRIS service (Linux). */
export function syncMediaControls() {
  pushNow?.();
}

/**
 * Bridges the player store to the Rust MPRIS service (see
 * `src-tauri/src/media_controls.rs`). The service receives metadata/status
 * snapshots and sends media-control actions back as `media-control` events.
 * No-op outside Tauri (plain browser dev server).
 */
export function setupMediaControls(store: PlayerStore): void {
  if (!isTauri() || pushNow) return;

  let lastSignature = signature(store);

  const push = () => {
    lastSignature = signature(store);
    void invoke("update_media_controls", { update: buildUpdate(store) }).catch(() => {
      // Native media controls are optional; playback keeps working without them.
    });
  };
  pushNow = push;

  store.subscribe(() => {
    if (signature(store) !== lastSignature) push();
  });

  // Send the initial snapshot (including restored volume/shuffle/repeat).
  push();

  void listen<MediaControlEvent>("media-control", (event) => {
    const { action, position } = event.payload;
    const state = store.getState();
    switch (action) {
      case "play":
        if (!state.isPlaying) state.togglePlay();
        break;
      case "pause":
        if (state.isPlaying) state.togglePlay();
        break;
      case "playpause":
        state.togglePlay();
        break;
      case "next":
        state.next();
        break;
      case "previous":
        state.previous();
        break;
      case "stop":
        if (state.isPlaying) state.togglePlay();
        state.seek(0);
        break;
      case "seek":
        if (typeof position === "number") state.seek(position);
        break;
    }
  }).catch(() => {
    // Without an event bridge the native controls simply stay read-only.
  });
}

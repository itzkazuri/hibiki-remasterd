import { create } from "zustand";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Track } from "@/lib/media";
import { getSetting, setSetting } from "@/lib/user-settings";
import { setupMediaControls, syncMediaControls } from "@/lib/media-controls";
import { addListeningTime, fetchLastPlayedTrack, listeningStatToTrack, recordTrackPlay } from "@/lib/listening-stats";
import { isMidiTrack, MidiPlayer } from "@/lib/midi-player";
import { useStatsStore } from "@/lib/stats-store";
import { prepareYtStream } from "@/lib/ytmusic";

export type RepeatMode = "off" | "all" | "one";

type PlayerState = {
  current: Track | null;
  queue: Track[];
  index: number;
  isPlaying: boolean;
  loading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  cover: string | null;
  error: string | null;
  /** Lower-level cause (invoke or MediaError code) for troubleshooting. */
  errorDetail: string | null;
  initialized: boolean;

  init: () => Promise<void>;
  playTrack: (track: Track, queue?: Track[]) => void;
  togglePlay: () => void;
  next: () => void;
  previous: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setShuffle: (shuffle: boolean) => void;
  toggleShuffle: () => void;
  setRepeat: (repeat: RepeatMode) => void;
  cycleRepeat: () => void;
};

// On Linux, WebKitGTK exports its own MPRIS player that lacks `SetPosition` and
// mishandles `Seek`. Hibiki's native MPRIS service (`src-tauri/src/media_controls.rs`)
// replaces it: an empty Media Session metadata block stops WebKitGTK from
// registering its duplicate player (it otherwise falls back to the page title).
const WEB_MEDIA_SESSION_ENABLED =
  typeof navigator !== "undefined" && !/Linux/i.test(navigator.userAgent);

function suppressWebKitMpris() {
  if (WEB_MEDIA_SESSION_ENABLED) return;
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  if (typeof MediaMetadata === "undefined") return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: "" });
  } catch {
    // If this fails WebKitGTK may still show a second player; native controls keep working.
  }
}

let audio: HTMLAudioElement | null = null;
let midiPlayer: MidiPlayer | null = null;
let activeEngine: "audio" | "midi" = "audio";
let coverRequestId = 0;
let sourceRequestId = 0;
let loadedTrackId: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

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

function stopStatsClock(forceFlush = true) {
  accumulateStatsClock();
  if (forceFlush) flushStatsTime(true);
}

function endStatsSession() {
  accumulateStatsClock();
  flushStatsTime(true);
  statsTrack = null;
  statsPendingSeconds = 0;
  statsPlayRecorded = false;
}

function handleStatsPlaying() {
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

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function mediaErrorMessage() {
  return "Tidak dapat memutar lagu ini. Format atau codec mungkin tidak didukung sistem.";
}

function persistPreferences() {
  if (typeof window === "undefined") return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const { volume, shuffle, repeat } = usePlayerStore.getState();
    void Promise.all([
      setSetting("player_volume", String(volume)),
      setSetting("player_shuffle", String(shuffle)),
      setSetting("player_repeat", repeat),
    ]).catch(() => {
      // Persisting playback preferences is best-effort.
    });
  }, 300);
}

function updateMediaSession() {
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
      artwork: cover ? [{ src: cover }] : [],
    });
  } catch {
    // Media Session metadata is optional polish.
  }
}

function updatePositionState() {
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

function setupMediaSession() {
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

function ensureAudio() {
  if (audio) return audio;
  if (typeof Audio === "undefined") {
    throw new Error("Audio tidak tersedia di lingkungan ini.");
  }

  const element = new Audio();
  element.preload = "metadata";
  audio = element;

  const state = () => usePlayerStore.getState();

  element.addEventListener("loadedmetadata", () => {
    const duration = Number.isFinite(element.duration)
      ? element.duration
      : (state().current?.duration ?? 0);
    usePlayerStore.setState({ duration, loading: false });
    updatePositionState();
  });

  element.addEventListener("durationchange", () => {
    if (Number.isFinite(element.duration) && element.duration > 0) {
      const current = state().current;
      if (current) {
        usePlayerStore.setState({ duration: element.duration });
      }
    }
  });

  element.addEventListener("timeupdate", () => {
    usePlayerStore.setState({ currentTime: element.currentTime });
  });

  element.addEventListener("play", () => {
    usePlayerStore.setState({ isPlaying: true });
    if (WEB_MEDIA_SESSION_ENABLED && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = "playing";
      } catch {
        // Optional.
      }
    }
  });

  element.addEventListener("pause", () => {
    usePlayerStore.setState({ isPlaying: false, loading: false });
    const active = usePlayerStore.getState().current;
    if (active && loadedTrackId === active.id) stopStatsClock(true);
    if (WEB_MEDIA_SESSION_ENABLED && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = "paused";
      } catch {
        // Optional.
      }
    }
  });

  element.addEventListener("waiting", () => {
    usePlayerStore.setState({ loading: true });
    const active = usePlayerStore.getState().current;
    if (active && loadedTrackId === active.id) stopStatsClock(true);
  });

  element.addEventListener("playing", () => {
    usePlayerStore.setState({ isPlaying: true, loading: false, error: null, errorDetail: null });
    handleStatsPlaying();
  });

  element.addEventListener("canplay", () => {
    usePlayerStore.setState({ loading: false });
  });

  element.addEventListener("ended", () => {
    stopStatsClock(true);
    // The next play (including repeat-one) should count as a new listen.
    statsPlayRecorded = false;
    handleTrackEnded();
  });

  element.addEventListener("error", () => {
    const current = state().current;
    if (!current || !element.getAttribute("src")) return;
    if (loadedTrackId !== current.id) return;
    stopStatsClock(true);
    const code = element.error?.code;
    if (current.source === "youtube") {
      // Drop the resolved stream so the next play attempt fetches a fresh URL.
      loadedTrackId = null;
    }
    usePlayerStore.setState({
      isPlaying: false,
      loading: false,
      error: mediaErrorMessage(),
      errorDetail: code ? `MediaError code ${code}` : undefined,
    });
  });

  const { volume, muted } = state();
  element.volume = volume;
  element.muted = muted;

  if (!statsFlushTimer) {
    statsFlushTimer = setInterval(() => {
      if (statsClockStartedAt === null) return;
      accumulateStatsClock();
      flushStatsTime(false);
      if (statsTrack && audio && !audio.paused && !audio.ended) {
        statsClockStartedAt = performance.now();
      }
    }, 5000);
  }
  return element;
}

const SOURCE_UNAVAILABLE =
  "Lagu tidak dapat diakses dari pustaka. Coba pindai ulang folder musik.";

function ensureMidiPlayer() {
  if (midiPlayer) return midiPlayer;
  midiPlayer = new MidiPlayer({
    onLoadedMetadata: (duration) => {
      usePlayerStore.setState({ duration, loading: false });
      updatePositionState();
    },
    onTimeUpdate: (currentTime) => {
      usePlayerStore.setState({ currentTime });
    },
    onEnded: () => {
      stopStatsClock(true);
      statsPlayRecorded = false;
      handleTrackEnded();
    },
    onError: (message) => {
      stopStatsClock(true);
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error: message,
      });
    },
  });
  const { volume, muted } = usePlayerStore.getState();
  midiPlayer.setVolume(volume);
  midiPlayer.setMuted(muted);
  return midiPlayer;
}

function disposeMidiIfUnused() {
  if (midiPlayer) {
    midiPlayer.dispose();
    midiPlayer = null;
  }
}

async function resolveTrackUrl(track: Track): Promise<{ url: string; duration?: number }> {
  if (isTauri() && track.source === "youtube") {
    if (!track.videoId) {
      throw new Error("ID video YouTube Music tidak tersedia untuk lagu ini.");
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
  const requestId = ++sourceRequestId;

  if (isMidi) {
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    const player = ensureMidiPlayer();
    if (loadedTrackId === track.id && activeEngine === "midi") return true;

    const { url } = await resolveTrackUrl(track);
    if (requestId !== sourceRequestId) return false;
    await player.load(url);
    if (requestId !== sourceRequestId) return false;
    activeEngine = "midi";
    loadedTrackId = track.id;
    return true;
  }

  disposeMidiIfUnused();
  activeEngine = "audio";
  const element = ensureAudio();
  if (loadedTrackId === track.id && element.getAttribute("src")) return true;

  element.pause();

  const resolved = await resolveTrackUrl(track);
  if (requestId !== sourceRequestId) return false;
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
  loadedTrackId = track.id;
  return true;
}

async function startPlayback(track: Track) {
  usePlayerStore.setState({ isPlaying: true, loading: true, error: null });

  let ready: boolean;
  try {
    ready = await loadAudioSource(track);
  } catch (error) {
    if (usePlayerStore.getState().current?.id !== track.id) return;
    const detail = error instanceof Error ? error.message : String(error);
    if (track.source === "youtube") {
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error: detail || "Tidak dapat memutar lagu YouTube Music ini.",
        errorDetail: null,
      });
    } else {
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error: SOURCE_UNAVAILABLE,
        errorDetail: detail,
      });
    }
    return;
  }
  if (!ready || usePlayerStore.getState().current?.id !== track.id) return;

  if (activeEngine === "midi") {
    try {
      await ensureMidiPlayer().play();
      if (usePlayerStore.getState().current?.id !== track.id) return;
      usePlayerStore.setState({ isPlaying: true, loading: false, error: null, errorDetail: null });
      handleStatsPlaying();
    } catch (error) {
      if (usePlayerStore.getState().current?.id !== track.id) return;
      usePlayerStore.setState({
        isPlaying: false,
        loading: false,
        error: mediaErrorMessage(),
        errorDetail: String(error),
      });
    }
    return;
  }

  let element: HTMLAudioElement;
  try {
    element = ensureAudio();
  } catch (error) {
    usePlayerStore.setState({
      isPlaying: false,
      loading: false,
      error: String(error),
    });
    return;
  }

  try {
    const promise = element.play();
    if (promise) {
      promise.catch((error: unknown) => {
        const name = (error as { name?: string } | null)?.name;
        // AbortError is expected when the user switches tracks quickly.
        if (name === "AbortError") return;
        if (usePlayerStore.getState().current?.id !== track.id) return;
        usePlayerStore.setState({
          isPlaying: false,
          loading: false,
          error: mediaErrorMessage(),
          errorDetail: String(error),
        });
      });
    }
  } catch (error) {
    usePlayerStore.setState({
      isPlaying: false,
      loading: false,
      error: mediaErrorMessage(),
      errorDetail: String(error),
    });
  }
}

function loadTrack(track: Track, index: number, queue: Track[]) {
  endStatsSession();
  coverRequestId += 1;
  const requestId = coverRequestId;
  usePlayerStore.setState({
    current: track,
    queue,
    index,
    currentTime: 0,
    duration: track.duration,
    cover: track.source === "youtube" ? (track.thumbnail ?? null) : null,
    error: null,
    errorDetail: null,
  });
  updateMediaSession();

  if (isTauri() && track.source !== "youtube") {
    void invoke<string | null>("read_cover_art", { path: track.path })
      .then((cover) => {
        const state = usePlayerStore.getState();
        if (requestId !== coverRequestId || state.current?.id !== track.id) return;
        usePlayerStore.setState({ cover });
        updateMediaSession();
      })
      .catch(() => {
        // Cover art is optional; the gradient artwork stays as fallback.
      });
  }

  startPlayback(track);
}

function pickRandomIndex(length: number, currentIndex: number) {
  if (length <= 1) return currentIndex;
  let next = currentIndex;
  while (next === currentIndex) {
    next = Math.floor(Math.random() * length);
  }
  return next;
}

function handleTrackEnded() {
  const state = usePlayerStore.getState();
  if (!state.current) return;

  if (state.repeat === "one") {
    if (activeEngine === "midi" && midiPlayer) {
      midiPlayer.seek(0);
    } else if (audio) {
      audio.currentTime = 0;
    }
    startPlayback(state.current);
    return;
  }

  if (state.queue.length === 0) {
    usePlayerStore.setState({ isPlaying: false, loading: false });
    return;
  }

  let nextIndex: number;
  if (state.shuffle) {
    nextIndex = pickRandomIndex(state.queue.length, state.index);
  } else {
    nextIndex = state.index + 1;
    if (nextIndex >= state.queue.length) {
      if (state.repeat === "all") {
        nextIndex = 0;
      } else {
        usePlayerStore.setState({ isPlaying: false, loading: false });
        return;
      }
    }
  }

  loadTrack(state.queue[nextIndex], nextIndex, state.queue);
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  current: null,
  queue: [],
  index: -1,
  isPlaying: false,
  loading: false,
  currentTime: 0,
  duration: 0,
  volume: 0.8,
  muted: false,
  shuffle: false,
  repeat: "off",
  cover: null,
  error: null,
  errorDetail: null,
  initialized: false,

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true });
    try {
      const [savedVolume, savedShuffle, savedRepeat, lastPlayed] = await Promise.all([
        getSetting("player_volume"),
        getSetting("player_shuffle"),
        getSetting("player_repeat"),
        fetchLastPlayedTrack(),
      ]);
      const parsedVolume = savedVolume === null ? Number.NaN : Number(savedVolume);
      const volume = Number.isFinite(parsedVolume) ? clamp(parsedVolume, 0, 1) : get().volume;
      const shuffle = savedShuffle === null ? get().shuffle : savedShuffle === "true";
      const repeat: RepeatMode = shuffle
        ? "off"
        : savedRepeat === "all" || savedRepeat === "one"
          ? savedRepeat
          : "off";
      set({ volume, shuffle, repeat });
      if (audio) audio.volume = volume;
      if (midiPlayer) midiPlayer.setVolume(volume);

      if (lastPlayed && get().current === null) {
        const track = listeningStatToTrack(lastPlayed);
        if (track) {
          const coverReq = ++coverRequestId;
          set({
            current: track,
            queue: [track],
            index: 0,
            currentTime: 0,
            duration: track.duration,
            isPlaying: false,
            cover: track.source === "youtube" ? (track.thumbnail ?? null) : null,
            error: null,
            errorDetail: null,
          });
          updateMediaSession();
          if (isTauri() && track.source !== "youtube") {
            void invoke<string | null>("read_cover_art", { path: track.path })
              .then((cover) => {
                const state = usePlayerStore.getState();
                if (coverReq !== coverRequestId || state.current?.id !== track.id) return;
                usePlayerStore.setState({ cover });
                updateMediaSession();
              })
              .catch(() => {
                // Cover art is optional.
              });
          }
        }
      }
    } catch {
      // Keep defaults when preferences cannot be read.
    }
    setupMediaSession();
    suppressWebKitMpris();
    setupMediaControls(usePlayerStore);
    syncMediaControls();
  },

  playTrack: (track, queue) => {
    const existing = get();
    let nextQueue = [...(queue && queue.length > 0 ? queue : [track])];
    let nextIndex = nextQueue.findIndex((item) => item.id === track.id);
    if (nextIndex === -1) {
      nextQueue = [...nextQueue, track];
      nextIndex = nextQueue.length - 1;
    }

    if (existing.current?.id === track.id) {
      set({ queue: nextQueue, index: nextIndex });
      if (!existing.isPlaying) existing.togglePlay();
      return;
    }

    loadTrack(track, nextIndex, nextQueue);
  },

  togglePlay: () => {
    const state = get();
    if (!state.current) return;

    if (activeEngine === "midi" && loadedTrackId === state.current.id && midiPlayer) {
      if (state.isPlaying) {
        midiPlayer.pause();
        stopStatsClock(true);
        set({ isPlaying: false, loading: false });
        return;
      }
      startPlayback(state.current);
      return;
    }

    let element: HTMLAudioElement;
    try {
      element = ensureAudio();
    } catch (error) {
      set({ error: String(error) });
      return;
    }

    if (state.isPlaying) {
      element.pause();
      set({ isPlaying: false, loading: false });
      return;
    }

    if (element.ended) {
      element.currentTime = 0;
      set({ currentTime: 0 });
    }
    startPlayback(state.current);
  },

  next: () => {
    const state = get();
    if (!state.current || state.queue.length === 0) return;

    let nextIndex: number;
    if (state.shuffle) {
      nextIndex = pickRandomIndex(state.queue.length, state.index);
    } else {
      nextIndex = state.index + 1;
      if (nextIndex >= state.queue.length) {
        if (state.repeat === "all") {
          nextIndex = 0;
        } else {
          // Manual "next" on the last track restarts the queue from the top.
          nextIndex = 0;
        }
      }
    }
    loadTrack(state.queue[nextIndex], nextIndex, state.queue);
  },

  previous: () => {
    const state = get();
    if (!state.current || state.queue.length === 0) return;

    if (activeEngine === "midi" && midiPlayer && midiPlayer.getCurrentTime() > 3) {
      midiPlayer.seek(0);
      set({ currentTime: 0 });
      syncMediaControls();
      return;
    }

    const element = audio;
    if (activeEngine === "audio" && element && element.currentTime > 3) {
      element.currentTime = 0;
      set({ currentTime: 0 });
      syncMediaControls();
      return;
    }

    let prevIndex: number;
    if (state.shuffle) {
      prevIndex = pickRandomIndex(state.queue.length, state.index);
    } else {
      prevIndex = state.index - 1;
      if (prevIndex < 0) {
        prevIndex = state.repeat === "all" ? state.queue.length - 1 : 0;
      }
    }
    loadTrack(state.queue[prevIndex], prevIndex, state.queue);
  },

  seek: (seconds) => {
    const state = get();
    if (!state.current) return;
    const max = state.duration > 0 ? state.duration : state.current.duration;
    const target = clamp(seconds, 0, Math.max(0, max));
    if (activeEngine === "midi" && midiPlayer) {
      midiPlayer.seek(target);
    } else if (audio) {
      try {
        audio.currentTime = target;
      } catch {
        // Seeking before metadata is ready may throw; the next update catches up.
      }
    }
    set({ currentTime: target });
    syncMediaControls();
  },

  setVolume: (value) => {
    const volume = clamp(value, 0, 1);
    if (audio) {
      audio.volume = volume;
      audio.muted = false;
    }
    if (midiPlayer) {
      midiPlayer.setVolume(volume);
      midiPlayer.setMuted(false);
    }
    set({ volume, muted: false });
    persistPreferences();
  },

  toggleMute: () => {
    const muted = !get().muted;
    if (audio) audio.muted = muted;
    if (midiPlayer) midiPlayer.setMuted(muted);
    set({ muted });
    persistPreferences();
  },

  setShuffle: (shuffle) => {
    set(shuffle ? { shuffle: true, repeat: "off" } : { shuffle: false });
    persistPreferences();
  },

  toggleShuffle: () => {
    set((state) => {
      const nextShuffle = !state.shuffle;
      return nextShuffle ? { shuffle: true, repeat: "off" } : { shuffle: false };
    });
    persistPreferences();
  },

  setRepeat: (repeat) => {
    set(repeat !== "off" ? { repeat, shuffle: false } : { repeat: "off" });
    persistPreferences();
  },

  cycleRepeat: () => {
    const order: RepeatMode[] = ["off", "all", "one"];
    const next = order[(order.indexOf(get().repeat) + 1) % order.length];
    set(next !== "off" ? { repeat: next, shuffle: false } : { repeat: "off" });
    persistPreferences();
  },
}));

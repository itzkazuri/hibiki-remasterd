import { create } from "zustand";
import { translate } from "@/lib/i18n";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Track } from "@/lib/media";
import { getSetting, setSetting } from "@/lib/user-settings";
import { setupMediaControls, syncMediaControls } from "@/lib/media-controls";
import { addListeningTime, fetchLastPlayedTrack, listeningStatToTrack, recordTrackPlay } from "@/lib/listening-stats";
import { isMidiTrack, MidiPlayer } from "@/lib/midi-player";
import { useStatsStore } from "@/lib/stats-store";
import { prepareYtStream } from "@/lib/ytmusic";
import { getCachedCover, loadCoverArt } from "@/lib/cover-cache";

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

type NativePlaybackStatus = {
  trackId: string | null;
  position: number;
  duration: number;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  error: string | null;
};

const USE_NATIVE_AUDIO = isTauri();
let nativePlaying = false;
let nativeEndedTrackId: string | null = null;
let nativePollTimer: ReturnType<typeof setInterval> | undefined;
let nativePollInFlight = false;

function isNativeAudioActive() {
  return USE_NATIVE_AUDIO && activeEngine === "audio";
}

function ensureNativePolling() {
  if (!USE_NATIVE_AUDIO || nativePollTimer) return;
  nativePollTimer = setInterval(() => {
    void pollNativeStatus();
  }, 200);
}

async function pollNativeStatus() {
  if (!isNativeAudioActive() || !loadedTrackId || nativePollInFlight) return;
  const expectedTrackId = loadedTrackId;
  nativePollInFlight = true;
  try {
    const status = await invoke<NativePlaybackStatus>("playback_status");
    if (!isNativeAudioActive() || loadedTrackId !== expectedTrackId) return;
    if (status.trackId !== expectedTrackId) return;
    const state = usePlayerStore.getState();
    if (state.current?.id !== expectedTrackId) return;
    if (status.ended && nativeEndedTrackId === expectedTrackId) return;

    const patch: Partial<PlayerState> = {};
    if (Number.isFinite(status.position)) patch.currentTime = Math.max(0, status.position);
    if (Number.isFinite(status.duration) && status.duration > 0 && status.duration !== state.duration) {
      patch.duration = status.duration;
    }
    nativePlaying = status.playing && !status.ended && !status.error;
    if (Object.keys(patch).length > 0) usePlayerStore.setState(patch);

    if (status.error) {
      if (nativeEndedTrackId !== expectedTrackId) {
        nativeEndedTrackId = expectedTrackId;
        stopStatsClock(true);
        loadedTrackId = null;
        nativePlaying = false;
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
      nativeEndedTrackId = expectedTrackId;
      nativePlaying = false;
      stopStatsClock(true);
      statsPlayRecorded = false;
      handleTrackEnded();
    }
  } catch {
    // Status polling is best-effort; a later tick will recover.
  } finally {
    nativePollInFlight = false;
  }
}

async function stopNativePlayback() {
  if (!USE_NATIVE_AUDIO) return;
  nativePlaying = false;
  nativeEndedTrackId = null;
  try {
    await invoke("playback_stop");
  } catch {
    // Stopping is best-effort when switching engines.
  }
}

function syncNativeAudioSettings(volume: number, muted: boolean) {
  if (!USE_NATIVE_AUDIO) return;
  void invoke("playback_set_volume", { volume }).catch(() => {
    // The native engine may not be ready yet; settings are re-synced on play.
  });
  void invoke("playback_set_muted", { muted }).catch(() => {
    // Ignore transient IPC failures for best-effort setting sync.
  });
}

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

function ensureStatsFlushTimer() {
  if (statsFlushTimer) return;
  statsFlushTimer = setInterval(() => {
    if (statsClockStartedAt === null) return;
    accumulateStatsClock();
    flushStatsTime(false);
    if (!statsTrack) return;
    const state = usePlayerStore.getState();
    const stillPlaying = isNativeAudioActive()
      ? nativePlaying
      : activeEngine === "midi"
        ? state.isPlaying && !state.loading
        : Boolean(audio && !audio.paused && !audio.ended);
    if (stillPlaying) statsClockStartedAt = performance.now();
  }, 5000);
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
  return translate("errors:player.mediaFormat");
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
      artwork: cover
        ? [{ src: cover, sizes: "512x512", type: "image/jpeg" }]
        : [],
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
    throw new Error(translate("errors:player.audioUnavailable"));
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
    // Drop the loaded source so retrying reloads from scratch (and remote
    // streams fetch a fresh URL) instead of replaying a stale failed buffer.
    loadedTrackId = null;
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

  ensureStatsFlushTimer();
  return element;
}

const SOURCE_UNAVAILABLE = "errors:player.sourceUnavailable";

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
  const requestId = ++sourceRequestId;

  if (isMidi) {
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    const player = ensureMidiPlayer();
    if (loadedTrackId === track.id && activeEngine === "midi") return true;

    if (USE_NATIVE_AUDIO) {
      await stopNativePlayback();
      if (requestId !== sourceRequestId) return false;
      loadedTrackId = null;
    }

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

  if (USE_NATIVE_AUDIO) {
    if (loadedTrackId === track.id) return true;
    await stopNativePlayback();
    if (requestId !== sourceRequestId) return false;
    loadedTrackId = null;

    if (track.source === "youtube") {
      if (!track.videoId) {
        throw new Error(translate("errors:player.videoIdMissing"));
      }
      const stream = await prepareYtStream(track.id, track.videoId);
      if (requestId !== sourceRequestId) return false;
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

    loadedTrackId = track.id;
    nativeEndedTrackId = null;
    return true;
  }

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

  if (USE_NATIVE_AUDIO) {
    try {
      const status = await invoke<NativePlaybackStatus>("playback_play", {
        trackId: track.id,
        position: null,
      });
      if (usePlayerStore.getState().current?.id !== track.id) return;
      if (Number.isFinite(status.duration) && status.duration > 0) {
        usePlayerStore.setState({ duration: status.duration });
      }
      nativePlaying = !status.ended && !status.error;
      nativeEndedTrackId = null;
      usePlayerStore.setState({
        isPlaying: true,
        loading: false,
        error: null,
        errorDetail: null,
      });
      ensureStatsFlushTimer();
      ensureNativePolling();
      handleStatsPlaying();
    } catch (error) {
      if (usePlayerStore.getState().current?.id !== track.id) return;
      const detail = error instanceof Error ? error.message : String(error);
      nativePlaying = false;
      let message = mediaErrorMessage();
      if (detail.includes("Audio tidak tersedia")) {
        message = translate("errors:player.audioUnavailable");
      } else if (detail.includes("tidak ditemukan di pustaka")) {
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

/** Returns the cached cover immediately and fetches it in the background if needed. */
function resolveLocalCover(track: Track, requestId: number): string | null {
  const cached = getCachedCover(track.path);
  if (cached !== undefined || !isTauri()) return cached ?? null;

  void loadCoverArt(track.path)
    .then((cover) => {
      const state = usePlayerStore.getState();
      if (requestId !== coverRequestId || state.current?.id !== track.id) return;
      usePlayerStore.setState({ cover });
      updateMediaSession();
    })
    .catch(() => {
      // Cover art is optional; the gradient artwork stays as fallback.
    });
  return null;
}

function loadTrack(track: Track, index: number, queue: Track[]) {
  endStatsSession();
  coverRequestId += 1;
  const requestId = coverRequestId;
  const cover =
    track.source === "youtube"
      ? (track.thumbnail ?? null)
      : resolveLocalCover(track, requestId);
  usePlayerStore.setState({
    current: track,
    queue,
    index,
    currentTime: 0,
    duration: track.duration,
    cover,
    error: null,
    errorDetail: null,
  });
  updateMediaSession();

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
    } else if (isNativeAudioActive()) {
      usePlayerStore.setState({ currentTime: 0 });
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
      if (USE_NATIVE_AUDIO) {
        await Promise.all([
          invoke("playback_set_volume", { volume }).catch(() => undefined),
          invoke("playback_set_muted", { muted: get().muted }).catch(() => undefined),
        ]);
      }

      if (lastPlayed && get().current === null) {
        const track = listeningStatToTrack(lastPlayed);
        if (track) {
          const coverReq = ++coverRequestId;
          const cover =
            track.source === "youtube"
              ? (track.thumbnail ?? null)
              : resolveLocalCover(track, coverReq);
          set({
            current: track,
            queue: [track],
            index: 0,
            currentTime: 0,
            duration: track.duration,
            isPlaying: false,
            cover,
            error: null,
            errorDetail: null,
          });
          updateMediaSession();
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

    if (USE_NATIVE_AUDIO && activeEngine === "audio") {
      if (state.isPlaying) {
        nativePlaying = false;
        stopStatsClock(true);
        set({ isPlaying: false, loading: false });
        void invoke("playback_pause").catch(() => {
          // Pausing is best-effort if the engine already stopped.
        });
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

    if (
      isNativeAudioActive() &&
      loadedTrackId === state.current.id &&
      state.currentTime > 3
    ) {
      state.seek(0);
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
    } else if (isNativeAudioActive()) {
      if (loadedTrackId === state.current.id) {
        void invoke("playback_seek", { position: target }).catch(() => {
          // Seeking is best-effort while the engine is still opening a source.
        });
      }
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
    syncNativeAudioSettings(volume, false);
    set({ volume, muted: false });
    persistPreferences();
  },

  toggleMute: () => {
    const muted = !get().muted;
    if (audio) audio.muted = muted;
    if (midiPlayer) midiPlayer.setMuted(muted);
    syncNativeAudioSettings(get().volume, muted);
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

import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { getSetting } from "@/lib/user-settings";
import { setupMediaControls, syncMediaControls } from "@/lib/media-controls";
import { fetchLastPlayedTrack, listeningStatToTrack } from "@/lib/listening-stats";
import { ensureAudio } from "./audio";
import { clamp } from "./helpers";
import { setupMediaSession, suppressWebKitMpris, updateMediaSession } from "./media-session";
import { syncNativeAudioSettings } from "./native-audio";
import {
  handleNativeTrackTransition,
  loadTrack,
  resolveLocalCover,
  startPlayback,
} from "./playback";
import {
  resolveNextQueueMove,
  resolvePreviousQueueMove,
  shuffleOrderFrom,
} from "./queue";
import { persistPreferences } from "./preferences";
import {
  clearResumePosition,
  ensureResumeFlushTimer,
  getResumePosition,
  initializeResumePositions,
  rememberCurrentPosition,
  RESUME_POSITIONS_SETTING,
  setResumePosition,
} from "./resume";
import { isNativeAudioActive, runtime, USE_NATIVE_AUDIO } from "./runtime";
import { installShutdownHooks } from "./shutdown";
import { stopStatsClock } from "./stats-clock";
import {
  clampCrossfade,
  CROSSFADE_SETTING,
  DEFAULT_CROSSFADE,
  DEFAULT_GAPLESS,
  GAPLESS_SETTING,
} from "./transitions-core";
import {
  setupNativeTransitions,
  syncNativePreload,
  syncNativeTransitionSettings,
} from "./transitions";
import type { NativePlaybackStatus, PlayerState, RepeatMode } from "./types";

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
  gapless: DEFAULT_GAPLESS,
  crossfade: DEFAULT_CROSSFADE,
  shuffleOrder: [],
  shufflePosition: -1,
  cover: null,
  error: null,
  errorDetail: null,
  initialized: false,

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true });
    try {
      const [
        savedVolume,
        savedShuffle,
        savedRepeat,
        lastPlayed,
        savedResumePositions,
        savedGapless,
        savedCrossfade,
      ] = await Promise.all([
        getSetting("player_volume"),
        getSetting("player_shuffle"),
        getSetting("player_repeat"),
        fetchLastPlayedTrack(),
        getSetting(RESUME_POSITIONS_SETTING),
        getSetting(GAPLESS_SETTING),
        getSetting(CROSSFADE_SETTING),
      ]);
      initializeResumePositions(savedResumePositions);
      const parsedVolume = savedVolume === null ? Number.NaN : Number(savedVolume);
      const volume = Number.isFinite(parsedVolume) ? clamp(parsedVolume, 0, 1) : get().volume;
      const shuffle = savedShuffle === null ? get().shuffle : savedShuffle === "true";
      const repeat: RepeatMode =
        savedRepeat === "all" || savedRepeat === "one" ? savedRepeat : "off";
      const gapless = savedGapless === null ? DEFAULT_GAPLESS : savedGapless !== "false";
      const parsedCrossfade = savedCrossfade === null ? DEFAULT_CROSSFADE : Number(savedCrossfade);
      const crossfade = clampCrossfade(parsedCrossfade);
      set({ volume, shuffle, repeat, gapless, crossfade });
      if (runtime.audio) runtime.audio.volume = volume;
      if (runtime.midiPlayer) runtime.midiPlayer.setVolume(volume);
      if (USE_NATIVE_AUDIO) {
        await Promise.all([
          invoke("playback_set_volume", { volume }).catch(() => undefined),
          invoke("playback_set_muted", { muted: get().muted }).catch(() => undefined),
          syncNativeTransitionSettings(get()),
        ]);
      }

      if (lastPlayed && get().current === null) {
        const track = listeningStatToTrack(lastPlayed);
        if (track) {
          runtime.coverRequestId += 1;
          const coverReq = runtime.coverRequestId;
          const cover =
            track.source === "youtube"
              ? (track.thumbnail ?? null)
              : resolveLocalCover(track, coverReq);
          set({
            current: track,
            queue: [track],
            index: 0,
            shuffleOrder: shuffle ? [0] : [],
            shufflePosition: shuffle ? 0 : -1,
            currentTime: getResumePosition(track.id, track.duration),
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
    ensureResumeFlushTimer();
    installShutdownHooks();
    setupMediaSession();
    suppressWebKitMpris();
    setupMediaControls(usePlayerStore);
    setupNativeTransitions(usePlayerStore);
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
    const shuffleOrder = existing.shuffle
      ? shuffleOrderFrom(nextQueue.length, nextIndex)
      : [];
    const navigation = {
      shuffleOrder,
      shufflePosition: shuffleOrder.length > 0 ? 0 : -1,
    };

    if (existing.current?.id === track.id) {
      set({ queue: nextQueue, index: nextIndex, ...navigation });
      if (!existing.isPlaying) existing.togglePlay();
      return;
    }

    if (existing.current) rememberCurrentPosition();
    loadTrack(track, nextIndex, nextQueue, navigation);
  },

  togglePlay: () => {
    const state = get();
    if (!state.current) return;

    const duration = state.duration > 0 ? state.duration : state.current.duration;
    const startAt = getResumePosition(state.current.id, duration);

    if (runtime.activeEngine === "midi" && runtime.loadedTrackId === state.current.id && runtime.midiPlayer) {
      const player = runtime.midiPlayer;
      if (state.isPlaying) {
        const position = player.getCurrentTime();
        player.pause();
        stopStatsClock(true);
        set({ isPlaying: false, loading: false, currentTime: position });
        setResumePosition(state.current.id, position);
        syncMediaControls();
        return;
      }
      startPlayback(state.current, startAt);
      return;
    }

    if (USE_NATIVE_AUDIO && runtime.activeEngine === "audio") {
      if (state.isPlaying) {
        const trackId = state.current.id;
        runtime.nativePlaying = false;
        stopStatsClock(true);
        set({ isPlaying: false, loading: false });
        setResumePosition(trackId, state.currentTime);
        void invoke<NativePlaybackStatus>("playback_pause")
          .then((status) => {
            const latest = usePlayerStore.getState();
            if (latest.isPlaying) return;
            if (
              status.trackId &&
              status.trackId !== trackId &&
              typeof status.revision === "number" &&
              status.revision !== runtime.nativeRevision &&
              handleNativeTrackTransition(status)
            ) {
              if (!Number.isFinite(status.position)) return;
              const position = Math.max(0, status.position);
              usePlayerStore.setState({ currentTime: position, isPlaying: false });
              setResumePosition(status.trackId, position);
              syncMediaControls();
              return;
            }
            if (latest.current?.id !== trackId) return;
            if (!Number.isFinite(status.position)) return;
            usePlayerStore.setState({
              currentTime: Math.max(0, status.position),
            });
            setResumePosition(trackId, status.position);
            syncMediaControls();
          })
          .catch(() => {
            // Pausing is best-effort if the engine already stopped.
          });
        return;
      }
      startPlayback(state.current, startAt);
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
      const position = Number.isFinite(element.currentTime)
        ? element.currentTime
        : state.currentTime;
      element.pause();
      set({ isPlaying: false, loading: false, currentTime: position });
      setResumePosition(state.current.id, position);
      syncMediaControls();
      return;
    }

    if (element.ended) {
      element.currentTime = 0;
      set({ currentTime: 0 });
      clearResumePosition(state.current.id);
    }
    startPlayback(state.current, getResumePosition(state.current.id, duration));
  },

  next: () => {
    const state = get();
    if (!state.current || state.queue.length === 0) return;

    rememberCurrentPosition();
    const move = resolveNextQueueMove(state, { manual: true });
    if (move.kind === "stop") return;
    loadTrack(state.queue[move.index], move.index, state.queue, {
      shuffleOrder: move.shuffleOrder,
      shufflePosition: move.shufflePosition,
    });
  },

  previous: () => {
    const state = get();
    if (!state.current || state.queue.length === 0) return;

    if (runtime.activeEngine === "midi" && runtime.midiPlayer && runtime.midiPlayer.getCurrentTime() > 3) {
      runtime.midiPlayer.seek(0);
      set({ currentTime: 0 });
      clearResumePosition(state.current.id);
      syncMediaControls();
      return;
    }

    if (
      isNativeAudioActive() &&
      runtime.loadedTrackId === state.current.id &&
      state.currentTime > 3
    ) {
      state.seek(0);
      return;
    }

    const element = runtime.audio;
    if (runtime.activeEngine === "audio" && element && element.currentTime > 3) {
      element.currentTime = 0;
      set({ currentTime: 0 });
      clearResumePosition(state.current.id);
      syncMediaControls();
      return;
    }

    rememberCurrentPosition();
    const move = resolvePreviousQueueMove(state);
    if (move.kind === "stop") return;
    loadTrack(state.queue[move.index], move.index, state.queue, {
      shuffleOrder: move.shuffleOrder,
      shufflePosition: move.shufflePosition,
    });
  },

  seek: (seconds) => {
    const state = get();
    if (!state.current) return;
    const max = state.duration > 0 ? state.duration : state.current.duration;
    const target = clamp(seconds, 0, Math.max(0, max));
    if (runtime.activeEngine === "midi" && runtime.midiPlayer) {
      runtime.midiPlayer.seek(target);
    } else if (isNativeAudioActive()) {
      if (runtime.loadedTrackId === state.current.id) {
        void invoke("playback_seek", { position: target }).catch(() => {
          // Seeking is best-effort while the engine is still opening a source.
        });
      }
    } else if (runtime.audio) {
      try {
        runtime.audio.currentTime = target;
      } catch {
        // Seeking before metadata is ready may throw; the next update catches up.
      }
    }
    set({ currentTime: target });
    if (target < 0.5) clearResumePosition(state.current.id);
    else setResumePosition(state.current.id, target);
    syncMediaControls();
  },

  setVolume: (value) => {
    const volume = clamp(value, 0, 1);
    if (runtime.audio) {
      runtime.audio.volume = volume;
      runtime.audio.muted = false;
    }
    if (runtime.midiPlayer) {
      runtime.midiPlayer.setVolume(volume);
      runtime.midiPlayer.setMuted(false);
    }
    syncNativeAudioSettings(volume, false);
    set({ volume, muted: false });
    persistPreferences();
  },

  toggleMute: () => {
    const muted = !get().muted;
    if (runtime.audio) runtime.audio.muted = muted;
    if (runtime.midiPlayer) runtime.midiPlayer.setMuted(muted);
    syncNativeAudioSettings(get().volume, muted);
    set({ muted });
    persistPreferences();
  },

  setShuffle: (shuffle) => {
    const state = get();
    if (!shuffle) {
      set({ shuffle: false, shuffleOrder: [], shufflePosition: -1 });
      persistPreferences();
      return;
    }
    const order =
      state.current && state.queue.length > 0 && state.index >= 0
        ? shuffleOrderFrom(state.queue.length, state.index)
        : [];
    set({
      shuffle: true,
      shuffleOrder: order,
      shufflePosition: order.length > 0 ? 0 : -1,
    });
    persistPreferences();
  },

  toggleShuffle: () => {
    get().setShuffle(!get().shuffle);
  },

  setRepeat: (repeat) => {
    set({ repeat });
    persistPreferences();
  },

  cycleRepeat: () => {
    const order: RepeatMode[] = ["off", "all", "one"];
    const next = order[(order.indexOf(get().repeat) + 1) % order.length];
    set({ repeat: next });
    persistPreferences();
  },

  setGapless: (gapless) => {
    set({ gapless });
    persistPreferences();
    void syncNativeTransitionSettings(get()).then(() => syncNativePreload(get(), true));
  },

  setCrossfade: (seconds) => {
    set({ crossfade: clampCrossfade(seconds) });
    persistPreferences();
    void syncNativeTransitionSettings(get()).then(() => syncNativePreload(get(), true));
  },
}));

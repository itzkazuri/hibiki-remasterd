import { translate } from "@/lib/i18n";
import { clamp, mediaErrorMessage } from "./helpers";
import { WEB_MEDIA_SESSION_ENABLED, updatePositionState } from "./media-session";
import { handleTrackEnded } from "./playback";
import { setResumePosition } from "./resume";
import { runtime } from "./runtime";
import {
  ensureStatsFlushTimer,
  handleStatsPlaying,
  resetStatsPlayRecorded,
  stopStatsClock,
} from "./stats-clock";
import { usePlayerStore } from "./store";

export function ensureAudio() {
  if (runtime.audio) return runtime.audio;
  if (typeof Audio === "undefined") {
    throw new Error(translate("errors:player.audioUnavailable"));
  }

  const element = new Audio();
  element.preload = "metadata";
  runtime.audio = element;

  const state = () => usePlayerStore.getState();

  element.addEventListener("loadedmetadata", () => {
    const duration = Number.isFinite(element.duration)
      ? element.duration
      : (state().current?.duration ?? 0);
    const pendingSeek = runtime.pendingAudioSeek;
    runtime.pendingAudioSeek = null;
    let restoredPosition = 0;
    if (
      pendingSeek !== null &&
      pendingSeek > 0 &&
      state().current?.id === runtime.loadedTrackId
    ) {
      const target =
        Number.isFinite(element.duration) && element.duration > 0
          ? clamp(pendingSeek, 0, element.duration)
          : pendingSeek;
      try {
        element.currentTime = target;
        restoredPosition = target;
      } catch {
        // Seeking before metadata is ready may fail; playback starts normally.
      }
    }
    usePlayerStore.setState(
      restoredPosition > 0
        ? { duration, loading: false, currentTime: restoredPosition }
        : { duration, loading: false },
    );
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
    if (active && runtime.loadedTrackId === active.id) {
      stopStatsClock(true);
      if (!element.ended && Number.isFinite(element.currentTime)) {
        setResumePosition(active.id, element.currentTime);
      }
    }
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
    if (active && runtime.loadedTrackId === active.id) stopStatsClock(true);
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
    resetStatsPlayRecorded();
    handleTrackEnded();
  });

  element.addEventListener("error", () => {
    const current = state().current;
    if (!current || !element.getAttribute("src")) return;
    if (runtime.loadedTrackId !== current.id) return;
    stopStatsClock(true);
    const code = element.error?.code;
    // Drop the loaded source so retrying reloads from scratch (and remote
    // streams fetch a fresh URL) instead of replaying a stale failed buffer.
    runtime.loadedTrackId = null;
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

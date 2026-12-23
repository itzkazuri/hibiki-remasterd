import { MidiPlayer } from "@/lib/midi-player";
import { updatePositionState } from "./media-session";
import { handleTrackEnded } from "./playback";
import { runtime } from "./runtime";
import { resetStatsPlayRecorded, stopStatsClock } from "./stats-clock";
import { usePlayerStore } from "./store";

export function ensureMidiPlayer() {
  if (runtime.midiPlayer) return runtime.midiPlayer;
  runtime.midiPlayer = new MidiPlayer({
    onLoadedMetadata: (duration) => {
      usePlayerStore.setState({ duration, loading: false });
      updatePositionState();
    },
    onTimeUpdate: (currentTime) => {
      usePlayerStore.setState({ currentTime });
    },
    onEnded: () => {
      stopStatsClock(true);
      resetStatsPlayRecorded();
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
  runtime.midiPlayer.setVolume(volume);
  runtime.midiPlayer.setMuted(muted);
  return runtime.midiPlayer;
}

export function disposeMidiIfUnused() {
  if (runtime.midiPlayer) {
    runtime.midiPlayer.dispose();
    runtime.midiPlayer = null;
  }
}

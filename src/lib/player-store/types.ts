import type { Track } from "@/lib/media";

export type RepeatMode = "off" | "all" | "one";

export type PlayerState = {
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
  /** Seamless handover to the next song at the exact end of the current one. */
  gapless: boolean;
  /** Crossfade overlap in seconds; 0 disables crossfading. */
  crossfade: number;
  /** Queue indices in the active shuffle cycle, starting with the played track. */
  shuffleOrder: number[];
  /** Position in `shuffleOrder` matching the current queue index. */
  shufflePosition: number;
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
  setGapless: (gapless: boolean) => void;
  setCrossfade: (seconds: number) => void;
};

export type NativePlaybackStatus = {
  trackId: string | null;
  position: number;
  duration: number;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  error: string | null;
  revision: number;
};

export type EngineKind = "audio" | "midi";

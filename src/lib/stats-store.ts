import { create } from "zustand";
import type { Track } from "@/lib/media";
import {
  fetchLastPlayedTrack,
  fetchListeningStats,
  type ListeningStats,
  type ListeningTrackStat,
} from "@/lib/listening-stats";

type StatsState = {
  stats: ListeningStats | null;
  lastPlayed: ListeningTrackStat | null;
  loading: boolean;
  error: string | null;
  revision: number;
  lastPlayedInitialized: boolean;
  initLastPlayed: () => Promise<void>;
  loadStats: (folders: string[]) => Promise<void>;
  notifyPlayed: (track: Track) => void;
  touch: () => void;
};

let statsRequestId = 0;

export const useStatsStore = create<StatsState>((set, get) => ({
  stats: null,
  lastPlayed: null,
  loading: false,
  error: null,
  revision: 0,
  lastPlayedInitialized: false,

  initLastPlayed: async () => {
    if (get().lastPlayedInitialized) return;
    set({ lastPlayedInitialized: true });
    const revisionAtStart = get().revision;
    try {
      const lastPlayed = await fetchLastPlayedTrack();
      if (lastPlayed && get().revision === revisionAtStart) set({ lastPlayed });
    } catch {
      // Last played is optional; Home falls back to the first library track.
    }
  },

  loadStats: async (folders) => {
    const requestId = ++statsRequestId;
    set({ loading: get().stats === null, error: null });
    try {
      const stats = await fetchListeningStats(folders, 10);
      if (requestId !== statsRequestId) return;
      set({ stats, loading: false });
    } catch (error) {
      if (requestId !== statsRequestId) return;
      set({
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },

  notifyPlayed: (track) => {
    const previous = get().lastPlayed;
    const now = Date.now();
    const sameTrack = previous?.path === track.path;
    const next: ListeningTrackStat = {
      path: track.path,
      title: track.title,
      artist: track.artist,
      album: track.album,
      duration: track.duration,
      source: track.source === "youtube" ? "youtube" : "local",
      videoId: track.videoId ?? null,
      thumbnail: track.thumbnail ?? null,
      playCount: sameTrack ? (previous?.playCount ?? 0) + 1 : 1,
      listenedSeconds: sameTrack ? (previous?.listenedSeconds ?? 0) : 0,
      lastPlayedAt: now,
    };
    set({ lastPlayed: next, revision: get().revision + 1 });
  },

  touch: () => set((state) => ({ revision: state.revision + 1 })),
}));

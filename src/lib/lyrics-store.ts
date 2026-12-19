import { create } from "zustand";
import type { Track } from "@/lib/media";
import { requestLyrics } from "@/lib/lyrics-client";
import type { ParsedLyrics } from "@/lib/lyrics-core";

export type LyricsStatus = "idle" | "loading" | "ready" | "candidates" | "not-found" | "error";

type LyricsState = {
  open: boolean;
  trackId: string | null;
  status: LyricsStatus;
  /** Currently displayed lyrics (best match or the chosen search result). */
  result: ParsedLyrics | null;
  /** All LRCLIB search hits when no confident match was found. */
  candidates: ParsedLyrics[];
  error: string | null;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  load: (track: Track, options?: { force?: boolean }) => Promise<void>;
  chooseCandidate: (index: number) => void;
  backToCandidates: () => void;
};

/** Guards against out-of-order worker responses when skipping tracks quickly. */
let requestSeq = 0;

export const useLyricsStore = create<LyricsState>((set, get) => ({
  open: false,
  trackId: null,
  status: "idle",
  result: null,
  candidates: [],
  error: null,

  openPanel: () => set({ open: true }),
  closePanel: () => set({ open: false }),
  togglePanel: () => set((state) => ({ open: !state.open })),

  load: async (track, options) => {
    const state = get();
    if (
      !options?.force &&
      state.trackId === track.id &&
      (state.status === "loading" ||
        state.status === "ready" ||
        state.status === "candidates" ||
        state.status === "not-found")
    ) {
      return;
    }

    const seq = ++requestSeq;
    set({
      trackId: track.id,
      status: "loading",
      result: null,
      candidates: [],
      error: null,
    });

    const outcome = await requestLyrics(
      {
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: track.duration,
      },
      { force: options?.force },
    );
    if (seq !== requestSeq) return;

    if (outcome.kind === "found") {
      set({
        status: "ready",
        result: outcome.lyrics,
        candidates: outcome.results && outcome.results.length > 1 ? outcome.results : [],
        error: null,
      });
    } else if (outcome.kind === "candidates") {
      set({
        status: "candidates",
        result: null,
        candidates: outcome.results,
        error: null,
      });
    } else if (outcome.kind === "not-found") {
      set({ status: "not-found", result: null, candidates: [], error: null });
    } else {
      set({ status: "error", result: null, candidates: [], error: outcome.message });
    }
  },

  chooseCandidate: (index) => {
    const candidate = get().candidates[index];
    if (!candidate) return;
    set({ status: "ready", result: candidate, error: null });
  },

  backToCandidates: () => {
    if (get().candidates.length === 0) return;
    set({ status: "candidates", result: null });
  },
}));

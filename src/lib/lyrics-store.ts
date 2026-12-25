import { create } from "zustand";
import type { Track } from "@/lib/media";
import { requestLyrics, requestLyricsSearch } from "@/lib/lyrics-client";
import { logger } from "@/lib/logger";
import { buildLyricsQuery, type ParsedLyrics } from "@/lib/lyrics-core";
import {
  getAppliedLyrics,
  rememberAppliedLyrics,
} from "@/lib/lyrics-cache";

export type LyricsStatus = "idle" | "loading" | "ready" | "candidates" | "not-found" | "error";

type LyricsState = {
  open: boolean;
  trackId: string | null;
  status: LyricsStatus;
  /** Lyrics currently applied to the playing track. */
  result: ParsedLyrics | null;
  /** Usable LRCLIB search hits waiting for the user to apply one. */
  candidates: ParsedLyrics[];
  error: string | null;
  /** Editable free-text query for manual LRCLIB search. */
  query: string;
  /** True only while the manual search form should be visible. */
  searchOpen: boolean;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  /**
   * Loads previously applied lyrics for this track, or automatically fetches
   * synced LRCLIB lyrics from the track metadata when none were applied yet.
   */
  load: (track: Track, options?: { force?: boolean }) => Promise<void>;
  setQuery: (query: string) => void;
  showSearch: () => void;
  hideSearch: () => void;
  search: (query?: string) => Promise<void>;
  chooseCandidate: (index: number) => void;
  backToCandidates: () => void;
};

/** Guards against out-of-order responses when switching tracks or searching again. */
let requestSeq = 0;

export const useLyricsStore = create<LyricsState>((set, get) => ({
  open: false,
  trackId: null,
  status: "idle",
  result: null,
  candidates: [],
  error: null,
  query: "",
  searchOpen: false,

  openPanel: () => set({ open: true }),
  closePanel: () => set({ open: false, searchOpen: false }),
  togglePanel: () =>
    set((state) => (state.open ? { open: false, searchOpen: false } : { open: true })),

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
    const sameTrack = state.trackId === track.id;
    set({
      trackId: track.id,
      status: "loading",
      result: null,
      candidates: [],
      error: null,
      searchOpen: false,
      query: sameTrack && state.query
        ? state.query
        : buildLyricsQuery({ title: track.title, artist: track.artist }),
    });

    const applied = await getAppliedLyrics(track.id).catch(() => null);
    if (seq !== requestSeq || get().trackId !== track.id) return;
    if (applied) {
      set({
        status: "ready",
        result: applied,
        candidates: [],
        error: null,
        searchOpen: false,
      });
      return;
    }

    const outcome = await requestLyrics(
      {
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: track.duration,
      },
      { force: options?.force },
    );
    if (seq !== requestSeq || get().trackId !== track.id) return;
    if (outcome.kind === "error") {
      logger.error(
        "web:lyrics",
        outcome.detail ?? `Lyrics lookup failed for track '${track.id}'.`,
      );
    }

    if (outcome.kind === "found") {
      set({
        status: "ready",
        result: outcome.lyrics,
        candidates: outcome.results && outcome.results.length > 1 ? outcome.results : [],
        error: null,
        searchOpen: false,
      });
    } else if (outcome.kind === "candidates") {
      set({
        status: "candidates",
        result: null,
        candidates: outcome.results,
        error: null,
        searchOpen: true,
      });
    } else if (outcome.kind === "not-found") {
      set({
        status: "not-found",
        result: null,
        candidates: [],
        error: null,
        searchOpen: true,
      });
    } else {
      set({
        status: "error",
        result: null,
        candidates: [],
        error: outcome.message,
        searchOpen: true,
      });
    }
  },

  setQuery: (query) => set({ query }),
  showSearch: () => set({ searchOpen: true }),
  hideSearch: () => set({ searchOpen: false }),

  search: async (query) => {
    const trackId = get().trackId;
    if (!trackId) return;
    const activeQuery = (query ?? get().query).trim();
    if (!activeQuery) {
      set({ query: "" });
      return;
    }

    const seq = ++requestSeq;
    set({
      query: activeQuery,
      status: "loading",
      result: null,
      candidates: [],
      error: null,
      searchOpen: true,
    });

    const outcome = await requestLyricsSearch(activeQuery);
    if (seq !== requestSeq || get().trackId !== trackId) return;
    if (outcome.kind === "error") {
      logger.error(
        "web:lyrics",
        outcome.detail ?? `Lyrics search failed for query '${activeQuery}'.`,
      );
    }

    if (outcome.kind === "candidates") {
      set({
        status: "candidates",
        result: null,
        candidates: outcome.results,
        error: null,
        searchOpen: true,
      });
    } else if (outcome.kind === "found") {
      set({
        status: "ready",
        result: outcome.lyrics,
        candidates: outcome.results ?? [],
        error: null,
        searchOpen: false,
      });
    } else if (outcome.kind === "not-found") {
      set({
        status: "not-found",
        result: null,
        candidates: [],
        error: null,
        searchOpen: true,
      });
    } else {
      set({
        status: "error",
        result: null,
        candidates: [],
        error: outcome.message,
        searchOpen: true,
      });
    }
  },

  chooseCandidate: (index) => {
    const candidate = get().candidates[index];
    if (!candidate) return;
    const trackId = get().trackId;
    set({
      status: "ready",
      result: candidate,
      candidates: get().candidates,
      error: null,
      searchOpen: false,
    });
    if (trackId) {
      void rememberAppliedLyrics(trackId, candidate).catch(() => undefined);
    }
  },

  backToCandidates: () => {
    if (get().candidates.length === 0) return;
    set({ status: "candidates", result: null, searchOpen: false });
  },
}));

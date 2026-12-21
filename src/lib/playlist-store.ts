import { create } from "zustand";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { translate } from "@/lib/i18n";

export type Playlist = {
  id: string;
  name: string;
  /** Absolute paths of the tracks, in playlist order. */
  tracks: string[];
  createdAt: number;
};

type PlaylistState = {
  playlists: Playlist[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
  init: () => Promise<void>;
  create: (name: string) => Promise<Playlist | null>;
  rename: (playlistId: string, name: string) => Promise<Playlist | null>;
  remove: (playlistId: string) => Promise<boolean>;
  addTrack: (playlistId: string, trackPath: string) => Promise<boolean>;
  removeTrack: (playlistId: string, trackPath: string) => Promise<boolean>;
  clearAll: () => Promise<boolean>;
  clearError: () => void;
};

const desktopOnly = () => translate("errors:playlist.desktopOnly");

export const usePlaylistStore = create<PlaylistState>((set, get) => ({
  playlists: [],
  loading: false,
  loaded: false,
  error: null,

  init: async () => {
    if (get().loaded || get().loading) return;
    if (!isTauri()) {
      set({ loaded: true });
      return;
    }
    set({ loading: true, error: null });
    try {
      const playlists = await invoke<Playlist[]>("list_playlists");
      set({ playlists, loading: false, loaded: true });
    } catch (error) {
      set({ loading: false, loaded: true, error: String(error) });
    }
  },

  create: async (name) => {
    if (!isTauri()) {
      set({ error: desktopOnly() });
      return null;
    }
    set({ error: null });
    try {
      const playlist = await invoke<Playlist>("create_playlist", { name });
      set((state) => ({ playlists: [...state.playlists, playlist] }));
      return playlist;
    } catch (error) {
      set({ error: String(error) });
      return null;
    }
  },

  rename: async (playlistId, name) => {
    if (!isTauri()) {
      set({ error: desktopOnly() });
      return null;
    }
    set({ error: null });
    try {
      const playlist = await invoke<Playlist>("rename_playlist", { playlistId, name });
      set((state) => ({
        playlists: state.playlists.map((item) => (item.id === playlistId ? playlist : item)),
      }));
      return playlist;
    } catch (error) {
      set({ error: String(error) });
      return null;
    }
  },

  remove: async (playlistId) => {
    if (!isTauri()) {
      set({ error: desktopOnly() });
      return false;
    }
    set({ error: null });
    try {
      await invoke("delete_playlist", { playlistId });
      set((state) => ({ playlists: state.playlists.filter((item) => item.id !== playlistId) }));
      return true;
    } catch (error) {
      set({ error: String(error) });
      return false;
    }
  },

  addTrack: async (playlistId, trackPath) => {
    if (!isTauri()) {
      set({ error: desktopOnly() });
      return false;
    }
    set({ error: null });
    try {
      const playlist = await invoke<Playlist>("add_track_to_playlist", {
        playlistId,
        trackPath,
      });
      set((state) => ({
        playlists: state.playlists.map((item) => (item.id === playlistId ? playlist : item)),
      }));
      return true;
    } catch (error) {
      set({ error: String(error) });
      return false;
    }
  },

  removeTrack: async (playlistId, trackPath) => {
    if (!isTauri()) {
      set({ error: desktopOnly() });
      return false;
    }
    set({ error: null });
    try {
      const playlist = await invoke<Playlist>("remove_track_from_playlist", {
        playlistId,
        trackPath,
      });
      set((state) => ({
        playlists: state.playlists.map((item) => (item.id === playlistId ? playlist : item)),
      }));
      return true;
    } catch (error) {
      set({ error: String(error) });
      return false;
    }
  },

  clearAll: async () => {
    if (!isTauri()) {
      set({ error: desktopOnly() });
      return false;
    }
    set({ error: null });
    try {
      await invoke("clear_playlists");
      set({ playlists: [] });
      return true;
    } catch (error) {
      set({ error: String(error) });
      return false;
    }
  },

  clearError: () => set({ error: null }),
}));

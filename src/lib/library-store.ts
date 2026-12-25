import { create } from "zustand";
import { translate } from "@/lib/i18n";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { Track } from "@/lib/media";
import { logError } from "@/lib/logger";
import { getSetting, setSetting } from "@/lib/user-settings";

const FOLDERS_SETTING = "music_folders";
const LEGACY_FOLDER_SETTING = "music_folder";

type FolderScanResult = {
  tracks: Track[];
  missing: string[];
};

type LibraryState = {
  /** Configured music folders, in the order the user added them. */
  folders: string[];
  /** First configured folder (kept for compact labels/backwards compatibility). */
  folder: string | null;
  tracks: Track[];
  loading: boolean;
  error: string | null;
  scanned: boolean;
  init: () => Promise<void>;
  /** Re-scans every configured folder. */
  scan: () => Promise<void>;
  /** Adds one or more folders to the library and rescans everything. */
  addFolders: (paths: string[]) => Promise<void>;
  /** Opens the folder picker (multi-select) and adds the chosen folders. */
  pickFolder: () => Promise<void>;
  /** Removes a folder from the library without deleting any files. */
  removeFolder: (folder: string) => Promise<void>;
};

function normalizeFolders(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function parseStoredFolders(raw: string | null): string[] {
  if (!raw) return [];
  try {
    return normalizeFolders(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function loadFolders(): Promise<string[]> {
  const stored = parseStoredFolders(await getSetting(FOLDERS_SETTING));
  if (stored.length > 0) return stored;

  // Migrate the old single-folder setting.
  const legacy = await getSetting(LEGACY_FOLDER_SETTING);
  if (legacy?.trim()) return [legacy.trim()];

  const fallback = await invoke<string | null>("default_music_dir");
  return fallback ? [fallback] : [];
}

async function persistFolders(folders: string[]): Promise<void> {
  await setSetting(FOLDERS_SETTING, JSON.stringify(folders));
  // Keep the legacy key in sync for older builds and simple readers.
  await setSetting(LEGACY_FOLDER_SETTING, folders[0] ?? "");
}

function missingMessage(missing: string[]): string | null {
  if (missing.length === 0) return null;
  return translate("errors:library.missingFolders", {
    folders: missing.join(", "),
  });
}

async function scanFolders(paths: string[]): Promise<FolderScanResult> {
  if (!isTauri()) return { tracks: [], missing: [] };
  return invoke<FolderScanResult>("scan_music_folders", { paths });
}

let scanSequence = 0;

export const useLibraryStore = create<LibraryState>((set, get) => {
  async function applyFolders(folders: string[], options?: { persist?: boolean }) {
    const sequence = ++scanSequence;
    set({
      folders,
      folder: folders[0] ?? null,
      loading: true,
      error: null,
    });
    try {
      if (options?.persist !== false) await persistFolders(folders);
      const result = await scanFolders(folders);
      if (sequence !== scanSequence) return;
      set({
        tracks: result.tracks,
        loading: false,
        scanned: true,
        error: missingMessage(result.missing),
      });
    } catch (error) {
      if (sequence !== scanSequence) return;
      logError("web:library", error, `Failed to scan music folders: ${folders.join(", ")}`);
      set({ loading: false, scanned: true, error: String(error) });
    }
  }

  return {
    folders: [],
    folder: null,
    tracks: [],
    loading: false,
    error: null,
    scanned: false,

    init: async () => {
      if (get().scanned || get().loading) return;
      if (!isTauri()) {
        set({ scanned: true });
        return;
      }

      set({ loading: true, error: null });
      try {
        const folders = await loadFolders();
        await applyFolders(folders, { persist: folders.length > 0 });
      } catch (error) {
        logError("web:library", error, "Failed to initialize the music library");
        set({ loading: false, scanned: true, error: String(error) });
      }
    },

    scan: async () => {
      if (!isTauri()) return;
      await applyFolders(get().folders, { persist: false });
    },

    addFolders: async (paths) => {
      const added = normalizeFolders(paths);
      if (added.length === 0) return;
      const current = get().folders;
      const known = new Set(current);
      const next = [...current, ...added.filter((path) => !known.has(path))];
      if (next.length === current.length) return;
      await applyFolders(next);
    },

    pickFolder: async () => {
      if (!isTauri()) {
        set({ error: translate("errors:library.desktopOnly") });
        return;
      }
      try {
        const selected = await open({
          directory: true,
          multiple: true,
          title: translate("errors:library.pickFolderTitle"),
        });
        const list = Array.isArray(selected) ? selected : selected ? [selected] : [];
        const paths = list.filter((value): value is string => typeof value === "string");
        if (paths.length > 0) await get().addFolders(paths);
      } catch (error) {
        logError("web:library", error, "Failed to open the music folder picker");
        set({ error: String(error) });
      }
    },

    removeFolder: async (folder) => {
      const next = get().folders.filter((item) => item !== folder);
      if (next.length === get().folders.length) return;
      await applyFolders(next);
    },
  };
});

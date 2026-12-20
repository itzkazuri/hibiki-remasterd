import { create } from "zustand";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getSetting, setSetting } from "@/lib/user-settings";

const DEV_MODE_SETTING = "developer_mode";

type DevModeState = {
  enabled: boolean;
  initialized: boolean;
  init: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;
  openDevTools: () => Promise<void>;
};

/**
 * "Mode pengembangan" preference (persisted in SQLite). When enabled the
 * settings page exposes debug info and the WebView DevTools, and F12 /
 * Ctrl+Shift+I open the inspector from anywhere in the app.
 */
export const useDevModeStore = create<DevModeState>((set, get) => ({
  enabled: false,
  initialized: false,

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true });
    if (!import.meta.env.DEV) {
      set({ enabled: false });
      return;
    }
    try {
      const saved = await getSetting(DEV_MODE_SETTING);
      set({ enabled: saved === "true" });
    } catch {
      // Default to off when the preference cannot be read.
    }
  },

  setEnabled: async (enabled) => {
    const previous = get().enabled;
    set({ enabled });
    try {
      await setSetting(DEV_MODE_SETTING, String(enabled));
    } catch (error) {
      set({ enabled: previous });
      throw error;
    }
  },

  openDevTools: async () => {
    if (!import.meta.env.DEV) {
      throw new Error("DevTools dinonaktifkan pada build produksi.");
    }
    if (!isTauri()) {
      throw new Error("DevTools hanya tersedia saat Hibiki berjalan sebagai aplikasi Tauri.");
    }
    await invoke("open_devtools");
  },
}));

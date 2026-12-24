import { invoke, isTauri } from "@tauri-apps/api/core";

const BROWSER_PREFIX = "hibiki.";

/**
 * User preferences live in the SQLite store inside the Tauri app. In the plain
 * browser preview we fall back to localStorage so theme/volume controls still
 * behave sensibly.
 */
export async function getSetting(key: string): Promise<string | null> {
  if (!isTauri()) return localStorage.getItem(BROWSER_PREFIX + key);
  return invoke<string | null>("get_setting", { key });
}

export async function setSetting(key: string, value: string): Promise<void> {
  if (!isTauri()) {
    localStorage.setItem(BROWSER_PREFIX + key, value);
    return;
  }
  await invoke("set_setting", { key, value });
}

export async function getStoragePath(): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke<string>("storage_path");
}

export async function getLyricsCachePath(): Promise<string | null> {
  if (!isTauri()) return null;
  return invoke<string>("lyrics_cache_path");
}

export type WebviewKind = "webkitgtk" | "webview2";

export type CacheUsage = {
  webview: WebviewKind;
  webviewBytes: number;
  artworkBytes: number;
  totalBytes: number;
};

export type CacheCleanupResult = {
  freedBytes: number;
  usage: CacheUsage;
};

export const EMPTY_CACHE_USAGE: CacheUsage = {
  webview: "webkitgtk",
  webviewBytes: 0,
  artworkBytes: 0,
  totalBytes: 0,
};

export async function getCacheUsage(): Promise<CacheUsage> {
  if (!isTauri()) return EMPTY_CACHE_USAGE;
  return invoke<CacheUsage>("cache_usage");
}

export async function clearAppCache(): Promise<CacheCleanupResult> {
  if (!isTauri()) {
    return { freedBytes: 0, usage: EMPTY_CACHE_USAGE };
  }
  return invoke<CacheCleanupResult>("clear_app_cache");
}

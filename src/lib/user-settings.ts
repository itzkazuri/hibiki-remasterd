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

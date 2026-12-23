import { invoke, isTauri } from "@tauri-apps/api/core";
import type { DesktopThemeReport } from "./types";

export async function detectDesktopTheme(): Promise<DesktopThemeReport> {
  if (!isTauri()) {
    return { desktop: null, colorScheme: null, candidates: [] };
  }
  return invoke<DesktopThemeReport>("detect_desktop_theme");
}

import { invoke, isTauri } from "@tauri-apps/api/core";
import type { M3Theme } from "@/components/m3e/m3-theme-provider";

export type DetectedPalette = {
  source: string;
  kind: "matugen" | "gtk" | "portal" | "qt" | string;
  origin: string;
  primary: string;
  secondary?: string | null;
  tertiary?: string | null;
  neutral?: string | null;
  roles?: {
    light?: Record<string, string> | null;
    dark?: Record<string, string> | null;
  } | null;
};

export type DesktopThemeReport = {
  desktop?: string | null;
  colorScheme?: "dark" | "light" | null;
  candidates: DetectedPalette[];
};

const AUTO_DESKTOP_COLOR_KEY = "hibiki.auto-desktop-color";

export function getAutoDesktopColor(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_DESKTOP_COLOR_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}

export function setAutoDesktopColor(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_DESKTOP_COLOR_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}

export async function detectDesktopTheme(): Promise<DesktopThemeReport> {
  if (!isTauri()) {
    return { desktop: null, colorScheme: null, candidates: [] };
  }
  return invoke<DesktopThemeReport>("detect_desktop_theme");
}

export function applyDetectedPalette(
  palette: DetectedPalette,
  actions: {
    updateTheme: (patch: Partial<M3Theme>) => void;
    setSeedColor: (hex: string, patch?: Partial<M3Theme>) => void;
  },
): void {
  const hasRoles = Boolean(palette.roles?.light || palette.roles?.dark);
  if (hasRoles || palette.secondary || palette.tertiary) {
    actions.updateTheme({
      source: {
        primary: palette.primary,
        secondary: palette.secondary ?? undefined,
        tertiary: palette.tertiary ?? undefined,
        neutral: palette.neutral ?? undefined,
      },
      variant: "image",
      roles: hasRoles
        ? {
            light: palette.roles?.light ?? undefined,
            dark: palette.roles?.dark ?? undefined,
          }
        : undefined,
    });
  } else {
    actions.setSeedColor(palette.primary);
  }
}

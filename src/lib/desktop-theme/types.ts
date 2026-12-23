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

import type { M3Theme } from "@/components/m3e/m3-theme-provider";
import type { DetectedPalette } from "./types";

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

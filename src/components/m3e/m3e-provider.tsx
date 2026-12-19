import * as React from "react"
import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"

import {
  ColorModeProvider,
  type ColorModeProviderProps,
} from "@/components/m3e/color-mode-provider"
import {
  M3ThemeProvider,
  useM3Theme,
  type M3ThemeProviderProps,
} from "@/components/m3e/m3-theme-provider"
import {
  applyDetectedPalette,
  detectDesktopTheme,
  getAutoDesktopColor,
  type DesktopThemeReport,
} from "@/lib/desktop-theme"

type M3eProviderProps = {
  children: React.ReactNode
  /** light / dark / system: props of `ColorModeProvider` */
  colorMode?: Omit<ColorModeProviderProps, "children">
  /** color scheme, motion and shape: props of `M3ThemeProvider` */
  theme?: Omit<M3ThemeProviderProps, "children">
}

/**
 * Everything M3E needs at the root, in one tag:
 *
 * ```tsx
 * <M3eProvider theme={{ defaultTheme: { source: { primary: "#006a60" } } }}>
 *   <App />
 * </M3eProvider>
 * ```
 *
 * It is `ColorModeProvider` (light / dark) around `M3ThemeProvider` (colors).
 * Use those two directly if you only want one of them.
 */
function DesktopThemeSync() {
  const { updateTheme, setSeedColor } = useM3Theme()

  React.useEffect(() => {
    if (!isTauri()) return
    let cancelled = false

    const applyIfAuto = (report: DesktopThemeReport) => {
      if (cancelled || !getAutoDesktopColor() || report.candidates.length === 0) {
        return
      }
      applyDetectedPalette(report.candidates[0], { updateTheme, setSeedColor })
    }

    if (getAutoDesktopColor()) {
      void detectDesktopTheme().then(applyIfAuto)
    }

    const unlistenPromise = listen<DesktopThemeReport>(
      "desktop-theme-changed",
      (event) => applyIfAuto(event.payload),
    )

    return () => {
      cancelled = true
      void unlistenPromise.then((unlisten) => unlisten())
    }
  }, [updateTheme, setSeedColor])

  return null
}

function M3eProvider({ children, colorMode, theme }: M3eProviderProps) {
  return (
    <ColorModeProvider {...colorMode}>
      <M3ThemeProvider {...theme}>
        <DesktopThemeSync />
        {children}
      </M3ThemeProvider>
    </ColorModeProvider>
  )
}

export { M3eProvider }
export type { M3eProviderProps }

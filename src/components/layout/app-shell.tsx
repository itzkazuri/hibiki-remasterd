import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Outlet } from "@tanstack/react-router";
import { NavRail } from "@/components/layout/nav-rail";
import { ResizeHandles, TitleBar } from "@/components/layout/title-bar";
import { LyricsPanel } from "@/components/player/lyrics-panel";
import { PlayerBar } from "@/components/player/player-bar";
import { cn } from "@/lib/m3e/cn";
import { useLibraryStore } from "@/lib/library-store";
import { usePlaylistStore } from "@/lib/playlist-store";
import { useDevModeStore } from "@/lib/dev-mode-store";
import { setupOpenedAudioFiles } from "@/lib/opened-files";
import { usePlayerStore } from "@/lib/player-store";
import { useStatsStore } from "@/lib/stats-store";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";

export function AppShell() {
  const { t } = useTranslation("common");
  const initLibrary = useLibraryStore((state) => state.init);
  const initPlaylists = usePlaylistStore((state) => state.init);
  const initPlayer = usePlayerStore((state) => state.init);
  const initDevMode = useDevModeStore((state) => state.init);
  const initLastPlayed = useStatsStore((state) => state.initLastPlayed);
  const devModeEnabled = useDevModeStore((state) => state.enabled);
  const [maximized, setMaximized] = useState(false);
  // Windows renders an opaque window and lets Windows 11 draw native rounded
  // corners; CSS rounding on a transparent window caused see-through corners.
  const usesNativeWindowsFrame =
    isTauri() &&
    typeof navigator !== "undefined" &&
    /Windows/i.test(navigator.userAgent);

  useEffect(() => {
    if (!isTauri()) return;
    const windowHandle = getCurrentWindow();
    let active = true;
    let unlisten: (() => void) | undefined;

    const syncMaximized = () => {
      void windowHandle
        .isMaximized()
        .then((value) => {
          if (active) setMaximized(value);
        })
        .catch(() => {
          // Ignore if window manager refuses.
        });
    };

    syncMaximized();
    void windowHandle
      .onResized(syncMaximized)
      .then((stop) => {
        if (active) unlisten = stop;
        else stop();
      })
      .catch(() => {
        // Ignore if resize events are unavailable.
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    void initLibrary();
    void initPlaylists();
    void initDevMode();
    const playerReady = Promise.all([initPlayer(), initLastPlayed()]);
    return setupOpenedAudioFiles(playerReady);
  }, [initLibrary, initPlaylists, initPlayer, initDevMode, initLastPlayed]);

  useEffect(() => {
    const isEditable = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      Boolean(target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']"));

    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditable(event.target)) return;
      const player = usePlayerStore.getState();
      if (!player.current) return;

      if (event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (
          event.target instanceof HTMLElement &&
          event.target.closest("button, a, [role='button'], [role='switch'], [role='menuitem'], [role='tab']")
        ) {
          return;
        }
        event.preventDefault();
        player.togglePlay();
        return;
      }

      if (event.key === "MediaPlayPause") {
        event.preventDefault();
        player.togglePlay();
      } else if (
        event.key === "MediaTrackNext" ||
        ((event.ctrlKey || event.metaKey) && event.key === "ArrowRight") ||
        (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "n")
      ) {
        event.preventDefault();
        player.next();
      } else if (
        event.key === "MediaTrackPrevious" ||
        ((event.ctrlKey || event.metaKey) && event.key === "ArrowLeft") ||
        (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "p")
      ) {
        event.preventDefault();
        player.previous();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!import.meta.env.DEV || !devModeEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const isShortcut =
        event.key === "F12" ||
        (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "i");
      if (!isShortcut) return;
      event.preventDefault();
      void useDevModeStore.getState().openDevTools().catch(() => {
        // Shortcut failures are silent; the settings page surfaces errors.
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [devModeEnabled]);

  useEffect(() => {
    const reloadApp = () => {
      window.location.reload();
    };

    const stopEvent = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };

    const blockBrowserShortcuts = (event: KeyboardEvent) => {
      const key = event.key;
      const code = event.code;
      const lower = key.toLowerCase();
      const ctrlOrMeta = event.ctrlKey || event.metaKey;

      // Refresh is explicitly allowed. WebView2 has browser accelerator keys
      // turned off, so trigger the reload from the app itself.
      if (code === "F5" || (ctrlOrMeta && !event.altKey && lower === "r")) {
        event.preventDefault();
        reloadApp();
        return;
      }

      // Development builds may still open the Tauri Web Inspector through the
      // app's own development-mode setting.
      if (
        import.meta.env.DEV &&
        useDevModeStore.getState().enabled &&
        (code === "F12" || (event.ctrlKey && event.shiftKey && lower === "i"))
      ) {
        return;
      }

      let blocked = false;

      // Shift+Esc opens Chromium/WebView2's Browser Task Manager and can kill
      // the renderer, leaving the Edge error page. Block it and the similar
      // task-manager shortcut combinations.
      if (event.shiftKey && (key === "Escape" || key === "Esc" || code === "Escape")) {
        blocked = true;
      }

      // Browser chrome keys: DevTools, find, address bar, full screen, print,
      // save, history, downloads, view source, etc.
      if (
        code === "F3" ||
        code === "F6" ||
        code === "F7" ||
        code === "F10" ||
        code === "F11" ||
        code === "F12"
      ) {
        blocked = true;
      }

      if (ctrlOrMeta && !event.altKey) {
        if (
          event.shiftKey &&
          ["i", "j", "c", "k", "m", "delete", "backspace"].includes(lower)
        ) {
          blocked = true;
        }
        if (
          ["l", "n", "t", "w", "o", "s", "p", "f", "h", "j", "d", "u", "g", "tab"].includes(
            lower,
          )
        ) {
          blocked = true;
        }
        // Ctrl+number switches browser tabs; Ctrl+0/+/- zoom the page.
        if (
          /^[1-9]$/.test(key) ||
          code.startsWith("Digit") ||
          code === "NumpadAdd" ||
          code === "NumpadSubtract" ||
          code === "Numpad0" ||
          lower === "+" ||
          lower === "-" ||
          lower === "=" ||
          lower === "_" ||
          lower === "0"
        ) {
          blocked = true;
        }
      }

      // Alt-based browser navigation: history back/forward, home, address bar.
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        if (
          key === "ArrowLeft" ||
          key === "ArrowRight" ||
          key === "Home" ||
          ["d", "e", "f", "v", "p"].includes(lower)
        ) {
          blocked = true;
        }
      }

      if (blocked) {
        stopEvent(event);
      }
    };

    const blockZoomWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        stopEvent(event);
      }
    };

    const blockAuxNavigationButton = (event: MouseEvent) => {
      // Mouse buttons 3/4 are browser Back/Forward; middle-click can open
      // links as a new tab/window.
      if (event.button === 1 || event.button === 3 || event.button === 4) {
        stopEvent(event);
      }
    };

    const blockDragNavigation = (event: DragEvent) => {
      event.preventDefault();
    };

    const blockExternalLinkNavigation = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      try {
        const url = new URL(href, window.location.href);
        if (url.origin !== window.location.origin) {
          stopEvent(event);
        }
      } catch {
        stopEvent(event);
      }
    };

    window.addEventListener("keydown", blockBrowserShortcuts, { capture: true });
    window.addEventListener("wheel", blockZoomWheel, { capture: true, passive: false });
    for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup"] as const) {
      window.addEventListener(type, blockAuxNavigationButton, { capture: true });
    }
    window.addEventListener("auxclick", blockAuxNavigationButton, { capture: true });
    window.addEventListener("dragover", blockDragNavigation, { capture: true });
    window.addEventListener("drop", blockDragNavigation, { capture: true });
    window.addEventListener("click", blockExternalLinkNavigation, { capture: true });
    return () => {
      window.removeEventListener("keydown", blockBrowserShortcuts, { capture: true });
      window.removeEventListener("wheel", blockZoomWheel, { capture: true });
      for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup"] as const) {
        window.removeEventListener(type, blockAuxNavigationButton, { capture: true });
      }
      window.removeEventListener("auxclick", blockAuxNavigationButton, { capture: true });
      window.removeEventListener("dragover", blockDragNavigation, { capture: true });
      window.removeEventListener("drop", blockDragNavigation, { capture: true });
      window.removeEventListener("click", blockExternalLinkNavigation, { capture: true });
    };
  }, []);

  useEffect(() => {
    if (import.meta.env.DEV) return;
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    document.addEventListener("contextmenu", onContextMenu, { capture: true });
    return () => document.removeEventListener("contextmenu", onContextMenu, { capture: true });
  }, []);

  return (
    <div
      className={cn(
        "flex h-screen w-screen flex-col overflow-hidden bg-surface text-on-surface",
        maximized || usesNativeWindowsFrame
          ? "rounded-none border-0"
          : "rounded-[var(--md-sys-shape-corner-large)] border border-outline-variant/40",
      )}
    >
      <TitleBar />

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <NavRail />
        <main className="min-w-0 flex-1 overflow-y-auto">
          <Suspense
            fallback={
              <div
                role="status"
                className="flex min-h-64 items-center justify-center text-on-surface-variant"
              >
                <LoadingIndicator aria-label={t("actions.loadingPage")} />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
        <LyricsPanel />
      </div>

      <PlayerBar />
      <ResizeHandles />
    </div>
  );
}

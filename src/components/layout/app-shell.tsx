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

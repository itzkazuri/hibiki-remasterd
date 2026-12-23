import { useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { HibikiLogo } from "@/components/brand/hibiki-logo";
import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";

type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

const RESIZE_HANDLES: { dir: ResizeDirection; className: string }[] = [
  { dir: "North", className: "top-0 right-2 left-2 h-1 cursor-ns-resize" },
  { dir: "South", className: "right-2 bottom-0 left-2 h-1 cursor-ns-resize" },
  { dir: "West", className: "top-2 bottom-2 left-0 w-1 cursor-ew-resize" },
  { dir: "East", className: "top-2 right-0 bottom-2 w-1 cursor-ew-resize" },
  { dir: "NorthWest", className: "top-0 left-0 size-2 cursor-nwse-resize" },
  { dir: "NorthEast", className: "top-0 right-0 size-2 cursor-nesw-resize" },
  { dir: "SouthWest", className: "bottom-0 left-0 size-2 cursor-nesw-resize" },
  { dir: "SouthEast", className: "right-0 bottom-0 size-2 cursor-nwse-resize" },
];

const NO_DRAG_SELECTOR = "button, a, input, [data-no-drag]";

function isInteractiveTarget(target: EventTarget | null) {
  return target instanceof Element && target.closest(NO_DRAG_SELECTOR) !== null;
}

/**
 * Material 3 window chrome instead of the native GTK/NT title bar. Rendered
 * inside the undecorated Tauri window so the app looks the same across Linux
 * window managers / desktop environments, Windows and macOS.
 */
export function TitleBar() {
  const { t } = useTranslation("common");
  const tauri = isTauri();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!tauri) return;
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
          // Window state is cosmetic; ignore if the platform refuses.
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
        // Some window managers do not deliver resize events.
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [tauri]);

  function handleMouseDown(event: MouseEvent<HTMLElement>) {
    if (!tauri || event.button !== 0 || isInteractiveTarget(event.target)) return;
    void getCurrentWindow().startDragging().catch(() => {
      // Dragging is handled by the window manager; nothing else to do.
    });
  }

  function handleDoubleClick(event: MouseEvent<HTMLElement>) {
    if (!tauri || isInteractiveTarget(event.target)) return;
    void getCurrentWindow().toggleMaximize().catch(() => {
      // Optional convenience.
    });
  }

  function runWindowAction(action: "minimize" | "close") {
    if (!tauri) return;
    const windowHandle = getCurrentWindow();
    void (action === "minimize" ? windowHandle.minimize() : windowHandle.close()).catch(() => {
      // Ignore window-manager errors.
    });
  }

  return (
    <header
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      className="relative z-30 flex h-11 w-full shrink-0 items-center justify-between bg-surface-container pr-2 pl-4 select-none"
    >
      <div className="pointer-events-none flex items-center gap-2.5">
        <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-on-primary">
          <HibikiLogo className="size-5" />
        </span>
        <span className="text-title-medium">{t("app.name")}</span>
        <span className="hidden text-label-medium text-on-surface-variant sm:inline">
          {t("app.tagline")}
        </span>
      </div>

      {tauri && (
        <div className="flex items-center gap-0.5" data-no-drag>
          <button
            type="button"
            aria-label={t("window.minimizeAria")}
            title={t("window.minimize")}
            onClick={() => runWindowAction("minimize")}
            className="flex size-9 items-center justify-center rounded-full text-on-surface-variant outline-none transition-colors hover:bg-on-surface/8 hover:text-on-surface focus-ring"
          >
            <Icon name="remove" size={18} />
          </button>
          <button
            type="button"
            aria-label={maximized ? t("window.restoreAria") : t("window.maximizeAria")}
            title={maximized ? t("window.restore") : t("window.maximize")}
            onClick={() => void getCurrentWindow().toggleMaximize().catch(() => {})}
            className="flex size-9 items-center justify-center rounded-full text-on-surface-variant outline-none transition-colors hover:bg-on-surface/8 hover:text-on-surface focus-ring"
          >
            <Icon name={maximized ? "filter_none" : "crop_square"} size={16} />
          </button>
          <button
            type="button"
            aria-label={t("window.closeAria")}
            title={t("window.close")}
            onClick={() => runWindowAction("close")}
            className="flex size-9 items-center justify-center rounded-full text-on-surface-variant outline-none transition-colors hover:bg-error hover:text-on-error focus-ring"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
      )}
    </header>
  );
}

/**
 * Invisible edge/corner grips for the undecorated window. Uses Tauri's
 * `startResizeDragging`, which delegates to the active window manager.
 */
export function ResizeHandles() {
  if (!isTauri()) return null;

  return (
    <>
      {RESIZE_HANDLES.map((handle) => (
        <div
          key={handle.dir}
          aria-hidden
          className={cn("fixed z-[100]", handle.className)}
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            void getCurrentWindow().startResizeDragging(handle.dir).catch(() => {
              // Some window managers restrict programmatic resizing.
            });
          }}
        />
      ))}
    </>
  );
}

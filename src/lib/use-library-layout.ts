import { useCallback, useEffect, useRef, useState } from "react";
import { getSetting, setSetting } from "@/lib/user-settings";

export type LibraryLayout = "grid" | "list";

const LAYOUT_SETTING = "library_layout";

function isLibraryLayout(value: string | null): value is LibraryLayout {
  return value === "grid" || value === "list";
}

/** Grid/list layout shared by the Music and Home pages, persisted in SQLite. */
export function useLibraryLayout() {
  const [layout, setLayoutState] = useState<LibraryLayout>("grid");
  const hydrated = useRef(false);

  useEffect(() => {
    let active = true;
    void getSetting(LAYOUT_SETTING)
      .then((saved) => {
        if (!active || hydrated.current) return;
        if (isLibraryLayout(saved)) setLayoutState(saved);
        hydrated.current = true;
      })
      .catch(() => {
        hydrated.current = true;
      });
    return () => {
      active = false;
    };
  }, []);

  const setLayout = useCallback((next: LibraryLayout) => {
    hydrated.current = true;
    setLayoutState(next);
    void setSetting(LAYOUT_SETTING, next).catch(() => {
      // Layout persistence is a convenience; keep the in-memory choice.
    });
  }, []);

  return [layout, setLayout] as const;
}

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

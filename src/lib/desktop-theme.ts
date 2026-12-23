export type {
  DetectedPalette,
  DesktopThemeReport,
} from "./desktop-theme/types";
export {
  getAutoDesktopColor,
  setAutoDesktopColor,
} from "./desktop-theme/preferences";
export { detectDesktopTheme } from "./desktop-theme/detect";
export { applyDetectedPalette } from "./desktop-theme/apply";

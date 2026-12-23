import { translate } from "@/lib/i18n";

export const SOURCE_UNAVAILABLE = "errors:player.sourceUnavailable";

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function mediaErrorMessage() {
  return translate("errors:player.mediaFormat");
}

// @icons music_note album graphic_eq headphones queue_music radio piano
import { translate } from "@/lib/i18n";

export type Track = {
  id: string;
  path: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  /** Where the audio comes from; omitted means a scanned local file. */
  source?: "local" | "youtube";
  /** YouTube video id for `source === "youtube"` tracks. */
  videoId?: string;
  /** Remote artwork URL (used by YouTube Music tracks). */
  thumbnail?: string;
};

const ART = [
  "from-primary-container to-tertiary-container text-on-primary-container",
  "from-secondary-container to-primary-container text-on-secondary-container",
  "from-tertiary-container to-secondary-container text-on-tertiary-container",
  "from-primary-container via-tertiary-container to-secondary-container text-on-primary-container",
  "from-tertiary-container to-primary-container text-on-tertiary-container",
] as const;

const ICONS = [
  "music_note",
  "album",
  "graphic_eq",
  "headphones",
  "queue_music",
  "radio",
  "piano",
] as const;

function hashSeed(seed: string) {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function trackArt(id: string) {
  return ART[hashSeed(id) % ART.length];
}

export function trackIcon(id: string) {
  return ICONS[hashSeed(id) % ICONS.length];
}

export function formatDuration(totalSeconds: number) {
  const safe =
    Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function formatTotalDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (hours > 0) return translate("common:duration.hoursMinutes", { hours, minutes });
  return translate("common:duration.minutes", { minutes });
}

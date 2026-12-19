import {
  isYtPlayable,
  type YtMoodCategory,
  type YtMusicItem,
  type YtSearchFilter,
} from "@/lib/ytmusic";

export const YT_MOOD_ORDER = [
  "Chill",
  "Energize",
  "Commute",
  "Feel good",
  "Sad",
  "Romance",
  "Workout",
  "Party",
  "Sleep",
  "Focus",
  "Gaming",
];

export const YT_MOOD_LABELS: Record<string, string> = {
  Chill: "Bersantai",
  Energize: "Mengisi energi",
  Commute: "Perjalanan",
  "Feel good": "Senang",
  Sad: "Sedih",
  Romance: "Romansa",
  Workout: "Olahraga",
  Party: "Pesta",
  Sleep: "Tidur",
  Focus: "Fokus",
  Gaming: "Bermain game",
};

export const YT_SECTION_LABELS: Record<string, string> = {
  "Song mixes": "Mix lagu",
  "Listen again": "Dengarkan lagi",
  "Trending songs for you": "Lagu trending untukmu",
  "Today's Indonesian Hits": "Hits Indonesia hari ini",
  "Today's International hits": "Hits internasional hari ini",
  "Trending community playlists": "Playlist komunitas trending",
  "New releases": "Rilis baru",
  Recaps: "Rekap",
  "Mixed for you": "Campuran untukmu",
  "Forgotten favorites": "Favorit yang terlupakan",
};

export const YT_SEARCH_FILTERS: { value: YtSearchFilter; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "songs", label: "Lagu" },
  { value: "albums", label: "Album" },
  { value: "artists", label: "Artis" },
  { value: "playlists", label: "Playlist" },
];

const VIEW_COUNTS: Record<string, number> = {
  K: 1_000,
  M: 1_000_000,
  B: 1_000_000_000,
};

export function ytErrorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function sortYtMoods(moods: YtMoodCategory[]): YtMoodCategory[] {
  return [...moods].sort((a, b) => {
    const ai = YT_MOOD_ORDER.indexOf(a.title);
    const bi = YT_MOOD_ORDER.indexOf(b.title);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
}

export function ytSectionLabel(title: string): string {
  return YT_SECTION_LABELS[title] ?? title;
}

export function ytMoodLabel(title: string): string {
  return YT_MOOD_LABELS[title] ?? title;
}

export function ytTypeLabel(item: YtMusicItem): string {
  if (item.videoId) return "Lagu";
  if (item.playlistId) return "Playlist";
  if (item.browseId?.startsWith("MPRE")) return "Album";
  if (item.browseId) return "Artis";
  return item.resultType;
}

export function formatYtViews(raw?: string | null): string | null {
  if (!raw) return null;
  const text = raw.trim();
  const match = text.match(/^([\d.,]+)\s*([KMB])?/i);
  if (!match) {
    return /view|pemutaran/i.test(text) ? text.replace(/views?/i, "pemutaran") : text;
  }
  const value = Number(match[1].replace(",", "."));
  if (!Number.isFinite(value)) return text;
  const suffix = match[2]?.toUpperCase();
  const full = value * (suffix ? VIEW_COUNTS[suffix] : 1);
  const compact = (divisor: number, unit: string) => {
    const rounded = full / divisor;
    const digits = rounded >= 100 ? 0 : 1;
    const display = rounded.toFixed(digits).replace(/\.0$/, "").replace(".", ",");
    return `${display} ${unit} pemutaran`;
  };
  if (full >= 1_000_000_000) return compact(1_000_000_000, "M");
  if (full >= 1_000_000) return compact(1_000_000, "jt");
  if (full >= 1_000) return compact(1_000, "rb");
  return `${full} pemutaran`;
}

export function ytRowSubtitle(item: YtMusicItem): string {
  const parts = [item.artists, formatYtViews(item.views), item.album].filter(
    (part): part is string => Boolean(part && part.trim()),
  );
  return parts.length > 0 ? parts.join(" • ") : ytTypeLabel(item);
}

export function ytCardSubtitle(item: YtMusicItem): string {
  const description = item.description?.trim();
  if (description) return description;
  if (item.videoId) return `Lagu • ${item.artists || "YouTube Music"}`;
  return [ytTypeLabel(item), item.artists].filter(Boolean).join(" • ");
}

export function isYtCollectionLike(item: YtMusicItem): boolean {
  return !isYtPlayable(item) || Boolean(item.playlistId) || Boolean(item.browseId);
}

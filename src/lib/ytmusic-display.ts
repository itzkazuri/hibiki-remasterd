import {
  isYtPlayable,
  type YtMoodCategory,
  type YtMusicItem,
  type YtSearchFilter,
} from "@/lib/ytmusic";
import { intlLocale, translate } from "@/lib/i18n";
import { displayAlbum, displayArtist } from "@/lib/track-display";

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

const MOOD_KEYS: Record<string, string> = {
  Chill: "chill",
  Energize: "energize",
  Commute: "commute",
  "Feel good": "feelGood",
  Sad: "sad",
  Romance: "romance",
  Workout: "workout",
  Party: "party",
  Sleep: "sleep",
  Focus: "focus",
  Gaming: "gaming",
};

const SECTION_KEYS: Record<string, string> = {
  "Song mixes": "songMixes",
  "Listen again": "listenAgain",
  "Trending songs for you": "trendingSongsForYou",
  "Today's Indonesian Hits": "todaysIndonesianHits",
  "Today's International hits": "todaysInternationalHits",
  "Trending community playlists": "trendingCommunityPlaylists",
  "New releases": "newReleases",
  Recaps: "recaps",
  "Mixed for you": "mixedForYou",
  "Forgotten favorites": "forgottenFavorites",
  "Trending on YouTube Music": "trendingOnYouTubeMusic",
  "New music videos": "newMusicVideos",
  "Top charts": "topCharts",
};

export const YT_SEARCH_FILTERS: {
  value: YtSearchFilter;
  labelKey: "filters.all" | "filters.songs" | "filters.albums" | "filters.artists" | "filters.playlists";
}[] = [
  { value: "all", labelKey: "filters.all" },
  { value: "songs", labelKey: "filters.songs" },
  { value: "albums", labelKey: "filters.albums" },
  { value: "artists", labelKey: "filters.artists" },
  { value: "playlists", labelKey: "filters.playlists" },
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
  const key = SECTION_KEYS[title];
  return key ? translate(`youtube:sections.${key}`) : title;
}

export function ytMoodLabel(title: string): string {
  const key = MOOD_KEYS[title];
  return key ? translate(`youtube:moods.${key}`) : title;
}

export function ytTypeLabel(item: YtMusicItem): string {
  if (item.videoId) return translate("youtube:types.song");
  if (item.playlistId) return translate("youtube:types.playlist");
  if (item.browseId?.startsWith("MPRE")) return translate("youtube:types.album");
  if (item.browseId) return translate("youtube:types.artist");
  return item.resultType;
}

export function formatYtViews(raw?: string | null): string | null {
  if (!raw) return null;
  const text = raw.trim();
  const match = text.match(/^([\d.,]+)\s*([KMB])?/i);
  if (!match) {
    return /view|pemutaran/i.test(text)
      ? translate("youtube:views.count", {
          value: text.replace(/\s*(views?|pemutaran)\s*/i, "").trim(),
        })
      : text;
  }
  const value = Number(match[1].replace(",", "."));
  if (!Number.isFinite(value)) return text;
  const suffix = match[2]?.toUpperCase();
  const full = value * (suffix ? VIEW_COUNTS[suffix] : 1);
  const locale = intlLocale();
  const compact = (divisor: number, unitKey: string) => {
    const rounded = full / divisor;
    const digits = rounded >= 100 ? 0 : 1;
    const display = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 0,
      maximumFractionDigits: digits,
    }).format(rounded);
    return translate("youtube:views.compact", {
      value: display,
      unit: translate(`youtube:views.${unitKey}`),
    });
  };
  if (full >= 1_000_000_000) return compact(1_000_000_000, "billion");
  if (full >= 1_000_000) return compact(1_000_000, "million");
  if (full >= 1_000) return compact(1_000, "thousand");
  return translate("youtube:views.count", {
    value: new Intl.NumberFormat(locale).format(full),
  });
}

export function ytRowSubtitle(item: YtMusicItem): string {
  const parts = [
    displayArtist(item.artists),
    formatYtViews(item.views),
    displayAlbum(item.album),
  ].filter((part): part is string => Boolean(part && part.trim()));
  return parts.join(" • ");
}

export function ytCardSubtitle(item: YtMusicItem): string {
  const description = item.description?.trim();
  if (description) return description;
  if (item.videoId) {
    return translate("youtube:card.song", {
      artist: displayArtist(item.artists),
    });
  }
  const type = ytTypeLabel(item);
  if (item.browseId?.startsWith("MPRE") || item.resultType === "album") {
    return `${type} • ${displayArtist(item.artists)}`;
  }
  return [type, item.artists?.trim()].filter(Boolean).join(" • ");
}

export function isYtCollectionLike(item: YtMusicItem): boolean {
  // Playable entries stay song rows even when YouTube includes a context
  // playlist or browse ID (for example explore trending tracks).
  return !isYtPlayable(item);
}

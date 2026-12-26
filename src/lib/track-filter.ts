import type { Track } from "@/lib/media";
import { intlLocale } from "@/lib/i18n";
import {
  createSearchDocument,
  getSearchDocument,
  matchesSearchDocument,
  prepareSearchQuery,
  type SearchDocument,
} from "@/lib/search";

export type TrackSortOrder = "az" | "za";
export type TrackSortField = "title" | "artist" | "album";

export const OTHER_LETTER = "#";

type TrackSearchIndex = {
  locale: string;
  title: string;
  artist: string;
  album: string;
  letter: string;
  document: SearchDocument;
};

// Track objects are immutable in the library store. WeakMap avoids retaining
// tracks after a rescan while reusing normalized text across keystrokes.
const searchIndex = new WeakMap<Track, TrackSearchIndex>();
const collators = new Map<string, Intl.Collator>();

/** Case- and diacritic-insensitive form used for sorting and grouping keys. */
export function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase(intlLocale())
    .trim();
}

/** A–Z bucket for a name: first letter, or "#" for digits/other scripts. */
export function nameLetter(value: string) {
  const clean = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const first = Array.from(clean).find((char) => /[\p{L}\p{N}]/u.test(char));
  const upper = first?.toLocaleUpperCase(intlLocale());
  return upper && /^[A-Z]$/.test(upper) ? upper : OTHER_LETTER;
}

/** A–Z bucket for a track title. */
export function trackLetter(track: Track) {
  return getTrackSearchIndex(track).letter;
}

function getCollator(locale: string) {
  let collator = collators.get(locale);
  if (!collator) {
    collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    collators.set(locale, collator);
  }
  return collator;
}

function getTrackSearchIndex(track: Track): TrackSearchIndex {
  const locale = intlLocale();
  const cached = searchIndex.get(track);
  if (cached?.locale === locale) return cached;

  const title = normalizeText(track.title);
  const artist = normalizeText(track.artist);
  const album = normalizeText(track.album);
  const index: TrackSearchIndex = {
    locale,
    title,
    artist,
    album,
    letter: nameLetter(track.title),
    document: createSearchDocument(
      `${track.title ?? ""} ${track.artist ?? ""} ${track.album ?? ""}`,
    ),
  };
  searchIndex.set(track, index);
  return index;
}

/** Every whitespace-separated token must appear in the given text. */
export function matchesText(text: string, query: string) {
  const prepared = prepareSearchQuery(query);
  if (!prepared) return true;
  return matchesSearchDocument(getSearchDocument(text), prepared);
}

/** Every query token must appear in title, artist, or album. */
export function matchesQuery(track: Track, query: string) {
  const prepared = prepareSearchQuery(query);
  if (!prepared) return true;
  return matchesSearchDocument(getTrackSearchIndex(track).document, prepared);
}

function fieldValue(index: TrackSearchIndex, field: TrackSortField) {
  if (field === "artist") return index.artist;
  if (field === "album") return index.album;
  return index.title;
}

function compareTracks(a: Track, b: Track, field: TrackSortField = "title") {
  const aIndex = getTrackSearchIndex(a);
  const bIndex = getTrackSearchIndex(b);
  const collator = getCollator(aIndex.locale);
  const fields: TrackSortField[] = [field];
  for (const fallback of ["title", "artist", "album"] as const) {
    if (!fields.includes(fallback)) fields.push(fallback);
  }
  for (const key of fields) {
    const byField = collator.compare(
      fieldValue(aIndex, key),
      fieldValue(bIndex, key),
    );
    if (byField !== 0) return byField;
  }
  return a.path.localeCompare(b.path);
}

/** Letters present in the given tracks, in A–Z order with "#" last. */
export function availableLetters(tracks: Track[]) {
  const present = new Set(tracks.map(trackLetter));
  const letters = [...present].filter((letter) => letter !== OTHER_LETTER).sort();
  if (present.has(OTHER_LETTER)) letters.push(OTHER_LETTER);
  return letters;
}

export function filterTracks(
  tracks: Track[],
  options: {
    query?: string;
    letter?: string | null;
    order?: TrackSortOrder;
    sortBy?: TrackSortField;
  },
) {
  const { query = "", letter = null, order = "az", sortBy = "title" } = options;
  const prepared = prepareSearchQuery(query);
  const filtered = tracks.filter(
    (track) =>
      (!letter || trackLetter(track) === letter) &&
      matchesSearchDocument(getTrackSearchIndex(track).document, prepared),
  );
  filtered.sort((a, b) => {
    const result = compareTracks(a, b, sortBy);
    return order === "az" ? result : -result;
  });
  return filtered;
}

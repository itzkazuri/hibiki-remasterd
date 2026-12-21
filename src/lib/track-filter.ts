import type { Track } from "@/lib/media";
import { intlLocale } from "@/lib/i18n";

export type TrackSortOrder = "az" | "za";

export const OTHER_LETTER = "#";

type TrackSearchIndex = {
  locale: string;
  text: string;
  title: string;
  artist: string;
  letter: string;
};

// Track objects are immutable in the library store. WeakMap avoids retaining
// tracks after a rescan while reusing normalized text across keystrokes.
const searchIndex = new WeakMap<Track, TrackSearchIndex>();
const collators = new Map<string, Intl.Collator>();

/** Case- and diacritic-insensitive form used for search and sorting. */
export function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase(intlLocale())
    .trim();
}

/** A–Z bucket for a track title: first letter, or "#" for digits/other scripts. */
export function trackLetter(track: Track) {
  return getTrackSearchIndex(track).letter;
}

function getTrackSearchIndex(track: Track): TrackSearchIndex {
  const locale = intlLocale();
  const cached = searchIndex.get(track);
  if (cached?.locale === locale) return cached;

  const title = track.title.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const first = Array.from(title).find((char) => /[\p{L}\p{N}]/u.test(char));
  const upper = first?.toLocaleUpperCase(intlLocale());
  const index = {
    locale,
    title: normalizeText(track.title),
    artist: normalizeText(track.artist),
    text: `${normalizeText(track.title)} ${normalizeText(track.artist)} ${normalizeText(track.album)}`,
    letter: upper && /^[A-Z]$/.test(upper) ? upper : OTHER_LETTER,
  };
  searchIndex.set(track, index);
  return index;
}

/** Every whitespace-separated token must appear in title, artist, or album. */
export function matchesQuery(track: Track, query: string) {
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = getTrackSearchIndex(track).text;
  return tokens.every((token) => haystack.includes(token));
}

function compareTracks(a: Track, b: Track) {
  const aIndex = getTrackSearchIndex(a);
  const bIndex = getTrackSearchIndex(b);
  let collator = collators.get(aIndex.locale);
  if (!collator) {
    collator = new Intl.Collator(aIndex.locale, { numeric: true });
    collators.set(aIndex.locale, collator);
  }
  const byTitle = collator.compare(aIndex.title, bIndex.title);
  if (byTitle !== 0) return byTitle;
  const byArtist = collator.compare(aIndex.artist, bIndex.artist);
  if (byArtist !== 0) return byArtist;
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
  options: { query?: string; letter?: string | null; order?: TrackSortOrder },
) {
  const { query = "", letter = null, order = "az" } = options;
  const filtered = tracks.filter(
    (track) =>
      (!letter || trackLetter(track) === letter) && matchesQuery(track, query),
  );
  filtered.sort((a, b) => (order === "az" ? compareTracks(a, b) : compareTracks(b, a)));
  return filtered;
}

import type { Track } from "@/lib/media";
import { intlLocale } from "@/lib/i18n";

export type TrackSortOrder = "az" | "za";

export const OTHER_LETTER = "#";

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
  const title = track.title.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const first = Array.from(title).find((char) => /[\p{L}\p{N}]/u.test(char));
  if (!first) return OTHER_LETTER;
  const upper = first.toLocaleUpperCase(intlLocale());
  return /^[A-Z]$/.test(upper) ? upper : OTHER_LETTER;
}

/** Every whitespace-separated token must appear in title, artist, or album. */
export function matchesQuery(track: Track, query: string) {
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = normalizeText(`${track.title} ${track.artist} ${track.album}`);
  return tokens.every((token) => haystack.includes(token));
}

function compareTracks(a: Track, b: Track) {
  const byTitle = normalizeText(a.title).localeCompare(normalizeText(b.title), intlLocale(), {
    numeric: true,
  });
  if (byTitle !== 0) return byTitle;
  const byArtist = normalizeText(a.artist).localeCompare(normalizeText(b.artist), intlLocale());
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

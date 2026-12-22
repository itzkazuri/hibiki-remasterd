import { intlLocale } from "@/lib/i18n";
import type { Track } from "@/lib/media";
import { normalizeText, type TrackSortOrder } from "@/lib/track-filter";

export type AlbumGroup = {
  key: string;
  name: string;
  artist: string;
  tracks: Track[];
  duration: number;
  coverTrack: Track;
};

export type ArtistGroup = {
  key: string;
  name: string;
  tracks: Track[];
  albumCount: number;
  duration: number;
  coverTrack: Track;
};

const collators = new Map<string, Intl.Collator>();

function collator() {
  const locale = intlLocale();
  let value = collators.get(locale);
  if (!value) {
    value = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    collators.set(locale, value);
  }
  return value;
}

function trimmed(value: string, fallback: string) {
  return value.trim() || fallback;
}

export function groupAlbums(tracks: Track[]): AlbumGroup[] {
  const groups = new Map<
    string,
    {
      name: string;
      artists: Map<string, string>;
      tracks: Track[];
      duration: number;
    }
  >();

  for (const track of tracks) {
    const album = trimmed(track.album, "Tanpa album");
    const artist = trimmed(track.artist, "Tanpa artis");
    const key = `${normalizeText(album)}\u0000${normalizeText(artist)}`;
    let group = groups.get(key);
    if (!group) {
      group = { name: album, artists: new Map(), tracks: [], duration: 0 };
      groups.set(key, group);
    }
    group.artists.set(normalizeText(artist), artist);
    group.tracks.push(track);
    group.duration += Number.isFinite(track.duration) ? track.duration : 0;
  }

  return [...groups.entries()].map(([key, group]) => ({
    key,
    name: group.name,
    artist: [...group.artists.values()].join(", "),
    tracks: group.tracks,
    duration: group.duration,
    coverTrack: group.tracks[0],
  }));
}

export function groupArtists(tracks: Track[]): ArtistGroup[] {
  const groups = new Map<
    string,
    {
      name: string;
      tracks: Track[];
      albums: Set<string>;
      duration: number;
    }
  >();

  for (const track of tracks) {
    const rawArtist = track.artist.trim();
    const name = rawArtist || "Tanpa artis";
    const key = normalizeText(name) || name.toLocaleLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { name, tracks: [], albums: new Set(), duration: 0 };
      groups.set(key, group);
    }
    group.tracks.push(track);
    group.albums.add(normalizeText(track.album.trim() || "Tanpa album"));
    group.duration += Number.isFinite(track.duration) ? track.duration : 0;
  }

  return [...groups.entries()].map(([key, group]) => ({
    key,
    name: group.name,
    tracks: group.tracks,
    albumCount: group.albums.size,
    duration: group.duration,
    coverTrack: group.tracks[0],
  }));
}

type NamedGroup = { name: string; artist?: string };

export function sortGroups<T extends NamedGroup>(
  groups: T[],
  order: TrackSortOrder = "az",
): T[] {
  const compare = collator();
  const sorted = [...groups].sort((a, b) => {
    const byName = compare.compare(a.name, b.name);
    if (byName !== 0) return byName;
    return compare.compare(a.artist ?? "", b.artist ?? "");
  });
  if (order === "za") sorted.reverse();
  return sorted;
}

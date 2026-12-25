import { translate } from "@/lib/i18n";

/** Display-only localized labels for tracks with missing metadata. */
export function unknownArtistLabel(): string {
  return translate("music:collection.unknownArtist");
}

export function unknownAlbumLabel(): string {
  return translate("music:collection.unknownAlbum");
}

export function displayArtist(artist: string | null | undefined): string {
  const value = (artist ?? "").trim();
  return value || unknownArtistLabel();
}

export function displayAlbum(album: string | null | undefined): string {
  const value = (album ?? "").trim();
  return value || unknownAlbumLabel();
}

export function displayTrackMeta(
  artist: string | null | undefined,
  album: string | null | undefined,
): string {
  return `${displayArtist(artist)} • ${displayAlbum(album)}`;
}

import type { Track } from "@/lib/media";
import type { YtMusicItem } from "./types";

function cleanMetadata(value: string | null | undefined): string {
  return (value ?? "").trim();
}

export function isYtPlayable(item: YtMusicItem): boolean {
  return Boolean(item.videoId);
}

function parseDurationText(value?: string | null): number {
  if (!value) return 0;
  const parts = value.split(":").map((part) => Number(part));
  if (parts.some((part) => !Number.isFinite(part) || part < 0)) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

/** Maps a YouTube Music item to the player's Track shape. */
export function ytItemToTrack(item: YtMusicItem): Track {
  const videoId = item.videoId ?? "";
  const seconds =
    typeof item.durationSeconds === "number" && item.durationSeconds > 0
      ? item.durationSeconds
      : parseDurationText(item.duration);
  return {
    id: `ytmusic:${videoId}`,
    path: `https://music.youtube.com/watch?v=${videoId}`,
    title: item.title,
    artist: cleanMetadata(item.artists),
    album: cleanMetadata(item.album),
    duration: seconds,
    source: "youtube",
    videoId,
    thumbnail: item.thumbnail ?? undefined,
  };
}

/** Playable queue for a list, keeping the clicked item even if not listed. */
export function ytQueueFor(items: YtMusicItem[], clicked?: YtMusicItem): Track[] {
  const source = clicked && !items.some((item) => item.videoId === clicked.videoId)
    ? [clicked, ...items]
    : items;
  const seen = new Set<string>();
  const queue: Track[] = [];
  for (const item of source) {
    if (!item.videoId || seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    queue.push(ytItemToTrack(item));
  }
  return queue;
}

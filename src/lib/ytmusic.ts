import { invoke, isTauri } from "@tauri-apps/api/core";
import { translate } from "@/lib/i18n";
import type { Track } from "@/lib/media";

export type YtMusicItem = {
  videoId?: string | null;
  browseId?: string | null;
  playlistId?: string | null;
  title: string;
  artists: string;
  album?: string | null;
  duration?: string | null;
  durationSeconds?: number | null;
  resultType: string;
  thumbnail?: string | null;
  views?: string | null;
  description?: string | null;
};

export type YtHomeSection = {
  title: string;
  items: YtMusicItem[];
};

export type YtMoodCategory = {
  title: string;
  params: string;
};

export type YtMoodCategories = {
  moods: YtMoodCategory[];
  genres: YtMoodCategory[];
};

export type YtPlaylistDetail = {
  title: string;
  author?: string | null;
  thumbnail?: string | null;
  items: YtMusicItem[];
};

export type YtAlbumDetail = {
  title: string;
  artists?: string | null;
  thumbnail?: string | null;
  items: YtMusicItem[];
};

export type YtDetail = {
  kind: "playlist" | "album";
  title: string;
  subtitle?: string | null;
  thumbnail?: string | null;
  items: YtMusicItem[];
};

export type YtSearchFilter = "all" | "songs" | "albums" | "artists" | "playlists";

export type YtStreamInfo = {
  url: string;
  duration?: number | null;
};

export type YtDownloadResult = {
  path: string;
  fileName: string;
  title: string;
  artist: string;
  album: string;
  year?: string | null;
  duration?: number | null;
  duplicate: boolean;
};

export type YtDownloadedSong = {
  videoId: string;
  path: string;
  fileName: string;
  title: string;
  artist: string;
  album: string;
  year?: string | null;
  duration?: number | null;
  downloadedAt: number;
};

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
    artist: item.artists || "YouTube Music",
    album: item.album || "YouTube Music",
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

function requireTauri() {
  if (!isTauri()) {
    throw new Error(translate("errors:ytmusic.desktopOnly"));
  }
}

export async function searchYtMusic(
  query: string,
  filter?: string,
  limit = 20,
): Promise<YtMusicItem[]> {
  requireTauri();
  const res = await invoke<{ items: YtMusicItem[] }>("ytmusic_search", {
    query,
    filter: filter ?? null,
    limit,
  });
  return res.items ?? [];
}

export async function getYtMusicHome(limit = 8): Promise<YtHomeSection[]> {
  requireTauri();
  const res = await invoke<{ sections: YtHomeSection[] }>("ytmusic_home", { limit });
  return res.sections ?? [];
}

export async function getYtMoodCategories(): Promise<YtMoodCategories> {
  requireTauri();
  const res = await invoke<Partial<YtMoodCategories>>("ytmusic_mood_categories");
  return { moods: res.moods ?? [], genres: res.genres ?? [] };
}

export async function getYtMoodPlaylists(params: string): Promise<YtMusicItem[]> {
  requireTauri();
  const res = await invoke<{ items: YtMusicItem[] }>("ytmusic_mood_playlists", {
    params,
  });
  return res.items ?? [];
}

export async function getYtPlaylist(
  playlistId: string,
  limit = 0,
): Promise<YtPlaylistDetail> {
  requireTauri();
  const res = await invoke<YtPlaylistDetail>("ytmusic_get_playlist", {
    playlistId,
    limit,
  });
  return { ...res, items: res.items ?? [] };
}

export async function getYtAlbum(browseId: string): Promise<YtAlbumDetail> {
  requireTauri();
  const res = await invoke<YtAlbumDetail>("ytmusic_get_album", { browseId });
  return { ...res, items: res.items ?? [] };
}

/** Resolves a YouTube track to the localhost stream-proxy URL (Range-aware). */
export async function prepareYtStream(
  trackId: string,
  videoId: string,
): Promise<YtStreamInfo> {
  requireTauri();
  return invoke<YtStreamInfo>("ytmusic_stream_url", { trackId, videoId });
}

/** Downloads the song via yt-dlp + ffmpeg into `Musik/Hibiki` with tags. */
export async function downloadYtSong(videoId: string): Promise<YtDownloadResult> {
  requireTauri();
  return invoke<YtDownloadResult>("ytmusic_download_song", { videoId });
}

/** Lists songs already saved under `Musik/Hibiki` from previous sessions. */
export async function listYtDownloads(): Promise<YtDownloadedSong[]> {
  requireTauri();
  return invoke<YtDownloadedSong[]>("ytmusic_list_downloads");
}

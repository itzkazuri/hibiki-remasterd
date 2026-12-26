import { invoke, isTauri } from "@tauri-apps/api/core";
import { translate } from "@/lib/i18n";
import { searchQueryVariants } from "@/lib/search";
import type {
  YtAlbumDetail,
  YtDownloadedSong,
  YtDownloadResult,
  YtHomeSection,
  YtMoodCategories,
  YtMusicItem,
  YtPlaylistDetail,
  YtStreamInfo,
} from "./types";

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
  const variants = searchQueryVariants(query);
  if (variants.length === 0) return [];
  for (let index = 0; index < variants.length; index++) {
    const res = await invoke<{ items: YtMusicItem[] }>("ytmusic_search", {
      query: variants[index],
      filter: filter ?? null,
      limit,
    });
    const items = res.items ?? [];
    if (items.length > 0 || index === variants.length - 1) return items;
  }
  return [];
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

/** Downloads the song via yt-dlp + ffmpeg into `Music/Hibiki` with tags. */
export async function downloadYtSong(videoId: string): Promise<YtDownloadResult> {
  requireTauri();
  return invoke<YtDownloadResult>("ytmusic_download_song", { videoId });
}

/** Lists songs already saved under `Music/Hibiki` from previous sessions. */
export async function listYtDownloads(): Promise<YtDownloadedSong[]> {
  requireTauri();
  return invoke<YtDownloadedSong[]>("ytmusic_list_downloads");
}

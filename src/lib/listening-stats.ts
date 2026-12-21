import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Track } from "@/lib/media";
import { translate } from "@/lib/i18n";

export type ListeningTrackStat = {
  id?: string;
  path: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  source: "local" | "youtube";
  videoId?: string | null;
  thumbnail?: string | null;
  playCount: number;
  listenedSeconds: number;
  lastPlayedAt: number;
};

export type ListeningStats = {
  totalPlays: number;
  totalSeconds: number;
  uniqueTracks: number;
  topTracks: ListeningTrackStat[];
};

export async function recordTrackPlay(track: Track): Promise<void> {
  if (!isTauri()) return;
  await invoke("record_track_play", {
    trackPath: track.path,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: Math.max(0, Math.round(track.duration)),
    source: track.source ?? "local",
    videoId: track.videoId ?? null,
    thumbnail: track.thumbnail ?? null,
  });
}

export async function addListeningTime(
  trackPath: string,
  seconds: number,
): Promise<void> {
  if (!isTauri() || !Number.isFinite(seconds) || seconds <= 0) return;
  await invoke("add_listening_time", { trackPath, seconds });
}

export async function fetchLastPlayedTrack(): Promise<ListeningTrackStat | null> {
  if (!isTauri()) return null;
  return invoke<ListeningTrackStat | null>("get_last_played_track");
}

export async function fetchListeningStats(
  folders: string[],
  limit = 10,
): Promise<ListeningStats> {
  if (!isTauri()) {
    return { totalPlays: 0, totalSeconds: 0, uniqueTracks: 0, topTracks: [] };
  }
  return invoke<ListeningStats>("get_listening_stats", { folders, limit });
}

export function formatListeningDuration(totalSeconds: number): string {
  const safe =
    Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  if (safe < 60)
    return translate("stats:duration.seconds", { count: safe });
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) {
    return minutes > 0
      ? translate("stats:duration.hoursMinutes", { hours, minutes })
      : translate("stats:duration.hours", { count: hours });
  }
  return translate("stats:duration.minutes", { count: minutes });
}

/** Maps a stored listening row back to a playable Track when possible. */
export function listeningStatToTrack(
  stat: ListeningTrackStat,
  libraryTracks: Track[] = [],
): Track | null {
  const local = libraryTracks.find((track) => track.path === stat.path);
  if (local) return local;
  if (stat.source === "youtube" && stat.videoId) {
    return {
      id: `ytmusic:${stat.videoId}`,
      path: stat.path,
      title: stat.title,
      artist: stat.artist,
      album: stat.album,
      duration: Math.max(0, Math.round(stat.duration)),
      source: "youtube",
      videoId: stat.videoId,
      thumbnail: stat.thumbnail ?? undefined,
    };
  }
  if (stat.id) {
    return {
      id: stat.id,
      path: stat.path,
      title: stat.title,
      artist: stat.artist,
      album: stat.album,
      duration: Math.max(0, Math.round(stat.duration)),
      source: "local",
    };
  }
  return null;
}

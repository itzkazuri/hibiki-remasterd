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

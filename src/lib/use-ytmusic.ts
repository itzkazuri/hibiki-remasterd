import { useCallback, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useLibraryStore } from "@/lib/library-store";
import { usePlayerStore } from "@/lib/player-store";
import { sortYtMoods, ytErrorText } from "@/lib/ytmusic-display";
import { translate } from "@/lib/i18n";
import { logError } from "@/lib/logger";
import { displayAlbum, displayArtist } from "@/lib/track-display";
import {
  downloadYtSong,
  getYtAlbum,
  getYtMoodCategories,
  getYtMoodPlaylists,
  getYtMusicHome,
  getYtPlaylist,
  isYtPlayable,
  listYtDownloads,
  searchYtMusic,
  ytItemToTrack,
  ytQueueFor,
  type YtDetail,
  type YtHomeSection,
  type YtMoodCategory,
  type YtMusicItem,
  type YtSearchFilter,
} from "@/lib/ytmusic";

export type YtNotice = {
  kind: "success" | "info" | "error";
  text: string;
  action?: "ffmpeg-settings";
};

export function useYtMusic() {
  const desktop = isTauri();
  const [isOnline, setIsOnline] = useState(
    () => typeof navigator === "undefined" || navigator.onLine,
  );
  const playTrack = usePlayerStore((state) => state.playTrack);
  const current = usePlayerStore((state) => state.current);
  const isPlaying = usePlayerStore((state) => state.isPlaying);

  const [sections, setSections] = useState<YtHomeSection[]>([]);
  const [moods, setMoods] = useState<YtMoodCategory[]>([]);
  const [activeMood, setActiveMood] = useState<YtMoodCategory | null>(null);
  const [moodPlaylists, setMoodPlaylists] = useState<YtMusicItem[]>([]);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [searchFilter, setSearchFilter] = useState<YtSearchFilter>("all");
  const [searchResults, setSearchResults] = useState<YtMusicItem[] | null>(null);
  const [detail, setDetail] = useState<YtDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<YtNotice | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<Record<string, string>>({});

  const loadInitial = useCallback(async () => {
    if (!desktop) return;
    setLoading(true);
    setError(null);
    try {
      const [home, categories] = await Promise.all([
        getYtMusicHome(8),
        getYtMoodCategories().catch((err) => {
          logError("web:ytmusic", err, "Failed to load YouTube Music moods");
          return { moods: [], genres: [] };
        }),
      ]);
      setSections(home);
      setMoods(sortYtMoods(categories.moods));
    } catch (err) {
      logError("web:ytmusic", err, "Failed to load the YouTube Music home page");
      setError(ytErrorText(err));
    } finally {
      setLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void listYtDownloads()
      .then((songs) => {
        if (!active) return;
        const restored: Record<string, string> = {};
        for (const song of songs) {
          if (song.videoId && song.path) restored[song.videoId] = song.path;
        }
        setDownloaded((previous) => ({ ...restored, ...previous }));
      })
      .catch((err) => {
        // The downloaded badges are best-effort; downloading still works.
        logError("web:ytmusic", err, "Failed to list YouTube Music downloads");
      });
    return () => {
      active = false;
    };
  }, [desktop]);

  useEffect(() => {
    const updateOnline = () => {
      setIsOnline(true);
      void loadInitial();
    };
    const updateOffline = () => setIsOnline(false);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOffline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOffline);
    };
  }, [loadInitial]);

  const resetSearch = useCallback(() => {
    setQuery("");
    setSubmittedQuery("");
    setSearchResults(null);
    setSearchFilter("all");
    setError(null);
  }, []);

  const handleQueryChange = (next: string) => {
    setQuery(next);
    if (!next.trim() && searchResults !== null) resetSearch();
  };

  const runSearch = useCallback(async (rawQuery: string, filter: YtSearchFilter) => {
    const q = rawQuery.trim();
    if (!q) {
      setSearchResults(null);
      setSubmittedQuery("");
      return;
    }
    setDetail(null);
    setActiveMood(null);
    setMoodPlaylists([]);
    setSubmittedQuery(q);
    setSearchFilter(filter);
    setNotice(null);
    setError(null);
    setLoading(true);
    try {
      const items = await searchYtMusic(
        q,
        filter === "all" ? undefined : filter,
        filter === "songs" ? 40 : 24,
      );
      setSearchResults(items);
    } catch (err) {
      logError("web:ytmusic", err, `Failed to search YouTube Music for '${q}'`);
      setError(ytErrorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const submitSearch = () => {
    void runSearch(query, "all");
  };

  const changeSearchFilter = (filter: YtSearchFilter) => {
    void runSearch(submittedQuery, filter);
  };

  const toggleMood = async (mood: YtMoodCategory) => {
    setDetail(null);
    setError(null);
    setNotice(null);
    if (activeMood?.params === mood.params) {
      setActiveMood(null);
      setMoodPlaylists([]);
      return;
    }
    if (searchResults !== null) resetSearch();
    setActiveMood(mood);
    setMoodPlaylists([]);
    setLoading(true);
    try {
      const items = await getYtMoodPlaylists(mood.params);
      setMoodPlaylists(items.slice(0, 24));
    } catch (err) {
      logError(
        "web:ytmusic",
        err,
        `Failed to load YouTube Music mood '${mood.title}'`,
      );
      setError(ytErrorText(err));
    } finally {
      setLoading(false);
    }
  };

  const clearMood = () => {
    setActiveMood(null);
    setMoodPlaylists([]);
  };

  const backFromDetail = () => setDetail(null);

  const openInBrowser = (item: YtMusicItem) => {
    if (item.videoId) {
      void openUrl(`https://music.youtube.com/watch?v=${item.videoId}`);
    } else if (item.playlistId) {
      void openUrl(`https://music.youtube.com/playlist?list=${item.playlistId}`);
    } else if (item.browseId) {
      void openUrl(`https://music.youtube.com/browse/${item.browseId}`);
    }
  };

  const playFromList = (item: YtMusicItem, list: YtMusicItem[]) => {
    if (!item.videoId) return;
    playTrack(ytItemToTrack(item), ytQueueFor(list, item));
  };

  const openPlaylist = async (item: YtMusicItem) => {
    if (!item.playlistId) return;
    setDetailLoading(true);
    setError(null);
    setNotice(null);
    try {
      // Load the complete playlist so playback can continue through its final song.
      const res = await getYtPlaylist(item.playlistId);
      setDetail({
        kind: "playlist",
        title: res.title || item.title,
        subtitle: res.author ?? item.artists,
        thumbnail: res.thumbnail ?? item.thumbnail ?? null,
        items: res.items,
      });
    } catch (err) {
      logError(
        "web:ytmusic",
        err,
        `Failed to open YouTube Music playlist '${item.playlistId}'`,
      );
      setError(ytErrorText(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const openAlbum = async (item: YtMusicItem) => {
    if (!item.browseId) return;
    setDetailLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await getYtAlbum(item.browseId);
      setDetail({
        kind: "album",
        title: res.title || item.title,
        subtitle: res.artists ?? item.artists,
        thumbnail: res.thumbnail ?? item.thumbnail ?? null,
        items: res.items,
      });
    } catch (err) {
      logError(
        "web:ytmusic",
        err,
        `Failed to open YouTube Music album '${item.browseId}'`,
      );
      setError(ytErrorText(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleOpen = (item: YtMusicItem, list: YtMusicItem[]) => {
    if (isYtPlayable(item)) {
      playFromList(item, list);
    } else if (item.playlistId) {
      void openPlaylist(item);
    } else if (item.browseId?.startsWith("MPRE")) {
      void openAlbum(item);
    } else {
      openInBrowser(item);
    }
  };

  const refreshLibrary = useCallback(async () => {
    if (!isTauri()) return;
    const store = useLibraryStore.getState();
    try {
      if (store.folders.length > 0) {
        await store.scan();
        return;
      }
      const dir = await invoke<string | null>("default_music_dir");
      if (dir) await store.addFolders([dir]);
    } catch (err) {
      // The download itself succeeded; refreshing the library is best-effort.
      logError("web:library", err, "Failed to refresh the library after a download");
    }
  }, []);

  const handleDownload = async (item: YtMusicItem) => {
    if (!item.videoId || downloadingId) return;
    const videoId = item.videoId;
    setDownloadingId(videoId);
    setNotice(null);
    try {
      const res = await downloadYtSong(videoId);
      setDownloaded((prev) => ({ ...prev, [videoId]: res.path }));
      if (res.duplicate) {
        setNotice({
          kind: "info",
          text: translate("youtube:download.duplicate", {
            title: res.title,
            path: res.path,
          }),
        });
        return;
      }
      setNotice({
        kind: "success",
        text: translate("youtube:download.success", {
          title: res.title,
          artist: displayArtist(res.artist),
          album: displayAlbum(res.album),
          path: res.path,
        }),
      });
      void refreshLibrary();
    } catch (err) {
      logError("web:ytmusic", err, `Failed to download YouTube Music video '${videoId}'`);
      const text = ytErrorText(err);
      const ffmpegRelated = /ffmpeg/i.test(text);
      setNotice({ kind: "error", text, ...(ffmpegRelated ? { action: "ffmpeg-settings" as const } : {}) });
    } finally {
      setDownloadingId(null);
    }
  };

  const playDetailAll = () => {
    if (!detail) return;
    const first = detail.items.find((item) => item.videoId);
    if (first) playFromList(first, detail.items);
  };

  const activeVideoId =
    current?.source === "youtube" ? (current.videoId ?? null) : null;

  return {
    desktop,
    isOnline,
    loading,
    detailLoading,
    error,
    notice,
    setNotice,
    query,
    handleQueryChange,
    submittedQuery,
    searchFilter,
    searchResults,
    moods,
    activeMood,
    moodPlaylists,
    sections,
    detail,
    downloadingId,
    downloaded,
    activeVideoId,
    isPlaying,
    submitSearch,
    changeSearchFilter,
    resetSearch,
    toggleMood,
    clearMood,
    openItem: handleOpen,
    playItem: playFromList,
    playDetailAll,
    backFromDetail,
    downloadItem: (item: YtMusicItem) => void handleDownload(item),
  };
}

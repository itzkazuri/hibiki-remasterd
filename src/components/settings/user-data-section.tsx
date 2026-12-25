import { useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { CacheCleanupCard } from "@/components/settings/cache-cleanup-card";
import { SettingsCard } from "@/components/settings/settings-card";
import { useLibraryStore } from "@/lib/library-store";
import { usePlaylistStore } from "@/lib/playlist-store";
import { getLyricsCachePath, getStoragePath } from "@/lib/user-settings";
import { formatTotalDuration } from "@/lib/media";

export function UserDataSection() {
  const { t } = useTranslation(["settings", "errors"]);
  const navigate = useNavigate();
  const desktop = isTauri();

  const folders = useLibraryStore((state) => state.folders);
  const tracks = useLibraryStore((state) => state.tracks);
  const loading = useLibraryStore((state) => state.loading);
  const libraryError = useLibraryStore((state) => state.error);
  const scan = useLibraryStore((state) => state.scan);
  const pickFolder = useLibraryStore((state) => state.pickFolder);
  const removeFolder = useLibraryStore((state) => state.removeFolder);

  const playlists = usePlaylistStore((state) => state.playlists);
  const clearAllPlaylists = usePlaylistStore((state) => state.clearAll);

  const [storagePath, setStoragePath] = useState<string | null>(null);
  const [lyricsCachePath, setLyricsCachePath] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void getStoragePath()
      .then((path) => {
        if (active) setStoragePath(path);
      })
      .catch(() => {
        // Path display is informational only.
      });
    void getLyricsCachePath()
      .then((path) => {
        if (active) setLyricsCachePath(path);
      })
      .catch(() => {
        // Path display is informational only.
      });
    return () => {
      active = false;
    };
  }, [desktop]);

  const nonEmptyCount = (values: string[]) =>
    new Set(values.map((value) => value.trim()).filter(Boolean)).size;
  const albumCount = nonEmptyCount(tracks.map((track) => track.album));
  const artistCount = nonEmptyCount(tracks.map((track) => track.artist));
  const totalDuration = tracks.reduce((total, track) => total + track.duration, 0);

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        title={t("userData.folders.title")}
        description={t("userData.folders.description")}
        icon="folder_open"
      >
        <div className="flex flex-col gap-3">
          <p className="text-body-medium text-on-surface-variant">
            {folders.length > 0
              ? t("userData.folders.stats", {
                  count: folders.length,
                  folders: folders.length,
                  tracks: tracks.length,
                  albums: albumCount,
                  artists: artistCount,
                  duration:
                    totalDuration > 0
                      ? ` • ${formatTotalDuration(totalDuration)}`
                      : "",
                })
              : t("userData.folders.none")}
          </p>

          {folders.length > 0 && (
            <ul className="flex flex-col gap-2">
              {folders.map((item, index) => (
                <li
                  key={item}
                  className="flex items-center gap-2.5 rounded-2xl bg-surface-container-highest px-3 py-2.5"
                >
                  <Icon name="folder_open" className="shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-title-small" title={item}>
                      {item}
                    </p>
                    <p className="text-label-small text-on-surface-variant">
                      {t("userData.folders.folderLabel", { index: index + 1 })}
                    </p>
                  </div>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={loading}
                    aria-label={t("userData.folders.removeAria", { folder: item })}
                    title={t("userData.folders.removeTitle")}
                    onClick={() => void removeFolder(item)}
                  >
                    <Icon name="close" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {libraryError && (
            <div
              role="alert"
              className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
            >
              {libraryError}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="tonal"
              disabled={loading || folders.length === 0}
              onClick={() => void scan()}
            >
              <Icon name={loading ? "sync" : "refresh"} />
              {t("userData.folders.rescan")}
            </Button>
            <Button disabled={loading} onClick={() => void pickFolder()}>
              <Icon name="add" />
              {t("userData.folders.add")}
            </Button>
          </div>

          {folders.length > 0 && (
            <p className="text-label-medium text-on-surface-variant">
              {t("userData.folders.removeNote")}
            </p>
          )}

          {!desktop && (
            <p className="text-body-small text-on-surface-variant">
              <Trans
                t={t}
                i18nKey="userData.folders.browserNote"
                components={{ mono: <span className="font-mono" /> }}
              />
            </p>
          )}
        </div>
      </SettingsCard>

      <SettingsCard
        title={t("userData.playlists.title")}
        description={t("userData.playlists.description")}
        icon="queue_music"
      >
        <div className="flex flex-col gap-3">
          <p className="text-body-medium text-on-surface-variant">
            {playlists.length === 0
              ? t("userData.playlists.none")
              : t("userData.playlists.count", {
                  count: playlists.length,
                  names: playlists.map((playlist) => playlist.name).join(", "),
                })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="tonal" onClick={() => void navigate({ to: "/music" })}>
              <Icon name="queue_music" />
              {t("userData.playlists.manage")}
            </Button>
            {playlists.length > 0 && (
              <Button
                variant="outlined"
                className="text-error"
                onClick={() => setConfirmOpen(true)}
              >
                <Icon name="delete" />
                {t("userData.playlists.deleteAll")}
              </Button>
            )}
          </div>
        </div>

        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t("userData.deleteAllDialog.title")}
          description={t("userData.deleteAllDialog.description")}
          confirmLabel={t("userData.deleteAllDialog.confirm")}
          onConfirm={async () => {
            const success = await clearAllPlaylists();
            return success
              ? null
              : (usePlaylistStore.getState().error ??
                  t("errors:playlist.deleteFailed"));
          }}
        />
      </SettingsCard>

      <SettingsCard
        title={t("userData.storage.title")}
        description={t("userData.storage.description")}
        icon="database"
      >
        <p className="text-body-medium text-on-surface-variant">
          {t("userData.storage.body")}
        </p>
        <div className="mt-3 flex flex-col gap-3 rounded-2xl bg-surface-container-highest px-4 py-3">
          <div>
            <p className="text-label-medium text-on-surface-variant">
              {t("userData.storage.dbLocation")}
            </p>
            <p className="mt-0.5 font-mono text-body-medium break-all text-on-surface">
              {storagePath ??
                (desktop
                  ? t("userData.storage.loading")
                  : t("userData.storage.desktopOnly"))}
            </p>
          </div>
          <div>
            <p className="text-label-medium text-on-surface-variant">
              {t("userData.storage.lyricsCache")}
            </p>
            <p className="mt-0.5 font-mono text-body-medium break-all text-on-surface">
              {lyricsCachePath ??
                (desktop
                  ? t("userData.storage.loading")
                  : t("userData.storage.desktopOnly"))}
            </p>
          </div>
        </div>
      </SettingsCard>

      <CacheCleanupCard />
    </div>
  );
}

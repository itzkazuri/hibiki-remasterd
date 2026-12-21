import { useTranslation } from "react-i18next";
import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import type { YtMusicItem } from "@/lib/ytmusic";

export type YtDownloadProps = {
  downloadingId: string | null;
  downloaded: Record<string, string>;
  onDownload: (item: YtMusicItem) => void;
};

export function DownloadButton({
  item,
  downloadingId,
  downloaded,
  onDownload,
}: YtDownloadProps & { item: YtMusicItem }) {
  const { t } = useTranslation("youtube");
  if (!item.videoId) return null;
  const videoId = item.videoId;
  const isDownloading = downloadingId === videoId;
  const savedPath = downloaded[videoId];
  const label = isDownloading
    ? t("download.downloading")
    : savedPath
      ? t("download.downloaded", { path: savedPath })
      : t("download.downloadAria", {
          title: item.title,
          folder: t("download.folder"),
        });
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={downloadingId !== null}
      onClick={() => onDownload(item)}
      className={cn(
        "state-layer grid size-9 shrink-0 place-items-center rounded-full text-on-surface-variant outline-none transition-colors focus-ring disabled:cursor-default disabled:opacity-50",
        savedPath && "text-primary",
      )}
    >
      <Icon
        name={isDownloading ? "sync" : savedPath ? "download_done" : "download"}
        size={20}
        className={isDownloading ? "animate-spin" : undefined}
      />
    </button>
  );
}

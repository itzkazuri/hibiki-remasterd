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
  if (!item.videoId) return null;
  const videoId = item.videoId;
  const isDownloading = downloadingId === videoId;
  const savedPath = downloaded[videoId];
  const label = isDownloading
    ? "Mengunduh lagu..."
    : savedPath
      ? `Sudah diunduh ke ${savedPath}`
      : `Unduh “${item.title}” ke Musik/Hibiki (kualitas terbaik)`;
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

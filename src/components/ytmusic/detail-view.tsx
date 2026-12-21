import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";
import { isYtPlayable, type YtDetail, type YtMusicItem } from "@/lib/ytmusic";
import {
  DownloadButton,
  type YtDownloadProps,
} from "@/components/ytmusic/download-button";

export function DetailView({
  detail,
  activeVideoId,
  isPlaying,
  onBack,
  onPlay,
  onPlayAll,
  downloadingId,
  downloaded,
  onDownload,
}: {
  detail: YtDetail;
  activeVideoId: string | null;
  isPlaying: boolean;
  onBack: () => void;
  onPlay: (item: YtMusicItem) => void;
  onPlayAll: () => void;
} & YtDownloadProps) {
  const { t } = useTranslation(["youtube", "common"]);
  const playableCount = detail.items.filter(isYtPlayable).length;
  const cover =
    detail.items.find((item) => item.videoId)?.thumbnail ??
    detail.items[0]?.thumbnail ??
    null;
  return (
    <section className="flex flex-col gap-6">
      <button
        type="button"
        onClick={onBack}
        className="state-layer inline-flex w-fit items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-3 text-label-large text-on-surface-variant outline-none hover:text-on-surface focus-ring"
      >
        <Icon name="arrow_back" size={20} />
        {t("common:actions.back")}
      </button>

      <header className="flex flex-col gap-5 sm:flex-row sm:items-end">
        <div className="aspect-square w-40 shrink-0 overflow-hidden rounded-3xl bg-surface-container-highest shadow-elevation-2 sm:w-48 lg:w-56">
          {cover ? (
            <img
              src={cover}
              alt=""
              referrerPolicy="no-referrer"
              className="size-full object-cover"
            />
          ) : (
            <div className="grid size-full place-items-center text-on-surface-variant">
              <Icon name="queue_music" size={56} />
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-label-large text-primary">
            {detail.kind === "playlist" ? t("detail.kindPlaylist") : t("detail.kindAlbum")}
          </p>
          <h2 className="text-headline-large-emphasized text-on-surface">
            {detail.title}
          </h2>
          {detail.subtitle && (
            <p className="text-body-large text-on-surface-variant">{detail.subtitle}</p>
          )}
          <p className="text-body-small text-on-surface-variant">{t("detail.trackCount", { count: playableCount })}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button disabled={playableCount === 0} onClick={onPlayAll}>
              <Icon name="play_arrow" fill />
              {t("detail.playAll")}
            </Button>
          </div>
        </div>
      </header>

      {detail.items.length === 0 ? (
        <p className="text-body-medium text-on-surface-variant">
          {t("detail.empty", {
            count: playableCount,
            kind:
              detail.kind === "playlist"
                ? t("detail.kindPlaylistShort")
                : t("detail.kindAlbumShort"),
          })}
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {detail.items.map((item, idx) => {
            const active = Boolean(item.videoId && item.videoId === activeVideoId);
            return (
              <li
                key={`${item.videoId ?? idx}-${idx}`}
                className={cn(
                  "group flex items-center gap-1 rounded-2xl pr-1.5 transition-colors",
                  active ? "bg-secondary-container/60" : "hover:bg-surface-container",
                )}
              >
                <button
                  type="button"
                  disabled={!item.videoId}
                  onClick={() => onPlay(item)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 text-left outline-none focus-ring disabled:cursor-default"
                >
                  <span className="w-6 shrink-0 text-center text-body-small text-on-surface-variant">
                    {active && isPlaying ? (
                      <Icon name="graphic_eq" size={18} className="inline text-primary" />
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <span className="relative block size-11 shrink-0 overflow-hidden rounded-lg bg-surface-container-highest">
                    {item.thumbnail ? (
                      <img
                        src={item.thumbnail}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="grid size-full place-items-center text-on-surface-variant">
                        <Icon name="music_note" size={20} />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block truncate text-title-small",
                        active ? "text-on-secondary-container" : "text-on-surface",
                      )}
                    >
                      {item.title}
                    </span>
                    <span className="block truncate text-body-small text-on-surface-variant">
                      {item.artists || detail.subtitle || "YouTube Music"}
                    </span>
                  </span>
                  {item.duration && (
                    <span className="hidden shrink-0 text-body-small text-on-surface-variant sm:block">
                      {item.duration}
                    </span>
                  )}
                </button>
                <DownloadButton
                  item={item}
                  downloadingId={downloadingId}
                  downloaded={downloaded}
                  onDownload={onDownload}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

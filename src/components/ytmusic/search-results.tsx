import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { FilterChip } from "@/components/m3e/chip";
import { Icon } from "@/components/m3e/icon";
import { YT_SEARCH_FILTERS } from "@/lib/ytmusic-display";
import type { YtMusicItem, YtSearchFilter } from "@/lib/ytmusic";
import type { YtDownloadProps } from "@/components/ytmusic/download-button";
import { CardGrid } from "@/components/ytmusic/card-grid";
import { SongRow } from "@/components/ytmusic/song-row";

export function SearchResults({
  query,
  filter,
  items,
  activeVideoId,
  isPlaying,
  onFilter,
  onReset,
  onPlay,
  onOpen,
  downloadingId,
  downloaded,
  onDownload,
}: {
  query: string;
  filter: YtSearchFilter;
  items: YtMusicItem[];
  activeVideoId: string | null;
  isPlaying: boolean;
  onFilter: (filter: YtSearchFilter) => void;
  onReset: () => void;
  onPlay: (item: YtMusicItem, list: YtMusicItem[]) => void;
  onOpen: (item: YtMusicItem, list: YtMusicItem[]) => void;
} & YtDownloadProps) {
  const { t } = useTranslation(["youtube", "common"]);
  const songs = items.filter((item) => Boolean(item.videoId));
  const others = items.filter((item) => !item.videoId);
  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label-large text-primary">{t("search.eyebrow")}</p>
          <h2 className="text-headline-large-emphasized">“{query}”</h2>
        </div>
        <Button variant="outlined" size="sm" onClick={onReset}>
          <Icon name="close" />
          {t("common:actions.reset")}
        </Button>
      </header>

      <div className="flex flex-wrap gap-2">
        {YT_SEARCH_FILTERS.map((option) => (
          <FilterChip
            key={option.value}
            pressed={filter === option.value}
            onPressedChange={(pressed) => {
              if (pressed) onFilter(option.value);
            }}
          >
            {t(option.labelKey)}
          </FilterChip>
        ))}
      </div>

      {items.length === 0 ? (
        <p className="rounded-3xl bg-surface-container-low px-6 py-10 text-center text-body-medium text-on-surface-variant">
          {t("search.empty", { query })}
        </p>
      ) : (
        <div className="flex flex-col gap-8">
          {songs.length > 0 && (
            <div className="grid gap-x-6 gap-y-0.5 md:grid-cols-2 xl:grid-cols-3">
              {songs.map((item, idx) => {
                const active = Boolean(item.videoId && item.videoId === activeVideoId);
                return (
                  <SongRow
                    key={`${item.videoId ?? idx}-${idx}`}
                    item={item}
                    active={active}
                    isPlaying={isPlaying}
                    onPlay={() => onPlay(item, songs)}
                    downloadingId={downloadingId}
                    downloaded={downloaded}
                    onDownload={onDownload}
                  />
                );
              })}
            </div>
          )}
          {others.length > 0 && (
            <CardGrid
              items={others}
              activeVideoId={activeVideoId}
              isPlaying={isPlaying}
              onOpen={(item) => onOpen(item, others)}
            />
          )}
        </div>
      )}
    </section>
  );
}

import { useTranslation } from "react-i18next";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { ytMoodLabel } from "@/lib/ytmusic-display";
import type { YtMoodCategory, YtMusicItem } from "@/lib/ytmusic";
import { CardGrid } from "@/components/ytmusic/card-grid";

export function MoodResults({
  mood,
  items,
  activeVideoId,
  isPlaying,
  onClear,
  onOpen,
}: {
  mood: YtMoodCategory;
  items: YtMusicItem[];
  activeVideoId: string | null;
  isPlaying: boolean;
  onClear: () => void;
  onOpen: (item: YtMusicItem, list: YtMusicItem[]) => void;
}) {
  const { t } = useTranslation("youtube");
  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-label-large text-primary">{t("mood.eyebrow")}</p>
          <h2 className="text-headline-large-emphasized">{ytMoodLabel(mood.title)}</h2>
        </div>
        <Button variant="tonal" size="sm" onClick={onClear}>
          <Icon name="arrow_back" />
          {t("mood.back")}
        </Button>
      </header>
      {items.length === 0 ? (
        <p className="text-body-medium text-on-surface-variant">
          {t("mood.noPlaylists")}
        </p>
      ) : (
        <CardGrid
          items={items}
          activeVideoId={activeVideoId}
          isPlaying={isPlaying}
          onOpen={(item) => onOpen(item, items)}
        />
      )}
    </section>
  );
}

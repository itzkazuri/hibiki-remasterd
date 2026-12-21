import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import { FilterChip } from "@/components/m3e/chip";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import {
  YtNoticeBanner,
  YtRateLimitBanner,
} from "@/components/ytmusic/banners";
import { DetailView } from "@/components/ytmusic/detail-view";
import { HomeSectionView } from "@/components/ytmusic/home-section";
import { MoodResults } from "@/components/ytmusic/mood-results";
import { SearchResults } from "@/components/ytmusic/search-results";
import { YtSearchBar } from "@/components/ytmusic/search-bar";
import { useYtMusic } from "@/lib/use-ytmusic";
import { ytMoodLabel } from "@/lib/ytmusic-display";

export function YouTubeMusicPage() {
  const { t } = useTranslation("youtube");
  const navigate = useNavigate();
  const yt = useYtMusic();

  if (!yt.desktop) {
    return (
      <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
        <header>
          <p className="text-label-large text-primary">{t("header.eyebrow")}</p>
          <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
            {t("header.title")}
          </h1>
        </header>
        <div className="rounded-3xl bg-surface-container-low p-6 text-body-medium text-on-surface-variant">
          {t("desktopOnly")}
        </div>
      </div>
    );
  }

  const downloadProps = {
    downloadingId: yt.downloadingId,
    downloaded: yt.downloaded,
    onDownload: yt.downloadItem,
  };

  const loadingText = yt.detailLoading
    ? t("loading.detail")
    : yt.activeMood && yt.searchResults === null
      ? t("loading.mood", { mood: ytMoodLabel(yt.activeMood.title) })
      : yt.submittedQuery
        ? t("loading.search")
        : t("loading.home");

  return (
    <div className="flex w-full flex-col gap-5 px-6 py-6 lg:px-10 lg:py-7">
      <YtSearchBar
        query={yt.query}
        loading={yt.loading}
        onQueryChange={yt.handleQueryChange}
        onSubmit={yt.submitSearch}
        onClear={() => yt.handleQueryChange("")}
      />

      <YtRateLimitBanner />

      {!yt.isOnline && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-outline-variant/60 bg-surface-container-low px-4 py-4 text-on-surface"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
            <Icon name="cloud_off" size={22} />
          </span>
          <div className="min-w-0">
            <p className="text-title-medium">{t("offline.title")}</p>
            <p className="mt-0.5 text-body-medium text-on-surface-variant">
              {t("offline.description")}
            </p>
          </div>
        </div>
      )}

      {yt.notice && (
        <YtNoticeBanner
          notice={yt.notice}
          onDismiss={() => yt.setNotice(null)}
          onOpenMusic={() => void navigate({ to: "/music" })}
          onOpenFfmpegSettings={() => void navigate({ to: "/settings", search: { section: "peralatan" } })}
        />
      )}

      {yt.isOnline && !yt.detail && yt.searchResults === null && yt.moods.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {yt.moods.map((mood) => (
            <FilterChip
              key={mood.params}
              pressed={yt.activeMood?.params === mood.params}
              onPressedChange={(pressed) => {
                if (pressed || yt.activeMood?.params === mood.params) {
                  void yt.toggleMood(mood);
                }
              }}
            >
              {ytMoodLabel(mood.title)}
            </FilterChip>
          ))}
        </div>
      )}

      {yt.isOnline && yt.error && (
        <div
          role="alert"
          className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
        >
          {yt.error}
        </div>
      )}

      {!yt.isOnline ? null : yt.loading || yt.detailLoading ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl bg-surface-container-low px-6 py-14 text-center">
          <LoadingIndicator size={48} />
          <p className="text-body-medium text-on-surface-variant">{loadingText}</p>
        </div>
      ) : yt.detail ? (
        <DetailView
          detail={yt.detail}
          activeVideoId={yt.activeVideoId}
          isPlaying={yt.isPlaying}
          onBack={yt.backFromDetail}
          onPlay={(item) => yt.playItem(item, yt.detail?.items ?? [])}
          onPlayAll={yt.playDetailAll}
          {...downloadProps}
        />
      ) : yt.searchResults !== null ? (
        <SearchResults
          query={yt.submittedQuery}
          filter={yt.searchFilter}
          items={yt.searchResults}
          activeVideoId={yt.activeVideoId}
          isPlaying={yt.isPlaying}
          onFilter={yt.changeSearchFilter}
          onReset={yt.resetSearch}
          onPlay={yt.playItem}
          onOpen={yt.openItem}
          {...downloadProps}
        />
      ) : yt.activeMood ? (
        <MoodResults
          mood={yt.activeMood}
          items={yt.moodPlaylists}
          activeVideoId={yt.activeVideoId}
          isPlaying={yt.isPlaying}
          onClear={yt.clearMood}
          onOpen={yt.openItem}
        />
      ) : yt.sections.length === 0 ? (
        <p className="rounded-3xl bg-surface-container-low px-6 py-10 text-center text-body-medium text-on-surface-variant">
          {t("empty.noRecommendations")}
        </p>
      ) : (
        <div className="flex flex-col gap-8">
          {yt.sections.map((section, index) => (
            <HomeSectionView
              key={`${section.title}-${index}`}
              section={section}
              activeVideoId={yt.activeVideoId}
              isPlaying={yt.isPlaying}
              onPlay={yt.playItem}
              onOpen={yt.openItem}
              {...downloadProps}
            />
          ))}
        </div>
      )}
    </div>
  );
}

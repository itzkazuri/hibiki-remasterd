import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearch } from "@tanstack/react-router";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import { cn } from "@/lib/m3e/cn";

const AppearanceSection = lazy(() =>
  import("@/components/settings/appearance-section").then((module) => ({
    default: module.AppearanceSection,
  })),
);
const PlaybackSection = lazy(() =>
  import("@/components/settings/playback-section").then((module) => ({
    default: module.PlaybackSection,
  })),
);
const UserDataSection = lazy(() =>
  import("@/components/settings/user-data-section").then((module) => ({
    default: module.UserDataSection,
  })),
);
const DevelopmentSection = import.meta.env.DEV
  ? lazy(() =>
      import("@/components/settings/development-section").then((module) => ({
        default: module.DevelopmentSection,
      })),
    )
  : null;
const SystemSection = lazy(() =>
  import("@/components/settings/system-section").then((module) => ({
    default: module.SystemSection,
  })),
);
const FfmpegSection = lazy(() =>
  import("@/components/settings/ffmpeg-section").then((module) => ({
    default: module.FfmpegSection,
  })),
);
const AboutSection = lazy(() =>
  import("@/components/settings/about-section").then((module) => ({
    default: module.AboutSection,
  })),
);

/**
 * Settings sections are a plain list so new pages (subtitle, video, ffmpeg,
 * shortcuts, …) can be appended later without touching the page shell.
 */
const ALL_SECTIONS = [
  { id: "tampilan", key: "appearance", icon: "palette" },
  { id: "pemutaran", key: "playback", icon: "headphones" },
  { id: "data", key: "data", icon: "database" },
  { id: "sistem", key: "system", icon: "devices" },
  { id: "pengembangan", key: "development", icon: "developer_mode" },
  { id: "peralatan", key: "tools", icon: "info" },
  { id: "tentang", key: "about", icon: "info" },
] as const;

type SectionId = (typeof ALL_SECTIONS)[number]["id"];

const SECTIONS = ALL_SECTIONS.filter(
  (item) => import.meta.env.DEV || item.id !== "pengembangan",
);

export function SettingsPage() {
  const { t } = useTranslation("settings");
  const search = useSearch({ from: "/settings" });
  const [showTools, setShowTools] = useState(true);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<{ showPage: boolean }>("ffmpeg_settings_info")
      .then((info) => setShowTools(info.showPage))
      .catch(() => setShowTools(true));
  }, []);
  const sections = SECTIONS.filter((item) => item.id !== "peralatan" || showTools);
  const requestedSection = sections.find((item) => item.id === search.section)?.id;
  const [section, setSection] = useState<SectionId>(requestedSection ?? "tampilan");
  const activeSection = sections.find((item) => item.id === section) ?? sections[0];
  const labelOf = (key: string) => t(`sections.${key}.label` as never);
  const descriptionOf = (key: string) => t(`sections.${key}.description` as never);

  useEffect(() => {
    if (requestedSection) setSection(requestedSection);
    else if (!sections.some((item) => item.id === section)) setSection(sections[0].id);
  }, [requestedSection, section, sections]);

  return (
    <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
      <header>
        <p className="text-label-large text-primary">{t("page.eyebrow")}</p>
        <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
          {t("page.title")}
        </h1>
        <p className="mt-1 max-w-2xl text-body-large text-on-surface-variant">
          {t("page.description")}
        </p>
      </header>

      <div className="grid items-start gap-6 md:grid-cols-[272px_minmax(0,1fr)]">
        <nav
          aria-label={t("page.navAria")}
          className="rounded-3xl bg-surface-container-low p-2"
        >
          <ul className="flex flex-col gap-0.5">
            {sections.map((item) => {
              const active = item.id === section;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setSection(item.id)}
                    className={cn(
                      "state-layer relative flex w-full items-center gap-3 overflow-hidden rounded-full px-4 py-3 text-left outline-none transition-colors focus-ring",
                      active
                        ? "bg-secondary-container text-on-secondary-container"
                        : "text-on-surface-variant hover:bg-on-surface/8 hover:text-on-surface",
                    )}
                  >
                    <Icon name={item.icon} fill={active} />
                    <span className="min-w-0">
                      <span className="block text-label-large">{labelOf(item.key)}</span>
                      <span
                        className={cn(
                          "block truncate text-body-small",
                          active
                            ? "text-on-secondary-container/80"
                            : "text-on-surface-variant",
                        )}
                      >
                        {descriptionOf(item.key)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <section aria-label={labelOf(activeSection.key)} className="flex min-w-0 flex-col gap-4">
          <div>
            <h2 className="text-headline-small">{labelOf(activeSection.key)}</h2>
            <p className="text-body-medium text-on-surface-variant">
              {descriptionOf(activeSection.key)}
            </p>
          </div>

          <Suspense
            fallback={
              <div
                role="status"
                className="flex min-h-48 items-center justify-center text-on-surface-variant"
              >
                <LoadingIndicator aria-label={t("page.loading")} />
              </div>
            }
          >
            {section === "tampilan" && <AppearanceSection />}
            {section === "pemutaran" && <PlaybackSection />}
            {section === "data" && <UserDataSection />}
            {DevelopmentSection && section === "pengembangan" && <DevelopmentSection />}
            {section === "sistem" && <SystemSection />}
            {section === "peralatan" && <FfmpegSection />}
            {section === "tentang" && <AboutSection />}
          </Suspense>
        </section>
      </div>
    </div>
  );
}

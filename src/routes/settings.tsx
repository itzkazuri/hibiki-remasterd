import { lazy, Suspense, useEffect, useState } from "react";
import { useSearch } from "@tanstack/react-router";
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
  {
    id: "tampilan",
    label: "Tampilan",
    description: "Tema, warna, gerakan",
    icon: "palette",
  },
  {
    id: "pemutaran",
    label: "Pemutaran",
    description: "Acak, ulangi, volume",
    icon: "headphones",
  },
  {
    id: "data",
    label: "Data pengguna",
    description: "Folder musik & playlist",
    icon: "database",
  },
  {
    id: "sistem",
    label: "Integrasi sistem",
    description: "Aplikasi default musik",
    icon: "devices",
  },
  {
    id: "pengembangan",
    label: "Pengembangan",
    description: "DevTools & debug",
    icon: "developer_mode",
  },
  {
    id: "peralatan",
    label: "Peralatan",
    description: "FFmpeg dan unduhan audio",
    icon: "info",
  },
  {
    id: "tentang",
    label: "Tentang",
    description: "Informasi aplikasi",
    icon: "info",
  },
] as const;

type SectionId = (typeof ALL_SECTIONS)[number]["id"];

const SECTIONS = ALL_SECTIONS.filter(
  (item) => import.meta.env.DEV || item.id !== "pengembangan",
);

export function SettingsPage() {
  const search = useSearch({ from: "/settings" });
  const requestedSection = SECTIONS.find((item) => item.id === search.section)?.id;
  const [section, setSection] = useState<SectionId>(requestedSection ?? "tampilan");
  const activeSection = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];

  useEffect(() => {
    if (requestedSection) setSection(requestedSection);
  }, [requestedSection]);

  return (
    <div className="flex w-full flex-col gap-6 px-6 py-6 lg:px-10 lg:py-8">
      <header>
        <p className="text-label-large text-primary">Preferensi</p>
        <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
          Pengaturan
        </h1>
        <p className="mt-1 max-w-2xl text-body-large text-on-surface-variant">
          Kelola tampilan, pemutaran, dan data pengguna Hibiki.
        </p>
      </header>

      <div className="grid items-start gap-6 md:grid-cols-[272px_minmax(0,1fr)]">
        <nav
          aria-label="Bagian pengaturan"
          className="rounded-3xl bg-surface-container-low p-2"
        >
          <ul className="flex flex-col gap-0.5">
            {SECTIONS.map((item) => {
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
                      <span className="block text-label-large">{item.label}</span>
                      <span
                        className={cn(
                          "block truncate text-body-small",
                          active
                            ? "text-on-secondary-container/80"
                            : "text-on-surface-variant",
                        )}
                      >
                        {item.description}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <section aria-label={activeSection.label} className="flex min-w-0 flex-col gap-4">
          <div>
            <h2 className="text-headline-small">{activeSection.label}</h2>
            <p className="text-body-medium text-on-surface-variant">
              {activeSection.description}
            </p>
          </div>

          <Suspense
            fallback={
              <div
                role="status"
                className="flex min-h-48 items-center justify-center text-on-surface-variant"
              >
                <LoadingIndicator aria-label="Memuat pengaturan" />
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

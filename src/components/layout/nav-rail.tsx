import { useTranslation } from "react-i18next";
import { Link } from "@tanstack/react-router";
import { HibikiLogo } from "@/components/brand/hibiki-logo";
import { Icon } from "@/components/m3e/icon";
import { Separator } from "@/components/m3e/separator";
import { useColorMode } from "@/components/m3e/color-mode-provider";
import { cn } from "@/lib/m3e/cn";

const mainNav = [
  { to: "/", labelKey: "nav.home", icon: "home" },
  { to: "/library", labelKey: "nav.library", icon: "video_library" },
  { to: "/music", labelKey: "nav.music", icon: "library_music" },
  { to: "/youtube-music", labelKey: "nav.youtubeMusic", icon: "music_note" },
  { to: "/stats", labelKey: "nav.stats", icon: "bar_chart" },
] as const;

const bottomNav = [
  { to: "/settings", labelKey: "nav.settings", icon: "settings" },
] as const;

type NavItemProps = {
  to: string;
  label: string;
  icon: string;
};

function NavItem({ to, label, icon }: NavItemProps) {
  return (
    <Link
      to={to}
      className="group flex w-full flex-col items-center gap-1 rounded-2xl outline-none focus-ring"
    >
      {({ isActive }) => (
        <>
          <span
            className={cn(
              "state-layer relative flex h-8 w-16 items-center justify-center overflow-hidden rounded-full transition-colors duration-200",
              isActive
                ? "bg-secondary-container text-on-secondary-container"
                : "text-on-surface-variant group-hover:text-on-surface",
            )}
          >
            <Icon name={icon} fill={isActive} />
          </span>
          <span
            className={cn(
              "text-center text-label-medium whitespace-nowrap transition-colors",
              isActive
                ? "text-on-surface"
                : "text-on-surface-variant group-hover:text-on-surface",
            )}
          >
            {label}
          </span>
        </>
      )}
    </Link>
  );
}

export function NavRail() {
  const { t } = useTranslation("common");
  const { resolvedMode, toggleMode } = useColorMode();
  const isDark = resolvedMode === "dark";

  return (
    <aside className="my-2 ml-2 flex w-[88px] shrink-0 flex-col items-center gap-4 rounded-[var(--md-sys-shape-corner-extra-large)] border border-outline-variant/25 bg-surface-container py-4">
      <Link
        to="/"
        aria-label={t("nav.brandAria")}
        className="state-layer relative flex size-12 items-center justify-center overflow-hidden rounded-2xl bg-primary text-on-primary shadow-elevation-1 outline-none focus-ring"
      >
        <HibikiLogo className="size-8" />
      </Link>

      <nav className="flex w-full flex-1 flex-col items-center gap-3 px-2 pt-1">
        {mainNav.map((item) => (
          <NavItem key={item.to} to={item.to} label={t(item.labelKey)} icon={item.icon} />
        ))}
      </nav>

      <div className="flex w-full flex-col items-center gap-3 px-2">
        <Separator className="w-10" />
        <button
          type="button"
          onClick={toggleMode}
          title={isDark ? t("nav.toggleLight") : t("nav.toggleDark")}
          aria-label={isDark ? t("nav.toggleLight") : t("nav.toggleDark")}
          className="state-layer relative flex size-10 items-center justify-center overflow-hidden rounded-full text-on-surface-variant outline-none focus-ring hover:text-on-surface"
        >
          <Icon name={isDark ? "light_mode" : "dark_mode"} />
        </button>
        {bottomNav.map((item) => (
          <NavItem key={item.to} to={item.to} label={t(item.labelKey)} icon={item.icon} />
        ))}
      </div>
    </aside>
  );
}

import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { AppShell } from "@/components/layout/app-shell";
import { FatalErrorPage, NotFoundPage } from "@/components/router-error-pages";

const rootRoute = createRootRoute({
  component: AppShell,
  errorComponent: FatalErrorPage,
  notFoundComponent: NotFoundPage,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: lazyRouteComponent(() => import("@/routes/home"), "HomePage"),
});

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/library",
  component: lazyRouteComponent(() => import("@/routes/library"), "LibraryPage"),
});

const musicRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/music",
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    tab?: "songs" | "albums" | "artists";
    album?: string;
    artist?: string;
  } => {
    const result: {
      tab?: "songs" | "albums" | "artists";
      album?: string;
      artist?: string;
    } = {};
    if (
      search.tab === "songs" ||
      search.tab === "albums" ||
      search.tab === "artists"
    ) {
      result.tab = search.tab;
    }
    if (typeof search.album === "string") result.album = search.album;
    if (typeof search.artist === "string") result.artist = search.artist;
    return result;
  },
  component: lazyRouteComponent(() => import("@/routes/music"), "MusicPage"),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  validateSearch: (search: Record<string, unknown>) => ({
    section: typeof search.section === "string" ? search.section : undefined,
  }),
  component: lazyRouteComponent(() => import("@/routes/settings"), "SettingsPage"),
});

const youtubeMusicRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/youtube-music",
  component: lazyRouteComponent(
    () => import("@/routes/youtube-music"),
    "YouTubeMusicPage",
  ),
});

const statsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/statistik",
  component: lazyRouteComponent(() => import("@/routes/statistik"), "StatsPage"),
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  libraryRoute,
  musicRoute,
  youtubeMusicRoute,
  statsRoute,
  settingsRoute,
]);

export const router = createRouter({
  routeTree,
  defaultErrorComponent: FatalErrorPage,
  defaultNotFoundComponent: NotFoundPage,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

import { invoke, isTauri } from "@tauri-apps/api/core";

const MAX_CACHED_COVERS = 120;
const coverCache = new Map<string, string | null>();
const pendingCovers = new Map<string, Promise<string | null>>();

/** Returns `undefined` until the cover has been requested at least once. */
export function getCachedCover(path: string): string | null | undefined {
  return coverCache.get(path);
}

function rememberCover(path: string, cover: string | null) {
  if (!coverCache.has(path) && coverCache.size >= MAX_CACHED_COVERS) {
    const oldest = coverCache.keys().next().value;
    if (oldest !== undefined) coverCache.delete(oldest);
  }
  coverCache.set(path, cover);
}

export async function loadCoverArt(path: string): Promise<string | null> {
  const cached = coverCache.get(path);
  if (cached !== undefined) return cached;

  const inFlight = pendingCovers.get(path);
  if (inFlight) return inFlight;

  if (!isTauri()) {
    rememberCover(path, null);
    return null;
  }

  const request = invoke<string | null>("read_cover_art", { path })
    .then((cover) => {
      rememberCover(path, cover);
      return cover;
    })
    .catch(() => {
      rememberCover(path, null);
      return null;
    })
    .finally(() => {
      pendingCovers.delete(path);
    });

  pendingCovers.set(path, request);
  return request;
}

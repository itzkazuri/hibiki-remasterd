import { invoke, isTauri } from "@tauri-apps/api/core";

/**
 * Thumbnails are small JPEG data URLs (~10-60 KB), but keeping hundreds of
 * them in the webview still wastes memory on large libraries. Keep a small LRU
 * window and serialize reads so fast scrolling does not spike memory/CPU.
 */
const MAX_CACHED_COVERS = 32;
const MAX_CONCURRENT_LOADS = 3;

const coverCache = new Map<string, string | null>();
const pendingCovers = new Map<string, Promise<string | null>>();

let activeLoads = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeLoads < MAX_CONCURRENT_LOADS) {
    activeLoads += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(resolve);
  });
}

function releaseSlot() {
  const next = waitQueue.shift();
  if (next) {
    // Transfer ownership of the slot directly to the next waiter.
    next();
  } else {
    activeLoads -= 1;
  }
}

/** Returns `undefined` until the cover has been requested at least once. */
export function getCachedCover(path: string): string | null | undefined {
  if (!coverCache.has(path)) return undefined;
  const value = coverCache.get(path) ?? null;
  // Refresh recency so visible cards stay cached while old ones are evicted.
  coverCache.delete(path);
  coverCache.set(path, value);
  return value;
}

function rememberCover(path: string, cover: string | null) {
  if (coverCache.has(path)) {
    coverCache.delete(path);
  } else if (coverCache.size >= MAX_CACHED_COVERS) {
    const oldest = coverCache.keys().next().value;
    if (oldest !== undefined) coverCache.delete(oldest);
  }
  coverCache.set(path, cover);
}

export async function loadCoverArt(path: string): Promise<string | null> {
  const cached = getCachedCover(path);
  if (cached !== undefined) return cached;

  const inFlight = pendingCovers.get(path);
  if (inFlight) return inFlight;

  if (!isTauri()) {
    rememberCover(path, null);
    return null;
  }

  const request = (async () => {
    await acquireSlot();
    try {
      const resolved = getCachedCover(path);
      if (resolved !== undefined) return resolved;
      const cover = await invoke<string | null>("read_cover_art", { path }).catch(() => null);
      rememberCover(path, cover);
      return cover;
    } finally {
      releaseSlot();
    }
  })();

  pendingCovers.set(path, request);
  void request.finally(() => {
    if (pendingCovers.get(path) === request) pendingCovers.delete(path);
  });
  return request;
}

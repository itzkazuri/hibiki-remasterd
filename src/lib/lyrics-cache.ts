import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  lyricsCacheKey,
  type LyricsInput,
  type LyricsOutcome,
  type ParsedLyrics,
} from "@/lib/lyrics-core";

/**
 * Persistent LRCLIB cache. In the desktop app every lookup (found lyrics,
 * candidate lists, and "not found" results) is stored in a single JSON file
 * (`lyrics-cache.json`) inside the user's app data folder. The browser preview
 * falls back to one localStorage key with the same JSON shape.
 */

type CacheableOutcome = Exclude<LyricsOutcome, { kind: "error" }>;

type CacheEntry = {
  outcome: CacheableOutcome;
  savedAt: number;
};

type CacheDocument = {
  version: number;
  entries: Record<string, CacheEntry>;
};

const CACHE_VERSION = 1;
const BROWSER_STORAGE_KEY = "hibiki.lyrics-cache.v1";
const MAX_ENTRIES = 2_000;
const APPLIED_KEY_PREFIX = "applied:";

let entries: Map<string, CacheEntry> | null = null;
let loading: Promise<Map<string, CacheEntry>> | null = null;
let writeChain: Promise<void> = Promise.resolve();

function isCacheableOutcome(value: unknown): value is CacheableOutcome {
  if (!value || typeof value !== "object") return false;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "not-found") return true;
  if (kind === "found") {
    const lyrics = (value as { lyrics?: unknown }).lyrics;
    return Boolean(lyrics && typeof lyrics === "object");
  }
  if (kind === "candidates") {
    const results = (value as { results?: unknown }).results;
    return Array.isArray(results) && results.length > 0;
  }
  return false;
}

function parseDocument(raw: string | null): Map<string, CacheEntry> {
  const parsed = new Map<string, CacheEntry>();
  if (!raw) return parsed;
  try {
    const data = JSON.parse(raw) as Partial<CacheDocument> | null;
    if (!data || typeof data !== "object" || !data.entries || typeof data.entries !== "object") {
      return parsed;
    }
    for (const [key, value] of Object.entries(data.entries)) {
      if (!key || !value || typeof value !== "object") continue;
      const candidate = value as Partial<CacheEntry>;
      if (!isCacheableOutcome(candidate.outcome)) continue;
      parsed.set(key, {
        outcome: candidate.outcome,
        savedAt:
          typeof candidate.savedAt === "number" && Number.isFinite(candidate.savedAt)
            ? candidate.savedAt
            : 0,
      });
    }
  } catch {
    // A corrupted cache file is treated as empty; new lookups rewrite it.
  }
  return parsed;
}

async function readRaw(): Promise<string | null> {
  if (isTauri()) {
    try {
      return await invoke<string>("read_lyrics_cache");
    } catch {
      return null;
    }
  }
  try {
    return localStorage.getItem(BROWSER_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function ensureLoaded(): Promise<Map<string, CacheEntry>> {
  if (entries) return entries;
  if (!loading) {
    loading = readRaw().then((raw) => {
      entries = parseDocument(raw);
      return entries;
    });
  }
  return loading;
}

function serialize(): string {
  const map = entries ?? new Map<string, CacheEntry>();
  if (map.size > MAX_ENTRIES) {
    const oldest = [...map.entries()]
      .sort((a, b) => a[1].savedAt - b[1].savedAt)
      .slice(0, map.size - MAX_ENTRIES);
    for (const [key] of oldest) map.delete(key);
  }
  const document: CacheDocument = {
    version: CACHE_VERSION,
    entries: Object.fromEntries(map),
  };
  return JSON.stringify(document);
}

async function persist(): Promise<void> {
  const payload = serialize();
  if (isTauri()) {
    try {
      await invoke("write_lyrics_cache", { contents: payload });
    } catch {
      // Caching is best-effort; a failed write must not break lyrics display.
    }
    return;
  }
  try {
    localStorage.setItem(BROWSER_STORAGE_KEY, payload);
  } catch {
    // Ignore quota/privacy failures in the browser preview.
  }
}

export async function getCachedLyrics(input: LyricsInput): Promise<LyricsOutcome | null> {
  const map = await ensureLoaded();
  return map.get(lyricsCacheKey(input))?.outcome ?? null;
}

function persistSoon(): Promise<void> {
  writeChain = writeChain.then(persist, persist);
  return writeChain;
}

export async function rememberCachedLyrics(
  input: LyricsInput,
  outcome: LyricsOutcome,
): Promise<void> {
  if (!isCacheableOutcome(outcome)) return;
  const map = await ensureLoaded();
  map.set(lyricsCacheKey(input), { outcome, savedAt: Date.now() });
  await persistSoon();
}

function appliedKey(trackId: string): string {
  return `${APPLIED_KEY_PREFIX}${trackId}`;
}

/** Lyrics explicitly chosen by the user for a specific track. */
export async function getAppliedLyrics(trackId: string): Promise<ParsedLyrics | null> {
  if (!trackId) return null;
  const map = await ensureLoaded();
  const outcome = map.get(appliedKey(trackId))?.outcome;
  return outcome?.kind === "found" ? outcome.lyrics : null;
}

export async function rememberAppliedLyrics(
  trackId: string,
  lyrics: ParsedLyrics,
): Promise<void> {
  if (!trackId) return;
  const map = await ensureLoaded();
  map.set(appliedKey(trackId), {
    outcome: { kind: "found", lyrics },
    savedAt: Date.now(),
  });
  await persistSoon();
}

import {
  lookupLyrics,
  lyricsCacheKey,
  searchLyrics,
  type LyricsInput,
  type LyricsOutcome,
  type LyricsWorkerRequest,
  type LyricsWorkerResponse,
} from "@/lib/lyrics-core";
import { getCachedLyrics, rememberCachedLyrics } from "@/lib/lyrics-cache";
import i18n, { currentLanguage } from "@/lib/i18n";
import { logError } from "@/lib/logger";

type Pending = { resolve: (outcome: LyricsOutcome) => void };

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, Pending>();

function settleAll(message: string) {
  const entries = [...pending.values()];
  pending.clear();
  for (const entry of entries) entry.resolve({ kind: "error", message });
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === "undefined") return null;
  try {
    worker = new Worker(new URL("../workers/lyrics.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch (error) {
    logError("web:lyrics", error, "Failed to start the lyrics worker");
    return null;
  }
  worker.onmessage = (event: MessageEvent<LyricsWorkerResponse>) => {
    const entry = pending.get(event.data.id);
    if (!entry) return;
    pending.delete(event.data.id);
    entry.resolve(event.data.outcome);
  };
  worker.onerror = (event) => {
    logError(
      "web:lyrics",
      event.message || "Lyrics worker error event",
      "Lyrics worker failed",
    );
    const failed = worker;
    worker = null;
    failed?.terminate();
    settleAll(i18n.t("errors:lyrics.workerFailed"));
  };
  worker.onmessageerror = () => {
    logError(
      "web:lyrics",
      new Error("Lyrics worker message could not be deserialized"),
      "Lyrics worker message error",
    );
    const failed = worker;
    worker = null;
    failed?.terminate();
    settleAll(i18n.t("errors:lyrics.invalidMessage"));
  };
  return worker;
}

function requestFromWorker(
  buildRequest: (id: number) => LyricsWorkerRequest,
  fallback: () => Promise<LyricsOutcome>,
  fallbackMessageKey:
    | "errors:lyrics.loadFailed"
    | "errors:lyrics.searchFailed" = "errors:lyrics.loadFailed",
): Promise<LyricsOutcome> {
  const activeWorker = ensureWorker();
  if (!activeWorker) {
    return fallback().catch((error: unknown) => {
      logError("web:lyrics", error, "Lyrics fallback request failed");
      return {
        kind: "error" as const,
        message: i18n.t(fallbackMessageKey, { error: String(error) }),
      };
    });
  }

  const id = ++nextId;
  return new Promise<LyricsOutcome>((resolve) => {
    pending.set(id, { resolve });
    const request = buildRequest(id);
    try {
      activeWorker.postMessage(request);
    } catch (error) {
      logError("web:lyrics", error, "Failed to send a lyrics worker request");
      pending.delete(id);
      resolve({ kind: "error", message: i18n.t("errors:lyrics.requestFailed") });
    }
  });
}

/**
 * Persistent cache (single JSON file) is checked on the main thread, then the
 * lyrics worker handles rate-limited LRCLIB requests, LRC parsing, and its own
 * in-memory cache. `force` bypasses both caches for an explicit "Search again".
 */
export async function requestLyrics(
  input: LyricsInput,
  options?: { force?: boolean },
): Promise<LyricsOutcome> {
  const force = options?.force === true;
  if (!force) {
    const cached = await getCachedLyrics(input).catch(() => null);
    if (cached) return cached;
  }

  const outcome = await requestFromWorker(
    (id) => ({ id, kind: "lookup", input, force, language: currentLanguage() }),
    () => lookupLyrics(input),
  );
  if (outcome.kind !== "error") {
    await rememberCachedLyrics(input, outcome).catch(() => undefined);
  }
  return outcome;
}

/** Manual free-text LRCLIB search; never queries automatically. */
export function requestLyricsSearch(query: string): Promise<LyricsOutcome> {
  return requestFromWorker(
    (id) => ({ id, kind: "search", query, language: currentLanguage() }),
    () => searchLyrics(query),
    "errors:lyrics.searchFailed",
  );
}

export { lyricsCacheKey };

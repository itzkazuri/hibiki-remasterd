import {
  lookupLyrics,
  lyricsCacheKey,
  type LyricsInput,
  type LyricsOutcome,
  type LyricsWorkerRequest,
  type LyricsWorkerResponse,
} from "@/lib/lyrics-core";
import { getCachedLyrics, rememberCachedLyrics } from "@/lib/lyrics-cache";
import i18n, { currentLanguage } from "@/lib/i18n";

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
  } catch {
    return null;
  }
  worker.onmessage = (event: MessageEvent<LyricsWorkerResponse>) => {
    const entry = pending.get(event.data.id);
    if (!entry) return;
    pending.delete(event.data.id);
    entry.resolve(event.data.outcome);
  };
  worker.onerror = () => {
    const failed = worker;
    worker = null;
    failed?.terminate();
    settleAll(i18n.t("errors:lyrics.workerFailed"));
  };
  worker.onmessageerror = () => {
    const failed = worker;
    worker = null;
    failed?.terminate();
    settleAll(i18n.t("errors:lyrics.invalidMessage"));
  };
  return worker;
}

function requestFromWorker(input: LyricsInput, force: boolean): Promise<LyricsOutcome> {
  const activeWorker = ensureWorker();
  if (!activeWorker) {
    return lookupLyrics(input).catch((error: unknown) => ({
      kind: "error" as const,
      message: i18n.t("errors:lyrics.loadFailed", { error: String(error) }),
    }));
  }

  const id = ++nextId;
  return new Promise<LyricsOutcome>((resolve) => {
    pending.set(id, { resolve });
    const request: LyricsWorkerRequest = { id, input, force, language: currentLanguage() };
    try {
      activeWorker.postMessage(request);
    } catch {
      pending.delete(id);
      resolve({ kind: "error", message: i18n.t("errors:lyrics.requestFailed") });
    }
  });
}

/**
 * Persistent cache (single JSON file) is checked on the main thread, then the
 * lyrics worker handles rate-limited LRCLIB requests, LRC parsing, and its own
 * in-memory cache. `force` bypasses both caches for an explicit "Cari lagi".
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

  const outcome = await requestFromWorker(input, force);
  if (outcome.kind !== "error") {
    await rememberCachedLyrics(input, outcome).catch(() => undefined);
  }
  return outcome;
}

export { lyricsCacheKey };

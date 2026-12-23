// Dedicated worker: performs LRCLIB requests, LRC parsing, and caches results
// (including "not found") so the main thread only renders lyrics.
import {
  lookupLyrics,
  lyricsCacheKey,
  searchLyrics,
  type LyricsInput,
  type LyricsOutcome,
  type LyricsWorkerRequest,
  type LyricsWorkerResponse,
} from "@/lib/lyrics-core";
import i18n, { ensureStandaloneI18n, isAppLanguage } from "@/lib/i18n/core";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<LyricsWorkerRequest>) => void) | null;
  postMessage: (message: LyricsWorkerResponse) => void;
};

const cache = new Map<string, LyricsOutcome>();
// Network lookups run one at a time with a small gap between requests, as
// requested by LRCLIB's usage guidelines. Parsing/caching still happen here.
let queue: Promise<void> = Promise.resolve();
let lastNetworkAt = 0;
let blockedUntil = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function runNetwork(
  task: () => Promise<LyricsOutcome>,
): Promise<LyricsOutcome> {
  const now = Date.now();
  if (now < blockedUntil) {
    const seconds = Math.ceil((blockedUntil - now) / 1000);
    return {
      kind: "error",
      message: i18n.t("errors:lyrics.rateLimited", { seconds }),
      retryAfterSeconds: seconds,
    };
  }
  const wait = 250 - (Date.now() - lastNetworkAt);
  if (wait > 0) await sleep(wait);
  lastNetworkAt = Date.now();

  const outcome = await task();
  if (outcome.kind === "error" && outcome.retryAfterSeconds) {
    blockedUntil = Date.now() + outcome.retryAfterSeconds * 1000;
  }
  return outcome;
}

async function runLookup(input: LyricsInput): Promise<LyricsOutcome> {
  return runNetwork(() => lookupLyrics(input));
}

scope.onmessage = (event) => {
  const request = event.data;
  const { id, language } = request;

  if (request.kind === "search") {
    const query = request.query;
    queue = queue.then(async () => {
      try {
        await ensureStandaloneI18n(
          isAppLanguage(language) ? language : undefined,
        );
      } catch {
        // Keep the worker alive even if i18n initialization fails.
      }
      let outcome: LyricsOutcome;
      try {
        outcome = await runNetwork(() => searchLyrics(query));
      } catch (error) {
        outcome = {
          kind: "error",
          message: i18n.t("errors:lyrics.searchFailed", { error: String(error) }),
        };
      }
      scope.postMessage({ id, outcome });
    });
    return;
  }

  const { input, force } = request;
  const key = lyricsCacheKey(input);
  if (!force) {
    const cached = cache.get(key);
    if (cached) {
      scope.postMessage({ id, outcome: cached });
      return;
    }
  }

  queue = queue.then(async () => {
    try {
      await ensureStandaloneI18n(
        isAppLanguage(language) ? language : undefined,
      );
    } catch {
      // Keep the worker alive even if i18n initialization fails.
    }
    if (!force) {
      const existing = cache.get(key);
      if (existing) {
        scope.postMessage({ id, outcome: existing });
        return;
      }
    }
    let outcome: LyricsOutcome;
    try {
      outcome = await runLookup(input);
    } catch (error) {
      outcome = {
        kind: "error",
        message: i18n.t("errors:lyrics.loadFailed", { error: String(error) }),
      };
    }
    if (outcome.kind !== "error") cache.set(key, outcome);
    scope.postMessage({ id, outcome });
  });
};

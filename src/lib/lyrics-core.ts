// Shared LRCLIB lookup + LRC parsing logic. Imported by the lyrics Web Worker
// (so network/parsing work stays off the main thread) and by the main-thread
// fallback used when workers are unavailable.
import i18n from "@/lib/i18n/core";

export type LyricsInput = {
  title: string;
  artist: string;
  album: string;
  duration: number;
};

export type LyricsLine = {
  /** Start time in seconds. */
  time: number;
  text: string;
};

export type ParsedLyrics = {
  synced: LyricsLine[];
  plain: string | null;
  instrumental: boolean;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  recordId: number | null;
};

export type LyricsOutcome =
  /** Confident match. `results` holds all search hits when a search was used. */
  | { kind: "found"; lyrics: ParsedLyrics; results?: ParsedLyrics[] }
  /** No confident match; every usable LRCLIB search hit so the user can pick. */
  | { kind: "candidates"; results: ParsedLyrics[] }
  | { kind: "not-found" }
  | { kind: "error"; message: string; retryAfterSeconds?: number };

export type LyricsWorkerRequest =
  | {
      id: number;
      kind: "lookup";
      input: LyricsInput;
      force?: boolean;
      language?: string;
    }
  | {
      id: number;
      kind: "search";
      query: string;
      language?: string;
    };
export type LyricsWorkerResponse = { id: number; outcome: LyricsOutcome };

const LRCLIB_BASE_URL = "https://lrclib.net";
// LRCLIB asks browser clients to identify themselves; User-Agent is forbidden
// in browser fetch, so use the `Lrclib-Client` alternative header.
const CLIENT_HEADER = "Lrclib-Client";
const CLIENT_ID = "Hibiki v1.0.0";
const REQUEST_TIMEOUT_MS = 15_000;

type LrclibRecord = {
  id?: number;
  trackName?: string | null;
  artistName?: string | null;
  albumName?: string | null;
  duration?: number | null;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

const UNKNOWN_METADATA = new Set([
  "",
  "artis tidak diketahui",
  "tanpa album",
  "unknown",
  "unknown artist",
  "unknown album",
]);

function knownValue(value: string | null | undefined) {
  const trimmed = (value ?? "").trim();
  return UNKNOWN_METADATA.has(trimmed.toLocaleLowerCase("id-ID")) ? "" : trimmed;
}

/** Stable metadata key used by the worker and the persistent lyrics cache. */
export function lyricsCacheKey(input: LyricsInput): string {
  return [
    cleanTrackTitle(input.title),
    input.artist.trim(),
    input.album.trim(),
    Math.round(Number.isFinite(input.duration) && input.duration > 0 ? input.duration : 0),
  ]
    .join("|")
    .toLocaleLowerCase("id-ID");
}

/**
 * Normalizes a (often YouTube-derived) title for LRCLIB: drops `[videoId]`
 * suffixes and common "(Official Video)" markers, keeps the rest.
 */
export function cleanTrackTitle(title: string) {
  const original = title.trim();
  const stripped = original
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/【[^】]*】/g, " ")
    .replace(
      /\((?:official\s*(?:music\s*)?(?:video|audio|lyrics?|visualizer)|lyric\s*video|m\/v|mv|audio|visualizer)\)/gi,
      " ",
    )
    .replace(/（[^）]*(?:official|mv|lyrics?|audio)[^）]*）/gi, " ")
    .replace(/\s+(?:official\s+(?:music\s+)?video|official\s+audio|lyric\s+video)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || original;
}

/** Default editable query shown for a track when the panel opens. */
export function buildLyricsQuery(input: Pick<LyricsInput, "title" | "artist">): string {
  const title = cleanTrackTitle(input.title);
  const artist = knownValue(input.artist);
  return [title, artist].filter(Boolean).join(" ");
}

function normalizeForMatch(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("id-ID")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const OFFSET_TAG = /\[offset:\s*([+-]?\d+)\s*\]/i;
const META_LINE = /^\[(?:ti|ar|al|au|by|re|ve|length|lang):.*\]$/i;
const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/**
 * Parses LRC timestamped lyrics into sorted lines. Supports multiple
 * timestamps per line, `mm:ss.xx` / `mm:ss.xxx` fractions, `[offset:ms]`
 * and strips enhanced-LRC word tags.
 */
export function parseLrc(lrc: string): LyricsLine[] {
  const offsetMatch = lrc.match(OFFSET_TAG);
  // Positive offset shifts lyrics earlier, negative shifts them later.
  const offsetSeconds = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;
  const lines: LyricsLine[] = [];

  for (const rawLine of lrc.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || META_LINE.test(line)) continue;

    const times: number[] = [];
    TIME_TAG.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG.exec(line)) !== null) {
      const seconds = Number(match[2]);
      if (seconds >= 60) continue;
      const minutes = Number(match[1]);
      const fraction = match[3] ? Number(match[3]) / 10 ** match[3].length : 0;
      times.push(minutes * 60 + seconds + fraction);
    }
    if (times.length === 0) continue;

    const text = line
      .replace(TIME_TAG, " ")
      .replace(WORD_TAG, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;

    for (const time of times) {
      lines.push({ time: Math.max(0, time - offsetSeconds), text });
    }
  }

  lines.sort((a, b) => a.time - b.time);
  return lines;
}

type HttpResult =
  | { status: "ok"; data: unknown }
  | { status: "not-found" }
  | { status: "rate-limited"; retryAfterSeconds: number }
  | { status: "error"; message: string };

async function request(url: string): Promise<HttpResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { [CLIENT_HEADER]: CLIENT_ID, Accept: "application/json" },
      signal: controller.signal,
    });

    if (response.status === 404) return { status: "not-found" };
    if (response.status === 429 || response.status === 503) {
      const retryAfter = Number.parseInt(response.headers.get("Retry-After") ?? "", 10);
      return {
        status: "rate-limited",
        retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 5,
      };
    }
    if (response.status === 400) return { status: "not-found" };
    if (!response.ok) {
      return { status: "error", message: i18n.t("errors:lyrics.badStatus", { status: response.status }) };
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("json")) {
      return { status: "error", message: i18n.t("errors:lyrics.invalidResponse") };
    }
    return { status: "ok", data: await response.json() };
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "AbortError") {
      return { status: "error", message: i18n.t("errors:lyrics.timeout") };
    }
    return {
      status: "error",
      message: i18n.t("errors:lyrics.connectionFailed"),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function rateLimitOutcome(seconds: number): LyricsOutcome {
  return {
    kind: "error",
    message: i18n.t("errors:lyrics.rateLimited", { seconds }),
    retryAfterSeconds: seconds,
  };
}

function hasLyricsContent(record: LrclibRecord) {
  return Boolean(
    record.instrumental ||
      record.syncedLyrics?.trim() ||
      record.plainLyrics?.trim(),
  );
}

function toParsedLyrics(record: LrclibRecord, input: LyricsInput): ParsedLyrics | null {
  if (!hasLyricsContent(record)) return null;
  return {
    synced: record.syncedLyrics?.trim() ? parseLrc(record.syncedLyrics.trim()) : [],
    plain: record.plainLyrics?.trim() ?? "",
    instrumental: Boolean(record.instrumental),
    trackName: record.trackName?.trim() || cleanTrackTitle(input.title),
    artistName: record.artistName?.trim() || "",
    albumName: record.albumName?.trim() || "",
    duration:
      typeof record.duration === "number" && Number.isFinite(record.duration)
        ? record.duration
        : 0,
    recordId: typeof record.id === "number" ? record.id : null,
  };
}

function collectCandidates(records: LrclibRecord[], input: LyricsInput): ParsedLyrics[] {
  const results: ParsedLyrics[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    const parsed = toParsedLyrics(record, input);
    if (!parsed) continue;
    const firstLine =
      parsed.synced[0]?.text ?? (parsed.plain ?? "").trim().split(/\r?\n/)[0] ?? "";
    const identity =
      parsed.recordId !== null
        ? `id:${parsed.recordId}`
        : [
            parsed.trackName.toLowerCase(),
            parsed.artistName.toLowerCase(),
            parsed.albumName.toLowerCase(),
            parsed.duration,
            firstLine.toLowerCase(),
          ].join("|");
    if (seen.has(identity)) continue;
    seen.add(identity);
    results.push(parsed);
  }
  // Prefer synced hits first; only fall back to plain text when no synced
  // match is available.
  results.sort(
    (a, b) => Number(b.synced.length > 0) - Number(a.synced.length > 0),
  );
  return results;
}

/**
 * Picks the best search hit. Requires a solid title match (exact, or fuzzy
 * only when the artist also matches) and rejects candidates whose duration
 * differs too much from the local file, so a different song with the same
 * title does not get shown by mistake.
 */
export function pickBestRecord(
  records: LrclibRecord[],
  target: { title: string; artist: string; duration: number },
): LrclibRecord | null {
  const targetTitle = normalizeForMatch(target.title);
  const targetArtist = normalizeForMatch(target.artist);
  if (!targetTitle) return null;

  let bestSynced: { record: LrclibRecord; score: number } | null = null;
  let bestPlain: { record: LrclibRecord; score: number } | null = null;

  for (const record of records) {
    const recordTitle = normalizeForMatch(record.trackName ?? "");
    if (!recordTitle) continue;
    const titleMatch =
      recordTitle === targetTitle
        ? 2
        : recordTitle.includes(targetTitle) || targetTitle.includes(recordTitle)
          ? 1
          : 0;
    if (titleMatch === 0) continue;

    let artistMatch: number | null = null;
    if (targetArtist) {
      const recordArtist = normalizeForMatch(record.artistName ?? "");
      artistMatch =
        recordArtist === targetArtist
          ? 2
          : recordArtist.includes(targetArtist) || targetArtist.includes(recordArtist)
            ? 1
            : 0;
      if (artistMatch === 0) continue;
    }
    // A partial title match is only safe when the artist is known and exact,
    // or when the file has no artist tag at all (e.g. filename-only metadata).
    if (titleMatch === 1 && targetArtist && artistMatch !== 2) continue;

    let durationScore = 0;
    const recordDuration =
      typeof record.duration === "number" && Number.isFinite(record.duration)
        ? record.duration
        : 0;
    if (target.duration > 0 && recordDuration > 0) {
      const diff = Math.abs(recordDuration - target.duration);
      if (diff > 10) continue;
      durationScore = Math.max(0, 30 - diff * 3);
    }

    const synced = Boolean(record.syncedLyrics?.trim());
    const score =
      titleMatch * 40 +
      (artistMatch ?? 0) * 30 +
      durationScore +
      (synced ? 5 : 0) +
      (record.instrumental ? 1 : 0);
    if (synced) {
      if (!bestSynced || score > bestSynced.score) bestSynced = { record, score };
    } else if (!bestPlain || score > bestPlain.score) {
      bestPlain = { record, score };
    }
  }

  return (bestSynced ?? bestPlain)?.record ?? null;
}

const EMPTY_INPUT: LyricsInput = { title: "", artist: "", album: "", duration: 0 };

/** Manual free-text search; keeps every usable hit so the user can apply one. */
export async function searchLyrics(query: string): Promise<LyricsOutcome> {
  const trimmed = query.trim();
  if (!trimmed) return { kind: "not-found" };

  const result = await request(
    `${LRCLIB_BASE_URL}/api/search?q=${encodeURIComponent(trimmed)}`,
  );
  if (result.status === "rate-limited") return rateLimitOutcome(result.retryAfterSeconds);
  if (result.status === "error") return { kind: "error", message: result.message };
  if (result.status !== "ok" || !Array.isArray(result.data)) return { kind: "not-found" };

  const records = (result.data as LrclibRecord[]).filter(hasLyricsContent);
  const candidates = collectCandidates(records, EMPTY_INPUT);
  if (candidates.length > 0) return { kind: "candidates", results: candidates };
  return { kind: "not-found" };
}

/** Queries LRCLIB (exact `/api/get`, then `/api/search` fallback). */
export async function lookupLyrics(input: LyricsInput): Promise<LyricsOutcome> {
  const title = cleanTrackTitle(input.title);
  if (!title) return { kind: "not-found" };
  const artist = knownValue(input.artist);
  const album = knownValue(input.album);
  const duration =
    Number.isFinite(input.duration) && input.duration > 0 ? Math.round(input.duration) : 0;
  const validDuration = duration >= 1 && duration <= 3600;
  let plainFallback: ParsedLyrics | null = null;

  // 1. Exact signature lookup — LRCLIB only matches within ±2 s and requires
  //    a known artist, so skip it when the file has no artist tag. If the exact
  //    hit only has plain text, keep it as a fallback while we look for a
  //    synced version in the search results.
  if (artist) {
    const params = new URLSearchParams({ track_name: title, artist_name: artist });
    if (album) params.set("album_name", album);
    if (validDuration) params.set("duration", String(duration));
    const result = await request(`${LRCLIB_BASE_URL}/api/get?${params.toString()}`);
    if (result.status === "rate-limited") return rateLimitOutcome(result.retryAfterSeconds);
    if (result.status === "ok" && result.data && typeof result.data === "object" && !Array.isArray(result.data)) {
      const parsed = toParsedLyrics(result.data as LrclibRecord, input);
      if (parsed) {
        if (parsed.synced.length > 0 || parsed.instrumental) {
          return { kind: "found", lyrics: parsed };
        }
        plainFallback = parsed;
      }
    } else if (result.status === "error") {
      return { kind: "error", message: result.message };
    }
  }

  // 2. Looser search; we score the candidates ourselves, preferring synced.
  const params = new URLSearchParams({ track_name: title });
  if (artist) params.set("artist_name", artist);
  const result = await request(`${LRCLIB_BASE_URL}/api/search?${params.toString()}`);
  if (result.status === "rate-limited") return rateLimitOutcome(result.retryAfterSeconds);
  if (result.status === "error") {
    if (plainFallback) return { kind: "found", lyrics: plainFallback };
    return { kind: "error", message: result.message };
  }
  const records =
    result.status === "ok" && Array.isArray(result.data)
      ? (result.data as LrclibRecord[]).filter(hasLyricsContent)
      : [];
  const best = pickBestRecord(records, { title, artist, duration });
  if (best) {
    const parsed = toParsedLyrics(best, input);
    if (parsed) {
      if (parsed.synced.length > 0 || parsed.instrumental) {
        const candidates = collectCandidates(records, input);
        return {
          kind: "found",
          lyrics: parsed,
          results: candidates.length > 1 ? candidates : undefined,
        };
      }
      if (!plainFallback) plainFallback = parsed;
    }
  }

  // 3. Keyword search (`q`) handles noisy titles like "Song／Artist feat.X"
  //    where the structured track_name filter finds nothing.
  let keywordRecords: LrclibRecord[] = [];
  if (records.length === 0) {
    const keywordQuery = artist ? `${title} ${artist}` : title;
    const keywordResult = await request(
      `${LRCLIB_BASE_URL}/api/search?q=${encodeURIComponent(keywordQuery)}`,
    );
    if (keywordResult.status === "rate-limited") {
      return rateLimitOutcome(keywordResult.retryAfterSeconds);
    }
    if (keywordResult.status === "error") {
      if (plainFallback) return { kind: "found", lyrics: plainFallback };
      return { kind: "error", message: keywordResult.message };
    }
    if (keywordResult.status === "ok" && Array.isArray(keywordResult.data)) {
      keywordRecords = (keywordResult.data as LrclibRecord[]).filter(hasLyricsContent);
      const keywordBest = pickBestRecord(keywordRecords, { title, artist, duration });
      if (keywordBest) {
        const parsed = toParsedLyrics(keywordBest, input);
        if (parsed) {
          if (parsed.synced.length > 0 || parsed.instrumental) {
            const candidates = collectCandidates(keywordRecords, input);
            return {
              kind: "found",
              lyrics: parsed,
              results: candidates.length > 1 ? candidates : undefined,
            };
          }
          if (!plainFallback) plainFallback = parsed;
        }
      }
    }
  }

  // Use the synced lookup when available; only fall back to plain text when no
  // synced version was found.
  if (plainFallback) return { kind: "found", lyrics: plainFallback };

  // 4. No confident match: show every search result so the user can choose
  //    the lyrics that actually belong to this song (synced hits first).
  const candidates = collectCandidates([...records, ...keywordRecords], input);
  if (candidates.length > 0) return { kind: "candidates", results: candidates };
  return { kind: "not-found" };
}

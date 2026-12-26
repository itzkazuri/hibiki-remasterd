import {
  foldSearchText,
  loosenLatinText,
} from "./normalize";
import { romanizeSearchVariants } from "./transliterate";
import { editDistanceWithin, maxSearchEditDistance } from "./fuzzy";

export type SearchForm = {
  /** Folded, whitespace-delimited form. */
  text: string;
  /** Same form with separators removed for punctuation-insensitive matching. */
  compact: string;
  tokens: string[];
};

export type SearchDocument = {
  /** Native and romanized variants, deduplicated. */
  forms: SearchForm[];
  /** Candidate tokens used for bounded typo matching. */
  fuzzyTokens: string[];
};

export type PreparedSearchTerm = {
  /** Native, romanized, and loose forms of one query term. */
  variants: SearchForm[];
};

export type PreparedSearchQuery = {
  terms: PreparedSearchTerm[];
};

function formFromFolded(folded: string): SearchForm | null {
  const text = folded.trim();
  if (!text) return null;
  return {
    text,
    compact: text.replace(/\s+/g, ""),
    tokens: text.split(/\s+/),
  };
}

function buildSearchForms(value: string): SearchForm[] {
  const forms: SearchForm[] = [];
  const seen = new Set<string>();
  const add = (folded: string) => {
    const form = formFromFolded(folded);
    if (!form || seen.has(form.text)) return;
    seen.add(form.text);
    forms.push(form);
  };

  add(foldSearchText(value));
  for (const romanized of romanizeSearchVariants(value)) {
    const folded = foldSearchText(romanized);
    add(folded);
    const loose = loosenLatinText(folded);
    if (loose) add(loose);
  }
  return forms;
}

function collectFuzzyTokens(forms: SearchForm[]) {
  const tokens = new Set<string>();
  const addToken = (token: string) => {
    if (token.length >= 4) tokens.add(token);
  };

  for (const form of forms) {
    for (const token of form.tokens) addToken(token);
    for (let index = 0; index + 1 < form.tokens.length; index++) {
      addToken(form.tokens[index] + form.tokens[index + 1]);
    }
    if (form.compact.length <= 32) addToken(form.compact);
  }
  return [...tokens];
}

/** Builds searchable native and romanized forms for one text value. */
export function createSearchDocument(value: string): SearchDocument {
  const forms = buildSearchForms(value);
  return { forms, fuzzyTokens: collectFuzzyTokens(forms) };
}

const textDocumentCache = new Map<string, SearchDocument>();
const MAX_TEXT_DOCUMENTS = 1024;

/** Cached document for arbitrary text (album and artist group names, etc.). */
export function getSearchDocument(text: string) {
  const cached = textDocumentCache.get(text);
  if (cached) return cached;
  const document = createSearchDocument(text);
  if (textDocumentCache.size >= MAX_TEXT_DOCUMENTS) {
    const oldest = textDocumentCache.keys().next().value;
    if (oldest !== undefined) textDocumentCache.delete(oldest);
  }
  textDocumentCache.set(text, document);
  return document;
}

const queryCache = new Map<string, PreparedSearchQuery | null>();
const MAX_QUERY_CACHE = 64;

function splitQueryTerms(query: string) {
  const normalized = query
    .normalize("NFKC")
    .normalize("NFC")
    .replace(/\p{Cf}/gu, "")
    .trim();
  if (!normalized) return [];
  return normalized.split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
}

/** Normalizes a query once into terms with native and romanized variants. */
export function prepareSearchQuery(query: string): PreparedSearchQuery | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  if (queryCache.has(trimmed)) return queryCache.get(trimmed) ?? null;

  const terms: PreparedSearchTerm[] = [];
  for (const rawTerm of splitQueryTerms(trimmed)) {
    const variants = buildSearchForms(rawTerm);
    if (variants.length > 0) terms.push({ variants });
  }
  const prepared = terms.length > 0 ? { terms } : null;
  if (queryCache.size >= MAX_QUERY_CACHE) {
    const oldest = queryCache.keys().next().value;
    if (oldest !== undefined) queryCache.delete(oldest);
  }
  queryCache.set(trimmed, prepared);
  return prepared;
}

function termMatchesDocument(term: PreparedSearchTerm, document: SearchDocument) {
  for (const variant of term.variants) {
    if (!variant.compact) continue;
    for (const form of document.forms) {
      if (
        form.text.includes(variant.text) ||
        form.compact.includes(variant.compact)
      ) {
        return true;
      }
    }

    const limit = maxSearchEditDistance(variant.compact.length);
    if (limit === 0) continue;
    for (const candidate of document.fuzzyTokens) {
      if (Math.abs(candidate.length - variant.compact.length) > limit) continue;
      if (editDistanceWithin(variant.compact, candidate, limit)) return true;
    }
  }
  return false;
}

/** Every query term must appear (or closely match) in the document. */
export function matchesSearchDocument(
  document: SearchDocument,
  query: string | PreparedSearchQuery | null | undefined,
) {
  if (query == null) return true;
  const prepared = typeof query === "string" ? prepareSearchQuery(query) : query;
  if (!prepared || prepared.terms.length === 0) return true;
  return prepared.terms.every((term) => termMatchesDocument(term, document));
}

/** Convenience helper for matching against arbitrary text. */
export function matchesSearchText(text: string, query: string) {
  const prepared = prepareSearchQuery(query);
  if (!prepared) return true;
  return matchesSearchDocument(getSearchDocument(text), prepared);
}

/**
 * Ordered query variants for remote search services, such as compacting
 * punctuation (`nod-krai` -> `nodkrai`) or romanizing native scripts.
 */
export function searchQueryVariants(query: string) {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const variants: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string) => {
    const cleaned = candidate.trim();
    if (!cleaned) return;
    const key = foldSearchText(cleaned);
    if (!key || seen.has(key)) return;
    seen.add(key);
    variants.push(cleaned);
  };

  add(trimmed);
  const folded = foldSearchText(trimmed);
  if (folded) {
    add(folded.replaceAll(" ", ""));
    add(folded);
  }
  for (const romanized of romanizeSearchVariants(trimmed)) {
    const foldedRoman = foldSearchText(romanized);
    if (!foldedRoman) continue;
    add(foldedRoman);
    add(foldedRoman.replaceAll(" ", ""));
  }
  return variants;
}

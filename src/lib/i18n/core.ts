import i18n from "i18next";
import { LANGUAGES, resources, type AppLanguage } from "./resources";

export { LANGUAGES, type AppLanguage };

const LOCAL_KEY = "hibiki.language";

export function isAppLanguage(value: unknown): value is AppLanguage {
  return value === "en" || value === "id" || value === "jp";
}

export function languageMeta(code: AppLanguage) {
  return LANGUAGES.find((item) => item.code === code) ?? LANGUAGES[0];
}

/** Maps a BCP-47 device locale tag (e.g. "ja-JP", "en_US") to an app language. */
export function mapLocaleToLanguage(
  locale: string | null | undefined,
): AppLanguage | null {
  const value = (locale ?? "").trim().toLowerCase().replaceAll("_", "-");
  if (!value) return null;
  if (value === "ja" || value.startsWith("ja-")) return "jp";
  if (value === "en" || value.startsWith("en-")) return "en";
  // "in" is the legacy ISO code some platforms still report for Indonesian.
  if (
    value === "id" ||
    value.startsWith("id-") ||
    value === "in" ||
    value.startsWith("in-")
  ) {
    return "id";
  }
  return null;
}

/** Detects the device/browser locale, with Indonesian as the final fallback. */
export function detectDeviceLanguage(): AppLanguage {
  try {
    const nav = typeof navigator !== "undefined" ? navigator : null;
    const candidates: (string | null | undefined)[] = [
      ...(nav?.languages ?? []),
      nav?.language,
    ];
    if (typeof Intl !== "undefined") {
      candidates.push(Intl.DateTimeFormat().resolvedOptions().locale);
    }
    for (const candidate of candidates) {
      const mapped = mapLocaleToLanguage(candidate);
      if (mapped) return mapped;
    }
  } catch {
    // navigator / Intl may be unavailable in restricted contexts.
  }
  return "id";
}

export function detectInitialLanguage(): AppLanguage {
  try {
    const stored =
      typeof localStorage !== "undefined" ? localStorage.getItem(LOCAL_KEY) : null;
    if (isAppLanguage(stored)) return stored;
  } catch {
    // localStorage may be unavailable in restricted contexts.
  }
  return detectDeviceLanguage();
}

export function baseI18nOptions(language: AppLanguage) {
  return {
    resources,
    lng: language,
    fallbackLng: "id" as const,
    supportedLngs: ["en", "id", "jp"],
    defaultNS: "common",
    ns: [
      "common",
      "home",
      "library",
      "music",
      "youtube",
      "player",
      "settings",
      "stats",
      "errors",
    ],
    interpolation: { escapeValue: false },
    returnNull: false,
    initImmediate: false,
  };
}

/**
 * Initializes the plain i18next instance for contexts without React (for
 * example the lyrics Web Worker). Reduced-motion / DOM concerns stay in the
 * React entry point.
 */
export async function ensureStandaloneI18n(language?: AppLanguage) {
  const target = isAppLanguage(language) ? language : detectInitialLanguage();
  if (!i18n.isInitialized) {
    await i18n.init(baseI18nOptions(target));
  } else if (i18n.language !== target) {
    await i18n.changeLanguage(target);
  }
  return i18n;
}

export default i18n;

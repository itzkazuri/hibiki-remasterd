import i18n from "./core";
import { initReactI18next } from "react-i18next";
import { getSetting, setSetting } from "@/lib/user-settings";
import {
  baseI18nOptions,
  detectInitialLanguage,
  isAppLanguage,
  languageMeta,
  LANGUAGES,
  type AppLanguage,
} from "./core";

export { LANGUAGES, type AppLanguage };

const SETTING_KEY = "language";
const LOCAL_KEY = "hibiki.language";

export function currentLanguage(): AppLanguage {
  return isAppLanguage(i18n.language) ? i18n.language : "id";
}

export function intlLocale(): string {
  return languageMeta(currentLanguage()).intl;
}

export function translate(
  key: string,
  options?: Record<string, unknown>,
): string {
  return i18n.t(key, options as never) as unknown as string;
}

function syncDocumentLang(code: AppLanguage) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = languageMeta(code).htmlLang;
}

export async function initI18n(): Promise<AppLanguage> {
  let initial = detectInitialLanguage();
  try {
    const saved = await getSetting(SETTING_KEY);
    if (isAppLanguage(saved)) initial = saved;
  } catch {
    // Fall back to the detected language if storage is unavailable.
  }

  i18n.use(initReactI18next);
  if (!i18n.isInitialized) {
    await i18n.init(baseI18nOptions(initial));
  } else if (i18n.language !== initial) {
    await i18n.changeLanguage(initial);
  }
  syncDocumentLang(initial);
  return initial;
}

export async function setAppLanguage(code: AppLanguage): Promise<void> {
  if (currentLanguage() !== code || i18n.language !== code) {
    await i18n.changeLanguage(code);
  }
  syncDocumentLang(code);
  try {
    localStorage.setItem(LOCAL_KEY, code);
  } catch {
    // Ignore storage failures.
  }
  try {
    await setSetting(SETTING_KEY, code);
  } catch {
    // Ignore storage failures.
  }
}

export default i18n;

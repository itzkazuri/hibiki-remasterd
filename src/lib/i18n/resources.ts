import enCommon from "@/locales/en/common.json";
import enErrors from "@/locales/en/errors.json";
import enHome from "@/locales/en/home.json";
import enMusic from "@/locales/en/music.json";
import enPlayer from "@/locales/en/player.json";
import enSettings from "@/locales/en/settings.json";
import enStats from "@/locales/en/stats.json";
import enYoutube from "@/locales/en/youtube.json";
import idCommon from "@/locales/id/common.json";
import idErrors from "@/locales/id/errors.json";
import idHome from "@/locales/id/home.json";
import idMusic from "@/locales/id/music.json";
import idPlayer from "@/locales/id/player.json";
import idSettings from "@/locales/id/settings.json";
import idStats from "@/locales/id/stats.json";
import idYoutube from "@/locales/id/youtube.json";
import jpCommon from "@/locales/jp/common.json";
import jpErrors from "@/locales/jp/errors.json";
import jpHome from "@/locales/jp/home.json";
import jpMusic from "@/locales/jp/music.json";
import jpPlayer from "@/locales/jp/player.json";
import jpSettings from "@/locales/jp/settings.json";
import jpStats from "@/locales/jp/stats.json";
import jpYoutube from "@/locales/jp/youtube.json";

export const resources = {
  en: {
    common: enCommon,
    home: enHome,
    music: enMusic,
    youtube: enYoutube,
    player: enPlayer,
    settings: enSettings,
    stats: enStats,
    errors: enErrors,
  },
  id: {
    common: idCommon,
    home: idHome,
    music: idMusic,
    youtube: idYoutube,
    player: idPlayer,
    settings: idSettings,
    stats: idStats,
    errors: idErrors,
  },
  jp: {
    common: jpCommon,
    home: jpHome,
    music: jpMusic,
    youtube: jpYoutube,
    player: jpPlayer,
    settings: jpSettings,
    stats: jpStats,
    errors: jpErrors,
  },
} as const;

export const LANGUAGES = [
  { code: "id", label: "Bahasa Indonesia", htmlLang: "id", intl: "id-ID" },
  { code: "en", label: "English", htmlLang: "en", intl: "en-US" },
  { code: "jp", label: "日本語", htmlLang: "ja", intl: "ja-JP" },
] as const;

export type AppLanguage = (typeof LANGUAGES)[number]["code"];

export type Namespace = keyof (typeof resources)["en"];

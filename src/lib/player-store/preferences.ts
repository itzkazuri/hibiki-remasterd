import { setSetting } from "@/lib/user-settings";
import {
  CROSSFADE_SETTING,
  GAPLESS_SETTING,
} from "./transitions-core";
import { usePlayerStore } from "./store";

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export function persistPreferences() {
  if (typeof window === "undefined") return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const { volume, shuffle, repeat, gapless, crossfade } = usePlayerStore.getState();
    void Promise.all([
      setSetting("player_volume", String(volume)),
      setSetting("player_shuffle", String(shuffle)),
      setSetting("player_repeat", repeat),
      setSetting(GAPLESS_SETTING, String(gapless)),
      setSetting(CROSSFADE_SETTING, String(crossfade)),
    ]).catch(() => {
      // Persisting playback preferences is best-effort.
    });
  }, 300);
}

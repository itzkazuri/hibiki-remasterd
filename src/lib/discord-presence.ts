import { invoke, isTauri } from "@tauri-apps/api/core";
import { getSetting, setSetting } from "@/lib/user-settings";

export const DISCORD_PRESENCE_SETTING = "discord_presence";

export type DiscordPresenceState = {
  enabled: boolean;
  configured: boolean | null;
};

type DiscordPresenceInfo = {
  configured: boolean;
};

/** Read the persisted preference and whether this build has a client ID. */
export async function getDiscordPresenceState(): Promise<DiscordPresenceState> {
  const saved = await getSetting(DISCORD_PRESENCE_SETTING);
  let configured: boolean | null = null;
  if (isTauri()) {
    configured = false;
    try {
      const info = await invoke<DiscordPresenceInfo>("discord_presence_info");
      configured = info.configured;
    } catch {
      // The indicator is informational; keep the toggle usable.
    }
  }
  return { enabled: saved !== "false", configured };
}

/**
 * Persist and apply the preference. The desktop command stores the setting in
 * SQLite and notifies the background Discord IPC worker.
 */
export async function setDiscordPresenceEnabled(enabled: boolean): Promise<void> {
  if (!isTauri()) {
    await setSetting(DISCORD_PRESENCE_SETTING, String(enabled));
    return;
  }
  await invoke("set_discord_presence_enabled", { enabled });
}

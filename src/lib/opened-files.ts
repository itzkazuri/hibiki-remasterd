import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Track } from "@/lib/media";
import { usePlayerStore } from "@/lib/player-store";
import { translate } from "@/lib/i18n";

const OPENED_AUDIO_EVENT = "opened-audio-files";

async function consumePendingAudioFiles(): Promise<void> {
  if (!isTauri()) return;

  const paths = await invoke<string[]>("take_opened_files");
  if (paths.length === 0) return;

  const tracks = await invoke<Track[]>("open_audio_files", { paths });
  if (tracks.length === 0) return;

  const [first] = tracks;
  usePlayerStore.getState().playTrack(first, tracks);
}

/**
 * Reads audio files passed to the app (file association, "Open with", or CLI
 * arguments) and forwards files sent by later launches through the
 * single-instance plugin. Waits for `ready` before touching the player store.
 */
export function setupOpenedAudioFiles(ready: Promise<unknown>): () => void {
  if (!isTauri()) return () => {};

  let active = true;
  let unlisten: (() => void) | undefined;
  let queue: Promise<void> = Promise.resolve();

  const consume = () => {
    queue = queue
      .then(async () => {
        await ready;
        if (active) await consumePendingAudioFiles();
      })
      .catch((error) => {
        if (!active) return;
        usePlayerStore.setState({
          error: translate("errors:openedFiles.openFailed", {
            error: String(error),
          }),
          errorDetail: null,
        });
      });
  };

  void listen(OPENED_AUDIO_EVENT, consume)
    .then((stop) => {
      if (active) {
        unlisten = stop;
        // Pick up files forwarded while the listener was still registering.
        consume();
      } else {
        stop();
      }
    })
    .catch(() => {
      // The pending-file check below still works without events.
    });

  consume();

  return () => {
    active = false;
    unlisten?.();
  };
}

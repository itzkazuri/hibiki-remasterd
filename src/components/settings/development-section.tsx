import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { Switch } from "@/components/m3e/switch";
import { SettingsCard } from "@/components/settings/settings-card";
import { useDevModeStore } from "@/lib/dev-mode-store";
import { getStoragePath } from "@/lib/user-settings";

function Shortcut({ children }: { children: string }) {
  return (
    <kbd className="rounded-md border border-outline-variant/60 bg-surface-container px-1.5 py-0.5 font-mono text-label-medium text-on-surface">
      {children}
    </kbd>
  );
}

function DebugRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid gap-1 rounded-2xl bg-surface-container-highest px-4 py-3 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-3">
      <dt className="text-label-large text-on-surface-variant">{label}</dt>
      <dd className={mono ? "break-all font-mono text-body-small text-on-surface" : "break-words text-body-medium text-on-surface"}>
        {value}
      </dd>
    </div>
  );
}

export function DevelopmentSection() {
  const enabled = useDevModeStore((state) => state.enabled);
  const setEnabled = useDevModeStore((state) => state.setEnabled);
  const openDevTools = useDevModeStore((state) => state.openDevTools);
  const desktop = isTauri();

  const [toggleError, setToggleError] = useState<string | null>(null);
  const [devToolsError, setDevToolsError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [version, setVersion] = useState("0.1.0");
  const [storagePath, setStoragePath] = useState<string | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void getVersion()
      .then((value) => {
        if (active) setVersion(value);
      })
      .catch(() => {
        // Version display is informational only.
      });
    void getStoragePath()
      .then((path) => {
        if (active) setStoragePath(path);
      })
      .catch(() => {
        // Path display is informational only.
      });
    return () => {
      active = false;
    };
  }, [desktop]);

  const handleToggle = async (next: boolean) => {
    setToggleError(null);
    setDevToolsError(null);
    try {
      await setEnabled(next);
    } catch (error) {
      setToggleError(`Gagal menyimpan pengaturan mode pengembangan: ${String(error)}`);
    }
  };

  const handleOpenDevTools = async () => {
    setDevToolsError(null);
    setOpening(true);
    try {
      await openDevTools();
    } catch (error) {
      setDevToolsError(String(error));
    } finally {
      setOpening(false);
    }
  };

  const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        title="Mode pengembangan"
        description="Alat debug untuk pengembangan Hibiki"
        icon="developer_mode"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-container-highest px-4 py-3">
            <div className="min-w-0">
              <p className="text-title-small">Aktifkan mode pengembangan</p>
              <p className="text-body-medium text-on-surface-variant">
                Menampilkan tombol DevTools dan informasi debug di halaman ini, serta mengaktifkan
                pintasan <Shortcut>F12</Shortcut> / <Shortcut>Ctrl+Shift+I</Shortcut> untuk membuka
                Web Inspector.
              </p>
            </div>
            <Switch
              checked={enabled}
              aria-label="Mode pengembangan"
              onCheckedChange={(checked) => void handleToggle(Boolean(checked))}
            />
          </div>
          {toggleError && (
            <p
              role="alert"
              className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
            >
              {toggleError}
            </p>
          )}
        </div>
      </SettingsCard>

      {enabled && (
        <>
          <SettingsCard
            title="WebView DevTools"
            description="Inspeksi elemen, konsol, dan jaringan aplikasi"
            icon="bug_report"
          >
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <Button disabled={!desktop || opening} onClick={() => void handleOpenDevTools()}>
                  <Icon name="terminal" />
                  {opening ? "Membuka DevTools…" : "Buka DevTools"}
                </Button>
                <p className="min-w-0 flex-1 text-body-medium text-on-surface-variant">
                  {desktop
                    ? "Web Inspector dibuka di jendela terpisah. Selama mode ini aktif, pintasan F12 atau Ctrl+Shift+I juga bekerja di halaman mana pun."
                    : "DevTools hanya dapat dibuka saat Hibiki berjalan sebagai aplikasi Tauri, bukan di pratinjau peramban."}
                </p>
              </div>
              {devToolsError && (
                <p
                  role="alert"
                  className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
                >
                  {devToolsError}
                </p>
              )}
            </div>
          </SettingsCard>

          <SettingsCard
            title="Informasi debug"
            description="Detail lingkungan untuk membantu pelaporan masalah"
            icon="monitor_heart"
          >
            <dl className="flex flex-col gap-2">
              <DebugRow
                label="Versi"
                value={desktop ? `${version} (Tauri)` : `${version} (pratinjau peramban)`}
              />
              <DebugRow
                label="Build antarmuka"
                value={import.meta.env.DEV ? "Vite pengembangan (HMR)" : "Produksi"}
              />
              <DebugRow
                label="Runtime"
                value={desktop ? "Tauri 2 • WebKitGTK (Linux)" : "Peramban web"}
              />
              <DebugRow
                label="Lokasi basis data"
                value={storagePath ?? (desktop ? "Tidak diketahui" : "localStorage peramban")}
                mono={Boolean(storagePath)}
              />
              <DebugRow label="User agent" value={userAgent} mono />
            </dl>
          </SettingsCard>
        </>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { SettingsCard } from "@/components/settings/settings-card";

type FileAssociationStatus = {
  platform: string;
  registered: boolean;
  desktopEntry: string | null;
  detail: string | null;
};

export function SystemSection() {
  const { t } = useTranslation("settings");
  const desktop = isTauri();
  const [status, setStatus] = useState<FileAssociationStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void invoke<FileAssociationStatus>("get_file_association_status")
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch((err) => {
        if (active) setError(String(err));
      });
    return () => {
      active = false;
    };
  }, [desktop]);

  const registerAssociations = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const next = await invoke<FileAssociationStatus>("register_audio_file_associations");
      setStatus(next);
      setMessage(next.detail ?? t("system.registerSuccess"));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const openWindowsSettings = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke("open_file_association_settings");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        title={t("system.title")}
        description={t("system.description")}
        icon="music_note"
      >
        {!desktop ? (
          <p className="text-body-medium text-on-surface-variant">
            {t("system.desktopOnly")}
          </p>
        ) : status === null && error === null ? (
          <p role="status" className="text-body-medium text-on-surface-variant">
            {t("system.checking")}
          </p>
        ) : status?.platform === "linux" ? (
          <div className="flex flex-col gap-3">
            <p className="text-body-medium text-on-surface-variant">
              {t("system.linuxDescription")}
            </p>

            <div
              role="status"
              className="flex items-start gap-3 rounded-2xl bg-surface-container-highest px-4 py-3"
            >
              <Icon
                name={status.registered ? "check_circle" : "info"}
                className={status.registered ? "mt-0.5 shrink-0 text-primary" : "mt-0.5 shrink-0 text-on-surface-variant"}
              />
              <div className="min-w-0">
                <p className="text-title-small">
                  {status.registered
                    ? t("system.registered")
                    : t("system.notRegistered")}
                </p>
                {status.desktopEntry && (
                  <p className="mt-0.5 break-all font-mono text-body-small text-on-surface-variant">
                    {status.desktopEntry}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy} onClick={() => void registerAssociations()}>
                <Icon name={busy ? "sync" : "music_note"} />
                {busy
                  ? t("system.registering")
                  : status.registered
                    ? t("system.updateDefault")
                    : t("system.register")}
              </Button>
              <p className="min-w-0 flex-1 text-label-medium text-on-surface-variant">
                <Trans
                  t={t}
                  i18nKey="system.packageNote"
                  components={{ mono: <span className="font-mono" /> }}
                />
              </p>
            </div>

            {message && (
              <p
                role="status"
                className="rounded-2xl bg-secondary-container px-4 py-3 text-body-medium text-on-secondary-container"
              >
                {message}
              </p>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
              >
                {error}
              </p>
            )}
          </div>
        ) : status?.platform === "windows" ? (
          <div className="flex flex-col gap-3">
            <p className="text-body-medium text-on-surface-variant">
              {t("system.windowsDescription")}
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy} onClick={() => void openWindowsSettings()}>
                <Icon name="settings" />
                {t("system.openWindowsSettings")}
              </Button>
              <p className="min-w-0 flex-1 text-label-medium text-on-surface-variant">
                {t("system.windowsFormatNote")}
              </p>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container"
              >
                {error}
              </p>
            )}
          </div>
        ) : (
          <p className="text-body-medium text-on-surface-variant">
            {t("system.otherPlatform")}
          </p>
        )}
      </SettingsCard>
    </div>
  );
}

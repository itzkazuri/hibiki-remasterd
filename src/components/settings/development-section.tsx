import { useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { Switch } from "@/components/m3e/switch";
import { SettingsCard } from "@/components/settings/settings-card";
import { useDevModeStore } from "@/lib/dev-mode-store";
import { getStoragePath } from "@/lib/user-settings";

function Shortcut({ children }: { children?: string }) {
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
  const { t } = useTranslation(["settings", "errors"]);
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
      setToggleError(
        t("errors:devtools.toggleFailed", { error: String(error) }),
      );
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
        title={t("development.title")}
        description={t("development.description")}
        icon="developer_mode"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-container-highest px-4 py-3">
            <div className="min-w-0">
              <p className="text-title-small">{t("development.enableLabel")}</p>
              <p className="text-body-medium text-on-surface-variant">
                <Trans
                  t={t}
                  i18nKey="development.enableDescription"
                  components={{
                    kbd: <Shortcut />,
                  }}
                  values={{}}
                />
              </p>
            </div>
            <Switch
              checked={enabled}
              aria-label={t("development.title")}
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
            title={t("development.devtoolsTitle")}
            description={t("development.devtoolsDescription")}
            icon="bug_report"
          >
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <Button disabled={!desktop || opening} onClick={() => void handleOpenDevTools()}>
                  <Icon name="terminal" />
                  {opening ? t("development.opening") : t("development.open")}
                </Button>
                <p className="min-w-0 flex-1 text-body-medium text-on-surface-variant">
                  {desktop
                    ? t("development.desktopHint")
                    : t("development.browserHint")}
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
            title={t("development.debugTitle")}
            description={t("development.debugDescription")}
            icon="monitor_heart"
          >
            <dl className="flex flex-col gap-2">
              <DebugRow
                label={t("development.version")}
                value={
                  desktop
                    ? t("development.versionValue", { version })
                    : t("development.versionBrowser", { version })
                }
              />
              <DebugRow
                label={t("development.uiBuild")}
                value={
                  import.meta.env.DEV
                    ? t("development.uiDev")
                    : t("development.uiProd")
                }
              />
              <DebugRow
                label={t("development.runtime")}
                value={
                  desktop
                    ? t("development.runtimeTauri")
                    : t("development.runtimeBrowser")
                }
              />
              <DebugRow
                label={t("development.dbLocation")}
                value={
                  storagePath ??
                  (desktop
                    ? t("development.unknown")
                    : t("development.browserStorage"))
                }
                mono={Boolean(storagePath)}
              />
              <DebugRow
                label={t("development.userAgent")}
                value={userAgent}
                mono
              />
            </dl>
          </SettingsCard>
        </>
      )}
    </div>
  );
}

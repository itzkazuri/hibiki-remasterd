import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "@/components/m3e/button";
import { Icon } from "@/components/m3e/icon";
import { SettingsCard } from "@/components/settings/settings-card";
import {
  clearAppCache,
  EMPTY_CACHE_USAGE,
  getCacheUsage,
  type CacheUsage,
} from "@/lib/user-settings";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const maximumFractionDigits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toLocaleString(undefined, { maximumFractionDigits })} ${units[unit]}`;
}

function CacheRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-body-medium text-on-surface-variant">{label}</span>
      <span className="shrink-0 font-mono text-body-medium text-on-surface">{value}</span>
    </div>
  );
}

/** Settings card for clearing the active webview and rendered artwork caches. */
export function CacheCleanupCard() {
  const { t } = useTranslation("settings");
  const desktop = isTauri();
  const [usage, setUsage] = useState<CacheUsage | null>(null);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsage(await getCacheUsage());
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!desktop) return;
    void loadUsage();
  }, [desktop, loadUsage]);

  const clearCache = async () => {
    setClearing(true);
    setError(null);
    setMessage(null);
    try {
      const result = await clearAppCache();
      setUsage(result.usage ?? EMPTY_CACHE_USAGE);
      setMessage(
        result.freedBytes > 0
          ? t("userData.cache.cleared", { size: formatBytes(result.freedBytes) })
          : t("userData.cache.empty"),
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setClearing(false);
    }
  };

  const valueOf = (bytes: number | undefined) => {
    if (usage === null) return loading ? t("userData.cache.loading") : "—";
    return formatBytes(bytes ?? 0);
  };

  const webviewLabel = (kind: CacheUsage["webview"] | undefined) =>
    kind === "webview2"
      ? t("userData.cache.edge")
      : t("userData.cache.webkit");

  return (
    <SettingsCard
      title={t("userData.cache.title")}
      description={t("userData.cache.description")}
      icon="refresh"
    >
      <div className="flex flex-col gap-3">
        {!desktop ? (
          <p className="text-body-medium text-on-surface-variant">
            {t("userData.cache.desktopOnly")}
          </p>
        ) : (
          <>
            <p className="text-body-medium text-on-surface-variant">
              {t("userData.cache.body")}
            </p>

            <div className="flex flex-col gap-2 rounded-2xl bg-surface-container-highest px-4 py-3">
              <CacheRow
                label={webviewLabel(usage?.webview)}
                value={valueOf(usage?.webviewBytes)}
              />
              <CacheRow
                label={t("userData.cache.artwork")}
                value={valueOf(usage?.artworkBytes)}
              />
              <div className="mt-0.5 flex items-center justify-between gap-3 border-t border-outline-variant/40 pt-2">
                <span className="text-title-small">{t("userData.cache.total")}</span>
                <span className="shrink-0 font-mono text-title-small">
                  {valueOf(usage?.totalBytes)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={clearing || loading} onClick={() => void clearCache()}>
                <Icon name={clearing ? "sync" : "delete"} />
                {clearing ? t("userData.cache.clearing") : t("userData.cache.clear")}
              </Button>
              <p className="min-w-0 flex-1 text-label-medium text-on-surface-variant">
                {t("userData.cache.autoNote")}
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
          </>
        )}
      </div>
    </SettingsCard>
  );
}

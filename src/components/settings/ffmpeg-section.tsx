import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SettingsCard } from "@/components/settings/settings-card";
import { Button } from "@/components/m3e/button";
import gpl3License from "@/assets/licenses/GPL-3.0.txt?raw";

type FfmpegStatus =
  | { state: "checking" }
  | { state: "available"; path: string }
  | { state: "missing" }
  | { state: "desktop-required" };

type FfmpegSettingsInfo = { platform: string; distro: string; installCommand: string };

export function FfmpegSection() {
  const { t } = useTranslation("settings");
  const [status, setStatus] = useState<FfmpegStatus>({ state: "checking" });
  const [supported, setSupported] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [platformInfo, setPlatformInfo] = useState<FfmpegSettingsInfo | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);

  useEffect(() => {
    if (!isTauri()) {
      setStatus({ state: "desktop-required" });
      return;
    }

    let active = true;
    void invoke<FfmpegSettingsInfo>("ffmpeg_settings_info").then(setPlatformInfo).catch(() => setPlatformInfo(null));
    void invoke<boolean>("ffmpeg_download_supported").then(setSupported).catch(() => setSupported(false));
    void invoke<string | null>("detect_ffmpeg")
      .then((path) => {
        if (!active) return;
        setStatus(path ? { state: "available", path } : { state: "missing" });
      })
      .catch(() => {
        if (active) setStatus({ state: "missing" });
      });

    return () => {
      active = false;
    };
  }, []);

  const download = async () => {
    setBusy(true); setError(""); setDownloadProgress(0);
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<{ percent: number }>("ffmpeg-download-progress", (event) => {
        setDownloadProgress(Math.max(0, Math.min(100, event.payload.percent)));
      });
      const path = await invoke<string>("download_ffmpeg", { acceptedLicense: accepted });
      setStatus({ state: "available", path });
    } catch (cause) { setError(String(cause)); }
    finally { unlisten?.(); setBusy(false); }
  };

  const canDownload = supported || platformInfo?.platform === "windows";

  return (
    <SettingsCard
      title="FFmpeg"
      description={t("ffmpeg.description")}
      icon="info"
    >
      {status.state === "checking" ? (
        <p role="status" className="text-body-medium text-on-surface-variant">
          {t("ffmpeg.checking")}
        </p>
      ) : status.state === "available" ? (
        <div role="status" className="flex flex-col gap-1">
          <p className="text-body-medium text-primary">{t("ffmpeg.ready")}</p>
          <code className="break-all text-body-small text-on-surface-variant">
            {status.path}
          </code>
        </div>
      ) : status.state === "missing" ? (
        <div role="status" className="flex flex-col gap-1">
          <p className="text-body-medium text-error">{t("ffmpeg.missing")}</p>
          <p className="text-body-medium text-on-surface-variant">
            {t("ffmpeg.missingHelp")}
          </p>
          {platformInfo?.platform === "linux" && <div className="mt-2 flex flex-col gap-1">
            <p className="text-body-medium text-on-surface-variant">{t(`ffmpeg.distro.${platformInfo.distro}` as never)}</p>
            {platformInfo.installCommand && <code className="break-all rounded-lg bg-surface-container-low p-2 text-body-small text-on-surface-variant">{platformInfo.installCommand}</code>}
            {!platformInfo.installCommand && <p className="text-body-medium text-on-surface-variant">{t("ffmpeg.unknownDistro")}</p>}
          </div>}
          {canDownload && <div className="mt-3 flex flex-col gap-3">
            <p className="text-body-medium text-on-surface-variant">{t("ffmpeg.licenseIntro")}</p>
            <pre aria-label={t("ffmpeg.licenseTitle")} className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-outline-variant bg-surface-container-low p-3 text-body-small text-on-surface-variant">{gpl3License}</pre>
            <label className="flex items-start gap-2 text-body-medium text-on-surface-variant">
              <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
              <span>{t("ffmpeg.acceptLicense")}</span>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="filled" disabled={!accepted || busy} onClick={() => void download()}>{busy ? t("ffmpeg.downloading") : t("ffmpeg.download")}</Button>
            </div>
            {busy && <div className="flex flex-col gap-1" role="status">
              <div role="progressbar" aria-label={t("ffmpeg.downloading")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={downloadProgress} className="h-2 overflow-hidden rounded-full bg-surface-container-high">
                <div className="h-full rounded-full bg-primary transition-[width] duration-150" style={{ width: `${downloadProgress}%` }} />
              </div>
              <span className="text-body-small text-on-surface-variant">{t("ffmpeg.downloadProgress", { percent: downloadProgress })}</span>
            </div>}
            {error && <p role="alert" className="text-body-medium text-error">{error}</p>}
          </div>}
        </div>
      ) : (
        <p className="text-body-medium text-on-surface-variant">
          {t("ffmpeg.desktopOnly")}
        </p>
      )}
    </SettingsCard>
  );
}

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SettingsCard } from "@/components/settings/settings-card";

type FfmpegStatus =
  | { state: "checking" }
  | { state: "available"; path: string }
  | { state: "missing" }
  | { state: "desktop-required" };

export function FfmpegSection() {
  const { t } = useTranslation("settings");
  const [status, setStatus] = useState<FfmpegStatus>({ state: "checking" });

  useEffect(() => {
    if (!isTauri()) {
      setStatus({ state: "desktop-required" });
      return;
    }

    let active = true;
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
        </div>
      ) : (
        <p className="text-body-medium text-on-surface-variant">
          {t("ffmpeg.desktopOnly")}
        </p>
      )}
    </SettingsCard>
  );
}

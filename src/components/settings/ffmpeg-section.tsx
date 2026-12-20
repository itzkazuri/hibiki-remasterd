import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SettingsCard } from "@/components/settings/settings-card";

type FfmpegStatus =
  | { state: "checking" }
  | { state: "available"; path: string }
  | { state: "missing" }
  | { state: "desktop-required" };

export function FfmpegSection() {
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
      description="Diperlukan untuk menyimpan lagu YouTube Music sebagai audio."
      icon="info"
    >
      {status.state === "checking" ? (
        <p role="status" className="text-body-medium text-on-surface-variant">
          Memeriksa FFmpeg…
        </p>
      ) : status.state === "available" ? (
        <div role="status" className="flex flex-col gap-1">
          <p className="text-body-medium text-primary">FFmpeg siap digunakan.</p>
          <code className="break-all text-body-small text-on-surface-variant">
            {status.path}
          </code>
        </div>
      ) : status.state === "missing" ? (
        <div role="status" className="flex flex-col gap-1">
          <p className="text-body-medium text-error">FFmpeg belum terdeteksi.</p>
          <p className="text-body-medium text-on-surface-variant">
            Di Windows, jalankan ulang installer Hibiki dan centang opsi unduh
            FFmpeg (memerlukan koneksi internet). Di Linux, pasang FFmpeg dan
            tambahkan folder `bin` ke PATH, lalu mulai ulang Hibiki.
          </p>
        </div>
      ) : (
        <p className="text-body-medium text-on-surface-variant">
          Deteksi FFmpeg tersedia saat Hibiki berjalan sebagai aplikasi desktop.
        </p>
      )}
    </SettingsCard>
  );
}

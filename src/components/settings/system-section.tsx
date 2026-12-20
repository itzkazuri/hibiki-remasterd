import { useEffect, useState } from "react";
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
      setMessage(
        next.detail ??
          "Hibiki berhasil terdaftar sebagai pembuka file audio dan dijadikan aplikasi default untuk format yang didukung.",
      );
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
        title="Aplikasi default musik"
        description="Buka file audio dari file manager atau menu Open with"
        icon="music_note"
      >
        {!desktop ? (
          <p className="text-body-medium text-on-surface-variant">
            Integrasi file audio tersedia saat Hibiki berjalan sebagai aplikasi desktop.
          </p>
        ) : status === null && error === null ? (
          <p role="status" className="text-body-medium text-on-surface-variant">
            Memeriksa pendaftaran aplikasi…
          </p>
        ) : status?.platform === "linux" ? (
          <div className="flex flex-col gap-3">
            <p className="text-body-medium text-on-surface-variant">
              Hibiki mendaftarkan entri aplikasi dan asosiasi MIME di profil pengguna Linux,
              lalu menjadikannya penangan default untuk format audio yang didukung. File yang
              dibuka lewat klik ganda atau menu "Buka dengan" akan langsung diputar di Hibiki.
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
                    ? "Hibiki sudah terdaftar untuk membuka file audio."
                    : "Hibiki belum terdaftar di menu aplikasi pengguna."}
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
                  ? "Mendaftarkan…"
                  : status.registered
                    ? "Perbarui & jadikan default"
                    : "Daftarkan & jadikan default"}
              </Button>
              <p className="min-w-0 flex-1 text-label-medium text-on-surface-variant">
                Paket <span className="font-mono">.deb</span> /{" "}
                <span className="font-mono">.rpm</span> sudah mendaftarkan asosiasi saat
                dipasang. Tombol ini berguna untuk binary tunggal atau AppImage.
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
              Installer Windows mendaftarkan Hibiki sebagai pembuka untuk format audio yang
              didukung, sehingga Hibiki muncul di menu "Open with". Windows 10/11 meminta kamu
              memilih aplikasi default sekali di Pengaturan; setelah itu klik ganda file audio
              akan membuka Hibiki.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={busy} onClick={() => void openWindowsSettings()}>
                <Icon name="settings" />
                Buka pengaturan aplikasi default
              </Button>
              <p className="min-w-0 flex-1 text-label-medium text-on-surface-variant">
                Pilih Hibiki untuk format seperti MP3, FLAC, WAV, M4A, OGG, dan MIDI.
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
            Integrasi aplikasi default musik tersedia di Windows dan Linux.
          </p>
        )}
      </SettingsCard>
    </div>
  );
}

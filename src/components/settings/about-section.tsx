import { useState } from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/m3e/button";
import { Card, CardContent } from "@/components/m3e/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogIcon,
  DialogTitle,
} from "@/components/m3e/dialog";
import { HibikiLogo } from "@/components/brand/hibiki-logo";
import { Icon } from "@/components/m3e/icon";
import { SettingsCard } from "@/components/settings/settings-card";
import { APP_VERSION } from "@/lib/app-version";
import { openLogFolder, reportOnGitHub } from "@/lib/logger";
import gpl3License from "@/assets/licenses/GPL-3.0.txt?raw";

const STACK = ["Tauri 2", "React 19", "Material 3 Expressive", "Rust", "SQLite"];

const FEATURE_KEYS = [
  "about.featureScan",
  "about.featurePlayer",
  "about.featurePlaylists",
  "about.featureTheme",
] as const;

const AUTHOR_URL = "https://github.com/itzkazuri";
const REPOSITORY_URL = "https://github.com/itzkazuri/hibiki-remasterd";

export function AboutSection() {
  const { t } = useTranslation("settings");
  const [licenseOpen, setLicenseOpen] = useState(false);

  const openExternal = (url: string) => {
    void openUrl(url).catch(() => {
      // Opening the browser can fail in browser preview builds; keep the UI usable.
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <Card variant="filled" className="overflow-hidden bg-surface-container-low">
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-center gap-4">
            <div className="flex size-16 shrink-0 items-center justify-center rounded-3xl bg-primary text-on-primary shadow-elevation-1">
              <HibikiLogo className="size-10" />
            </div>
            <div className="min-w-0">
              <h3 className="text-headline-small">Hibiki</h3>
              <p className="text-body-medium text-on-surface-variant">
                {t("about.tagline", { version: APP_VERSION })}
              </p>
            </div>
          </div>

          <p className="text-body-large text-on-surface-variant">
            {t("about.description")}
          </p>

          <div className="flex flex-wrap gap-2">
            {STACK.map((item) => (
              <span
                key={item}
                className="rounded-full border border-outline-variant px-3 py-1 text-label-large text-on-surface-variant"
              >
                {item}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>

      <SettingsCard
        title={t("about.sourceTitle")}
        description={t("about.sourceDescription")}
        icon="person"
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-body-medium text-on-surface">{t("about.authorLabel")}</p>
              <p className="text-body-medium text-on-surface-variant">itzkazuri</p>
              <p className="break-all text-body-small text-on-surface-variant">{AUTHOR_URL}</p>
            </div>
            <Button variant="tonal" onClick={() => openExternal(AUTHOR_URL)}>
              <Icon name="person" size={20} />
              {t("about.openGithubProfile")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-body-medium text-on-surface">{t("about.repositoryLabel")}</p>
              <p className="break-all text-body-medium text-on-surface-variant">
                {t("about.repositoryValue")}
              </p>
            </div>
            <Button variant="tonal" onClick={() => openExternal(REPOSITORY_URL)}>
              <Icon name="terminal" size={20} />
              {t("about.openRepository")}
            </Button>
          </div>
        </div>
      </SettingsCard>

      <SettingsCard
        title={t("about.featuresTitle")}
        description={t("about.featuresDescription")}
        icon="check_circle"
      >
        <ul className="flex flex-col gap-2.5">
          {FEATURE_KEYS.map((featureKey) => (
            <li key={featureKey} className="flex items-start gap-2.5 text-body-medium text-on-surface-variant">
              <Icon name="check" size={20} className="mt-0.5 shrink-0 text-primary" />
              <span>{t(featureKey)}</span>
            </li>
          ))}
        </ul>
      </SettingsCard>

      <SettingsCard
        title={t("about.ffmpegTitle")}
        description={t("about.ffmpegDescription")}
        icon="info"
      >
        <div className="flex flex-col items-start gap-3">
          <p className="text-body-medium text-on-surface-variant">
            {t("about.ffmpegLicenseNote")}
          </p>
          <Button variant="outlined" onClick={() => setLicenseOpen(true)}>
            <Icon name="info" size={20} />
            {t("about.openFfmpegLicense")}
          </Button>
        </div>
      </SettingsCard>

      <SettingsCard
        title={t("about.bugReportTitle")}
        description={t("about.bugReportDescription")}
        icon="bug_report"
      >
        <div className="flex flex-col items-start gap-3">
          <p className="text-body-medium text-on-surface-variant">
            {t("about.bugReportHint")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="tonal"
              onClick={() => void reportOnGitHub("Bug report")}
            >
              <Icon name="bug_report" size={20} />
              {t("about.reportBug")}
            </Button>
            <Button variant="outlined" onClick={() => void openLogFolder()}>
              <Icon name="folder_open" size={20} />
              {t("about.openLogFolder")}
            </Button>
          </div>
        </div>
      </SettingsCard>

      <Dialog open={licenseOpen} onOpenChange={setLicenseOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogIcon>
              <Icon name="info" />
            </DialogIcon>
            <DialogTitle>{t("about.ffmpegLicenseTitle")}</DialogTitle>
            <DialogDescription>{t("about.ffmpegLicenseDescription")}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <pre className="whitespace-pre-wrap rounded-xl border border-outline-variant bg-surface-container-low p-3 text-body-small text-on-surface-variant">
              {gpl3License}
            </pre>
          </DialogBody>
          <DialogFooter>
            <Button variant="text" onClick={() => setLicenseOpen(false)}>
              {t("about.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

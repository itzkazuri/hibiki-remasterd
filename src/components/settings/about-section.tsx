import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/m3e/card";
import { Icon } from "@/components/m3e/icon";
import { SettingsCard } from "@/components/settings/settings-card";

const STACK = ["Tauri 2", "React 19", "Material 3 Expressive", "Rust", "SQLite"];

const FEATURE_KEYS = [
  "about.featureScan",
  "about.featurePlayer",
  "about.featurePlaylists",
  "about.featureTheme",
] as const;

export function AboutSection() {
  const { t } = useTranslation("settings");
  return (
    <div className="flex flex-col gap-4">
      <Card variant="filled" className="overflow-hidden bg-surface-container-low">
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-center gap-4">
            <div className="flex size-16 shrink-0 items-center justify-center rounded-3xl bg-primary text-on-primary shadow-elevation-1">
              <Icon name="graphic_eq" size={32} fill />
            </div>
            <div className="min-w-0">
              <h3 className="text-headline-small">Hibiki</h3>
              <p className="text-body-medium text-on-surface-variant">
                {t("about.tagline", { version: "0.1.0" })}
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
    </div>
  );
}

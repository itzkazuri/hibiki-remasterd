// @icons headphones schedule
import { useTranslation } from "react-i18next";
import { Icon } from "@/components/m3e/icon";
import {
  formatListeningDuration,
  type ListeningStats,
} from "@/lib/listening-stats";
import { intlLocale } from "@/lib/i18n";

export function StatsSummary({ stats }: { stats: ListeningStats }) {
  const { t } = useTranslation("stats");
  const locale = intlLocale();
  const cards = [
    {
      label: t("summary.totalPlays"),
      value: stats.totalPlays.toLocaleString(locale),
      hint: t("summary.uniqueTracks", { count: stats.uniqueTracks }),
      icon: "headphones",
      tone: "bg-primary-container text-on-primary-container",
    },
    {
      label: t("summary.totalTime"),
      value: formatListeningDuration(stats.totalSeconds),
      hint: t("summary.timeHint"),
      icon: "schedule",
      tone: "bg-tertiary-container text-on-tertiary-container",
    },
  ] as const;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {cards.map((card) => (
        <article
          key={card.label}
          className="flex items-center gap-4 rounded-4xl bg-surface-container-low p-5"
        >
          <span
            className={`grid size-14 shrink-0 place-items-center rounded-3xl ${card.tone}`}
          >
            <Icon name={card.icon} size={28} fill />
          </span>
          <div className="min-w-0">
            <p className="text-label-large text-on-surface-variant">{card.label}</p>
            <p className="mt-0.5 truncate text-headline-large-emphasized">{card.value}</p>
            <p className="mt-0.5 truncate text-body-small text-on-surface-variant">
              {card.hint}
            </p>
          </div>
        </article>
      ))}
    </div>
  );
}

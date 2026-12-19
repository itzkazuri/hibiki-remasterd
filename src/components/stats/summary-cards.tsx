// @icons headphones schedule
import { Icon } from "@/components/m3e/icon";
import {
  formatListeningDuration,
  type ListeningStats,
} from "@/lib/listening-stats";

export function StatsSummary({ stats }: { stats: ListeningStats }) {
  const cards = [
    {
      label: "Total lagu didengarkan",
      value: stats.totalPlays.toLocaleString("id-ID"),
      hint: `${stats.uniqueTracks.toLocaleString("id-ID")} judul unik`,
      icon: "headphones",
      tone: "bg-primary-container text-on-primary-container",
    },
    {
      label: "Total waktu mendengarkan",
      value: formatListeningDuration(stats.totalSeconds),
      hint: "Akumulasi waktu saat lagu diputar",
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

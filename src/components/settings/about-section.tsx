import { Card, CardContent } from "@/components/m3e/card";
import { Icon } from "@/components/m3e/icon";
import { SettingsCard } from "@/components/settings/settings-card";

const STACK = ["Tauri 2", "React 19", "Material 3 Expressive", "Rust", "SQLite"];

const FEATURES = [
  "Memindai folder musik lokal dan membaca judul, artis, album, sampul, serta durasi.",
  "Pemutar musik di bagian bawah jendela dengan progres, seek, volume, acak, dan ulangi.",
  "Playlist tersimpan di SQLite lokal dan bisa diisi dari kartu lagu mana pun.",
  "Tema Material 3 Expressive beserta title bar kustom di semua desktop environment.",
];

export function AboutSection() {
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
                Versi 0.1.0 • Pemutar musik & video ringan
              </p>
            </div>
          </div>

          <p className="text-body-large text-on-surface-variant">
            Hibiki membaca lagu langsung dari folder di perangkatmu, menampilkan judul, artis,
            album, sampul, dan durasi, lalu memutarnya lewat pemutar Material 3 Expressive di
            bagian bawah jendela.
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
        title="Fitur saat ini"
        description="Ringkasan kemampuan Hibiki di versi ini"
        icon="check_circle"
      >
        <ul className="flex flex-col gap-2.5">
          {FEATURES.map((feature) => (
            <li key={feature} className="flex items-start gap-2.5 text-body-medium text-on-surface-variant">
              <Icon name="check" size={20} className="mt-0.5 shrink-0 text-primary" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </SettingsCard>
    </div>
  );
}

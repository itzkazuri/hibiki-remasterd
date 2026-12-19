import { Button } from "@/components/m3e/button";
import { FilterChip } from "@/components/m3e/chip";
import { Icon } from "@/components/m3e/icon";
import { Slider } from "@/components/m3e/slider";
import { Switch } from "@/components/m3e/switch";
import { SettingsCard } from "@/components/settings/settings-card";
import { usePlayerStore, type RepeatMode } from "@/lib/player-store";

const REPEAT_OPTIONS: { value: RepeatMode; label: string; icon: string }[] = [
  { value: "off", label: "Mati", icon: "repeat" },
  { value: "all", label: "Semua lagu", icon: "repeat" },
  { value: "one", label: "Satu lagu", icon: "repeat_one" },
];

export function PlaybackSection() {
  const shuffle = usePlayerStore((state) => state.shuffle);
  const repeat = usePlayerStore((state) => state.repeat);
  const volume = usePlayerStore((state) => state.volume);
  const muted = usePlayerStore((state) => state.muted);
  const setShuffle = usePlayerStore((state) => state.setShuffle);
  const setRepeat = usePlayerStore((state) => state.setRepeat);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);

  const volumePercent = Math.round((muted ? 0 : volume) * 100);
  const volumeIcon = volumePercent === 0 ? "volume_off" : volumePercent < 50 ? "volume_down" : "volume_up";

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        title="Mode acak"
        description="Putar lagu dalam antrean aktif secara acak"
        icon="shuffle"
      >
        <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-container-highest px-4 py-3">
          <div className="min-w-0">
            <p className="text-title-small">Acak urutan pemutaran</p>
            <p className="text-body-medium text-on-surface-variant">
              Tombol acak di pemutar bawah akan mengikuti pengaturan ini.
            </p>
          </div>
          <Switch
            checked={shuffle}
            aria-label="Mode acak"
            onCheckedChange={(checked) => setShuffle(Boolean(checked))}
          />
        </div>
      </SettingsCard>

      <SettingsCard
        title="Pengulangan"
        description="Perilaku saat lagu atau antrean selesai"
        icon="repeat"
      >
        <div className="flex flex-wrap gap-2">
          {REPEAT_OPTIONS.map((option) => (
            <FilterChip
              key={option.value}
              icon={option.icon}
              pressed={repeat === option.value}
              onPressedChange={(pressed) => {
                if (pressed) setRepeat(option.value);
              }}
            >
              {option.label}
            </FilterChip>
          ))}
        </div>
      </SettingsCard>

      <SettingsCard
        title="Volume"
        description="Volume disimpan dan dipulihkan saat aplikasi dibuka lagi"
        icon={volumeIcon}
      >
        <div className="flex items-center gap-3">
          <Button
            variant="tonal"
            size="icon-sm"
            aria-label={volumePercent === 0 ? "Bunyikan" : "Bisukan"}
            title={volumePercent === 0 ? "Bunyikan" : "Bisukan"}
            onClick={toggleMute}
          >
            <Icon name={volumePercent === 0 ? "volume_off" : volumePercent < 50 ? "volume_down" : "volume_up"} />
          </Button>
          <Slider
            aria-label="Volume"
            className="flex-1"
            value={volumePercent}
            min={0}
            max={100}
            step={1}
            onValueChange={(value) => {
              const percent = typeof value === "number" ? value : value[0];
              if (typeof percent === "number") setVolume(percent / 100);
            }}
          />
          <span className="w-12 text-right text-label-large tabular-nums text-on-surface-variant">
            {volumePercent}%
          </span>
        </div>
      </SettingsCard>

      <div className="flex items-start gap-3 rounded-3xl bg-surface-container-low px-4 py-3.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tertiary-container text-on-tertiary-container">
          <Icon name="devices" size={20} />
        </span>
        <p className="text-body-medium text-on-surface-variant">
          Hibiki mendaftarkan lagu yang diputar ke <span className="text-on-surface">Media Session</span>{" "}
          sistem, sehingga tombol play/pause, berikutnya, dan sebelumnya di keyboard media atau
          panel desktop yang mendukungnya ikut berfungsi.
        </p>
      </div>
    </div>
  );
}

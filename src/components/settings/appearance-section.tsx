import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Button } from "@/components/m3e/button";
import { FilterChip } from "@/components/m3e/chip";
import { Icon } from "@/components/m3e/icon";
import { Slider } from "@/components/m3e/slider";
import { Switch } from "@/components/m3e/switch";
import { useColorMode, type ColorMode } from "@/components/m3e/color-mode-provider";
import { useM3Theme } from "@/components/m3e/m3-theme-provider";
import { SettingsCard } from "@/components/settings/settings-card";
import {
  applyDetectedPalette,
  detectDesktopTheme,
  getAutoDesktopColor,
  setAutoDesktopColor,
  type DesktopThemeReport,
  type DetectedPalette,
} from "@/lib/desktop-theme";
import type { SchemeVariant } from "@/lib/m3e/color";
import { cn } from "@/lib/m3e/cn";

const MODES: { value: ColorMode; label: string; icon: string }[] = [
  { value: "light", label: "Terang", icon: "light_mode" },
  { value: "dark", label: "Gelap", icon: "dark_mode" },
  { value: "system", label: "Sistem", icon: "brightness_auto" },
];

const SEEDS = [
  { name: "Baseline", hex: "#6750A4" },
  { name: "Teal", hex: "#006A6A" },
  { name: "Biru", hex: "#0061A4" },
  { name: "Hijau", hex: "#3B6939" },
  { name: "Oranye", hex: "#8B5000" },
  { name: "Merah", hex: "#B3261E" },
  { name: "Pink", hex: "#8E4A5B" },
  { name: "Indigo", hex: "#4F5B92" },
];

const VARIANTS: { value: SchemeVariant; label: string }[] = [
  { value: "tonalSpot", label: "Tonal Spot" },
  { value: "expressive", label: "Expressive" },
  { value: "vibrant", label: "Vibrant" },
  { value: "content", label: "Content" },
  { value: "fidelity", label: "Fidelity" },
  { value: "neutral", label: "Neutral" },
  { value: "monochrome", label: "Monochrome" },
  { value: "rainbow", label: "Rainbow" },
  { value: "fruitSalad", label: "Fruit Salad" },
];

const CONTRASTS = [
  { value: "standard", label: "Standar" },
  { value: "medium", label: "Sedang" },
  { value: "high", label: "Tinggi" },
] as const;

const MOTIONS = [
  { value: "expressive", label: "Expressive" },
  { value: "standard", label: "Standar" },
] as const;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function AppearanceSection() {
  const { mode, setMode } = useColorMode();
  const { theme, updateTheme, setSeedColor, resetTheme } = useM3Theme();

  const [autoDesktop, setAutoDesktop] = useState<boolean>(() =>
    getAutoDesktopColor(),
  );
  const [advancedColors, setAdvancedColors] = useState<boolean>(
    () => !getAutoDesktopColor(),
  );
  const [detected, setDetected] = useState<DetectedPalette | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [customHex, setCustomHex] = useState(theme.source.primary);

  useEffect(() => {
    setCustomHex(theme.source.primary);
  }, [theme.source.primary]);

  const syncFromDesktop = useCallback(
    async (applyResult: boolean) => {
      if (!isTauri()) return;
      setDetecting(true);
      try {
        const report = await detectDesktopTheme();
        const top = report.candidates[0] ?? null;
        setDetected(top);
        if (applyResult && top) {
          applyDetectedPalette(top, { updateTheme, setSeedColor });
        }
      } finally {
        setDetecting(false);
      }
    },
    [updateTheme, setSeedColor],
  );

  useEffect(() => {
    if (!isTauri()) return;
    if (autoDesktop) {
      void syncFromDesktop(true);
    }
    const unlistenPromise = listen<DesktopThemeReport>(
      "desktop-theme-changed",
      (event) => {
        const top = event.payload.candidates[0] ?? null;
        setDetected(top);
      },
    );
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [autoDesktop, syncFromDesktop]);

  const handleToggleAutoDesktop = (checked: boolean) => {
    setAutoDesktop(checked);
    setAutoDesktopColor(checked);
    if (checked) {
      setAdvancedColors(false);
      void syncFromDesktop(true);
    } else {
      setAdvancedColors(true);
    }
  };

  const handleToggleAdvancedColors = (checked: boolean) => {
    setAdvancedColors(checked);
    if (!checked && !autoDesktop) {
      setAutoDesktop(true);
      setAutoDesktopColor(true);
      void syncFromDesktop(true);
    }
  };

  const applyCustomColor = (hex: string) => {
    const normalized = hex.startsWith("#") ? hex : `#${hex}`;
    if (!HEX_COLOR.test(normalized)) return;
    setAutoDesktop(false);
    setAutoDesktopColor(false);
    setSeedColor(normalized.toUpperCase());
  };

  const currentSeed = theme.source.primary.toLowerCase();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-medium text-on-surface-variant">
          Perubahan tema langsung diterapkan ke seluruh aplikasi.
        </p>
        <Button
          variant="outlined"
          onClick={() => {
            resetTheme();
            setMode("system");
            setAutoDesktop(true);
            setAutoDesktopColor(true);
            setAdvancedColors(false);
            void syncFromDesktop(true);
          }}
        >
          <Icon name="restart_alt" />
          Atur ulang tema
        </Button>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <SettingsCard
          title="Mode warna"
          description="Terang, gelap, atau ikuti sistem operasi"
          icon="contrast"
        >
          <div className="flex flex-wrap gap-2">
            {MODES.map((item) => (
              <FilterChip
                key={item.value}
                icon={item.icon}
                pressed={mode === item.value}
                onPressedChange={(pressed) => {
                  if (pressed) setMode(item.value);
                }}
              >
                {item.label}
              </FilterChip>
            ))}
          </div>
        </SettingsCard>

        <SettingsCard
          title="Warna tema"
          description="Otomatis mengikuti warna desktop (Linux & Windows) atau atur bebas"
          icon="palette"
        >
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-container-highest px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className="size-8 shrink-0 rounded-full border border-outline-variant"
                  style={{ backgroundColor: theme.source.primary }}
                  title={theme.source.primary}
                />
                <div className="min-w-0">
                  <p className="text-title-small">Deteksi otomatis desktop</p>
                  <p className="truncate text-body-small text-on-surface-variant">
                    {!isTauri()
                      ? "Tersedia di aplikasi desktop Tauri"
                      : autoDesktop
                        ? detecting
                          ? "Memindai warna desktop..."
                          : detected
                            ? `Aktif: ${detected.source} (${detected.primary})`
                            : "Menggunakan warna default"
                        : `Warna kustom aktif (${theme.source.primary})`}
                  </p>
                </div>
              </div>
              <Switch
                checked={autoDesktop}
                disabled={!isTauri()}
                aria-label="Deteksi otomatis desktop"
                onCheckedChange={(checked) =>
                  handleToggleAutoDesktop(Boolean(checked))
                }
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-2xl border border-outline-variant/60 px-4 py-2.5">
              <div className="min-w-0">
                <p className="text-label-large">Opsi lanjutan warna</p>
                <p className="text-body-small text-on-surface-variant">
                  Pilih warna bebas, preset, varian skema, dan kontras
                </p>
              </div>
              <Switch
                checked={advancedColors}
                aria-label="Opsi lanjutan warna"
                onCheckedChange={(checked) =>
                  handleToggleAdvancedColors(Boolean(checked))
                }
              />
            </div>
          </div>
        </SettingsCard>

        {advancedColors && (
          <>
            <SettingsCard
              title="Warna bebas"
              description="Pilih warna apa saja atau gunakan palet cepat"
              icon="palette"
            >
              <div className="flex flex-wrap items-center gap-3">
                <label
                  className="relative flex size-11 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 border-outline-variant transition-transform active:scale-95"
                  style={{ backgroundColor: theme.source.primary }}
                  title="Pilih warna bebas"
                >
                  <input
                    type="color"
                    aria-label="Pilih warna bebas"
                    value={
                      HEX_COLOR.test(customHex)
                        ? customHex
                        : theme.source.primary
                    }
                    onChange={(e) => {
                      setCustomHex(e.target.value);
                      applyCustomColor(e.target.value);
                    }}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </label>

                <input
                  type="text"
                  aria-label="Kode warna hex"
                  value={customHex}
                  onChange={(e) => setCustomHex(e.target.value)}
                  onBlur={() => applyCustomColor(customHex)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") applyCustomColor(customHex);
                  }}
                  placeholder="#6750A4"
                  maxLength={7}
                  className="w-28 rounded-xl border border-outline-variant bg-surface-container px-3 py-2 font-mono text-label-large text-on-surface outline-none focus:border-primary"
                />
                <Button
                  variant="tonal"
                  onClick={() => applyCustomColor(customHex)}
                  disabled={!HEX_COLOR.test(customHex)}
                >
                  Terapkan
                </Button>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                {SEEDS.map((seed) => {
                  const selected =
                    !autoDesktop && currentSeed === seed.hex.toLowerCase();
                  return (
                    <button
                      key={seed.hex}
                      type="button"
                      title={seed.name}
                      aria-label={`Warna ${seed.name}`}
                      aria-pressed={selected}
                      onClick={() => applyCustomColor(seed.hex)}
                      className={cn(
                        "flex size-9 items-center justify-center rounded-full outline-none transition-transform focus-ring active:scale-95",
                        selected &&
                          "ring-2 ring-primary ring-offset-2 ring-offset-surface-container-low",
                      )}
                      style={{ backgroundColor: seed.hex }}
                    >
                      {selected && (
                        <Icon name="check" size={18} className="text-white" />
                      )}
                    </button>
                  );
                })}
              </div>
            </SettingsCard>

            <SettingsCard
              title="Varian & kontras skema"
              description="Cara palet Material 3 dibentuk dan tingkat kontrasnya"
              icon="auto_awesome"
            >
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap gap-2">
                  {VARIANTS.map((item) => (
                    <FilterChip
                      key={item.value}
                      pressed={theme.variant === item.value}
                      onPressedChange={(pressed) => {
                        if (pressed) updateTheme({ variant: item.value });
                      }}
                    >
                      {item.label}
                    </FilterChip>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 border-t border-outline-variant/50 pt-3">
                  {CONTRASTS.map((item) => (
                    <FilterChip
                      key={item.value}
                      pressed={theme.contrast === item.value}
                      onPressedChange={(pressed) => {
                        if (pressed) updateTheme({ contrast: item.value });
                      }}
                    >
                      {item.label}
                    </FilterChip>
                  ))}
                </div>
              </div>
            </SettingsCard>
          </>
        )}

        <SettingsCard
          title="Gerakan (motion)"
          description="Gaya animasi perpindahan dan transisi"
          icon="animation"
        >
          <div className="flex flex-wrap gap-2">
            {MOTIONS.map((item) => (
              <FilterChip
                key={item.value}
                pressed={theme.motion === item.value}
                onPressedChange={(pressed) => {
                  if (pressed) updateTheme({ motion: item.value });
                }}
              >
                {item.label}
              </FilterChip>
            ))}
          </div>
        </SettingsCard>

        <SettingsCard
          title="Kelengkungan sudut"
          description="Sudut membulat pada kartu, tombol, dan dialog"
          icon="rounded_corner"
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-label-large">
              <span className="text-on-surface-variant">Shape scale</span>
              <span className="text-primary">{theme.shapeScale.toFixed(2)}×</span>
            </div>
            <Slider
              aria-label="Shape scale"
              value={theme.shapeScale}
              min={0.35}
              max={1.6}
              step={0.05}
              onValueChange={(value) => {
                const scale = typeof value === "number" ? value : value[0];
                if (typeof scale === "number") updateTheme({ shapeScale: scale });
              }}
            />
            <div className="flex justify-between text-label-medium text-on-surface-variant">
              <span>0.35× persegi</span>
              <span>1.00× default</span>
              <span>1.60× membulat</span>
            </div>
          </div>
        </SettingsCard>
      </div>
    </div>
  );
}

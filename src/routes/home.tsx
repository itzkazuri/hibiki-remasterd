import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/m3e/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/m3e/card";
import { Icon } from "@/components/m3e/icon";
import { LoadingIndicator } from "@/components/m3e/loading-indicator";
import { FeaturedTrack } from "@/components/home/featured-track";
import { TrackCard } from "@/components/home/track-card";
import { formatTotalDuration } from "@/lib/media";
import { listeningStatToTrack } from "@/lib/listening-stats";
import { useLibraryStore } from "@/lib/library-store";
import { useStatsStore } from "@/lib/stats-store";

function greeting() {
  const hour = new Date().getHours();
  if (hour < 11) return "Selamat pagi";
  if (hour < 15) return "Selamat siang";
  if (hour < 18) return "Selamat sore";
  return "Selamat malam";
}

function SectionHeader({
  title,
  description,
  to,
}: {
  title: string;
  description: string;
  to: "/music";
}) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div>
        <h2 className="text-title-large">{title}</h2>
        <p className="text-body-medium text-on-surface-variant">{description}</p>
      </div>
      <Link
        to={to}
        className="state-layer relative inline-flex h-8 shrink-0 items-center gap-1 overflow-hidden rounded-full px-3 text-label-large text-primary outline-none focus-ring"
      >
        Lihat semua
        <Icon name="arrow_forward" size={18} />
      </Link>
    </div>
  );
}

export function HomePage() {
  const [query, setQuery] = useState("");
  const folders = useLibraryStore((state) => state.folders);
  const tracks = useLibraryStore((state) => state.tracks);
  const loading = useLibraryStore((state) => state.loading);
  const error = useLibraryStore((state) => state.error);
  const scan = useLibraryStore((state) => state.scan);
  const pickFolder = useLibraryStore((state) => state.pickFolder);
  const lastPlayed = useStatsStore((state) => state.lastPlayed);

  const lastPlayedTrack = useMemo(
    () => (lastPlayed ? listeningStatToTrack(lastPlayed, tracks) : null),
    [lastPlayed, tracks],
  );

  const q = query.trim().toLowerCase();
  const isSearching = q.length > 0;

  const visibleTracks = isSearching
    ? tracks.filter((track) =>
        `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(q),
      )
    : tracks;

  const featuredTrack = lastPlayedTrack ?? visibleTracks[0];
  const featuredQueue =
    lastPlayedTrack && !visibleTracks.some((track) => track.id === lastPlayedTrack.id)
      ? [lastPlayedTrack, ...visibleTracks]
      : visibleTracks;

  const totalDuration = tracks.reduce((total, track) => total + track.duration, 0);
  const stats = [
    { label: "Lagu", value: tracks.length, icon: "library_music" },
    { label: "Album", value: new Set(tracks.map((track) => track.album)).size, icon: "album" },
    { label: "Artis", value: new Set(tracks.map((track) => track.artist)).size, icon: "person" },
  ] as const;

  return (
    <div className="flex w-full flex-col gap-8 px-6 py-6 lg:px-10 lg:py-8">
      <header className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-label-large text-primary">{greeting()}</p>
          <h1 className="mt-0.5 text-headline-large-emphasized sm:text-display-small">
            Beranda
          </h1>
        </div>

        {tracks.length > 0 && (
          <label className="flex h-14 w-full items-center gap-3 rounded-full bg-surface-container-high px-5 text-on-surface-variant transition-shadow focus-within:shadow-elevation-1 focus-within:ring-2 focus-within:ring-primary xl:w-[380px]">
            <Icon name="search" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari lagu, artis, atau album"
              aria-label="Cari musik"
              className="min-w-0 flex-1 bg-transparent text-body-large text-on-surface outline-none placeholder:text-on-surface-variant"
            />
          </label>
        )}
      </header>

      {loading && tracks.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-4xl bg-surface-container-low px-6 py-20 text-center">
          <LoadingIndicator size={56} />
          <p className="text-title-medium">Memindai folder musik…</p>
          {folders.length > 0 && (
            <p
              className="max-w-lg truncate text-body-medium text-on-surface-variant"
              title={folders.join("\n")}
            >
              {folders.join(" • ")}
            </p>
          )}
        </div>
      ) : tracks.length === 0 ? (
        <section className="flex flex-col items-center gap-4 rounded-4xl bg-surface-container-low px-6 py-16 text-center">
          <div className="flex size-16 items-center justify-center rounded-3xl bg-primary-container text-on-primary-container">
            <Icon name="library_music" size={32} fill />
          </div>
          <div className="max-w-md">
            <h2 className="text-headline-small">Belum ada musik di pustaka</h2>
            <p className="mt-2 text-body-large text-on-surface-variant">
              Pilih folder musik di perangkatmu. Hibiki akan memindai lagu dan membaca
              judul, artis, album, serta durasinya.
            </p>
          </div>
          {error && (
            <div className="max-w-lg rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container">
              {error}
            </div>
          )}
          <Button size="md" onClick={() => void pickFolder()} disabled={loading}>
            <Icon name="folder_open" />
            Pilih folder musik
          </Button>
        </section>
      ) : (
        <>
          {error && (
            <div className="rounded-2xl bg-error-container px-4 py-3 text-body-medium text-on-error-container">
              {error}
            </div>
          )}

          {!isSearching && (
            <section className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              <FeaturedTrack
                track={featuredTrack}
                queue={featuredQueue}
                label={lastPlayedTrack ? "Terakhir diputar" : "Lanjutkan mendengarkan"}
              />

              <div className="flex flex-col gap-4">
                <Card variant="filled" className="flex-1 bg-surface-container-low">
                  <CardHeader>
                    <CardTitle>Ringkasan pustaka</CardTitle>
                    <CardDescription>Media yang siap diputar</CardDescription>
                  </CardHeader>
                  <CardContent className="grid grid-cols-3 gap-2">
                    {stats.map((stat) => (
                      <div
                        key={stat.label}
                        className="flex flex-col items-center gap-1 rounded-2xl bg-surface-container-highest px-2 py-4 text-center"
                      >
                        <Icon name={stat.icon} className="text-primary" fill />
                        <span className="text-title-large">{stat.value}</span>
                        <span className="text-label-medium text-on-surface-variant">
                          {stat.label}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card variant="filled" className="bg-surface-container-low">
                  <CardContent className="flex flex-col gap-3 px-1">
                    <div className="flex items-start gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tertiary-container text-on-tertiary-container">
                        <Icon name="folder_open" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-title-medium">Folder musik</p>
                        <p className="text-body-medium text-on-surface-variant">
                          {folders.length > 0 ? `${folders.length} folder aktif` : "Belum ada folder dipilih"}
                        </p>
                        <p className="mt-0.5 text-label-medium text-on-surface-variant">
                          {tracks.length} lagu • {formatTotalDuration(totalDuration)}
                        </p>
                      </div>
                    </div>

                    {folders.length > 0 && (
                      <ul className="flex max-h-36 flex-col gap-1.5 overflow-y-auto pr-0.5">
                        {folders.map((item) => (
                          <li
                            key={item}
                            className="flex items-center gap-2 rounded-xl bg-surface-container-highest px-3 py-2"
                            title={item}
                          >
                            <Icon name="folder_open" size={18} className="shrink-0 text-primary" />
                            <span className="min-w-0 flex-1 truncate text-body-small">
                              {item}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={loading || folders.length === 0}
                        onClick={() => void scan()}
                      >
                        <Icon name={loading ? "sync" : "refresh"} />
                        Pindai ulang
                      </Button>
                      <Button
                        variant="outlined"
                        size="sm"
                        disabled={loading}
                        onClick={() => void pickFolder()}
                      >
                        <Icon name="add" />
                        Tambah folder
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </section>
          )}

          {isSearching && visibleTracks.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-4xl bg-surface-container-low px-6 py-16 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-surface-container-highest text-on-surface-variant">
                <Icon name="search_off" size={28} />
              </div>
              <h2 className="mt-2 text-title-large">Tidak ada hasil</h2>
              <p className="max-w-sm text-body-medium text-on-surface-variant">
                Tidak ditemukan lagu yang cocok dengan &ldquo;{query}&rdquo;. Coba kata
                kunci lain.
              </p>
            </div>
          ) : (
            <section className="flex flex-col gap-3">
              <SectionHeader
                title={isSearching ? "Hasil pencarian" : "Musik terbaru"}
                description={
                  isSearching
                    ? `${visibleTracks.length} lagu ditemukan`
                    : `${tracks.length} lagu dari folder musik`
                }
                to="/music"
              />
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
                {visibleTracks.slice(0, 12).map((track) => (
                  <TrackCard key={track.id} track={track} queue={visibleTracks} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

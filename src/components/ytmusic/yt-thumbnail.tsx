import { useEffect, useState } from "react";
import { Icon } from "@/components/m3e/icon";
import { cn } from "@/lib/m3e/cn";

function fallbackUrlFor(videoId?: string | null): string | null {
  if (!videoId || !/^[A-Za-z0-9_-]{1,32}$/.test(videoId)) return null;
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

export function normalizeYtThumbnail(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("http://")) return `https://${trimmed.slice(7)}`;
  return trimmed;
}

export function YtThumbnail({
  src,
  videoId,
  className,
  iconName = "music_note",
  iconSize = 24,
  loading = "lazy",
}: {
  src?: string | null;
  videoId?: string | null;
  className?: string;
  iconName?: string;
  iconSize?: number;
  loading?: "lazy" | "eager";
}) {
  const primary = normalizeYtThumbnail(src);
  const fallback = fallbackUrlFor(videoId);
  const [activeSrc, setActiveSrc] = useState<string | null>(primary ?? fallback);
  const [triedFallback, setTriedFallback] = useState(!primary && Boolean(fallback));

  useEffect(() => {
    setActiveSrc(primary ?? fallback);
    setTriedFallback(!primary && Boolean(fallback));
  }, [primary, fallback]);

  if (!activeSrc) {
    return (
      <span className="grid size-full place-items-center text-on-surface-variant">
        <Icon name={iconName} size={iconSize} />
      </span>
    );
  }

  return (
    <img
      src={activeSrc}
      alt=""
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!triedFallback && fallback && activeSrc !== fallback) {
          setTriedFallback(true);
          setActiveSrc(fallback);
        } else {
          setActiveSrc(null);
        }
      }}
      className={cn("size-full object-cover", className)}
    />
  );
}

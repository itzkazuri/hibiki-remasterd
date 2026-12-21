import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@/components/m3e/icon";
import { getCachedCover, loadCoverArt } from "@/lib/cover-cache";
import { cn } from "@/lib/m3e/cn";
import { trackArt, trackIcon, type Track } from "@/lib/media";

type CoverArtProps = {
  track: Track;
  className?: string;
  style?: CSSProperties;
  iconSize?: number;
  /** Wait until the artwork is near the viewport before reading tags. */
  lazy?: boolean;
};

/** Album cover for a track, with the generated gradient/icon as fallback. */
export function CoverArt({
  track,
  className,
  style,
  iconSize = 48,
  lazy = true,
}: CoverArtProps) {
  const isLocal = track.source !== "youtube";
  const remotePrimary =
    track.source === "youtube" ? (track.thumbnail?.trim() || null) : null;
  const remoteFallback =
    track.source === "youtube" && track.videoId && /^[A-Za-z0-9_-]{1,32}$/.test(track.videoId)
      ? `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`
      : null;

  const [cover, setCover] = useState<string | null | undefined>(() =>
    isLocal ? getCachedCover(track.path) : undefined,
  );
  const [remoteCover, setRemoteCover] = useState<string | null>(
    () => remotePrimary ?? remoteFallback,
  );
  const [triedRemoteFallback, setTriedRemoteFallback] = useState(
    () => !remotePrimary && Boolean(remoteFallback),
  );
  const [shouldLoad, setShouldLoad] = useState(
    () => !isLocal || !lazy || getCachedCover(track.path) !== undefined,
  );
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setRemoteCover(remotePrimary ?? remoteFallback);
    setTriedRemoteFallback(!remotePrimary && Boolean(remoteFallback));
  }, [remotePrimary, remoteFallback]);

  useEffect(() => {
    if (!isLocal) return;
    const cached = getCachedCover(track.path);
    setCover(cached);
    if (cached !== undefined || !lazy) {
      setShouldLoad(true);
      return;
    }

    setShouldLoad(false);
    const node = containerRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setShouldLoad(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [isLocal, lazy, track.path]);

  useEffect(() => {
    if (!isLocal || !shouldLoad) return;
    const cached = getCachedCover(track.path);
    if (cached !== undefined) {
      setCover(cached);
      return;
    }
    let active = true;
    void loadCoverArt(track.path).then((result) => {
      if (active) setCover(result);
    });
    return () => {
      active = false;
    };
  }, [isLocal, shouldLoad, track.path]);

  const source = remoteCover ?? cover ?? null;

  return (
    <div
      ref={containerRef}
      style={style}
      className={cn(
        "relative flex items-center justify-center overflow-hidden bg-linear-to-br",
        trackArt(track.id),
        className,
      )}
    >
      {source ? (
        <img
          src={source}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            if (isLocal) {
              setCover(null);
            } else if (!triedRemoteFallback && remoteFallback && remoteCover !== remoteFallback) {
              setTriedRemoteFallback(true);
              setRemoteCover(remoteFallback);
            } else {
              setRemoteCover(null);
            }
          }}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <Icon name={trackIcon(track.id)} size={iconSize} fill />
      )}
    </div>
  );
}

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { IconName } from "../types";
import { Icon } from "./Icon";

interface RemoteArtworkProps {
  src: string | null | undefined;
  alt?: string;
  fallbackIcon?: IconName;
  className?: string;
}

const resolvedCovers = new Map<string, string>();

export function RemoteArtwork({
  src,
  alt = "",
  fallbackIcon = "playlist",
  className = "",
}: RemoteArtworkProps) {
  const [resolved, setResolved] = useState(() => (src ? resolvedCovers.get(src) ?? "" : ""));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    if (!src) {
      setResolved("");
      return;
    }
    const cached = resolvedCovers.get(src);
    if (cached) {
      setResolved(cached);
      return;
    }
    if (!src.startsWith("https://")) {
      setResolved(src);
      return;
    }
    void invoke<string>("cache_remote_image", { url: src })
      .then((url) => {
        resolvedCovers.set(src, url);
        if (!cancelled) setResolved(url);
      })
      .catch(() => {
        if (!cancelled) setResolved(src);
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (!resolved || failed) {
    return (
      <span className={`remote-artwork is-fallback ${className}`.trim()}>
        <Icon name={fallbackIcon} />
      </span>
    );
  }

  return (
    <span className={`remote-artwork ${className}`.trim()}>
      <img src={resolved} alt={alt} loading="lazy" onError={() => setFailed(true)} />
    </span>
  );
}

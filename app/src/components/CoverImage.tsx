import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState, type ReactNode } from "react";

export type CoverVariant = "thumb" | "card" | "detail";

interface CoverImageProps {
  src?: string | null;
  alt?: string;
  variant?: CoverVariant;
  className?: string;
  fallback?: ReactNode;
  loading?: "eager" | "lazy";
}

const resolvedCovers = new Map<string, string>();
const pendingCovers = new Map<string, Promise<string>>();
const cachedKeyPattern = /\/(?:covers|art)\/([a-f0-9]{32})(?:\/[^/?#]+)?(?:[?#].*)?$/i;

function normalizeSource(src: string | null | undefined) {
  const value = src?.trim();
  if (!value) return "";
  if (value.startsWith("data:")) return value;
  return value.startsWith("//") ? `https:${value}` : value;
}

function coverCacheKey(src: string) {
  return cachedKeyPattern.exec(src)?.[1]?.toLowerCase() ?? null;
}

async function resolveCoverSource(src: string, variant: CoverVariant) {
  if (src.startsWith("https://")) {
    return invoke<string>("cache_remote_image", { url: src, variant });
  }
  const key = coverCacheKey(src);
  if (key) {
    return invoke<string>("resolve_cached_cover", { key, variant });
  }
  return src;
}

export function useCoverImage(src: string | null | undefined, variant: CoverVariant) {
  const normalized = normalizeSource(src);
  const requestKey =
    normalized && !normalized.startsWith("data:") ? `${variant}:${normalized}` : "";
  const [resolved, setResolved] = useState(() => {
    if (normalized.startsWith("data:")) return normalized;
    return resolvedCovers.get(requestKey) ?? "";
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    if (!normalized) {
      setResolved("");
      return;
    }

    if (normalized.startsWith("data:")) {
      setResolved(normalized);
      return;
    }

    const cached = resolvedCovers.get(requestKey);
    if (cached) {
      setResolved(cached);
      return;
    }

    setResolved("");
    let pending = pendingCovers.get(requestKey);
    if (!pending) {
      pending = resolveCoverSource(normalized, variant)
        .then((url) => {
          if (url) resolvedCovers.set(requestKey, url);
          return url || normalized;
        })
        .catch(() => normalized)
        .finally(() => {
          pendingCovers.delete(requestKey);
        });
      pendingCovers.set(requestKey, pending);
    }

    void pending.then((url) => {
      if (!cancelled) setResolved(url);
    });
    return () => {
      cancelled = true;
    };
  }, [normalized, requestKey, variant]);

  const handleError = useCallback(() => setFailed(true), []);
  return {
    src: failed ? "" : resolved,
    failed,
    handleError,
  };
}

export function CoverImage({
  src,
  alt = "",
  variant = "card",
  className = "",
  fallback = null,
  loading = "lazy",
}: CoverImageProps) {
  const cover = useCoverImage(src, variant);
  if (!cover.src) return <>{fallback}</>;
  return (
    <img
      src={cover.src}
      alt={alt}
      className={className || undefined}
      loading={loading}
      onError={cover.handleError}
    />
  );
}

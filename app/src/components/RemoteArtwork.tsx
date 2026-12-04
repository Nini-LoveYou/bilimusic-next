import type { IconName } from "../types";
import { CoverImage, type CoverVariant } from "./CoverImage";
import { Icon } from "./Icon";

interface RemoteArtworkProps {
  src: string | null | undefined;
  alt?: string;
  fallbackIcon?: IconName;
  className?: string;
  variant?: CoverVariant;
}

export function RemoteArtwork({
  src,
  alt = "",
  fallbackIcon = "playlist",
  className = "",
  variant = "card",
}: RemoteArtworkProps) {
  return (
    <span className={`remote-artwork ${className}`.trim()}>
      <CoverImage
        src={src}
        alt={alt}
        variant={variant}
        fallback={<Icon name={fallbackIcon} />}
      />
    </span>
  );
}

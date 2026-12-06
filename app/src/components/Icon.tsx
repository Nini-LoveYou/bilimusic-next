import type { IconName } from "../types";

interface IconProps {
  name: IconName;
  className?: string;
  size?: number;
}

export function Icon({ name, className = "", size }: IconProps) {
  return (
    <svg
      className={`icon ${className}`.trim()}
      aria-hidden="true"
      style={size ? { width: size, height: size } : undefined}
    >
      <use href={`#i-${name}`} />
    </svg>
  );
}

export function IconSprite() {
  return (
    <svg aria-hidden="true" width="0" height="0" style={{ position: "absolute" }}>
      <defs>
        <symbol id="i-home" viewBox="0 0 24 24">
          <path d="m4 10.3 8-6.3 8 6.3v8.9a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1Z" />
        </symbol>
        <symbol id="i-search-play" viewBox="0 0 24 24">
          <circle cx="10.5" cy="10.5" r="6.2" />
          <path d="m15.2 15.2 4.3 4.3" />
          <path d="m9 8.3 4 2.2-4 2.2Z" />
        </symbol>
        <symbol id="i-download" viewBox="0 0 24 24">
          <path d="M12 3.5v10M8 9.7l4 4 4-4M5 19h14" />
        </symbol>
        <symbol id="i-import" viewBox="0 0 24 24">
          <path d="M4 8.5h6l1.7 2H20v8H4Z" />
          <path d="M12 3.5v5M9.8 6.3 12 8.5l2.2-2.2" />
        </symbol>
        <symbol id="i-disc" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="2.2" />
          <path d="M12 3.5v2.1M12 18.4v2.1M3.5 12h2.1M18.4 12h2.1" />
        </symbol>
        <symbol id="i-playlist" viewBox="0 0 24 24">
          <path d="M4 6.5h10M4 11.5h10M4 16.5h6" />
          <path d="M18 7v8.2" />
          <circle cx="16.2" cy="17" r="2.2" />
          <path d="M18 9.2l3-1.2v6.2" />
          <circle cx="19.2" cy="16" r="2" />
        </symbol>
        <symbol id="i-playlist-plus" viewBox="0 0 24 24">
          <path d="M4 7h9M4 12h9M4 17h6" />
          <path d="M18 8v8M14 12h8" />
        </symbol>
        <symbol id="i-heart" viewBox="0 0 24 24">
          <path d="M12 20s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 3c0 5.6-7.5 10-7.5 10Z" />
        </symbol>
        <symbol id="i-bookmark" viewBox="0 0 24 24">
          <path d="M7 4.5h10a1 1 0 0 1 1 1v14l-6-3.7-6 3.7v-14a1 1 0 0 1 1-1Z" />
        </symbol>
        <symbol id="i-grip" viewBox="0 0 24 24">
          <circle cx="8" cy="7" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="16" cy="7" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="8" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="16" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="8" cy="17" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="16" cy="17" r="1.2" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-move" viewBox="0 0 24 24">
          <path d="M12 3.5v17M3.5 12h17M9.2 6.3 12 3.5l2.8 2.8M9.2 17.7 12 20.5l2.8-2.8M6.3 9.2 3.5 12l2.8 2.8M17.7 9.2 20.5 12l-2.8 2.8" />
        </symbol>
        <symbol id="i-menu" viewBox="0 0 24 24">
          <path d="M5 7h14M5 12h14M5 17h14" />
        </symbol>
        <symbol id="i-edit" viewBox="0 0 24 24">
          <path d="m4 20 4.2-1 10.6-10.6a2.1 2.1 0 0 0-3-3L5.2 16Z" />
          <path d="m14.4 6.8 2.8 2.8" />
        </symbol>
        <symbol id="i-eye" viewBox="0 0 24 24">
          <path d="M2.8 12s3.4-5.5 9.2-5.5 9.2 5.5 9.2 5.5-3.4 5.5-9.2 5.5S2.8 12 2.8 12Z" />
          <circle cx="12" cy="12" r="2.6" />
        </symbol>
        <symbol id="i-eye-off" viewBox="0 0 24 24">
          <path d="m3 3 18 18M10.6 6.7A10.8 10.8 0 0 1 12 6.5c5.8 0 9.2 5.5 9.2 5.5a16.3 16.3 0 0 1-3.1 3.4M6.2 7.4C4.1 8.9 2.8 12 2.8 12s3.4 5.5 9.2 5.5c1.2 0 2.3-.2 3.3-.7" />
          <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
        </symbol>
        <symbol id="i-clock" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7v5l3 1.8" />
        </symbol>
        <symbol id="i-settings" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
        </symbol>
        <symbol id="i-search" viewBox="0 0 24 24">
          <circle cx="10.5" cy="10.5" r="6.2" />
          <path d="m15.2 15.2 4.3 4.3" />
        </symbol>
        <symbol id="i-sun" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="3.7" />
          <path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4" />
        </symbol>
        <symbol id="i-moon" viewBox="0 0 24 24">
          <path d="M20 15.2A8.2 8.2 0 0 1 8.8 4a8.4 8.4 0 1 0 11.2 11.2Z" />
        </symbol>
        <symbol id="i-play" viewBox="0 0 24 24">
          <path d="M8 5.5v13l10-6.5Z" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-pause" viewBox="0 0 24 24">
          <rect x="7" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" />
          <rect x="13.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-arrow" viewBox="0 0 24 24">
          <path d="m9 5 7 7-7 7" />
        </symbol>
        <symbol id="i-sequential" viewBox="0 0 24 24">
          <path d="M4 6.5h7M4 12h7M4 17.5h5" />
          <path d="M13 8v8l7-4Z" />
        </symbol>
        <symbol id="i-shuffle" viewBox="0 0 24 24">
          <path d="M4 7h3.2c4.8 0 4.8 10 9.6 10H20M16.5 3.5 20 7l-3.5 3.5M4 17h3.2c1.3 0 2.3-.7 3.2-1.7M14 8.7c.6-.9 1.5-1.7 2.8-1.7H20M16.5 13.5 20 17l-3.5 3.5" />
        </symbol>
        <symbol id="i-prev" viewBox="0 0 24 24">
          <path d="M6.5 5v14M18 6l-8 6 8 6Z" />
        </symbol>
        <symbol id="i-next" viewBox="0 0 24 24">
          <path d="M17.5 5v14M6 6l8 6-8 6Z" />
        </symbol>
        <symbol id="i-repeat" viewBox="0 0 24 24">
          <path d="M6 8h10.5a3 3 0 0 1 3 3v2M18 16H7.5a3 3 0 0 1-3-3v-2" />
          <path d="m15.5 5 3 3-3 3M8.5 13l-3 3 3 3" />
        </symbol>
        <symbol id="i-repeat-one" viewBox="0 0 24 24">
          <path d="M6 8h10.5a3 3 0 0 1 3 3v2M18 16H7.5a3 3 0 0 1-3-3v-2" />
          <path d="m15.5 5 3 3-3 3M8.5 13l-3 3 3 3" />
          <path d="M11.3 10.3h1.2v3.4M11 13.7h1.8" />
        </symbol>
        <symbol id="i-volume" viewBox="0 0 24 24">
          <path d="M4 10h4l5-4v12l-5-4H4Z" />
          <path d="M16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />
        </symbol>
        <symbol id="i-queue" viewBox="0 0 24 24">
          <path d="M4 6h12M4 10h12M4 14h8" />
          <path d="M17 13v7M14 17h6" />
        </symbol>
        <symbol id="i-lyrics" viewBox="0 0 24 24">
          <path d="M5 6h14M5 10h10M5 14h7M5 18h12" />
        </symbol>
        <symbol id="i-more" viewBox="0 0 24 24">
          <circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-trash" viewBox="0 0 24 24">
          <path d="M4.5 7h15M9 7V4.5h6V7M7 7l.8 12.5h8.4L17 7M10 10.5v5.5M14 10.5v5.5" />
        </symbol>
        <symbol id="i-folder" viewBox="0 0 24 24">
          <path d="M3.5 7.5h6l1.8 2h9.2V19h-17Z" />
        </symbol>
        <symbol id="i-link" viewBox="0 0 24 24">
          <path d="m9.5 14.5 5-5M7.5 16.5l-1 1a3.5 3.5 0 0 1-5-5l3-3a3.5 3.5 0 0 1 5 0M16.5 7.5l1-1a3.5 3.5 0 0 1 5 5l-3 3a3.5 3.5 0 0 1-5 0" />
        </symbol>
        <symbol id="i-minimize" viewBox="0 0 24 24">
          <path d="M6 12h12" />
        </symbol>
        <symbol id="i-maximize" viewBox="0 0 24 24">
          <rect x="6" y="6" width="12" height="12" rx="1.5" />
        </symbol>
        <symbol id="i-close" viewBox="0 0 24 24">
          <path d="m7 7 10 10M17 7 7 17" />
        </symbol>
      </defs>
    </svg>
  );
}

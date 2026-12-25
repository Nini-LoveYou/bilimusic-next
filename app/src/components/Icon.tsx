import type { CSSProperties } from "react";
import type { IconName } from "../types";
import { TEMPLATE_ICON_MASKS } from "../templateIconMasks";

interface IconProps {
  name: IconName;
  className?: string;
  size?: number;
}

export function Icon({ name, className = "", size }: IconProps) {
  const maskSource = Object.entries(TEMPLATE_ICON_MASKS).find(([token]) =>
    className.split(/\s+/).includes(token),
  )?.[1];
  const style: CSSProperties = {};
  if (size) {
    style.width = size;
    style.height = size;
  }
  if (maskSource) {
    style.maskImage = `url(${maskSource})`;
    style.WebkitMaskImage = `url(${maskSource})`;
  }
  return (
    <svg
      className={`icon ${className}`.trim()}
      aria-hidden="true"
      style={style}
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
          <path d="M12 4v10.2" />
          <path d="m8.2 10.7 3.8 3.8 3.8-3.8" />
          <path d="M4.5 19.5h15" />
        </symbol>
        <symbol id="i-import" viewBox="0 0 24 24">
          <path d="M4 8.5h6l1.7 2H20v8H4Z" />
          <path d="M12 3.5v5M9.8 6.3 12 8.5l2.2-2.2" />
        </symbol>
        <symbol id="i-music" viewBox="0 0 24 24">
          <path d="M9 18V5l12-2v13" fill="none" />
          <circle cx="6" cy="18" r="3" fill="none" />
          <circle cx="18" cy="16" r="3" fill="none" />
        </symbol>
        <symbol id="i-disc" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="2.2" />
          <path d="M12 3.5v2.1M12 18.4v2.1M3.5 12h2.1M18.4 12h2.1" />
        </symbol>
        <symbol id="i-playlist" viewBox="0 0 24 24">
          <path d="M4 6.5h8.5M4 11.5h8.5M4 16.5h5" />
          <path d="M19 7v8.5" />
          <path d="M19 7c1.7.3 2.6 1.4 2.4 3.1" />
          <circle cx="16.8" cy="15.5" r="2.2" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-playlist-plus" viewBox="0 0 24 24">
          <path d="M4 6h11.5M4 10.6h11.5M4 15.2h7.6" />
          <path d="M17.6 14.9v5.5M14.8 17.7h5.6" />
        </symbol>
        <symbol id="i-heart" viewBox="0 0 24 24">
          <path d="M12 20.1C10.3 18.7 4.4 14.5 4.4 9.9c0-2.8 1.9-4.7 4.2-4.7 1.5 0 2.7.7 3.4 1.9.7-1.2 1.9-1.9 3.4-1.9 2.3 0 4.2 1.9 4.2 4.7 0 4.6-5.9 8.8-7.6 10.2Z" />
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
        {/* From Uiverse.io by catraco - https://uiverse.io/catraco/wet-rabbit-81
            MIT License, Copyright (c) catraco, catraco (Catraco), catraco (Catraco) */}
        {/* viewBox 的 x 中心对准三角形面积重心 143.23，而不是路径外接框中心 192：
            指向右侧的三角形按外接框居中会显得偏左，旋转也会绕偏。 */}
        <symbol id="i-play" viewBox="-97.54 0 481.54 512">
          <path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80V432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-pause" viewBox="0 0 320 512">
          <path d="M48 64C21.5 64 0 85.5 0 112V400c0 26.5 21.5 48 48 48H80c26.5 0 48-21.5 48-48V112c0-26.5-21.5-48-48-48H48zm192 0c-26.5 0-48 21.5-48 48V400c0 26.5 21.5 48 48 48h32c26.5 0 48-21.5 48-48V112c0-26.5-21.5-48-48-48H240z" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-video" viewBox="0 0 24 24">
          <rect x="3.2" y="5.2" width="17.6" height="13.6" rx="2.4" />
          <path d="M10.2 9.1 14.6 12l-4.4 2.9Z" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
        </symbol>
        <symbol id="i-image" viewBox="0 0 24 24">
          <rect x="3.2" y="5.2" width="17.6" height="13.6" rx="2.4" />
          <circle cx="9" cy="10" r="1.5" />
          <path d="m5.4 16.4 4.2-4 3 2.8 3.4-3.6 2.6 2.8" />
        </symbol>
        <symbol id="i-more" viewBox="0 0 24 24">
          <circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="18" cy="12" r="1.6" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-arrow" viewBox="0 0 24 24">
          <path d="m9 5 7 7-7 7" />
        </symbol>
        <symbol id="i-sequential" viewBox="0 0 24 24">
          <path d="M4 6.5h7.5M4 12h7.5M4 17.5h5" />
          <path d="M14.2 8.3v7.4l6.4-3.7Z" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
        </symbol>
        <symbol id="i-shuffle" viewBox="0 0 24 24">
          <path d="M3.5 16.5H7c2 0 3-9 5.5-9H19" stroke-width="1.5" />
          <path d="M3.5 7.5H7c.9 0 1 .9 1 2" stroke-width="1.5" />
          <path d="M11 14c.3 1.1.8 2.5 1.5 2.5H19" stroke-width="1.5" />
          <path d="m15.8 4.3 3.2 3.2-3.2 3.2" stroke-width="1.5" />
          <path d="m15.8 13.3 3.2 3.2-3.2 3.2" stroke-width="1.5" />
        </symbol>
        {/* 上一首 / 下一首复用 i-play 的模板圆角三角路径（已从模板 viewBox 换到中心坐标），
            左右镜像后两份按三角宽度的 65% 错位重叠，连成不带竖线的双三角。 */}
        <symbol id="i-prev" viewBox="-4 -4 520 520">
          <path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80V432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z" transform="translate(512 49.1458) scale(-0.808081 0.808081)" fill="currentColor" stroke="none" />
          <path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80V432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z" transform="translate(310.303 49.1458) scale(-0.808081 0.808081)" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-next" viewBox="-4 -4 520 520">
          <path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80V432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z" transform="translate(0 49.1458) scale(0.808081)" fill="currentColor" stroke="none" />
          <path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80V432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z" transform="translate(201.697 49.1458) scale(0.808081)" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-repeat" viewBox="0 0 24 24">
          <path d="M3.6 11.2v-1.1a3.7 3.7 0 0 1 3.7-3.7h12.8" />
          <path d="m16.9 3.2 3.2 3.2-3.2 3.2" />
          <path d="M20.4 12.8v1.1a3.7 3.7 0 0 1-3.7 3.7H3.9" />
          <path d="m7.1 14.4-3.2 3.2 3.2 3.2" />
        </symbol>
        <symbol id="i-repeat-one" viewBox="0 0 24 24">
          <path d="M3.6 11.2v-1.1a3.7 3.7 0 0 1 3.7-3.7h12.8" />
          <path d="m16.9 3.2 3.2 3.2-3.2 3.2" />
          <path d="M20.4 12.8v1.1a3.7 3.7 0 0 1-3.7 3.7H3.9" />
          <path d="m7.1 14.4-3.2 3.2 3.2 3.2" />
          <path d="M11.3 10.2l1.3-1v5.2M10.8 14.4h3" />
        </symbol>
        <symbol id="i-queue" viewBox="0 0 24 24">
          <path d="M9 6.5h11M9 12h11M9 17.5h11" />
          <circle cx="5" cy="6.5" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="5" cy="12" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="5" cy="17.5" r="1.1" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-lyrics" viewBox="0 0 24 24">
          <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-3.5 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
          <path d="M7.2 9.3h9.6M7.2 13h6" />
        </symbol>
        <symbol id="i-more" viewBox="0 0 24 24">
          <circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none" />
        </symbol>
        <symbol id="i-more-vertical" viewBox="0 0 24 24">
          <circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none" />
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
        <symbol id="i-dl-close" viewBox="0 0 24 24">
          <path d="m4 4 16 16M20 4 4 20" />
        </symbol>
        <symbol id="i-chevron-down" viewBox="0 0 24 24">
          <path d="m6.5 9.5 5.5 5 5.5-5" />
        </symbol>
        <symbol id="i-lock" viewBox="0 0 24 24">
          <rect x="4" y="10" width="16" height="11.4" rx="3.2" />
          <path d="M7.4 10V7.4a4.6 4.6 0 0 1 9.2 0V10" />
        </symbol>
        <symbol id="i-font-minus" viewBox="0 0 24 24">
          <path d="M3.2 20 8.7 4h2.2L16.4 20M5.4 14.6h8.8" />
          <path d="M17.4 14.6h5" />
        </symbol>
        <symbol id="i-font-plus" viewBox="0 0 24 24">
          <path d="M2.6 20 8.1 4h2.2L15.8 20M4.8 14.6h8.8" />
          <path d="M19.7 9.4v7.8M15.8 13.3h7.8" />
        </symbol>
        {/* 桌面歌词：显示器外框里写一个「词」字，和歌词气泡图标区分开。 */}
        <symbol id="i-desktop-lyrics" viewBox="0 0 24 24">
          <rect x="2.2" y="3.6" width="19.6" height="13.6" rx="2.4" />
          <path d="M12 17.2v3.2M8.8 20.4h6.4" />
          <text
            x="12"
            y="10.4"
            textAnchor="middle"
            dominantBaseline="central"
            fontSize="10.6"
            fontWeight="700"
            fontFamily="'Microsoft YaHei UI', 'PingFang SC', 'Segoe UI', sans-serif"
            fill="currentColor"
            stroke="none"
          >
            词
          </text>
        </symbol>
        <symbol id="i-palette" viewBox="0 0 24 24">
          <path d="M12 2.8a9.2 9.2 0 1 0 0 18.4c1.3 0 2.1-.8 2.1-1.9 0-.5-.2-.9-.5-1.3-.3-.3-.5-.7-.5-1.2 0-1 .9-1.8 1.9-1.8h2.2a4.2 4.2 0 0 0 4.2-4.2c0-4.4-4.2-8-9.4-8Z" />
          <circle cx="7.1" cy="11.6" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="9.9" cy="7.8" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="14.5" cy="7.4" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="17.6" cy="10.7" r="1.1" fill="currentColor" stroke="none" />
        </symbol>
      </defs>
    </svg>
  );
}

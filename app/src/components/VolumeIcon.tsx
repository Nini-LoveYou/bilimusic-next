// From Uiverse.io by catraco - https://uiverse.io/catraco/dry-robin-61
// MIT License, Copyright (c) catraco, catraco (Catraco), catraco (Catraco)
// 高音量档在模板单波外补一道 Font Awesome Free 6.7.2 的中间波（Icons: CC BY 4.0），
// 去掉原图标最外一道，保持静音 / 单波 / 双波连续三态
// https://fontawesome.com/license/free

import { useState } from "react";

interface VolumeIconProps {
  muted: boolean;
  /** 0–1；缺省按满音量处理（灵动岛快照没有音量数值，有声时沿用原来的双波图标） */
  volume?: number;
  /** 点击音量按钮时由父组件递增；只有它变化才重播动画，手动拖滑块只换图标不带摇晃 */
  pulse?: number;
}

/**
 * 模板用 label + checkbox 的 :checked 在 mute（喇叭加叉）与 voice（单波）之间切换；
 * voice 对应低音量档，高音量档用单波加中间波补齐成双波，恢复项目原有三态。
 * pulse 只来自按钮的 click（灵动岛在 muted 快照变化时发脉冲）；新脉冲会重挂 svg 并挂
 * is-popping 重播模板的旋转缩放动画，播放结束即取下；首次挂载、拖滑块换档、重开页面不误播。
 * 三枚图标的路径坐标不动，viewBox 统一成 640×512 并左右对称留透明边（mute -32、
 * low -96、high -48），连同 1.25em 的图标盒保证路径居中、不贴 SVG 视口右缘。
 */
export function VolumeIcon({ muted, volume = 1, pulse = 0 }: VolumeIconProps) {
  const level = muted || volume <= 0 ? "muted" : volume <= 0.5 ? "low" : "high";
  const [finishedPulse, setFinishedPulse] = useState(pulse);
  const popping = pulse !== finishedPulse;

  return (
    <span
      className={`volume-icon is-${level}${popping ? " is-popping" : ""}`}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.animationName === "volume-icon-fill") setFinishedPulse(pulse);
      }}
    >
      <svg
        key={`mute-${pulse}`}
        className="volume-icon-mute"
        viewBox="-32 0 640 512"
        height="1em"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M301.1 34.8C312.6 40 320 51.4 320 64V448c0 12.6-7.4 24-18.9 29.2s-25 3.1-34.4-5.3L131.8 352H64c-35.3 0-64-28.7-64-64V224c0-35.3 28.7-64 64-64h67.8L266.7 40.1c9.4-8.4 22.9-10.4 34.4-5.3zM425 167l55 55 55-55c9.4-9.4 24.6-9.4 33.9 0s9.4 24.6 0 33.9l-55 55 55 55c9.4 9.4 9.4 24.6 0 33.9s-24.6 9.4-33.9 0l-55-55-55 55c-9.4 9.4-24.6 9.4-33.9 0s-9.4-24.6 0-33.9l55-55-55-55c-9.4-9.4-9.4-24.6 0-33.9s24.6-9.4 33.9 0z" />
      </svg>
      <svg
        key={`low-${pulse}`}
        className="volume-icon-low"
        viewBox="-96 0 640 512"
        height="1em"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M301.1 34.8C312.6 40 320 51.4 320 64V448c0 12.6-7.4 24-18.9 29.2s-25 3.1-34.4-5.3L131.8 352H64c-35.3 0-64-28.7-64-64V224c0-35.3 28.7-64 64-64h67.8L266.7 40.1c9.4-8.4 22.9-10.4 34.4-5.3zM412.6 181.5C434.1 199.1 448 225.9 448 256s-13.9 56.9-35.4 74.5c-10.3 8.4-25.4 6.8-33.8-3.5s-6.8-25.4 3.5-33.8C393.1 284.4 400 271 400 256s-6.9-28.4-17.7-37.3c-10.3-8.4-11.8-23.5-3.5-33.8s23.5-11.8 33.8-3.5z" />
      </svg>
      <svg
        key={`high-${pulse}`}
        className="volume-icon-high"
        viewBox="-48 0 640 512"
        height="1em"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M301.1 34.8C312.6 40 320 51.4 320 64V448c0 12.6-7.4 24-18.9 29.2s-25 3.1-34.4-5.3L131.8 352H64c-35.3 0-64-28.7-64-64V224c0-35.3 28.7-64 64-64h67.8L266.7 40.1c9.4-8.4 22.9-10.4 34.4-5.3zM412.6 181.5C434.1 199.1 448 225.9 448 256s-13.9 56.9-35.4 74.5c-10.3 8.4-25.4 6.8-33.8-3.5s-6.8-25.4 3.5-33.8C393.1 284.4 400 271 400 256s-6.9-28.4-17.7-37.3c-10.3-8.4-11.8-23.5-3.5-33.8s23.5-11.8 33.8-3.5zM473.1 107c43.2 35.2 70.9 88.9 70.9 149s-27.7 113.8-70.9 149c-10.3 8.4-25.4 6.8-33.8-3.5s-6.8-25.4 3.5-33.8C475.3 341.3 496 301.1 496 256s-20.7-85.3-53.2-111.8c-10.3-8.4-11.8-23.5-3.5-33.8s23.5-11.8 33.8-3.5z" />
      </svg>
    </span>
  );
}

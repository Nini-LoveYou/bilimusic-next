// From Uiverse.io by CacaceRoberto - https://uiverse.io/CacaceRoberto/horrible-swan-62
// MIT License, Copyright (c) CacaceRoberto (Roberto)
// 模板用 label + checkbox 的 :checked 在夜空与白天之间切换；这里沿用项目已有的
// button[role=switch]，aria-checked 仍表示暗色主题是否开启：
// 未勾选（亮色主题）显示白天：深色太阳 + 白云 + 柔和云影；
// 勾选（暗色主题）显示夜空：白色月亮 + 陨石坑 + 星星。配色全部收敛为黑白灰。

import type { Theme } from "../types";

interface ThemeSwitchProps {
  theme: Theme;
  onToggle: () => void;
}

const STAR_PATH =
  "M 0 10 C 10 10,10 10 ,0 10 C 10 10 , 10 10 , 10 20 C 10 10 , 10 10 , 20 10 C 10 10 , 10 10 , 10 0 C 10 10,10 10 ,0 10 Z";

export function ThemeSwitch({ theme, onToggle }: ThemeSwitchProps) {
  const isDark = theme === "dark";

  return (
    <button
      className="theme-switch"
      id="theme-switch"
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? "切换到白色主题" : "切换到黑色主题"}
      onClick={onToggle}
    >
      <span className="theme-switch-slider" aria-hidden="true">
        <span className="theme-switch-craters">
          <span className="theme-switch-crater" />
          <span className="theme-switch-crater" />
          <span className="theme-switch-crater" />
        </span>
        <span className="theme-switch-cloud-shadows">
          <span className="theme-switch-cloud-shadow" />
          <span className="theme-switch-cloud-shadow" />
          <span className="theme-switch-cloud-shadow" />
        </span>
        <span className="theme-switch-clouds">
          <span className="theme-switch-cloud" />
          <span className="theme-switch-cloud" />
          <span className="theme-switch-cloud" />
          <span className="theme-switch-cloud" />
          <span className="theme-switch-cloud" />
          <span className="theme-switch-cloud" />
          <span className="theme-switch-cloud" />
        </span>
        <span className="theme-switch-stars">
          {Array.from({ length: 5 }, (_, index) => (
            <svg key={index} className="theme-switch-star" viewBox="0 0 20 20">
              <path d={STAR_PATH} />
            </svg>
          ))}
        </span>
      </span>
    </button>
  );
}

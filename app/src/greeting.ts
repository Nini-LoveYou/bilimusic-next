import { useEffect, useState } from "react";

const REFRESH_INTERVAL_MS = 60_000;

/** 按本地小时返回问候语，边界取左闭右开区间。 */
export function greetingForHour(hour: number): string {
  if (hour >= 5 && hour < 9) return "早上好";
  if (hour >= 9 && hour < 12) return "上午好";
  if (hour >= 12 && hour < 14) return "中午好";
  if (hour >= 14 && hour < 18) return "下午好";
  if (hour >= 18 && hour < 23) return "晚上好";
  return "夜深了";
}

/**
 * 返回当前时段的问候语。
 * 应用常驻时每分钟复核一次小时数，跨整点无需重新挂载即可切换。
 */
export function useGreeting(): string {
  const [hour, setHour] = useState(() => new Date().getHours());

  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextHour = new Date().getHours();
      setHour((current) => (current === nextHour ? current : nextHour));
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  return greetingForHour(hour);
}

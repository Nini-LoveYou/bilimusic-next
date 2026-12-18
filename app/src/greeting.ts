import { useEffect, useState } from "react";

const REFRESH_INTERVAL_MS = 60_000;

interface GreetingPeriod {
  greeting: string;
  subtitles: readonly string[];
}

const GREETING_PERIODS: readonly GreetingPeriod[] = [
  {
    greeting: "早上好",
    subtitles: [
      "刚醒来，用一首轻快的歌开启今天。",
      "清晨很适合配点温柔的旋律，慢慢清醒。",
      "戴上耳机，找回今天的第一份节奏。",
    ],
  },
  {
    greeting: "上午好",
    subtitles: [
      "挑首节奏稳一点的歌，专心做手头的事。",
      "来点顺耳的背景音，让上午过得更顺畅。",
      "熟悉的收藏都在，随时点开当作伴奏。",
    ],
  },
  {
    greeting: "中午好",
    subtitles: [
      "忙里偷闲，听几首轻松的歌歇一会儿。",
      "午休时间，换一首舒缓点的旋律放松下。",
      "趁着中午的间隙，去 B 站随便逛逛新声音。",
    ],
  },
  {
    greeting: "下午好",
    subtitles: [
      "下午容易犯困，来首提神的歌续上状态。",
      "从上次停下的地方继续，陪你度过这一段午后。",
      "找几首喜欢的旋律循环，把节奏拉回来。",
    ],
  },
  {
    greeting: "晚上好",
    subtitles: [
      "忙完一天的事，换回自己真正想听的歌。",
      "天黑之后，把音量调到刚好舒服的位置。",
      "翻翻收藏夹，或者去 B 站淘点今晚的宝藏。",
    ],
  },
  {
    greeting: "夜深了",
    subtitles: [
      "世界安静下来了，剩下的交给音乐。",
      "挑首安静点的歌，陪自己待一会儿。",
      "夜色正好，接着上次的旋律慢慢听。",
    ],
  },
];

function periodForHour(hour: number): GreetingPeriod {
  if (hour >= 5 && hour < 9) return GREETING_PERIODS[0];
  if (hour >= 9 && hour < 12) return GREETING_PERIODS[1];
  if (hour >= 12 && hour < 14) return GREETING_PERIODS[2];
  if (hour >= 14 && hour < 18) return GREETING_PERIODS[3];
  if (hour >= 18 && hour < 23) return GREETING_PERIODS[4];
  return GREETING_PERIODS[5];
}

/** 按本地小时返回问候语，边界取左闭右开区间。 */
export function greetingForHour(hour: number): string {
  return periodForHour(hour).greeting;
}

/** 按时段随机取一句副标题；传入上一句时不会再抽到它。 */
export function subtitleForHour(
  hour: number,
  previous?: string,
  random: () => number = Math.random,
): string {
  const subtitles = periodForHour(hour).subtitles;
  const candidates = subtitles.filter((subtitle) => subtitle !== previous);
  const pool = candidates.length > 0 ? candidates : subtitles;
  return pool[Math.floor(random() * pool.length)];
}

/**
 * 返回当前时段的问候语和随机副标题。
 * 应用常驻时每分钟复核一次小时数，跨整点无需重新挂载即可切换；
 * refreshKey 变化时换一句，同一时段内避开当前这句。
 */
export function useGreeting(refreshKey = 0): { greeting: string; subtitle: string } {
  const [hour, setHour] = useState(() => new Date().getHours());
  const [selection, setSelection] = useState(() => ({
    hour,
    refreshKey,
    subtitle: subtitleForHour(hour),
  }));

  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextHour = new Date().getHours();
      setHour((current) => (current === nextHour ? current : nextHour));
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  let current = selection;
  if (selection.hour !== hour || selection.refreshKey !== refreshKey) {
    current = {
      hour,
      refreshKey,
      subtitle: subtitleForHour(hour, selection.subtitle),
    };
    setSelection(current);
  }

  return {
    greeting: greetingForHour(hour),
    subtitle: current.subtitle,
  };
}

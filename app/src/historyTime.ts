function startOfDay(value: Date) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayDifference(timestamp: number, now: number) {
  return Math.round(
    (startOfDay(new Date(now)) - startOfDay(new Date(timestamp))) /
      (24 * 60 * 60 * 1000),
  );
}

function clock(value: number) {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(
    2,
    "0",
  )}`;
}

export function formatRecentPlayedAt(timestamp: number, now = Date.now()) {
  const date = new Date(timestamp);
  const difference = dayDifference(timestamp, now);
  if (difference === 0) return `今天 ${clock(timestamp)}`;
  if (difference === 1) return `昨天 ${clock(timestamp)}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function formatHistoryClock(timestamp: number) {
  return clock(timestamp);
}

export function historyDayKey(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function formatHistoryDay(timestamp: number, now = Date.now()) {
  const date = new Date(timestamp);
  const difference = dayDifference(timestamp, now);
  if (difference === 0) return "今天";
  if (difference === 1) return "昨天";
  const currentYear = new Date(now).getFullYear();
  const yearPrefix = date.getFullYear() === currentYear ? "" : `${date.getFullYear()} 年 `;
  return `${yearPrefix}${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

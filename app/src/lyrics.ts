// v1.0 ｜ 2026-12-06 ｜ LRC 歌词解析与当前行定位

export interface LyricLine {
  /** 秒；纯文本歌词为 -1。 */
  time: number;
  text: string;
}

export interface ParsedLyrics {
  synced: boolean;
  lines: LyricLine[];
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG =
  /^\[(ti|ar|al|by|re|ve|length|au|offset|kana|language):.*\]$/i;

function parseOffset(raw: string) {
  const match = /^\[offset:([+-]?\d+)\]/im.exec(raw);
  if (!match) return 0;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value / 1000 : 0;
}

function fractionSeconds(fraction: string | undefined) {
  if (!fraction) return 0;
  if (fraction.length === 1) return Number(fraction) / 10;
  if (fraction.length === 2) return Number(fraction) / 100;
  return Number(fraction) / 1000;
}

export function parseLrc(raw: string): ParsedLyrics {
  const offset = parseOffset(raw);
  const timed: LyricLine[] = [];
  const plain: string[] = [];

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || META_TAG.test(line)) continue;

    const matches = Array.from(line.matchAll(TIME_TAG));
    if (matches.length === 0) {
      plain.push(line);
      continue;
    }
    const text = line.replace(TIME_TAG, "").trim();
    for (const match of matches) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const time = minutes * 60 + seconds + fractionSeconds(match[3]) - offset;
      timed.push({ time: Math.max(0, time), text });
    }
  }

  if (timed.length === 0) {
    return {
      synced: false,
      lines: plain.map((text) => ({ time: -1, text })),
    };
  }
  timed.sort((left, right) => left.time - right.time);
  return { synced: true, lines: timed };
}

export function findActiveLyric(lines: LyricLine[], time: number): number {
  let low = 0;
  let high = lines.length - 1;
  let active = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].time <= time) {
      active = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return active;
}

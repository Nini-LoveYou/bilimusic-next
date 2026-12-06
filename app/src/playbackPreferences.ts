// v1.0 ｜ 2026-12-06 ｜ 默认音质选项、读写与跨组件同步

export interface QualityChoice {
  id: number;
  label: string;
  shortLabel: string;
}

const QUALITY_STORAGE_KEY = "music-quality";
const QUALITY_CHANGE_EVENT = "bilimusic-quality-change";

export const qualityChoices: QualityChoice[] = [
  { id: 0, label: "自动 · 最高 AAC", shortLabel: "自动" },
  { id: 30251, label: "Hi-Res 无损 · FLAC（大会员）", shortLabel: "Hi-Res" },
  { id: 30280, label: "高品质 · AAC 192K", shortLabel: "192K" },
  { id: 30232, label: "标准 · AAC 132K", shortLabel: "132K" },
  { id: 30216, label: "流畅 · AAC 64K", shortLabel: "64K" },
];

export function readPreferredQualityId(): number {
  try {
    const saved = Number(localStorage.getItem(QUALITY_STORAGE_KEY));
    return qualityChoices.some((choice) => choice.id === saved) ? saved : 0;
  } catch {
    return 0;
  }
}

export function writePreferredQualityId(qualityId: number): boolean {
  if (!qualityChoices.some((choice) => choice.id === qualityId)) return false;
  try {
    localStorage.setItem(QUALITY_STORAGE_KEY, String(qualityId));
  } catch {
    return false;
  }
  window.dispatchEvent(
    new CustomEvent<number>(QUALITY_CHANGE_EVENT, { detail: qualityId }),
  );
  return true;
}

export function subscribeQualityChange(listener: (qualityId: number) => void) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (
      typeof detail === "number" &&
      qualityChoices.some((choice) => choice.id === detail)
    ) {
      listener(detail);
    }
  };
  window.addEventListener(QUALITY_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(QUALITY_CHANGE_EVENT, handleChange);
}

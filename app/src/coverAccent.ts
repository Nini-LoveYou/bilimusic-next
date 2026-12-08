import { useEffect, useState } from "react";

// 封面未就绪或取色失败时使用中性灰，避免默认露出品牌青绿色。
const FALLBACK_ACCENT = "#a3a3a3";
const SAMPLE_SIZE = 32;
const HUE_BUCKET_COUNT = 24;

const accentCache = new Map<string, string>();
const pendingAccents = new Map<string, Promise<string>>();

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface HslColor {
  h: number;
  s: number;
  l: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const lightness = (max + min) / 2;

  if (delta === 0) {
    return { h: 0, s: 0, l: lightness };
  }

  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (max === red) {
    hue = ((green - blue) / delta) % 6;
  } else if (max === green) {
    hue = (blue - red) / delta + 2;
  } else {
    hue = (red - green) / delta + 4;
  }

  return {
    h: (hue * 60 + 360) % 360,
    s: saturation,
    l: lightness,
  };
}

function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const section = h / 60;
  const secondary = chroma * (1 - Math.abs((section % 2) - 1));

  let red = 0;
  let green = 0;
  let blue = 0;
  if (section < 1) {
    red = chroma;
    green = secondary;
  } else if (section < 2) {
    red = secondary;
    green = chroma;
  } else if (section < 3) {
    green = chroma;
    blue = secondary;
  } else if (section < 4) {
    green = secondary;
    blue = chroma;
  } else if (section < 5) {
    red = secondary;
    blue = chroma;
  } else {
    red = chroma;
    blue = secondary;
  }

  const match = l - chroma / 2;
  return {
    r: Math.round((red + match) * 255),
    g: Math.round((green + match) * 255),
    b: Math.round((blue + match) * 255),
  };
}

function toHex({ r, g, b }: RgbColor) {
  return `#${[r, g, b]
    .map((channel) => clamp(channel, 0, 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

function extractDominantAccent(pixels: Uint8ClampedArray) {
  const buckets = Array.from({ length: HUE_BUCKET_COUNT }, () => ({
    weight: 0,
    red: 0,
    green: 0,
    blue: 0,
  }));

  for (let offset = 0; offset < pixels.length; offset += 4) {
    const alpha = pixels[offset + 3];
    if (alpha < 160) continue;

    const color = {
      r: pixels[offset],
      g: pixels[offset + 1],
      b: pixels[offset + 2],
    };
    const hsl = rgbToHsl(color);
    if (hsl.s < 0.16 || hsl.l < 0.08 || hsl.l > 0.92) continue;

    const bucketIndex =
      Math.floor((hsl.h / 360) * HUE_BUCKET_COUNT) % HUE_BUCKET_COUNT;
    const weight =
      (0.35 + hsl.s * hsl.s * 1.45) *
      (0.72 + Math.min(hsl.l, 0.72) * 0.42);
    const bucket = buckets[bucketIndex];
    bucket.weight += weight;
    bucket.red += color.r * weight;
    bucket.green += color.g * weight;
    bucket.blue += color.b * weight;
  }

  let dominantIndex = 0;
  for (let index = 1; index < buckets.length; index += 1) {
    if (buckets[index].weight > buckets[dominantIndex].weight) {
      dominantIndex = index;
    }
  }
  if (buckets[dominantIndex].weight < 3) return FALLBACK_ACCENT;

  const nearby = [
    { index: (dominantIndex + HUE_BUCKET_COUNT - 1) % HUE_BUCKET_COUNT, scale: 0.35 },
    { index: dominantIndex, scale: 1 },
    { index: (dominantIndex + 1) % HUE_BUCKET_COUNT, scale: 0.35 },
  ];
  let totalWeight = 0;
  let red = 0;
  let green = 0;
  let blue = 0;
  for (const entry of nearby) {
    const bucket = buckets[entry.index];
    if (bucket.weight === 0) continue;
    const weight = bucket.weight * entry.scale;
    totalWeight += weight;
    red += bucket.red * entry.scale;
    green += bucket.green * entry.scale;
    blue += bucket.blue * entry.scale;
  }
  if (totalWeight === 0) return FALLBACK_ACCENT;

  const average = rgbToHsl({
    r: red / totalWeight,
    g: green / totalWeight,
    b: blue / totalWeight,
  });
  const accent = hslToRgb({
    h: average.h,
    s: clamp(average.s * 1.12, 0.56, 0.86),
    l: clamp(average.l, 0.52, 0.63),
  });
  return toHex(accent);
}

function readImageAccent(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return FALLBACK_ACCENT;

  context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  return extractDominantAccent(pixels);
}

function analyzeCoverAccent(src: string) {
  return new Promise<string>((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => {
      try {
        resolve(readImageAccent(image));
      } catch {
        resolve(FALLBACK_ACCENT);
      }
    };
    image.onerror = () => resolve(FALLBACK_ACCENT);
    image.src = src;
  });
}

function requestCoverAccent(src: string) {
  const cached = accentCache.get(src);
  if (cached) return Promise.resolve(cached);

  let pending = pendingAccents.get(src);
  if (!pending) {
    pending = analyzeCoverAccent(src)
      .then((accent) => {
        accentCache.set(src, accent);
        return accent;
      })
      .finally(() => {
        pendingAccents.delete(src);
      });
    pendingAccents.set(src, pending);
  }
  return pending;
}

export function useCoverAccent(src: string | null | undefined) {
  const normalized = src?.trim() ?? "";
  const [accent, setAccent] = useState(
    () => accentCache.get(normalized) ?? FALLBACK_ACCENT,
  );

  useEffect(() => {
    let active = true;
    if (!normalized) {
      setAccent(FALLBACK_ACCENT);
      return;
    }

    const cached = accentCache.get(normalized);
    if (cached) {
      setAccent(cached);
      return;
    }

    setAccent(FALLBACK_ACCENT);
    void requestCoverAccent(normalized).then((nextAccent) => {
      if (active) setAccent(nextAccent);
    });
    return () => {
      active = false;
    };
  }, [normalized]);

  return accent;
}

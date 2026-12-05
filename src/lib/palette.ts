export interface PaletteColor {
  hex: string;
  r: number;
  g: number;
  b: number;
  /** Share of sampled pixels, 0..1. */
  weight: number;
  role: "dominant" | "supporting" | "accent";
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Relative luminance contrast against white/black for readability notes. */
export function contrastRatio(hexA: string, hexB = "#ffffff"): number {
  const parse = (hex: string) => {
    const value = hex.replace("#", "");
    return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
  };
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const l1 = 0.2126 * lin(r1) + 0.7152 * lin(g1) + 0.0722 * lin(b1);
  const l2 = 0.2126 * lin(r2) + 0.7152 * lin(g2) + 0.0722 * lin(b2);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Quantise pixels into 4-bit-per-channel buckets and return the heaviest
 * buckets, then pick a readable accent (highest contrast against the dominant
 * colour) from the remaining buckets. Pure function so it is unit-testable.
 */
export function extractPalette(pixels: Buffer, channels: number, maxColors = 6): PaletteColor[] {
  if (channels < 3) throw new Error("Palette extraction needs RGB pixels");
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  let total = 0;
  for (let i = 0; i + channels - 1 < pixels.length; i += channels) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    // Ignore fully transparent pixels when an alpha channel is present.
    if (channels === 4 && pixels[i + 3] < 32) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bucket.count += 1;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
    total += 1;
  }
  if (total === 0) return [];
  const sorted = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, maxColors)
    .map((bucket) => ({
      r: Math.round(bucket.r / bucket.count),
      g: Math.round(bucket.g / bucket.count),
      b: Math.round(bucket.b / bucket.count),
      weight: bucket.count / total,
    }));
  const dominant = sorted[0];
  let accentIndex = 1;
  let bestContrast = -1;
  sorted.forEach((color, index) => {
    if (index === 0) return;
    const ratio = contrastRatio(toHex(color.r, color.g, color.b), toHex(dominant.r, dominant.g, dominant.b));
    if (ratio > bestContrast) {
      bestContrast = ratio;
      accentIndex = index;
    }
  });
  return sorted.map((color, index) => ({
    hex: toHex(color.r, color.g, color.b),
    r: color.r,
    g: color.g,
    b: color.b,
    weight: Number(color.weight.toFixed(4)),
    role: index === 0 ? "dominant" : index === accentIndex ? "accent" : "supporting",
  }));
}

export function readableTextOn(hex: string): "#000000" | "#ffffff" {
  const dark = contrastRatio(hex, "#000000");
  const light = contrastRatio(hex, "#ffffff");
  return light >= dark ? "#ffffff" : "#000000";
}

export function paletteLuminance(color: PaletteColor): number {
  return Number(luminance(color.r, color.g, color.b).toFixed(3));
}

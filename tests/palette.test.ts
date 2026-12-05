import { describe, expect, it } from "vitest";
import { contrastRatio, extractPalette, paletteLuminance, readableTextOn } from "@/lib/palette";

describe("palette extraction", () => {
  it("quantises pixels and normalises weights", () => {
    const pixels = Buffer.from([
      255, 0, 0,
      255, 0, 0,
      0, 0, 255,
      0, 0, 255,
    ]);
    const palette = extractPalette(pixels, 3);
    expect(palette).toHaveLength(2);
    expect(palette[0].hex).toBe("#ff0000");
    expect(palette[0].role).toBe("dominant");
    expect(palette[0].weight).toBeCloseTo(0.5, 4);
    expect(palette[1].role).toBe("accent");
    expect(palette.reduce((sum, color) => sum + color.weight, 0)).toBeCloseTo(1, 4);
  });

  it("ignores transparent pixels", () => {
    const pixels = Buffer.from([
      10, 20, 30, 0,
      10, 20, 30, 255,
      10, 20, 30, 255,
    ]);
    const palette = extractPalette(pixels, 4);
    expect(palette).toHaveLength(1);
    expect(palette[0].weight).toBe(1);
  });

  it("returns no colours for an empty buffer", () => {
    expect(extractPalette(Buffer.alloc(0), 3)).toEqual([]);
  });

  it("requires RGB channels", () => {
    expect(() => extractPalette(Buffer.from([1, 2, 3]), 1)).toThrow(/RGB/);
  });

  it("honours the colour cap", () => {
    const pixels = Buffer.from([
      255, 0, 0,
      0, 255, 0,
      0, 0, 255,
    ]);
    expect(extractPalette(pixels, 3, 1)).toHaveLength(1);
  });
});

describe("contrast helpers", () => {
  it("computes WCAG relative contrast", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
  });

  it("chooses readable text for light and dark backgrounds", () => {
    expect(readableTextOn("#ffffff")).toBe("#000000");
    expect(readableTextOn("#000000")).toBe("#ffffff");
    expect(readableTextOn("#ffff00")).toBe("#000000");
  });

  it("reports luminance on a 0..1 scale", () => {
    const [white] = extractPalette(Buffer.from([255, 255, 255]), 3);
    expect(paletteLuminance(white)).toBeCloseTo(1, 3);
  });
});

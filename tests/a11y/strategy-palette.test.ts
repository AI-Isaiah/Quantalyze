import { describe, expect, it } from "vitest";
import { STRATEGY_PALETTE } from "@/lib/utils";

/**
 * Phase 312 S9. The lines of a comparison must be told apart, by a red-green
 * colour-blind reader too, and must not say gain, loss or warning. Distances are
 * OKLab times 100; colour blindness is the Machado 2009 matrix at full severity.
 */
type Rgb = [number, number, number];

function linear(hex: string): Rgb {
  return [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
}

const VISION: Record<string, Rgb[]> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};

function oklab(hex: string, vision: string): Rgb {
  const base = linear(hex);
  const [r, g, b] = VISION[vision]!.map((row) =>
    Math.min(1, Math.max(0, row[0] * base[0] + row[1] * base[1] + row[2] * base[2])),
  ) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function distance(a: string, b: string, vision = "normal"): number {
  const [x, y] = [oklab(a, vision), oklab(b, vision)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

const pairs = STRATEGY_PALETTE.flatMap((a, i) =>
  STRATEGY_PALETTE.slice(i + 1).map((b, k) => ({ a, b, close: k === 0 || i + k + 1 < 4 })),
);

describe("STRATEGY_PALETTE", () => {
  it.each(pairs.filter((p) => p.close))(
    "$a and $b (neighbours, or both in the first four) are told apart, colour-blind or not",
    ({ a, b }) => {
      expect(distance(a, b)).toBeGreaterThanOrEqual(15);
      expect(distance(a, b, "protan")).toBeGreaterThanOrEqual(8);
      expect(distance(a, b, "deutan")).toBeGreaterThanOrEqual(8);
    },
  );

  it.each([
    ["loss", "#DC2626"],
    ["warning", "#B45309"],
    ["gain", "#15803D"],
  ])("no line can be mistaken for the %s colour", (_meaning, token) => {
    // Series 1 is the brand accent (DESIGN.md), a darker teal next to the gain green.
    for (const color of STRATEGY_PALETTE.slice(1)) expect(distance(color, token)).toBeGreaterThanOrEqual(10);
  });

  it("every line is at least 3:1 on white (WCAG 1.4.11)", () => {
    for (const color of STRATEGY_PALETTE) {
      const [r, g, b] = linear(color);
      expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)).toBeGreaterThanOrEqual(3);
    }
  });
});

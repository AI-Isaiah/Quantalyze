import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Phase 314 D-05: every page's tab carried the starter kit's own triangle. */
describe("tab icon", () => {
  it("ships the Quantalyze mark in the three forms Next serves", () => {
    const svg = readFileSync("src/app/icon.svg", "utf8");
    expect(svg).toContain('fill="#1A1A2E"');
    expect(svg, "outlines only: a font is not available inside an icon").not.toContain("<text");
    // ICONDIR: reserved 0, type 1, then the image count.
    const ico = readFileSync("src/app/favicon.ico");
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 3]);
    // Next's build refuses an .ico whose PNG frames are not RGBA (IHDR colour type 6).
    const colourTypes = [0, 1, 2].map((i) => ico[ico.readUInt32LE(6 + 16 * i + 12) + 25]);
    expect(colourTypes).toEqual([6, 6, 6]);
    const apple = readFileSync("src/app/apple-icon.png");
    expect([apple.readUInt32BE(16), apple.readUInt32BE(20)]).toEqual([180, 180]);
  });

  it("the starter kit's files are gone from public/", () => {
    for (const f of ["next", "vercel", "file", "globe", "window"]) {
      expect(existsSync(`public/${f}.svg`), `public/${f}.svg`).toBe(false);
    }
  });
});

import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PDF_SYMBOL_FONT_BASE64, PDF_SYMBOL_GLYPHS } from "./pdf-symbol-font";
import { installPdfSymbolFont } from "./puppeteer";

/**
 * A character no font covers prints as an empty box in the server PDFs, and only there: every
 * developer machine and CI runner has system fonts that hide it. So the check is on the text the
 * factsheet can print, against the fonts the PDF function really has.
 */

/** The `latin` subset next/font loads (its `unicode-range`), the part above ASCII. */
const LATIN_SUBSET: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x00ff], [0x0131, 0x0131], [0x0152, 0x0153], [0x02bb, 0x02bc], [0x02c6, 0x02c6],
  [0x02da, 0x02da], [0x02dc, 0x02dc], [0x2000, 0x206f], [0x20ac, 0x20ac], [0x2122, 0x2122],
  [0x2191, 0x2191], [0x2193, 0x2193], [0x2212, 0x2212], [0x2215, 0x2215],
];
/** What the Open Sans in `@sparticuz/chromium` adds, read from its character map: Greek and the maths signs. */
const OPEN_SANS = /[\u0391-\u03a9\u03b1-\u03c9\u2202\u220f\u2211\u221a\u221e\u222b\u2248\u2260\u2264\u2265]/;

function hasServerGlyph(char: string): boolean {
  const code = char.codePointAt(0)!;
  return (
    LATIN_SUBSET.some(([from, to]) => code >= from && code <= to) ||
    OPEN_SANS.test(char) ||
    PDF_SYMBOL_GLYPHS.includes(char)
  );
}

/** Text a file can render: string literals, template parts and JSX text. Comments are not read. */
function printableText(file: string): string {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let text = "";
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
    ) text += node.text;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return text;
}

/** The code points in a TrueType file's format 4 character map. */
function fontCodePoints(font: Buffer): number[] {
  const tables = font.readUInt16BE(4);
  const record = Array.from({ length: tables }, (_, i) => 12 + i * 16).find((o) => font.toString("latin1", o, o + 4) === "cmap")!;
  const cmap = font.readUInt32BE(record + 8);
  const subtable = Array.from({ length: font.readUInt16BE(cmap + 2) }, (_, i) => cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4))
    .find((o) => font.readUInt16BE(o) === 4)!;
  const segments = font.readUInt16BE(subtable + 6) / 2;
  const points: number[] = [];
  for (let i = 0; i < segments; i++) {
    const end = font.readUInt16BE(subtable + 14 + i * 2);
    const start = font.readUInt16BE(subtable + 16 + (segments + i) * 2);
    for (let c = start; c <= end && c !== 0xffff; c++) points.push(c);
  }
  return points;
}

describe("the server PDF can draw every character the factsheet prints", () => {
  const files = [
    ...["src/app/factsheet/[id]/v2", "src/app/factsheet/[id]/tearsheet", "src/lib/factsheet"].flatMap((dir) =>
      readdirSync(dir).map((name) => join(dir, name)),
    ),
    "src/lib/degrade-warnings.ts",
    "src/components/strategy/ManagerIdentityPanel.tsx",
  ].filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."));

  it("reads the factsheet's own files", () => {
    expect(files.some((f) => f.endsWith("v2/BatchDPanels.tsx"))).toBe(true);
    expect(files.some((f) => f.endsWith("tearsheet/page.tsx"))).toBe(true);
  });

  it("finds no character without a font", () => {
    const missing = files.flatMap((file) =>
      [...new Set(printableText(file))].filter((c) => !hasServerGlyph(c)).map((c) => `${c} in ${file}`),
    );
    expect(missing).toEqual([]);
  });

  it("the inlined font holds exactly the glyphs it is listed for", () => {
    const listed = [...PDF_SYMBOL_GLYPHS].map((c) => c.codePointAt(0)!);
    expect(fontCodePoints(Buffer.from(PDF_SYMBOL_FONT_BASE64, "base64"))).toEqual(listed);
  });
});

describe("installPdfSymbolFont", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "pdf-font-")); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("leaves one whole font file, also when two launches write at once", async () => {
    const target = join(dir, "fonts");
    await Promise.all([installPdfSymbolFont(target), installPdfSymbolFont(target)]);
    expect(await readdir(target)).toEqual(["quantalyze-pdf-symbols.ttf"]);
    expect((await readFile(join(target, "quantalyze-pdf-symbols.ttf"))).toString("base64")).toBe(PDF_SYMBOL_FONT_BASE64);
  });
});

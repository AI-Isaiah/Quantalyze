/**
 * Phase 313 (DP B5): a downloaded chart is a complete picture. The live <svg> takes its colours and
 * fonts from the page's CSS variables, which do not exist in a saved file, and its title, legend and
 * dates are page text around it. So the copy gets the variables' values, the fonts themselves, and
 * the name, title, legend, dates and source drawn around the plot.
 */
import { estLabelWidth } from "@/lib/chart-ticks";

/** The plot's width in every download, so a phone and a desktop save the same picture. */
export const EXPORT_W = 960;

const SVG_NS = "http://www.w3.org/2000/svg";
const MARGIN = 24;

export type ChartImageText = {
  /** The strategy, allocation or scenario the chart is about. */
  name: string;
  title: string;
  legend: { name: string; color: string }[];
  /** Sentences the page prints about this chart: what-if, basis, unit, captions. */
  notes: string[];
  /** Dates and source, the last line on the left. */
  source: string;
};

/** Every `var(--x)` in `value`, replaced by what `--x` is on `el`, else by its own fallback. */
function resolveVars(value: string, style: CSSStyleDeclaration): string {
  return value.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (_, name: string, fallback?: string) => {
    const v = style.getPropertyValue(name).trim();
    if (v === "" && fallback === undefined) {
      console.warn("[factsheet] chart export: no value for", name);
      return "currentColor";
    }
    return v || (fallback as string).trim();
  });
}

/** A detached copy of the chart with every CSS variable replaced by its value on the page. */
export function copyWithValues(svg: SVGSVGElement): SVGSVGElement {
  const style = getComputedStyle(svg);
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const el of [copy, ...copy.querySelectorAll("*")]) {
    for (const attr of [...el.attributes]) {
      if (attr.value.includes("var(")) el.setAttribute(attr.name, resolveVars(attr.value, style));
    }
  }
  // Page-only attributes: the layout class and size, and the focus stop.
  for (const name of ["class", "style", "tabindex", "focusable", "aria-describedby"]) copy.removeAttribute(name);
  return copy;
}

/** `text` broken at spaces into lines no wider than `maxW` at `size` px. */
function wrap(text: string, size: number, maxW: number): string[] {
  const lines: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && estLabelWidth(`${last} ${word}`, size) <= maxW) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** The chart copy with its name, title and legend above it and its notes, dates and source below. */
export function composeChartImage(svg: SVGSVGElement, text: ChartImageText): SVGSVGElement {
  const style = getComputedStyle(svg);
  const value = (v: string) => resolveVars(v, style);
  const plot = copyWithValues(svg);
  const [, , plotW, plotH] = (svg.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
  const serif = `${value("var(--font-serif, serif)")}, Georgia, serif`;
  const sans = `${value("var(--font-sans, sans-serif)")}, Helvetica, Arial, sans-serif`;
  const mono = `${value("var(--font-mono, monospace)")}, Menlo, monospace`;
  const ink = value("var(--color-text-primary, #1A1A2E)");
  const muted = value("var(--color-text-muted, #64748B)");
  const W = plotW + MARGIN * 2;
  const inner = W - MARGIN * 2;

  const out = document.createElementNS(SVG_NS, "svg");
  const add = (tag: string, attrs: Record<string, string | number>, content?: string) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (content !== undefined) el.textContent = content;
    out.appendChild(el);
    return el;
  };
  const paper = add("rect", { x: 0, y: 0, width: W, fill: "#FFFFFF" });

  let y = MARGIN;
  for (const line of wrap(text.name, 24, inner)) {
    y += 26;
    add("text", { x: MARGIN, y, "font-family": serif, "font-size": 24, fill: ink }, line);
  }
  for (const line of wrap(text.title, 13, inner)) {
    y += 20;
    add("text", { x: MARGIN, y, "font-family": sans, "font-size": 13, "font-weight": 600, fill: ink }, line);
  }
  y += 20;
  let x = MARGIN;
  for (const item of text.legend) {
    const w = 20 + estLabelWidth(item.name, 11);
    if (x > MARGIN && x + w > W - MARGIN) {
      x = MARGIN;
      y += 16;
    }
    add("rect", { x, y: y - 5, width: 12, height: 2, fill: value(item.color) });
    add("text", { x: x + 18, y, "font-family": sans, "font-size": 11, fill: ink }, item.name);
    x += w + 16;
  }
  y += 8;

  for (const [k, v] of Object.entries({ x: MARGIN, y, width: plotW, height: plotH })) plot.setAttribute(k, String(v));
  out.appendChild(plot);
  y += plotH + 4;

  for (const note of text.notes) {
    for (const line of wrap(note, 11, inner)) {
      y += 16;
      add("text", { x: MARGIN, y, "font-family": sans, "font-size": 11, fill: ink }, line);
    }
  }
  y += 14;
  add("line", { x1: MARGIN, x2: W - MARGIN, y1: y, y2: y, stroke: value("var(--color-border, #E2E8F0)"), "stroke-width": 1 });
  y += 18;
  add("text", { x: MARGIN, y, "font-family": mono, "font-size": 10, fill: muted }, text.source);
  add("text", { x: W - MARGIN, y, "text-anchor": "end", "font-family": mono, "font-size": 10, fill: ink }, "Quantalyze");
  y += 15;
  add("text", { x: MARGIN, y, "font-family": sans, "font-size": 10, fill: muted }, "Past performance is not indicative of future results.");
  const H = Math.ceil(y + MARGIN - 6);

  paper.setAttribute("height", String(H));
  for (const [k, v] of Object.entries({ xmlns: SVG_NS, viewBox: `0 0 ${W} ${H}`, width: W, height: H })) out.setAttribute(k, String(v));
  return out;
}

/** The page's own font files for the families `image` names, as `@font-face` rules a saved file carries. */
async function embeddedFonts(image: SVGSVGElement): Promise<string> {
  const used = [...image.querySelectorAll("[font-family]")].map((el) => el.getAttribute("font-family") ?? "").join(",");
  const faces: Promise<string>[] = [];
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // Another origin's sheet cannot be read; the page's own fonts are never in one.
    }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = rule.style.getPropertyValue("font-family").replace(/["']/g, "");
      const range = rule.style.getPropertyValue("unicode-range");
      const url = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
      // The Latin file only: it holds every character a chart draws.
      if (!url || !used.includes(family) || (range !== "" && !/U\+0+-/i.test(range))) continue;
      const weight = rule.style.getPropertyValue("font-weight") || "400";
      faces.push(
        fetch(new URL(url, sheet.href ?? location.href))
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.blob();
          })
          .then(dataUrl)
          .then((data) => `@font-face{font-family:"${family}";font-weight:${weight};src:url(${data}) format("woff2");}`),
      );
    }
  }
  return (await Promise.all(faces)).join("");
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** The image as a standalone SVG file. A font that cannot be loaded leaves the named system fallback. */
export async function chartSvgFile(image: SVGSVGElement): Promise<string> {
  try {
    const css = await embeddedFonts(image);
    if (css !== "") {
      const style = document.createElementNS(SVG_NS, "style");
      style.textContent = css;
      image.prepend(style);
    }
  } catch (err) {
    console.warn("[factsheet] chart export: fonts not embedded", { err });
  }
  return new XMLSerializer().serializeToString(image);
}

/** The SVG file drawn at twice its size on white. Rejects when the browser cannot draw it. */
export async function chartPngFile(svgFile: string, width: number, height: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svgFile], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("the SVG did not load as an image"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d canvas");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("the canvas gave no PNG"))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

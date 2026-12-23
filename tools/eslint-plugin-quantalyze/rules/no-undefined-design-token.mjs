/**
 * no-undefined-design-token (Phase 312 UIKIT) — a colour class or a `var(--…)` that
 * names no token draws nothing, and nothing else reports it: Tailwind v4 drops an
 * unknown colour utility silently and the browser ignores an undefined variable. That
 * is how a tooltip shipped see-through (`bg-card`) and an input lost its focus style
 * (`border-focus`).
 *
 * Tailwind itself is the oracle: the candidate is compiled against
 * `src/app/globals.css`, so this rule keeps no list of colours, sizes or sides that
 * could drift from the stylesheet. Only the colour-carrying prefixes are checked; an
 * unknown word with another prefix is usually an ordinary class name.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { __unstable__loadDesignSystem as loadDesignSystem } from "tailwindcss";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const CSS = readFileSync(join(ROOT, "src/app/globals.css"), "utf8");
const FONTS = readFileSync(join(ROOT, "src/app/fonts.ts"), "utf8");

const system = await loadDesignSystem(CSS, {
  base: ROOT,
  loadStylesheet: async (id, base) => {
    const path = require.resolve(id === "tailwindcss" ? "tailwindcss/index.css" : id, {
      paths: [base],
    });
    return { path, base: dirname(path), content: readFileSync(path, "utf8") };
  },
});

const COLOR_CLASS =
  /^(?:[^\s:]+:)*!?((?:bg|text|border|ring|outline|divide|fill|stroke|accent|caret|decoration|shadow)-[a-z][a-z0-9-]*(?:\/[\d.]+)?)!?$/;
const compiled = new Map();
function draws(candidate) {
  if (!compiled.has(candidate)) {
    compiled.set(candidate, system.candidatesToCss([candidate])[0] !== null);
  }
  return compiled.get(candidate);
}

// The name must end inside the string: `var(--color-${tone})` is not judged.
const VAR = /var\((--[a-z][a-z0-9-]*)(?=[\s,)])/g;
const DECLARED = new Set(
  [...`${CSS}\n${FONTS}`.matchAll(/(--[a-z][a-z0-9-]*)["']?\s*[:,]/g)].map((m) => m[1]),
);
function isDeclared(name, fileText) {
  return (
    DECLARED.has(name) ||
    system.theme.get([name]) !== null ||
    // Set by the same file, e.g. style={{ "--kpi-color": … }}.
    new RegExp(`["'\`]${name}["'\`]|${name}\\s*:`).test(fileText)
  );
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow colour classes and CSS variables that no token defines.",
      recommended: true,
    },
    schema: [],
    messages: {
      utility:
        "`{{name}}` names no token in src/app/globals.css, so nothing is drawn. Use an existing token (DESIGN.md, Color).",
      variable:
        "`var({{name}})` is not declared in src/app/globals.css. Colours are `--color-*`, fonts `--font-sans|serif|mono`.",
    },
  },
  create(context) {
    const fileText = (context.sourceCode ?? context.getSourceCode()).getText();

    function check(node, text) {
      for (const word of text.split(/\s+/)) {
        const name = COLOR_CLASS.exec(word)?.[1];
        if (name && !draws(name)) {
          context.report({ node, messageId: "utility", data: { name } });
        }
      }
      for (const [, name] of text.matchAll(VAR)) {
        if (!isDeclared(name, fileText)) {
          context.report({ node, messageId: "variable", data: { name } });
        }
      }
    }

    return {
      Literal(node) {
        // An object key is an attribute name (`"stroke-width": 1`), not a class: `cn` takes no map.
        const isKey = node.parent.type === "Property" && node.parent.key === node && !node.parent.computed;
        if (typeof node.value === "string" && !isKey) check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
    };
  },
};

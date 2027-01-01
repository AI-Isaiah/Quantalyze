import { afterAll, describe, it } from "vitest";
import { RuleTester } from "eslint";
import rule from "../rules/no-undefined-design-token.mjs";

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2024, sourceType: "module" },
});

ruleTester.run("no-undefined-design-token", rule, {
  valid: [
    // Tokens, with variants and an opacity.
    { code: 'const c = "bg-surface hover:bg-page focus-visible:ring-accent border-t-border";' },
    // The same prefixes carry sizes, sides and keywords. None of these is a colour.
    { code: 'const c = "text-micro text-left border-b-2 border-dashed ring-inset text-fixed-11 shadow-card outline-none";' },
    // Prose is not a class list.
    { code: 'const c = "Download as border-left:3px";' },
    { code: 'const stage = "placeholder-upsert"; const fk = "a to-one embed";' },
    // SVG attribute names as object keys.
    { code: 'const a = { "stroke-width": 1, "text-anchor": "end" };' },
    // A name built at run time cannot be judged here.
    { code: "const c = `var(--color-${tone})`;" },
    { code: 'const c = "var(--color-accent) var(--font-mono) var(--radius-md) var(--font-dm-sans)";' },
    // A variable the same file sets.
    { code: 'const s = { "--kpi-color": x, color: "var(--kpi-color)" };' },
  ],
  invalid: [
    // The four that shipped (Phase 312 S2).
    { code: 'const c = "rounded bg-card px-4";', errors: [{ messageId: "utility" }] },
    { code: 'const c = "focus:border-focus";', errors: [{ messageId: "utility" }] },
    { code: "const c = `x ${y} hover:bg-bg-secondary`;", errors: [{ messageId: "utility" }] },
    { code: 'const c = "read-only:bg-surface-muted/50";', errors: [{ messageId: "utility" }] },
    // The value beside a key is still judged.
    { code: 'const c = { "stroke-width": "bg-card" };', errors: [{ messageId: "utility" }] },
    // Drawn, but outside the palette or too faint.
    { code: 'const c = "text-amber-500 bg-red-50/50";', errors: [{ messageId: "stock" }, { messageId: "stock" }] },
    { code: 'const c = "focus-visible:ring-accent/50 focus:ring-negative/50";', errors: [{ messageId: "ring" }, { messageId: "ring" }] },
    // A fallback hides the missing token, it does not define it.
    { code: 'const c = "var(--surface, white)";', errors: [{ messageId: "variable" }] },
    { code: 'const c = "var(--font-body)";', errors: [{ messageId: "variable" }] },
  ],
});

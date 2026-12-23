import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/**
 * Phase 311 D-09: the product has no mail sender, so no screen may promise a
 * mail or a notice from it. Supabase Auth's own mails (sign-up, password,
 * email change) do go out, and their wording does not match this pattern.
 */
const SRC = resolve(__dirname, "..");

const PROMISE =
  /\b(?:you(?:'|&apos;)ll|you will|we(?:'|&apos;)ll|we will|will)\s+(?:be notified|notify|e-?mail you|(?:receive|get) an? (?:e-?mail|notification)|send you an? (?:e-?mail|notification)|confirm by e-?mail|let you know)\b/gi;

/** Commitments a person keeps by hand, not mail from the product. */
const KEPT_BY_A_PERSON = [
  {
    file: "app/(marketing)/security/page.tsx",
    text: "will notify",
    reason: "the founder warns before the egress IP changes",
  },
];

function promises(source: string): string[] {
  const copy = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ")
    .replace(/\s+/g, " ");
  return copy.match(PROMISE) ?? [];
}

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !/\.(test|spec)\.|__tests__/.test(f))
  // The mail templates themselves: nothing in them reaches a screen.
  .filter((f) => f !== join("lib", "email.ts"));

describe("no user-facing copy promises a mail the product cannot send (311 D-09)", () => {
  it("finds no promise outside the commitments a person keeps", () => {
    expect(files.length).toBeGreaterThan(500);
    const hits = files.flatMap((f) =>
      promises(readFileSync(join(SRC, f), "utf8")).map(
        (text) => `${relative(SRC, join(SRC, f))}: ${text}`,
      ),
    );
    expect(hits).toEqual(KEPT_BY_A_PERSON.map((k) => `${k.file}: ${k.text}`));
  });

  it("sees a promise split over two JSX lines, and ignores one in a comment", () => {
    expect(promises("<p>The manager will be\n   notified.</p>")).toHaveLength(1);
    expect(promises("<p>We&apos;ll confirm by\n   email.</p>")).toHaveLength(1);
    expect(promises("// you will receive an email\n/* we will notify */")).toEqual([]);
  });
});

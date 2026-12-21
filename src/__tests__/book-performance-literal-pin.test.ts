import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KEY_CONTRIBUTION_ENTRY_KEYS,
  KEY_CONTRIBUTIONS_FIELD,
  RETURN_LEGS_FIELD,
} from "@/lib/book-performance";

/**
 * Phase 293 (BOOKPERF) plan 03, PERF-01 and PERF-02 - the two stored field names and the
 * contribution entry keys, one literal in two languages.
 *
 * The allocator-equity compose writes `key_contributions` (the per-key YTD contribution
 * list) and `return_legs` (the roster of keys that carried the book's return) into the
 * derived payload. The TypeScript readers look them up under the constants below. If the
 * two sides ever disagree the write still succeeds and the reader finds nothing: a renamed
 * `key_contributions` blanks the Contribution YTD column with no error, and a renamed
 * `return_legs` reads as "no roster", which the clock helper reads as crypto, so a book of
 * traditional legs is silently measured on the 365 clock instead of 252.
 *
 * The compose is read RAW from disk. Each read is asserted to exist AND to carry its own
 * anchor, so a moved or emptied file fails here instead of letting two `undefined`s compare
 * equal. The expected values are also written out once below as independent literals:
 * neither side can drift together with the other and stay green.
 */

const PINNED_CONTRIBUTIONS_FIELD = "key_contributions";
const PINNED_RETURN_LEGS_FIELD = "return_legs";
const PINNED_ENTRY_KEYS = ["api_key_id", "contribution_ytd"];

const root = process.cwd();
const composePath = join(root, "analytics-service", "services", "allocator_equity_compose.py");
const readerPath = join(root, "src", "lib", "book-performance.ts");

function read(path: string): string {
  expect(existsSync(path), `${path} must exist`).toBe(true);
  return readFileSync(path, "utf8");
}

describe("293 PERF-01/02 - every file the pin reads is present and carries its own anchor", () => {
  it("reads both files non-empty, each carrying its own anchor", () => {
    const compose = read(composePath);
    const reader = read(readerPath);
    for (const text of [compose, reader]) expect(text.length).toBeGreaterThan(0);
    expect(compose).toContain("def compose_allocator_equity");
    expect(reader).toContain("export function readKeyContributions");
  });
});

describe("293 PERF-01 - the contributions field and its entry keys are the same literal in the writer and the reader", () => {
  it("the payload literal stores the list under the pinned key", () => {
    expect(read(composePath)).toContain(`"${PINNED_CONTRIBUTIONS_FIELD}": key_contributions,`);
  });

  it("the reader's constant equals the pinned key", () => {
    expect(KEY_CONTRIBUTIONS_FIELD).toBe(PINNED_CONTRIBUTIONS_FIELD);
  });

  it("each stored entry carries exactly the pinned keys", () => {
    const match = /key_contributions = \[\s*\{([\s\S]*?)\}\s*for owner/.exec(read(composePath));
    expect(
      match,
      "no `key_contributions = [ {...} for owner` comprehension in allocator_equity_compose.py (it moved or was renamed)",
    ).not.toBeNull();
    const keys = [...match![1].matchAll(/"([^"]+)"\s*:/g)].map((m) => m[1]);
    expect(keys).toEqual(PINNED_ENTRY_KEYS);
  });

  it("the reader's entry keys equal the pinned keys", () => {
    expect([...KEY_CONTRIBUTION_ENTRY_KEYS]).toEqual(PINNED_ENTRY_KEYS);
  });
});

describe("293 PERF-02 - the leg roster field is the same literal in the writer and the reader", () => {
  it("the payload literal stores the roster under the pinned key", () => {
    expect(read(composePath)).toContain(`"${PINNED_RETURN_LEGS_FIELD}": return_legs,`);
  });

  it("the reader's constant equals the pinned key", () => {
    expect(RETURN_LEGS_FIELD).toBe(PINNED_RETURN_LEGS_FIELD);
  });
});

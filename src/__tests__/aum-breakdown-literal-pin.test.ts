import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUM_BASIS_TOKENS,
  DUST_NAV_FLOOR_USD,
  KEY_OMISSIONS_FIELD,
  KEY_TERMINALS_FIELD,
  NO_CAPITAL_EXITED_FIELD,
} from "@/lib/aum-breakdown";

/**
 * Phase 289 plan 05 (BAUM-01, BAUM-03) - the stored names two languages share.
 *
 * The compose writes `key_terminals` (and, when non-empty, `key_omissions`) into
 * the `allocator_equity_derived` payload, and `aum_basis.py` owns the closed basis
 * set. The TypeScript reader looks them up by name. If the two ever disagree the
 * write still succeeds, the reader finds nothing, and the glance quietly reads as a
 * pre-289 payload: no error, a lost breakdown.
 *
 * Every file is read RAW from disk and asserted non-empty AND to carry its anchor,
 * so a moved or emptied file fails here instead of letting two `undefined`s compare
 * equal. The expected names are also written out once below as independent
 * literals: neither side can drift together with the other and stay green.
 */

const PINNED_TERMINALS = "key_terminals";
const PINNED_OMISSIONS = "key_omissions";
const PINNED_NO_CAPITAL = "no_capital_exited_keys";
// Phase 289 plan 08: the S3 `.dust` line prints this threshold. The independent literal; the
// writer's value is `USD_FLOORS = UnitFloors(dust_nav=...)` in account_unit.py.
const PINNED_DUST_NAV_USD = 100;
const PINNED_ENTRY_KEYS = ["api_key_id", "level_usd", "priced_through", "reading_day", "basis"];
// Phase 291 (FX-02): the fields the compose adds to a native key's entry, and S2's caption reads.
const PINNED_NATIVE_KEYS = ["native_unit", "native_level", "rate_usd", "rate_day"];
const PINNED_BASIS_TOKENS = ["account_equity", "wallet_only"];

const root = process.cwd();
const composePath = join(root, "analytics-service", "services", "allocator_equity_compose.py");
const basisPath = join(root, "analytics-service", "services", "aum_basis.py");
const readerPath = join(root, "src", "lib", "aum-breakdown.ts");
const unitPath = join(root, "analytics-service", "services", "account_unit.py");

function read(path: string): string {
  expect(existsSync(path), `${path} must exist`).toBe(true);
  return readFileSync(path, "utf8");
}

describe("289 - the key_terminals names are the same literals in the writer and the reader", () => {
  it("reads every file non-empty, each carrying its own anchor", () => {
    const compose = read(composePath);
    const basis = read(basisPath);
    const reader = read(readerPath);
    expect(compose.length).toBeGreaterThan(0);
    expect(basis.length).toBeGreaterThan(0);
    expect(reader.length).toBeGreaterThan(0);
    expect(compose).toContain("def compose_allocator_equity");
    expect(basis).toContain("def aum_basis_for");
    expect(reader).toContain("export function readKeyTerminals");
  });

  it("the compose writes both lists under the pinned names", () => {
    const compose = read(composePath);
    expect(compose).toContain(`"${PINNED_TERMINALS}": key_terminals`);
    expect(compose).toContain(`"${PINNED_OMISSIONS}"`);
  });

  it("the compose builds each terminal entry with exactly the pinned keys", () => {
    const block = /key_terminals = \[\s*\{([\s\S]*?)\}\s*for owner/.exec(read(composePath));
    expect(block, "no `key_terminals = [ {...} for owner ...]` literal in the compose").not.toBeNull();
    const keys = [...block![1].matchAll(/"([a-z_]+)":/g)].map((m) => m[1]);
    expect(keys).toEqual(PINNED_ENTRY_KEYS);
  });

  it("the reader's exported field names are the pinned names", () => {
    expect(KEY_TERMINALS_FIELD).toBe(PINNED_TERMINALS);
    expect(KEY_OMISSIONS_FIELD).toBe(PINNED_OMISSIONS);
    const reader = read(readerPath);
    expect(/export const KEY_TERMINALS_FIELD = "([^"]*)"/.exec(reader)?.[1]).toBe(PINNED_TERMINALS);
    expect(/export const KEY_OMISSIONS_FIELD = "([^"]*)"/.exec(reader)?.[1]).toBe(PINNED_OMISSIONS);
  });

  it("the reader reads each entry under every pinned key", () => {
    const reader = read(readerPath);
    for (const key of PINNED_ENTRY_KEYS) {
      expect(reader, `the reader never names \`${key}\``).toMatch(new RegExp(`\\b${key}\\b`));
    }
  });

  it("a native key's four extra fields are the same names in the writer and the reader (291)", () => {
    const update = /terminal\.update\(([\s\S]*?)\n\s*\)/.exec(read(composePath));
    expect(update, "no `terminal.update(...)` in the compose").not.toBeNull();
    expect([...update![1].matchAll(/([a-z_]+)=/g)].map((m) => m[1])).toEqual(PINNED_NATIVE_KEYS);
    const reader = /const NATIVE_FIELDS = \[([^\]]*)\]/.exec(read(readerPath));
    expect(reader, "no `const NATIVE_FIELDS = [...]` in the reader").not.toBeNull();
    expect([...reader![1].matchAll(/"([^"]+)"/g)].map((m) => m[1])).toEqual(PINNED_NATIVE_KEYS);
  });

  it("the basis tokens are the writer's closed set, in both languages", () => {
    const basis = /AUM_BASIS_TOKENS: Final\[frozenset\[str\]\] = frozenset\(\{([^}]*)\}\)/.exec(read(basisPath));
    expect(basis, "no `AUM_BASIS_TOKENS: Final[frozenset[str]] = frozenset({...})` in aum_basis.py").not.toBeNull();
    const writerTokens = [...basis![1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
    expect(writerTokens).toEqual([...PINNED_BASIS_TOKENS].sort());
    expect([...AUM_BASIS_TOKENS].sort()).toEqual([...PINNED_BASIS_TOKENS].sort());
  });

  it("289-08: the S3 dust threshold is the writer's USD_FLOORS.dust_nav, in both languages", () => {
    const unit = read(unitPath);
    expect(unit).toContain("class UnitFloors");
    const line = /^USD_FLOORS = UnitFloors\(([^)]*)\)/m.exec(unit);
    expect(line, "no `USD_FLOORS = UnitFloors(...)` line in account_unit.py").not.toBeNull();
    const dust = /dust_nav=([0-9.]+)/.exec(line![1]);
    expect(dust, "no `dust_nav=` in the USD_FLOORS line").not.toBeNull();
    expect(Number(dust![1])).toBe(DUST_NAV_FLOOR_USD);
    expect(DUST_NAV_FLOOR_USD).toBe(PINNED_DUST_NAV_USD);
    expect(/export const DUST_NAV_FLOOR_USD = ([0-9]+);/.exec(read(readerPath))?.[1]).toBe(
      String(PINNED_DUST_NAV_USD),
    );
  });

  it("289-08: the no-capital exit list is written under the pinned name and read under it", () => {
    expect(NO_CAPITAL_EXITED_FIELD).toBe(PINNED_NO_CAPITAL);
    expect(read(composePath)).toContain(`payload["${PINNED_NO_CAPITAL}"] = no_capital_exited`);
  });
});

# Phase 268: ALLOCBOOK - Pattern Map

**Mapped:** 2026-12-07
**Files analyzed:** 16 table rows: 11 modified code/test rows, 1 new test, 1 stale-prose row (2 test files), 1 SQL-comment edit, 1 runbook note, 1 ship-ledger row (4 ledgers)
**Analogs found:** 14 / 16 rows have an exact (12) or role-match (2) analog; 2 rows have none by nature (stale-prose comment edit: n/a; ship ledgers: rule-based, CLAUDE.md)

Seven key analog paths (portfolio-exposure.ts, job_worker.py, allocator_positions.py, the down file, the cvar census, the runbook, the writer-basis test) were confirmed tracked with `git ls-files`; every analog is an ordinary tracked `src/`, `analytics-service/`, `supabase/` or `docs/` file, none a capability mirror. Line numbers are as of this worktree's HEAD and are cited with the symbol beside them: `job_worker.py` moves often, so re-anchor by symbol at plan time (repo's cite-by-symbol rule).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `src/lib/portfolio-exposure.ts` (modify `getAllocationSeries`, `AsofGap`) | service (RSC read layer) | CRUD read + transform | itself: `getNetExposureSeries` (same file, cash-predicate skip) and F-2 `computeCoverageGaps` use in `getAllocationSeries` | exact |
| `src/lib/portfolio-exposure.test.ts` (new arms) | test | request-response over mocked supabase | ROUTE-08 and F-2 describe blocks in the same file | exact |
| `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx` (`GapBand.kind`, `GapBandShape`) | component lib | transform to SVG | itself (`toGapBands`, `GapBandShape`) | exact |
| `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.test.tsx` (new arms) | test | render | `renderGapAreas` describe in the same file | exact |
| `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx` (empty-state branch) | component | render | itself (`points.length === 0 && gaps.length > 0` branch) | exact |
| `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.test.tsx` (new arms) | test | render | "F-2 all-zero-gross window" describe in the same file | exact |
| `src/__tests__/holdings-history-reader-census.test.ts` (NEW, recommended) | test (static census) | batch file walk | `src/__tests__/cvar-reader-census.test.ts` (shape) + `computed-at-reader-census.test.ts` (Python walk, planted-tree self-test) | role-match (two analogs, no single exact) |
| `analytics-service/services/job_worker.py` `run_derive_allocator_equity_job` ki_rows loop (DEBT-08 and DEBT-09) | service (worker job) | batch / transform | counted-key branch of the same loop (native-input read, `_compare_returns_stamp`, stitch loop) | exact |
| `analytics-service/tests/test_allocator_equity_writer_basis.py` (DEBT-08 arms, stitch-source hole arms) | test | job integration with fakes | `test_a_stitched_account_on_the_legacy_roll_says_so_in_the_payload` (+ venue-gate sibling) | exact |
| `analytics-service/tests/test_allocator_equity_departed.py` and/or `test_derive_allocator_equity_job.py` (DEBT-09 arms) | test | job integration with fakes | `test_compose_leaves_a_btc_key_out_of_an_interior_unpriced_stretch` (counted-key oracle) + departed helpers | exact |
| `analytics-service/services/allocator_positions.py` `persist_allocator_holdings` (DEBT-13) | service | CRUD write (upsert) | itself minus the retry branch; every other `db_execute(lambda: ...)` writer in the module | exact |
| `analytics-service/tests/test_persist_holdings_conflict_target.py` (trim + 1 new arm) | test | unit with MagicMock client | itself (`test_any_other_error_propagates_after_exactly_one_call`) | exact |
| `analytics-service/tests/test_allocator_positions_non_ccxt.py` (~l.2105 docstring), `test_allocator_positions.py` (~l.175 comment) | test (stale prose only) | none | n/a (comment edits) | n/a |
| `supabase/migrations/down/20261011120000-rollback.sql` (header paragraph) | migration (down, manual) | none (comment only) | the same file's other header paragraphs (`THE MIGRATION LEDGER ROW`) | exact |
| `docs/runbooks/marksource-okx-history-correction.md` (dated CORRECTED note) | docs | none | CORRECTED-note convention in CLAUDE.md; pinned by `marksource-okx-census-sql.test.ts` | role-match |
| `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` | ledger | ship PR only | CLAUDE.md "CHANGELOG discipline" and "TODOS.md holds open work only" | rule-match |

## Pattern Assignments

### `src/lib/portfolio-exposure.ts` (service, read + transform) - DEBT-01

**Analog:** the file itself. Three things already in it are the pattern.

**Imports** (lines 93-101, unchanged; `isCashHolding` is already imported):
```typescript
import { createClient } from "@/lib/supabase/server";
import { oneKeyPerAccountDay } from "@/lib/holdings-account-day";
import { isCashHolding } from "@/lib/closed-sets";
import {
  HOLDINGS_ROW_CAP,
  KEY_IDENTITY_COLUMNS,
  keyAccountOf,
  type KeyIdentityRow,
} from "@/lib/latest-holdings-per-key";
```

**Type to widen** (lines 152-157, currently `kind: "gap"`). `NetExposureChart.test.tsx:59` and `chart-gaps.test.tsx` build `kind: "gap"` literals, so a closed tuple whose first member is `"gap"` keeps them compiling:
```typescript
export interface AsofGap {
  start: string;
  end: string;
  kind: "gap";
  days: number;
}
```
Pattern for the closed tuple (RESEARCH sketch, consistent with the repo's `as const` closed-set habit, e.g. `CASH_SYMBOLS` in `src/lib/closed-sets.ts:1209-1224`):
```typescript
export const OKX_CASH_DOUBLE_COUNT_LAST_DAY = "2026-10-28"; // single named constant; delete after ~2028-10-28 (window age-out)
export const ASOF_GAP_KINDS = ["gap", "withheld_okx_cash_open_profit"] as const;
export type AsofGapKind = (typeof ASOF_GAP_KINDS)[number];
```
`computeAsofGaps` (l.208) and `computeCoverageGaps` (l.239) both hard-code `kind: "gap"` object literals; they stay valid under the widened type, no edit needed there.

**Cash predicate pattern to copy** (`getNetExposureSeries`, lines 374-383) - same file, same `isCashHolding(r)` call on a `HoldingRow`:
```typescript
for (const r of rows) {
  const acc = byAsof.get(r.asof) ?? { netUsd: 0, grossUsd: 0 };
  if (!isCashHolding(r)) {
    acc.netUsd += signed(r.side, r.value_usd);
    acc.grossUsd += r.value_usd;
  }
  byAsof.set(r.asof, acc);
}
```
New predicate (venue match is case-insensitive like `holdingWithheldReason`; asof is a plain `YYYY-MM-DD`, string compare is date-correct, see `utcMs` l.191):
```typescript
function isPreFixOkxCash(r: HoldingRow): boolean {
  return r.venue.toLowerCase() === "okx" && isCashHolding(r) && r.asof <= OKX_CASH_DOUBLE_COUNT_LAST_DAY;
}
```

**Core pattern to change** (`getAllocationSeries`, lines 414-448). Today:
```typescript
const rows = await fetchHoldings(userId);
if (rows.length === 0) return { points: [], gaps: [] };
const byAsof = new Map<string, Map<string, number>>();
for (const r of rows) { /* venueGross per asof */ }
const observed = distinctSortedAsofs(rows);
const points: AllocationPoint[] = [];
for (const asof of observed) {
  const venueGross = byAsof.get(asof)!;
  const total = Array.from(venueGross.values()).reduce((a, v) => a + v, 0);
  if (total <= 0) continue; // zero-gross asof - skip, becomes a marked gap
  ...
  points.push({ asof, venues });
}
const covered = new Set(points.map((p) => p.asof));
const gaps = computeCoverageGaps(observed[0], observed[observed.length - 1], covered);
return { points, gaps };
```
Change, keeping this shape: (1) `withheldDays = new Set(rows.filter(isPreFixOkxCash).map(r => r.asof))` evaluated on the already-counted rows (`fetchHoldings` applies `oneKeyPerAccountDay` first, RESEARCH Pitfall 4); (2) weights built only from rows whose `asof` is not in `withheldDays` (whole-day withhold, Pitfall 3); (3) `observed` stays `distinctSortedAsofs(rows)` over ALL rows so a withheld boundary day stays in the domain; (4) plain gaps = `computeCoverageGaps(observed[0], observed[last], covered)` with `covered = points U withheldDays` (otherwise a withheld day is reported twice); (5) withheld spans = runs of consecutive calendar days in the sorted `withheldDays`, each `{ start, end, kind: "withheld_okx_cash_open_profit", days }`, using the file's own `utcMs`/`toIsoDate`/`MS_PER_DAY`; (6) `gaps = [...plain, ...withheld].sort((a, b) => a.start < b.start ? -1 : 1)`. All-withheld book returns `{ points: [], gaps: [withheld...] }`, never the honest-empty `{ [], [] }`.

**Do not copy into `getNetExposureSeries`:** leave it unchanged and pin it with a test (cash already excluded; an OKX day with a derivative row stays a point from the derivative only).

**Auth/guard** (unchanged, do not touch): user client + `.eq("allocator_id", userId)` + `.gte("asof", capIso)` at lines 305-339; module must not import `@/lib/supabase/admin` (a source-level test and a throwing `vi.mock` enforce it).

---

### `src/lib/portfolio-exposure.test.ts` (test)

**Analog:** same file, ROUTE-08 block (lines 505-552) and F-2 block (627-674).

**Mock/row helpers to reuse as-is** (symbols `holdingsResolver` ~l.62, `keysResolver` ~l.75, `row()` ~l.239, `keyRow()` ~l.253, re-anchor by symbol; `row()` defaults venue `"binance"`, `holding_type: "spot"`, `api_key_id: K1`, `updated_at` set; `holdingsResolver.rows = [...]` seeds the day rows; `keysResolver.rows` seeds the identity read, default `[keyRow(K1)]`):
```typescript
function row(overrides: Partial<HoldingRow> = {}): HoldingRow {
  return { asof: "2026-07-01", venue: "binance", symbol: "BTC", holding_type: "spot",
    side: "long", value_usd: 100, api_key_id: K1, updated_at: "2026-07-01T10:00:00Z", ...overrides };
}
```

**Arm shape to copy** (F-2 interior-gap arm, lines 657-674: seed rows, call the series, assert `points.map(p => p.asof)` and `gaps` with `toEqual`):
```typescript
holdingsResolver.rows = [
  row({ asof: "2026-07-01", venue: "A", value_usd: 300 }),
  row({ asof: "2026-07-02", venue: "A", side: "flat", value_usd: 0 }),
  row({ asof: "2026-07-03", venue: "A", value_usd: 200 }),
];
const series = await getAllocationSeries(USER_ID);
expect(series.points.map((p) => p.asof)).toEqual(["2026-07-01", "2026-07-03"]);
expect(series.gaps).toEqual([{ start: "2026-07-02", end: "2026-07-02", kind: "gap", days: 1 }]);
```
New arms (RESEARCH list 1-7): withheld day has no point and carries the named kind; 2026-10-29 shows; boundary 10-28 vs 10-29 (`isPreFixOkxCash` constant inclusive); scope (binance USDT pre-cutoff shown, okx BTC spot shown, okx USDT derivative-typed shown, mirror the l.532 "derivative-typed row is not cash" arm); mixed gap runs sorted by start; `getNetExposureSeries` pin (reuse l.506-515 shape with venue `"okx"` and a pre-cutoff asof); all-withheld returns `{points: [], gaps: [withheld]}`. Existing arm at l.540 (`getAllocationSeries still counts the USDT value in its venue weight`, venues "A"/"B", July dates) stays valid.

**PROOF-01 neuter targets:** make `isPreFixOkxCash` return `false` (RED on the "withholds the day" arm) and set the constant to `"2026-10-27"` (RED on the boundary arm); restore by `cp` from a backup outside the repo, `cmp`, GREEN.

---

### `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx` (component lib)

**Analog:** same file. `GapBand` (lines 51-61), `toGapBands` (68-81), `GapBandShape` (102-129).

**Band mapper to extend** (carry `kind` onto the band; nothing else changes):
```typescript
export function toGapBands(gaps: AsofGap[]): GapBand[] {
  return gaps.map((g) => {
    const startMs = asofToUtcMs(g.start);
    const endMs = asofToUtcMs(g.end);
    return { x1: startMs - HALF_DAY_MS, x2: endMs + HALF_DAY_MS, midMs: (startMs + endMs) / 2,
      days: g.days, start: g.start, end: g.end };   // add: kind: g.kind
  });
}
```

**Shape to branch** (hard-coded copy at lines 113 and 115-126; Pitfall 2: withheld days HAVE data, "no data" would lie):
```tsx
<title>{`No data ${band.start} → ${band.end} (${band.days} days)`}</title>
...
{band.days >= 5 && ( <text ...>{band.days}d — no data</text> )}
```
Branch the `<title>` and the label on `band.kind`; `kind: "gap"` must keep the exact factsheet strings (pinned "EXACT factsheet copy" by `chart-gaps.test.tsx`). Suggested copy (RESEARCH, DESIGN.md voice "name the gap, give the number"): title `Withheld {start} → {end} ({days} days): OKX cash balances read before 2026-10-29 counted open profit twice`, label `{days}d — withheld`, same `>= 5` threshold. The hatch `<pattern>` is shared and unchanged.

`NetExposureChart.tsx` also calls `toGapBands` with `kind: "gap"` only; no change there.

---

### `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.test.tsx` (test)

**Analog:** same file, `renderGapAreas` describe (lines 68-110) with its `renderBands(gaps, patternId)` helper.
```tsx
const c = renderBands([{ start: "2026-01-04", end: "2026-01-09", kind: "gap", days: 6 }], "gap-test-a");
const titles = Array.from(c.querySelectorAll("title")).map((t) => t.textContent);
expect(titles).toContain("No data 2026-01-04 → 2026-01-09 (6 days)");
```
New arms: a `kind: "withheld_okx_cash_open_profit"` band renders the "Withheld ..." title and the `{days}d — withheld` label at days >= 5; the existing plain-copy arms stay untouched (they are the guard that `kind: "gap"` is unchanged).

---

### `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx` (component)

**Analog:** same file, lines 129-154. The trap (Pitfall 1): `points.length === 0 && gaps.length > 0` prints "~0 notional", which lies for a withheld-only series.
```tsx
if (points.length === 0) {
  if (gaps.length > 0) {
    return (
      <div className="rounded-lg border border-border bg-surface px-4 py-8 text-center">
        <p className="text-small text-text-muted">No non-zero-gross days in this window.</p>
        <p className="text-caption text-text-muted">
          Positions carried ~0 notional across the covered days, so per-venue weights can&apos;t be formed.
        </p>
      </div>
    );
  }
  return ( /* "No allocation history yet." card */ );
}
```
Copy this exact card markup (same classes) for a third branch placed before the `~0 notional` one: when every gap in `gaps` is not the plain `"gap"` kind (or any withheld gap exists), print the withheld sentence (suggested: `No allocation weights before 2026-10-29: OKX cash balances read on or before 2026-10-28 counted open profit twice.`). Mixed plain + withheld gaps with zero points: planner's call, the safe rule is "the `~0 notional` copy only when every gap is `kind === "gap"`". `buildAllocationChartData` (lines 58-106) needs no change: it already calls `toGapBands(gaps)` and emits one all-null sentinel per band, so withheld bands break the stack the same way.

Run `src/__tests__/copy-census.test.ts` and `src/__tests__/display-sign-single-source.test.ts` after the string edit (RESEARCH Pitfall 5); do not add a census exception.

---

### `src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.test.tsx` (test)

**Analog:** same file, "F-2 all-zero-gross window" describe (lines 188-207) and the F-2 boundary band-title arm (lines 108-126). Recharts is mocked by the `vi.mock("recharts", ...)` at ~l.12 (`ResponsiveContainer` cloneElement with fixed width/height), the `TouchTooltip` mock at ~l.34.
```tsx
const gaps: AsofGap[] = [{ start: "2026-01-01", end: "2026-01-05", kind: "gap", days: 5 }];
render(<AllocationOverTime points={[]} gaps={gaps} />);
expect(screen.queryByText("No allocation history yet.")).toBeNull();
expect(screen.getByText("No non-zero-gross days in this window.")).toBeTruthy();
```
New arms (RESEARCH 8-9): points empty + only withheld gaps renders the withheld sentence and NOT the `~0 notional` text; a withheld band `<title>` starts with "Withheld" while a plain band keeps the exact "No data ..." title (copy the `container.querySelectorAll("title")` assertion at l.121-125). Neuter target: revert the empty-state branch, RED on the withheld-only arm.

---

### `src/__tests__/holdings-history-reader-census.test.ts` (NEW, static census; recommended standing proof)

**Analog A (shape, shortest, copy this skeleton):** `src/__tests__/cvar-reader-census.test.ts` - a `CENSUS: Record<string, { cls, reason, pinnedBy? }>` map, a reader pattern, `git ls-files` file listing, "unclassified fails naming the file" and "stale entry fails naming the entry" (exact set both directions).
```typescript
const CENSUS: Record<string, { cls: Cls; reason: string; pinnedBy?: string[] }> = { ... };
function sourceFiles(): string[] {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], {
    cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean);
  return listed.filter((f) => /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes("__tests__/"));
}
it("every ... reader is classified: a new unclassified reader fails naming its file", () => {
  const unclassified = readers.filter((f) => !(f in CENSUS));
  expect(unclassified, `... the census does not name: ${unclassified.join(", ")}. ...`).toEqual([]);
});
it("no census entry is stale ...", () => { /* Object.keys(CENSUS).filter((f) => !found.has(f)) */ });
```

**Analog B (Python corpus walk + planted-tree anti-vacuity):** `src/__tests__/computed-at-reader-census.test.ts` - `walkFiles` (l.289-308), `scanCode` with `stripCommentsPreserveLines(src, "ts" | "py")` from `@/lib/source-scan` (l.76, l.322), the `withPlanted(files, run)` helper (l.505-518: `mkdtempSync` + `writeFileSync` + `rmSync` in `finally`) and a planted unclassified reader asserted RED (l.519-525). The new census needs the Python walk because `match.py`, `cron.py`, `equity_reconstruction.py`, `job_worker.py`, `allocator_positions.py` read the table.

**Census population (two measurements, reconciled).** (1) Literal call sites, `.from("allocator_holdings")` / `.table("allocator_holdings")` in non-test source: 13 sites in 11 files. (2) File-level bare-name grep for `allocator_holdings` over non-test `src/` and `analytics-service/` (`*.ts`, `*.tsx`, `*.py`): 32 files, most of which are comments, labels, types or error strings and are NOT readers. A matcher on the literal call shape alone is therefore NOT a complete census; the plan must choose matchers that also see the three non-literal shapes found at HEAD: `latest-holdings-per-key.ts` (two `.from("allocator_holdings")` calls at ~l.429 and ~l.588, the helper behind the Holdings table / exposure card / scenario-commit AUM, so it is the `latest-per-key` reader RESEARCH names), `src/lib/gdpr-export-manifest.ts` (`table: "allocator_holdings"` in a manifest entry, `~l.635`), and Python helpers that take the table name as an argument or a constant (`mt5_parity_capture.py` ~l.163, `mt5_handover.py` `SITE_HOLDINGS` ~l.130). Not seen by any text matcher, and to be named as a KNOWN LIMIT in the test header the way `holding-scope-key-census.test.ts` does: a call split across lines, a table name built from a variable, and reads through SQL RPCs (`commit_scenario_batch` fingerprint, supabase functions).

Literal call-site entries at HEAD (class vocabulary suggestion: `series-withheld`, `latest-per-key`, `mark-only`, `existence-or-count`, `consumer-of-ratio`, `writer`, `export`):

| File | Class | Note |
|------|-------|------|
| `src/lib/portfolio-exposure.ts` (~l.326) | `series-withheld` | the DEBT-01 change; `pinnedBy` `src/lib/portfolio-exposure.test.ts` |
| `src/lib/latest-holdings-per-key.ts` (~l.429, ~l.588) | `latest-per-key` | RESEARCH Open Question 1 decides whether this carries a measured-zero note |
| `src/lib/gdpr-export-manifest.ts` (~l.635) | `export` | verbatim stored rows (Art. 15); unchanged by ruling |
| `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts` (~l.664) | `mark-only` | no `value_usd` read |
| `src/app/api/match/decisions/holding/route.ts` (~l.81), `src/lib/notes/ownership.ts` (~l.70), `src/app/(dashboard)/profile/page.tsx` (~l.90), `src/components/exchanges/AllocatorExchangeManager.tsx` (~l.1055), `analytics-service/routers/cron.py` (~l.971) | `existence-or-count` | no value read |
| `analytics-service/routers/match.py` (~l.846, ~l.858, ~l.1022) | `latest-per-key` (two) and `mark-only` (one) | one file, three sites; the per-key AUM read depends on OQ-1 |
| `analytics-service/services/equity_reconstruction.py` (~l.366) | `mark-only` | newest priced non-stable spot row |
| `analytics-service/services/job_worker.py` (~l.7209, `_resolve_unit_switch`) | `consumer-of-ratio` | named non-change (RESEARCH A4 / OQ-5) |
| `analytics-service/services/allocator_positions.py` (~l.1928) | `writer` | the upsert |
| `analytics-service/services/mt5_parity_capture.py`, `mt5_handover.py` | unclassified here | name-as-argument / constant: the plan must read each and classify (not read at mapping time) |

Anti-vacuity to include: a corpus floor (the walk saw at least N files), the class set equals the legal set, and a planted unclassified reader fails (copy `withPlanted`).

---

### `analytics-service/services/job_worker.py` - `run_derive_allocator_equity_job`, `ki_rows` loop (DEBT-08 and DEBT-09, ONE plan or DEBT-09 after DEBT-08, RESEARCH Pitfall 9)

**Analog:** the counted-key branch of the same loop and the stitch loop after it.

**Function-local imports** (lines ~19645-19670): `from services.allocator_equity_compose import (compose_allocator_equity, read_native_key_inputs,)` - add `hole_segment_ends` here for the stitch-source refusal. `read_writer_basis` is already imported from `services.allocator_equity_derive`.

**The three DEBT-08 sites** (all `if _x is not None: registry[k] = _x`; symbol anchors `_departed_basis`, `_source_basis`, `_basis`; lines 20310-20312, 20346-20348, 20372-20374; today's text):
```python
_departed_basis = read_writer_basis(departed_payload)
if _departed_basis is not None:
    writer_basis_raw[api_key_id] = _departed_basis
...
_source_basis = read_writer_basis(source_payload)
if _source_basis is not None:
    source_writer_basis[api_key_id] = _source_basis
...
_basis = read_writer_basis(payload)
if _basis is not None:
    writer_basis_raw[api_key_id] = _basis
```
`_compare_returns_stamp(..., has_basis, ...)` (def at ~l.20234) receives `_x_basis is not None` at each site (l.20320, 20353, 20378): keep that meaning ("row carried a basis"; stampless counter) or pass the normalised value; state which.

**CONTEXT-internal conflict on DEBT-08 (surface to the planner, do not resolve silently).** The amended CONTEXT decision says two things in one sentence: an empty basis is "not recorded as a basis" at the three read sites, AND "a stitched account with SOME empty members keeps exactly the outcome it has today (research 2026-12-07: it is refused as blocking key_inputs_mismatch through writer_basis_mismatch); it is not softened". RESEARCH's probe-verified minimal fix (`if _x_basis is not None and _x_basis[1]:` at the three sites, 292 existing tests green) satisfies the first clause and the all-empty case, but its own probe shows it turns the ONE-empty-member account from blocking into a non-blocking `writer_basis_partial_stitched` (degrade only `inception_unreconciled`): it violates the second clause. No single 3-site edit satisfies both clauses. Options for the planner: (A) the verified 3-site edit, accept softening the partial-empty case and record it in the SUMMARY (RESEARCH OQ-2 says this is what the pre-amendment CONTEXT wanted); (B) the design below, which keeps the second clause but is UNVERIFIED: it has not been run on HEAD, so its tests must go RED then GREEN on HEAD before it is trusted.

Design B (unverified): keep registering the basis exactly as today (so a partial-empty account still composes on a joined basis with calendar holes and is refused), add a separate `empty_basis_keys: set[str]` filled at the three sites (`_x_basis is not None and not _x_basis[1]`), and change only the stitch-loop condition below.

**Stitch loop to edit** (lines 20599-20606; existing SFH-02 absent/partial accounting, copy its counters):
```python
_members_with_basis = sum(1 for k in source_ids if k in source_writer_basis) + (
    1 if kept_id in writer_basis_raw else 0
)
if kept_id in writer_basis_venue_ids and _members_with_basis < len(source_ids) + 1:
    absent_stitched_accounts += 1
    absent_stitched_members += len(source_ids) + 1
    absent_members += len(source_ids) + 1 - _members_with_basis
    partial_writer_basis = partial_writer_basis or _members_with_basis > 0
```
Add a second trigger for the all-empty account, made mutually exclusive with the existing one: fire it only when `_members_with_basis == len(source_ids) + 1` (every member carries a basis row) AND every member is in `empty_basis_keys`, on a `writer_basis_venue_ids` account, counting the empties into `absent_members`. A mixed account (some non-empty, some empty) must not take the new branch (stays on today's path, test it stays blocking). EDGE the two triggers leave open, to name in the plan: an account whose members are some ABSENT and the rest EMPTY (none non-empty) already fires the existing trigger (empties count as present in `_members_with_basis`), so it is flagged and counts only its absent members, not its empties; and without the mutual-exclusion condition above an account with absent plus empty members would fire BOTH triggers, double-counting `absent_stitched_accounts` and setting the partial token while no real basis exists. Add an arm for that mixed absent+empty shape. Venue gate is `writer_basis_venue_ids` (`WRITER_BASIS_VENUES = frozenset({"deribit", "mt5"})`, l.482), so a binance/okx empty basis raises nothing.

**Non-stitched empty basis (new benign flag + counts-only log).** After the stitch loop, keep empties with `k not in stitched_kept and k in writer_basis_venue_ids`. Copy the flag-token list pattern (lines 21113-21130) and add one entry:
```python
("writer_basis_absent_stitched", absent_stitched_accounts > 0),
("writer_basis_partial_stitched", partial_writer_basis),
# new, suggested token: ("writer_basis_empty", bool(empty_nonstitched_keys)),
```
and one counts-only input next to the existing one (lines 21304-21308):
```python
if absent_stitched_accounts:
    payload["inputs"]["writer_basis_missing_members"] = absent_members
    payload["inputs"]["writer_basis_stitched_members"] = absent_stitched_members
```
and a counts-only warning in the shape of the `departed_basis_unchecked` one (lines 21091-21098: `logger.warning("derive_allocator_equity: %d departed key(s) ...", len(...))`, no key id, allocator id, day or USD, T-167.1.2-22). The flag must NOT enter `degrade_reasons` (no new `DegradeReason`, no TS mirror, no closed-set test to update; flags are free strings merged by the compose).

**DEBT-09 departed branch** (lines 20290-20323): today it reads flows, anchor, dropped P&L, tiny-base days, realized terminal, basis, withheld, stamp, then `continue`s without reading native inputs. Copy the counted branch's population (lines 20409-20417):
```python
_native_inputs = read_native_key_inputs(payload)
...
if _native_inputs is not None:
    if _native_inputs.unpriced_days:
        unpriced_days_by_key[api_key_id] = _native_inputs.unpriced_days
        segment_terminals_by_key[api_key_id] = dict(_native_inputs.segment_terminals)
```
Departed version: only these two assignments (do NOT carry `unpriced_close_day` / T1 anchoring, a departed key already has a saved anchor and `departed_end_by_key`). Decision on error handling (RESEARCH Pitfall 6 / A7, state it in the plan): the counted branch wraps the read in `try/except (ValueError, TypeError)` and leaves ONE key out by name (lines 20390-20408); the departed and stitch-source branches have no wrapper and `read_writer_basis(departed_payload)` already raises through the outer `except (ValueError, TypeError, KeyError): return await _permanent_corrupt_input(exc)`. Least-code loud choice: let `read_native_key_inputs` raise there too, and add a malformed-field arm.

**DEBT-09 stitch-source branch** (lines 20332-20355, symbol `api_key_id in stitch_source_ids and source_payload.get("anchor_null_reason") != "flow_drop"`): after `source_flows`/`source_dropped_pnl` are filled, read `read_native_key_inputs(source_payload)`; if it has `unpriced_days`, form `events = {str(d) for d in source_returns[k].index} | {f.utc_day_iso for f in source_flows[k]} | set(source_dropped_pnl[k])` (guard `source_returns.get(k)`), and when `hole_segment_ends(events, unpriced_days)` is non-empty record the key in a NEW set `stitch_source_hole_keys` (do not reuse `withheld_by_key`, keyed on a closed token set). After the stitch loop keep only sources whose account is in `stitched_kept` (RESEARCH Pitfall 7, SFH-229-01: refuse only a joined source; define a hole by `hole_segment_ends` so a hole before the first or after the last event does not refuse). Raise the refusal by extending the existing condition (line 21143):
```python
(
    DegradeReason.KEY_INPUTS_MISMATCH,
    bool(withheld_by_key) or bool(stamp_mismatch_days_by_key),   # add: or bool(stitch_source_hole_keys)
),
```
and add a counts-only warning in the pattern of lines 21082-21090 (`"derive_allocator_equity: compose blocks the book as key_inputs_mismatch, %d key(s) ..."`, counts only). `KEY_INPUTS_MISMATCH` is already in `_BLOCKING_REASONS` (`allocator_equity_derive.py:182`).

**Compose side needs no edit:** `compose_allocator_equity`'s segment loop reads `segment_terminals_by_key.get(k, {})` and `unpriced_days_by_key` for every anchored key; departed keys are already in it (`hole_segment_ends` defined at `allocator_equity_compose.py:192` is the single hole definition; `read_native_key_inputs` at :147 returns `NativeKeyInputs(priced_through, unpriced_close_day, unpriced_days, segment_terminals)`).

**Strict mypy** (CI runs `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` from `analytics-service/`): annotate the new sets like the neighbours (`departed_basis_unchecked: set[str]`, `unpriced_days_by_key: dict[str, tuple[str, ...]]` at l.20270-20271).

---

### `analytics-service/tests/test_allocator_equity_writer_basis.py` (DEBT-08 arms, stitch-source arms)

**Analog:** `test_a_stitched_account_on_the_legacy_roll_says_so_in_the_payload` (lines 1526-1549) and the venue-gate sibling (lines 1565-1590). Helpers `_member_rows(m, full, strip=...)` (l.1335), `_compose_job(rows)` (l.1150), constants `_ABSENT_TOKEN`, `_PARTIAL_TOKEN`, `_MISSING_COUNT`, `_STITCHED_COUNT` (l.1449-1452). Fixtures `measured`, `measured_payload`.

**Core arm shape to copy** (all-empty case, the first test that must go RED on HEAD; the probe-verified RED line is `assert 'writer_basis_absent_stitched' in [...]`):
```python
rows = _member_rows(measured, measured_payload)
for r in rows:                      # every member stores an EMPTY-but-present basis
    r["payload"]["composed_flows"] = []
    r["payload"]["composed_day_pnl"] = []
payload = await _compose_job(rows)
assert _ABSENT_TOKEN in payload["flags"]
assert payload["inputs"][_MISSING_COUNT] == 3
assert payload["degrade_reasons"] == ["inception_unreconciled"]
```
**Venue-gate arm** (copy lines 1565-1590): `for r in rows: r["api_key"] = {**r["api_key"], "exchange": venue}` with `venue` in `["binance", "okx"]`, assert no token and no count.
**Partial-empty arm (needed by the CONTEXT amendment, not in RESEARCH's list):** one member empty (`key-A`) must stay `degrade_reasons` containing `key_inputs_mismatch` and flag `writer_basis_mismatch`, exactly as on HEAD (RESEARCH probe).
**Non-stitched empty arm:** assert the new benign flag, `degrade_reasons` unchanged and `is_trustworthy` unchanged (the sibling asserts "never blocking", line ~1546-1547), plus a counts-only log check using `caplog` (assert no key id or allocator id in the message).
**Corrupt-input arm for the stitch source / departed native field:** copy `test_a_malformed_stored_basis_disposes_the_compose_job_as_a_corrupt_input` (l.1970).
**Stitch-source refusal arms (RESEARCH A6: not probed, run on HEAD and see RED first):** `_member_rows` stitched fixture with a native `unpriced_days` plus a missing interior return day on a source; refuses `key_inputs_mismatch`; two negatives (un-joined source account; hole before the first or after the last event) do not.
`_stable()` (l.1453-1465) strips only `_ABSENT_TOKEN`/`_PARTIAL_TOKEN` and the two counts for the pinned-sha arms; a new flag token or counts-only input appears only for the empty case, so those pins (which strip fields, not empty them) are unaffected. If the new `writer_basis_empty*` names would appear in a pinned payload, add them to the `visibility` set there.

---

### `analytics-service/tests/test_allocator_equity_departed.py` and/or `test_derive_allocator_equity_job.py` (DEBT-09 arms)

**Counted-key oracle to mirror** (`test_derive_allocator_equity_job.py` lines 3825-3855, helpers `_btc_book`, `_btc_payload`, `_compose_btc_book` at l.3737-3780): B has returns on 06-06, 06-07, 06-10, unpriced days 06-08/06-09, one `segment_terminals` level on 06-07 (60000.0); asserts 160000.0 on priced days and 100000.0 on the two hole days, `"native_unpriced_key_omitted" in payload["flags"]`, `"missing_return_inside_coverage" not in payload["flags"]`.

**Departed fixture** (`test_allocator_equity_departed.py`): `_live_and_departed(departed, dep_days)` (~l.100), `_gate_key("key-R", ALLOC, venue_account_id=..., sync_status="revoked")` (the call in `test_revoked_key_stops_on_its_last_returns_day`, ~l.175), `_key_inputs(key_id, anchor, asof)` (~l.61; add `unpriced_days` and `segment_terminals` to its payload dict), `_book` (~l.82), `_curve`, `_live_level(day)` (~l.96). Arm: same payload as the counted control, on a revoked key; assert `curve[hole_day] == pytest.approx(_live_level(hole_day), rel=1e-9)` (key absent on the hole day). RED on HEAD: curve = live + about 462 and flag `missing_return_inside_coverage`.
**Malformed-field arm:** departed row carrying a non-ISO `unpriced_days` entry disposes the job as a corrupt input (pattern: `test_a_malformed_stored_basis_disposes_the_compose_job_as_a_corrupt_input`).

---

### `analytics-service/services/allocator_positions.py` - `persist_allocator_holdings` (DEBT-13)

**Analog:** the function itself minus the retry branch.

**Delete** (lines 60, 1882-1888, 1933-1944): `from postgrest.exceptions import APIError` (used only by the retry, lines 60 and 1935), `HOLDINGS_CONFLICT_TARGET_PRE_D10`, `_NO_MATCHING_CONFLICT_INDEX`, and the `try/except APIError` block.
**Keep** (lines 1876-1881, the D-10 rationale comment and the constant) and rewrite the docstring (lines 1898-1913) and the comment block to drop the deploy-window paragraphs:
```python
HOLDINGS_CONFLICT_TARGET = "allocator_id,venue,symbol,asof,api_key_id"
...
def _upsert(on_conflict: str) -> None:
    supabase_client.table("allocator_holdings").upsert(rows, on_conflict=on_conflict).execute()

await db_execute(lambda: _upsert(HOLDINGS_CONFLICT_TARGET))   # was inside try/except APIError
return len(rows)
```
A 42P10 then propagates unchanged like any other error. Strict mypy applies (removing the import must not leave an unused name).
Stale prose to fix in the same change (comments only): `test_allocator_positions_non_ccxt.py` ~l.2105 ("the writer still retries on that old target on 42P10") and ~l.2162 ("These mocks never raise 42P10 ..."), `test_allocator_positions.py` ~l.175. Those tests assert `on_conflict == HOLDINGS_CONFLICT_TARGET` and stay green.

---

### `analytics-service/tests/test_persist_holdings_conflict_target.py` (trim, one new arm)

**Analog:** the file itself. CONTEXT (decided autonomously) and RESEARCH OQ-4 agree: TRIM, do not delete the file.

**Delete:** the module docstring's fallback paragraphs, the `HOLDINGS_CONFLICT_TARGET_PRE_D10` import and its assert in `test_constants_are_the_per_key_and_the_pre_d10_targets` (keep or rename the per-key half), `test_42p10_retries_once_on_the_old_target_with_the_same_rows` (l.133-154) and `test_42p10_on_the_fallback_itself_propagates_with_no_third_call` (l.179-190), plus the `logging` import if unused.
**Keep:** `test_the_writers_conflict_target_is_the_migrations_unique_index` (l.100-111, the only constant-to-migration-index pin), `test_first_attempt_uses_the_per_key_target_and_stamps_every_row`, `test_any_other_error_propagates_after_exactly_one_call` (l.157-176), `test_empty_holdings_returns_zero_with_no_call`.
**New arm (the one that fails first on HEAD), copy the shape of the kept error test:**
```python
@pytest.mark.asyncio
async def test_42p10_propagates_after_exactly_one_call():
    client, calls = _client(NO_MATCHING_INDEX)
    with pytest.raises(APIError) as raised:
        await persist_allocator_holdings(client, _holdings(), ALLOCATOR_ID, API_KEY_ID, ASOF)
    assert raised.value is NO_MATCHING_INDEX
    assert len(calls) == 1   # RED today: it retries once on the pre-D10 target
```
(`APIError` stays imported in the TEST file for `NO_MATCHING_INDEX` at l.33-38 even though the writer no longer imports it.) Add an assertion that the removed names are gone (`not hasattr(allocator_positions, "HOLDINGS_CONFLICT_TARGET_PRE_D10")`). Neuter target: restore the retry branch from a byte backup of the pre-change file; RED on the new arm.

**Down-header pin (one small arm, RESEARCH validation row):** copy the file's own `_PER_KEY_MIGRATION` / `read_text()` pattern (l.78-97: `Path(__file__).resolve().parents[2] / "supabase" / "migrations" / ...`). Point a second `Path` at `supabase/migrations/down/20261011120000-rollback.sql`, assert it says the writer is rolled back FIRST and no longer mentions a retry, and that it still carries no app-GUC pattern.

---

### `supabase/migrations/down/20261011120000-rollback.sql` (comment-only header edit)

**Analog:** the file's own header paragraphs (lines 1-44); same `-- ⚠️ THE WRITER.` / `-- ⚠️ THE MIGRATION LEDGER ROW ...` voice. Replace lines 21-26:
```sql
-- ⚠️ THE WRITER. After this runs, the analytics worker's first upsert attempt on
-- the five-column target answers 42P10 and plan 08's writer retries once on the
-- four-column target (HOLDINGS_CONFLICT_TARGET_PRE_D10), so ingestion keeps
-- working on either side. That fallback is the writer's own booked constant: if it
-- has been removed since, roll the writer back FIRST or every holdings poll fails
-- 42P10 the moment this file commits.
```
with the unconditional form: the fallback is gone; roll the writer back to a build that upserts on the four-column target BEFORE running this file, or every holdings poll fails 42P10 the moment it commits. Comment text only: keep it free of any app-GUC pattern (`scripts/lint-app-guc.mjs` scans `down/` as raw text). A `down/`-only push is the tolerated verdict `no-version-changed` (`supabase-migrate-test-first.test.ts`).
**Do NOT edit** `supabase/migrations/20261011120000_allocator_holdings_per_key_unique.sql` lines 69-82 (applied migration; a comment edit makes the push step refuse as `seeded`, RESEARCH Pitfall 8).

---

### `docs/runbooks/marksource-okx-history-correction.md` (dated note, V-4)

**Analog:** the CLAUDE.md "dated CORRECTED note" convention (kept lineage plus a dated correction line). The runbook's `## What this cannot reach` (l.1159) names the closed id `167.2.1.1.1.1-OKX-DOUBLE-COUNT-BEYOND-REBUILD-WINDOW` at ~l.1163. The section is pinned: `src/__tests__/marksource-okx-census-sql.test.ts` (l.625-670) asserts the section contains `"whose poll audit rows were dropped (Phase 178, backstop only)"` and does not contain `"unmeasurable"`. Append a dated CORRECTED paragraph (the readers withhold the pre-fix OKX cash rows, the audit half measured zero, the entry is closed); do not reword the pinned phrase; run that test.

---

## Shared Patterns

### Cash predicate (single definition)
**Source:** `src/lib/closed-sets.ts:1209-1224` (`CASH_SYMBOLS`, `isCashHolding`), mirrored by Python `STABLECOINS`, pinned by `closed-sets.cash-symbols.test.ts`.
**Apply to:** the new `isPreFixOkxCash`. Never write a second symbol list. `isCashHolding` is spot-only, so an OKX USDT derivative-typed row is not withheld (test it).

### Counts-only logging and payload counts
**Source:** `job_worker.py` lines 21082-21104 (three `logger.warning`/`logger.info` blocks) and 21304-21308 (`payload["inputs"][...]` counts).
**Apply to:** the DEBT-08 empty-basis warning and the DEBT-09 stitch-source refusal warning. Format string takes only `%d` counts; no key id, allocator id, venue id, day or USD (T-167.1.2-22).

### Closed degrade reasons vs free benign flags
**Source:** `allocator_equity_derive.py:182-196` (`_BLOCKING_REASONS`, `KEY_INPUTS_MISMATCH` already blocking) and the compose's `benign_flag_tokens` merge.
**Apply to:** DEBT-08 and DEBT-09. No new `DegradeReason`; one new benign flag string only for the non-stitched empty case.

### One hole definition
**Source:** `allocator_equity_compose.py:192` `hole_segment_ends`, `:147` `read_native_key_inputs`.
**Apply to:** DEBT-09 departed and stitch-source branches. No second hole finder in the job.

### Gate integrity (PROOF-01 / V-2) for every new test
**Source:** CLAUDE.md "Gate integrity" and RESEARCH "PROOF-01 / V-2" table.
**Apply to:** all new arms. `cp` the file to a backup outside the repo, neuter, record the verbatim RED line, `cp` back, `cmp`, GREEN. Never `git checkout`/`restore`/`stash`. Use `grep -a`. Run pytest only from `analytics-service/`; never `importlib.reload`.

### Test-side mocking idioms
- TS series: table-aware `vi.hoisted` resolver (`holdingsResolver`, `keysResolver`), admin client mocked to throw (`src/lib/portfolio-exposure.test.ts`: `holdingsResolver` ~l.62, `keysResolver` ~l.75, the throwing `vi.mock("@/lib/supabase/admin", ...)` ~l.218).
- TS charts: recharts `ResponsiveContainer` cloneElement mock (`AllocationOverTime.test.tsx`, `vi.mock("recharts", ...)` ~l.12).
- Python job: `_FakeSupabase` + `patch("services.job_worker.get_supabase", return_value=fake)` (`test_allocator_equity_departed.py` l.74-80, `test_derive_allocator_equity_job.py` l.3769-3780).

### Ship PR hygiene (not code, for the planner's last plan)
Delete the four closed `TODOS.md` blocks (`167.2.1.1.1.1-OKX-DOUBLE-COUNT-BEYOND-REBUILD-WINDOW`, `167.1.2.2.1-WRITER-BASIS-EMPTY-READS-LEGACY`, `164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT`, `170.4-HOLDINGS-UPSERT-FALLBACK`), name them in the CHANGELOG entry, bump `VERSION` and `package.json` byte-equal, run the CHANGELOG mechanism in CLAUDE.md, no CI skip token in any message, nothing under `.planning/` on the ship branch.

## No Analog Found

None. The only file with no single exact analog is the new census test, which composes two existing censuses (shape from `cvar-reader-census.test.ts`, Python walk and planted-tree self-test from `computed-at-reader-census.test.ts`).

## Metadata

**Analog search scope:** `src/lib/`, `src/__tests__/`, `src/app/(dashboard)/allocations/widgets/`, `analytics-service/services/`, `analytics-service/tests/`, `supabase/migrations/down/`, `docs/runbooks/`.
**Files read:** 14 source/test files plus CONTEXT and RESEARCH; `git ls-files` tracked-source gate checked on 7 key paths (all tracked).
**Pattern extraction date:** 2026-12-07

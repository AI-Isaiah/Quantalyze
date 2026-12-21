# Phase 293: BOOKPERF - Pattern Map

**Mapped:** 2026-12-21
**Files analyzed:** 33 rows in the table below (30 files need a pattern; 3 rows are n/a: `RiskTabPanel.tsx` no change expected, the 155.2 parity-surface note, the TODOS/CHANGELOG ship edits)
**Analogs found:** 30 / 30 files (22 exact, 7 role-match, 1 partial). Four pieces of logic have no analog and are listed under No Analog Found (Carino linking, the weight table inside a Recharts widget, the one-strategy correlation caption, the contribution field names); none is a separate file row.

## How to read this file (read first)

**Two sources, always tagged.** Every analog is tagged with where it lives:

- `main` = this worktree at base `6d5581da6` (HEAD contains origin/main `90cd312ce`: `git rev-list --count HEAD..origin/main` prints 0, 4 commits ahead, all planning docs. Phase 294 PR-1 #1563, `65c49ca2f`, is in HEAD, and `git show --name-only 65c49ca2f` against `allocator_equity_compose.py`, `queries.ts` and `degrade-warnings.ts` lists none of them, so those three files are as 289's backend left them).
- `289@1e1e3791f` = the unpushed branch `phase-289-bookaum`. It moved since RESEARCH (tip `b4d2760c0`), so re-diff at plan time. Read it with `git show phase-289-bookaum:<repo-relative path>`; never write there. A path tagged `289` is **not on main until 289's UI PR merges**. Verified present on the branch with `git ls-tree phase-289-bookaum -- <path>`: `src/lib/aum-breakdown.ts`, `src/lib/aum-breakdown.test.ts`, `src/__tests__/aum-breakdown-literal-pin.test.ts`, `src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx`.

**Cite by symbol, not by line (for `plan-anchor-verify`).** `plan-anchor-verify` re-resolves `file:line` anchors and named symbols in a pending PLAN. A `289@` line cannot resolve on main, and main's own lines drift. Every citation below leads with the symbol; the line numbers are hints measured at the tags above. A PLAN should anchor on the symbol (`readKeyTerminals`, `portfolio_returns`, `derivePhase07Fields`) and put a `289@` file's anchor under the 289-gated plan only.

**Tracked-source gate (#3645).** Every `main` path this file names (compose, tests, the factsheet v2 files, `display-sign.ts`, `figure-gate.ts`, `utils.ts`, `compute.ts`, `return-stats.ts`, `DegradeLine.tsx`, `ResponsiveTable.tsx`, every allocations widget and test file, the census tests, the 290 SUMMARY) was checked with `git ls-files --error-unmatch` in the 293 worktree; none was untracked. No path under a gitignored mirror is named. The `289`-tagged paths are verified on the branch only (`git ls-tree`).

## File Classification

"Gate" = which PR slice (RESEARCH Q8) and whether it must wait for 289's UI PR. PR-A = Python (not held by P-12). PR-B = glance, stamp, clock, wiring (held until 155.2). PR-C = EXPO-03 (held). PR-D = S2 column (held, 289-gated).

| New / Modified File | Role | Data Flow | Closest Analog (tag) | Match | Gate |
|---|---|---|---|---|---|
| `analytics-service/services/allocator_equity_compose.py` (`portfolio_returns`, `PortfolioReturns`, `compose_allocator_equity` payload) | service | transform / batch | same file: `key_terminals` block + `PortfolioReturns` NamedTuple (main) | exact | PR-A, none |
| `analytics-service/tests/test_allocator_equity_contributions.py` (NEW) | test | transform | `analytics-service/tests/test_allocator_equity_terminals.py` (main) + `test_allocator_equity_returns.py::_identity_returns` (main) | exact | PR-A |
| `analytics-service/tests/test_allocator_equity_writer_basis.py` (`_stable` strip list + sibling test) | test | transform | same file: `_stable`, `test_the_new_fields_are_the_only_new_bytes` (main) | exact | PR-A |
| `src/lib/book-performance.ts` (NEW: `readKeyContributions`, `readReturnLegs`, field-name constants) | utility (defensive JSONB reader) | request-response | `readKeyTerminals` in `src/lib/aum-breakdown.ts` (289) and `readFailingKeyExits` in `src/lib/queries.ts` (main) | role-match (see "copy, except") | PR-B lib; none for the file itself |
| `src/lib/book-performance.test.ts` (NEW) | test | request-response | `src/lib/aum-breakdown.test.ts` (289) | exact | none |
| `src/__tests__/book-performance-literal-pin.test.ts` (NEW) | test | file-I/O | `src/__tests__/aum-breakdown-literal-pin.test.ts` (289); main twin `src/__tests__/tiny-base-literal-pin.test.ts` | exact | none (lib-only) |
| `src/lib/book-asset-class.ts` (NEW: `bookAssetClass`) | utility | transform | `assetClassForExchange` + `blendPeriodsPerYear` in `src/lib/closed-sets.ts` (main) | role-match (see "copy, except") | none |
| `src/lib/book-asset-class.test.ts` (NEW) | test | transform | `src/lib/closed-sets.test.ts` blend arms (main) | role-match | none |
| `src/app/(dashboard)/allocations/lib/book-glance.ts` (NEW: `bookGlanceFigures`) | utility | transform | `liveBookFigures` in `lib/book-figures.ts` (main) + `windowView` in `src/app/factsheet/[id]/v2/basis-context.tsx` (main) | role-match | none (pure, new file) |
| `.../lib/book-glance.test.ts` (NEW) | test | transform | `lib/book-figures.test.ts` (main) | role-match | none |
| `src/lib/factsheet/allocator-portfolio-payload.ts` (`computedAt` fallback, `assetClass` meta, retire `ALLOCATOR_PORTFOLIO_ASSET_CLASS`) | service (builder) | transform | same file (main) | exact | PR-B |
| `src/lib/factsheet/allocator-portfolio-payload.test.ts` (extend) | test | transform | same file, `computedAt` arms (main) | exact | PR-B |
| `src/lib/queries.ts` (payload type, `derivePhase07Fields` Pick list + body + both return literals) | service | request-response | 289's `keyTerminals` wiring in the same function (289) | exact | PR-B, **289-gated** (textual overlap, +496 lines on 289) |
| `src/lib/queries.test.ts` / `queries.my-allocation.test.ts` (extend) | test | request-response | 289's edits to the same files (289) | exact | PR-B, **289-gated** |
| `src/app/(dashboard)/allocations/components/GlancePanel.tsx` | component | request-response | same file on 289 (289) for props and `AumRow`; main for the Cell/Group idiom | exact | PR-B, **289-gated** |
| `.../AllocationDashboardV2.freshness.test.tsx` (NEW; PERF-03) | test | request-response | `AllocationDashboardV2.rebuilding.test.tsx` + `src/app/factsheet/[id]/v2/never-computed-date.test.tsx` (main) | role-match (see section 9b) | PR-B, **289-gated** |
| `.../components/GlancePanel.factsheet-parity.test.tsx` (NEW) + supersede `GlancePanel.scenario-parity.test.tsx`, `GlancePanel.test.tsx` | test | request-response | `GlancePanel.scenario-parity.test.tsx` (main; 289 edits it) | exact | PR-B, **289-gated** |
| `.../lib/book-figures.ts` (glance stops importing the caption/figures; Scenario keeps them) | utility | transform | same file (main; 289 deletes `bookEquityUsd`) | exact | PR-B, **289-gated** |
| `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx` | component | request-response | same file on 289 (289): `derivedCurveComputedAt`, `keyTerminals` destructure, `totalYtdTwr` | exact | PR-B/C/D, **289-gated** |
| `src/lib/degrade-warnings.ts` (3 new ids) + `degrade-warnings.test.tsx` | config (registry) | transform | 289's `allocation.aum-by-strategy.*` provenance entries (289) | role-match (see "copy, except") | PR-C, **289-gated** (+207 lines on 289) |
| `.../widgets/lib/book-risk-input.ts` (`perKeyStrategies` weights from terminals) | utility (adapter) | transform | same file (main) | exact | PR-C, needs 289's `keyTerminals` reader |
| `.../widgets/lib/book-risk-input.test.ts` (extend) | test | transform | same file, `perKeyPayload` fixture (main) | exact | PR-C |
| `.../widgets/risk/RiskDecomposition.tsx` (weights, retire equal-weights fallback, weight table, pending/excluded lines) | component | transform | same file (main) + `ResponsiveTable` table idiom in `AumByStrategyTable.tsx` (289) | partial | PR-C, needs 289 |
| `.../widgets/risk/RiskDecomposition.weights.test.tsx` (NEW) | test | transform | `RiskDecomposition.names.test.tsx` (main) | exact | PR-C |
| `.../widgets/risk/CorrelationMatrix.tsx` (one-strategy caption only) | component | transform | same file (main) | exact | PR-C |
| `.../widgets/attribution/AlphaBetaDecomposition.tsx` (`alphaBetaWidgetDataSchema` extend + `BOOK_PERIODS_PER_YEAR`) | component | transform | same file, `.extend({...}).loose()` (main) | exact | PR-B |
| `.../widgets/attribution/AlphaBetaDecomposition.book-btc.test.tsx` (extend) | test | transform | same file (main) | exact | PR-B |
| `.../components/AumByStrategyTable.tsx` (Contribution YTD column, Total cell, departed caption) | component | request-response (read-only render) | same file (289) | exact | PR-D, **289-gated, file does not exist on main** |
| `.../components/AumByStrategyTable.contribution.test.tsx` (NEW) | test | request-response | `AumByStrategyTable.test.tsx` (289) | exact | PR-D, **289-gated** |
| `.../RiskTabPanel.tsx` | component | request-response | none: no change expected (reads the adapter) | n/a | PR-C |
| `src/__tests__/copy-census.test.ts`, `degrade-warning-scan.test.ts`, `annualization-census.test.ts`, `src/lib/glossary.ts` (only if the glance label/term moves) | test (census) | file-I/O | existing censuses (main) | exact | grep all of them (RESEARCH Pitfall 8) |
| `docs/runbooks/mt5-parity/*` / `mt5-parity-surfaces.test.ts` surface `allocations_live_baseline` | config | n/a | n/a: route to 155.2 owner, not a 293 edit | n/a | note only |
| `TODOS.md` (delete the Phase 151 Q6 partial-blend entry) + `CHANGELOG.md` / `VERSION` / `package.json` | docs | n/a | repo rules (CLAUDE.md "TODOS.md holds open work only", "CHANGELOG discipline") | n/a | ship PR |

## Pattern Assignments

### 1. `analytics-service/services/allocator_equity_compose.py` (service, transform) - PR-A

**Analog:** the same file, `main`. Four seams, all already in it.

**(a) Result shape: add defaulted fields to the NamedTuple** (`PortfolioReturns`, ~L109-126). The two trailing fields already show the convention ("defaulted so existing callers and tests are untouched"):

```python
class PortfolioReturns(NamedTuple):
    rows: list[dict[str, Any]]
    skipped_nonpositive_days: int
    nonfinite_days: int
    missing_return_days: int
    undefined_return_days: int = 0
```
Add the per-day contribution map as one more defaulted field with an IMMUTABLE default (`()` or a `field`-free tuple form, never a shared `{}`; RESEARCH Pattern 1). The early return `PortfolioReturns([], 0, 0, 0)` (~L325) must still construct.

**(b) Accumulate contributions inside the book-return loop, never elsewhere** (`portfolio_returns`, loop ~L373-415). Excerpt ABRIDGED (blank lines and the `missing`/`undefined` counters omitted; read the function, do not paste this). Copy the loop's own lines; record `terms[key] = equity_prev * ret` next to `numer += equity_prev * ret`, and keep the per-day dict ONLY on the branch that does `rows.append(...)`:

```python
            ret = _return_on(key, day)
            if (not math.isfinite(equity_prev) or not math.isfinite(equity_day) or not math.isfinite(ret)):
                poison = True
                break
            numer += equity_prev * ret
            denom += equity_prev
        if poison or not math.isfinite(denom) or not math.isfinite(numer):
            nonfinite += 1
            continue
        if excluded and denom == 0.0:
            continue
        if not (denom > 0.0):
            skipped += 1
            continue
        value = numer / denom
        if not math.isfinite(value):
            nonfinite += 1
            continue
        rows.append({"date": day, "r": value})
```
The undefined-return key does `excluded += 1; continue` BEFORE the sums (~L386-389); it must stay out of `terms` too.

**(c) Fold units to owners AFTER `portfolio_returns`, with `parent.get(unit, unit)`.** The `key_terminals` block is the exact fold to copy (~L1141-1159); note `parent` is mutated by the no-capital fallback (`del parent[u]`, ~L971), so fold at the end, as this block does:

```python
        for unit, unit_level in alloc.last_day_levels.items():
            owner = parent.get(unit, unit)
            level_by_key.setdefault(owner, []).append(unit_level)
        key_terminals = [
            {"api_key_id": owner, "level_usd": math.fsum(unit_levels), ...}
            for owner, unit_levels in sorted(level_by_key.items())
        ]
```
Sort owners (`sorted(...)`) and use `math.fsum`; both are the house idioms for deterministic bytes.

**(d) Write the new fields on EVERY payload, additive, top level** (payload literal ~L1303-1322). The 289 pattern is `"key_terminals": key_terminals,` inside the literal with the comment `# Top level, never under inputs: a row written before 289 has no such field.` For the no-series case the empty branch sets `key_terminals = []` (~L1121); do the same for `key_contributions` and the roster so they read `[]`, not absent. The conditional additive form (`if unpriced_native: payload["unpriced_native_keys"] = ...`, ~L1330-1343) is the alternative for fields present only sometimes; 293's are NOT of that kind (CONTEXT: "present on every payload").

**Error/refusal pattern** (counts only, T-115-05): copy the logger line shape from the nonfinite arm (~L1262-1269) and the `NavReconstructionError` message shape from the terminals check (~L1167-1170): `"... (terminals={len(key_terminals)}, units={len(...)})"`, never an amount, key id or day. The Carino refusal arm (`1 + r <= 0` or `1 + R <= 0` writes `key_contributions: []` and warns with counts) uses this shape. Do NOT raise `NavReconstructionError` for it (that would block the whole compose); a refusal changes nothing else.

**Type gate:** `mypy --strict` on `services/` (CI "Type gate"); the file is clean at HEAD.

---

### 2. `analytics-service/tests/test_allocator_equity_contributions.py` (NEW; test, transform) - PR-A

**Analog:** `analytics-service/tests/test_allocator_equity_terminals.py` (main). Copy its module docstring convention (state the invariant, state each shape's hand literal), its imports, and its builders (excerpt ABRIDGED: the real file imports more, for the job-level tests):

```python
import pandas as pd, pytest, math
from services.allocator_equity_compose import compose_allocator_equity

DAYS = [f"2026-06-{d:02d}" for d in range(6, 11)]

def _flat(days, r=0.0): return pd.Series([r] * len(days), index=days, dtype="float64")

def _compose(returns, anchors, null_reasons=None, **kwargs):
    return compose_allocator_equity(returns, {k: [] for k in returns}, anchors, null_reasons or {}, **kwargs)
```

**Map each required arm to a named builder in that file (reuse, do not rewrite):**

| Arm (RESEARCH Pitfall 2 / Q1) | Builder to copy |
|---|---|
| carried key (contributes 0, stays in the denominator) | `_carried` |
| rotated-out key | `_rotated_out` |
| departed before the last day (history in, no terminal) | `_departed_before_the_last_day` (this is the departed-key YTD arm, the one `key_terminals` cannot carry) |
| departed on the last day | `_departed_on_the_last_day` |
| hole-segmented key (`k#holeN` units folded to owner) | `_hole_segment` (asserts `not any("#hole" in t["api_key_id"] ...)`: copy that assertion for the new lists) |
| failing/no-capital exits | `_failing_key_exit`, `_no_capital_exit` |
| empty curve: field present as `[]` | `test_an_empty_curve_carries_an_empty_terminal_list` |
| id set by hand per shape, parametrized | `_SHAPES` + `@pytest.mark.parametrize(("build", "expected"), _SHAPES)` |
| ids sorted regardless of input order | `test_terminals_and_omissions_are_sorted_by_api_key_id` |

**Independent oracles (must not call the linking code):**
- Sum oracle: `math.fsum(e["contribution_ytd"] ...) == pytest.approx(math.prod(1 + row["r"] for YTD rows of payload["returns"]) - 1, rel=1e-9, abs=1e-12)` (RESEARCH Code Examples; tolerance relative, whole-record PROD figures reach 1e3).
- Level-based oracle: `_identity_returns` in `test_allocator_equity_returns.py` (main) recomputes each day's book return from replayed levels and flows, independent of `r`: `numer += equity_day - _flow(key, day)`, `denom += equity_prev`, `expected[day] = numer / denom - 1.0`. Per-key daily contribution oracle = `(E_day - F_day - E_prev) / sum(E_prev)`.
- Hand literal (RESEARCH Q2): two days r=0.10 then r=0.05 gives `C_a = 0.10251937963701728`, `C_b = 0.05248062036298275`, `R = 0.155`.
- One-key book contribution equals its own YTD return; all-zero returns give 0; `r = -1` day triggers the refusal arm (`[]`).

**Per-test-file convention:** pytest only from `analytics-service/` (`cd analytics-service && python3 -m pytest tests/<file>.py -q`); never `importlib.reload`.

---

### 3. `analytics-service/tests/test_allocator_equity_writer_basis.py` (byte pin) - PR-A

**Analog:** the same file (main). **Copy, except: never re-pin.**

```python
def _stable(payload: dict) -> str:
    ...
    body = {
        k: v
        for k, v in payload.items()
        if k not in ("inputs", "flags", "key_terminals", "key_omissions")
    }
```
Add the new field names to that tuple exactly as 289 did, with a comment in the same voice ("the reference sha was recorded before they existed, so they are set aside here; <new test> pins them separately"). `_FIELDLESS_STITCHED_SHA256` (`"4ab9c409..."`) stays byte-for-byte; RESEARCH Pitfall 4 and PROOF-01 forbid re-pinning ("re-pinned values ... never a close"). Add a sibling of `test_the_new_fields_are_the_only_new_bytes` (asserts the new lists on the stitched account, then `hashlib.sha256(_stable(payload).encode()).hexdigest() == _FIELDLESS_STITCHED_SHA256`). That the `returns` and `curve` bytes are unchanged IS the evidence PR-A moves no displayed figure.

---

### 4. `src/lib/book-performance.ts` (NEW; utility, defensive JSONB reader) - lib only

**Analogs:** `readKeyTerminals` in `src/lib/aum-breakdown.ts` (289), whose header doc and structure to copy; and `readFailingKeyExits` in `src/lib/queries.ts` (main, symbol `readFailingKeyExits`) for the "list of ids joined to the owner's keys" shape.

**Constants block to copy** (`aum-breakdown.ts` 289, symbol `KEY_TERMINALS_FIELD`):
```ts
/** The payload field names the Python compose writes (pinned equal by `aum-breakdown-literal-pin.test.ts`). */
export const KEY_TERMINALS_FIELD = "key_terminals";
```
**Day check to copy** (symbols `DAY_SHAPE`, `isCalendarDay` in the 289 file). Main also has a private, non-exported `isCalendarDay` in `src/lib/queries.ts`, but `queries.ts` is server-only (it cannot be imported into a client-safe module and is not exported), while `aum-breakdown.ts` documents itself as client-safe and builds the check from `formatCloseDay`. `book-performance.ts` is imported by `queries.ts` and may be imported by client code, so copy the 289 form into the new file; do not import from `queries.ts`:
```ts
const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
function isCalendarDay(v: unknown): v is string {
  return typeof v === "string" && DAY_SHAPE.test(v) && formatCloseDay(v) !== "—";
}
```
**Report-once, counts only** (T-186-20; symbol `readKeyTerminals`, the `out.length < raw.length` arm):
```ts
const message = `[aum-breakdown.readKeyTerminals] the stored curve's terminal list could not ` +
  `all be read: received ${raw.length}, kept ${out.length}`;
console.error(message);
captureToSentry(new Error(message), { tags: { op: "readKeyTerminals" }, level: "warning" });
return null;
```
Imports: `captureToSentry` from `@/lib/sentry-capture`, `formatCloseDay` from `@/lib/factsheet/returns-unit`.

**COPY, EXCEPT (the analog would mislead here):**

1. **Contributions reader keeps "absent" apart from "empty".** `readKeyTerminals` maps `[]` to `null` and `null` means "pending" ("an empty list is null (pending), never []", SF-02). UI-SPEC S2 needs three distinct readings: field absent (column NOT rendered, OI-9), list present but empty (cells `—` + sr-only), list present with entries. Return a tri-state (for example `null` = absent/unreadable, `[]` = present and empty, list = entries); do not copy the empty-to-null line.
2. **Owner filter voids the whole list in `readKeyTerminals`** (`!owned.has(id)` -> `continue`, then `out.length < raw.length` -> `null`). For contributions that breaks "Total = glance YTD": a departed key that is no longer an `api_keys` row (a stale pre-294 hard delete) would void the list, or if dropped, the sum would not equal the YTD TWR. Decide explicitly in the plan: validate id as a non-empty string, finite `contribution_ytd`, strict `ytd_from` day, but do not drop an unowned id from the Total sum (match S2 rows by `api_key_id`; the sum is over every stored entry, departed included, per CONTEXT).
3. **Roster reader (`return_legs`) NEVER drops an unowned or unknown id.** `readFailingKeyExits` and `readKeyTerminals` both `continue` past ids the owner does not hold (T-186-18). For the clock an unknown leg must count as crypto (RESEARCH Security table: "Roster id not owned by the viewer silently dropped to flip the clock"). Return every well-formed string id; the venue join happens in `bookAssetClass`.
4. `readKeyTerminals` requires `version === 2 && is_trustworthy === true`. Keep that gate for both new readers (the payload is the same row), and return the "absent" reading otherwise.

---

### 5. `src/lib/book-performance.test.ts` (NEW) and `src/__tests__/book-performance-literal-pin.test.ts` (NEW)

**Reader test analog:** `src/lib/aum-breakdown.test.ts` (289). Copy the harness verbatim: `vi.hoisted` + `vi.mock("@/lib/sentry-capture", ...)`, `beforeEach` clearing the mock and spying on `console.error`, the `entry(over)` / `payload(list, over)` helper pair, and the `it.each([...])` arm table ("reads the whole list as null for an entry with %s, counts it once, and reports counts only"). Assert `captureToSentry` is not called on a clean read and that the log message names counts only (no id, no day, no amount).

**Literal pin analog:** `src/__tests__/aum-breakdown-literal-pin.test.ts` (289); main twin `src/__tests__/tiny-base-literal-pin.test.ts` (tracked on main). Copy the structure:
- independent literals written once (`const PINNED_... = "..."`),
- `read(path)` helper asserting `existsSync` then returning raw text,
- an "anchor" test asserting each file is non-empty AND contains its anchor (`expect(compose).toContain("def compose_allocator_equity")`, `expect(reader).toContain("export function readKeyTerminals")`),
- `expect(compose).toContain(`"${PINNED}": <local var>`)` for the writer,
- regex over the compose source for the entry keys: `/key_terminals = \[\s*\{([\s\S]*?)\}\s*for owner/` then `[...block[1].matchAll(/"([a-z_]+)":/g)].map(m => m[1])` equals the pinned key list. The new entry literal in Python must be written so this regex shape can find it (same `[ { ... } for owner ... ]` form).
Pin: the three field names (`key_contributions`, roster, and any per-entry keys) and the reader constants (`export const ..._FIELD = "..."`).

---

### 6. `src/lib/book-asset-class.ts` (NEW; utility, transform) - PR-B lib

**Analog:** `src/lib/closed-sets.ts` (main), symbols `assetClassForExchange`, `blendPeriodsPerYear`, `annualizationPeriods`, `CRYPTO_EXCHANGES`. The helper composes them; it never writes its own 365/252 ternary (the file's own MD-01 comment forbids a second one).

```ts
export function assetClassForExchange(exchange: string | null | undefined): "crypto" | "traditional" | null { ... }   // null = unknown, flows into the blend's unknown->365 rule
export function blendPeriodsPerYear(legs: ReadonlyArray<{ asset_class?: string | null }>): number {
  // EMPTY → 252 falls out of `.some()` on an empty array — no guard needed.
  return legs.some((l) => l.asset_class === "crypto" || l.asset_class == null) ? PERIODS_PER_YEAR_CRYPTO : PERIODS_PER_YEAR_TRADITIONAL;
}
```
Existing in-repo use to mimic for the per-key derivation: `liveBaselineMetricsFromPerKeyDailies` in `src/lib/queries.ts` (main) maps `asset_class: assetClassForExchange(exchangeByApiKeyId[apiKeyId])` then `blendPeriodsPerYear(strategies)`.

**COPY, EXCEPT:** `blendPeriodsPerYear([])` returns 252 (its comment says "no guard needed"), and `annualizationPeriods(null)` also returns 252. A legacy payload with no roster would silently move every crypto book to sqrt(252). The helper must guard first: absent, null or empty roster returns `"crypto"`; a roster id with no exchange row maps to `asset_class: null` (so the blend reads it as crypto); only an all-`"traditional"`, all-known roster returns `"traditional"`. One test per arm: pure MT5 -> traditional/252; MT5 + any crypto -> crypto/365; MT5 + unknown-exchange id -> 365; empty/absent roster -> 365. Do NOT add a local `365`/`252` literal (`annualization-census.test.ts` would need an entry; calling `blendPeriodsPerYear` needs none).

---

### 7. `src/lib/factsheet/allocator-portfolio-payload.ts` (service, transform) - PR-B

**Analog:** the same file (main). Three edits, each at a symbol:

- Retire `export const ALLOCATOR_PORTFOLIO_ASSET_CLASS = "crypto" as const;` (~L22) and its two readers: the builder's `assetClass: ALLOCATOR_PORTFOLIO_ASSET_CLASS` (~L140) and `AlphaBetaDecomposition.tsx`. Replace with an optional `assetClass?: "crypto" | "traditional"` on `AllocatorPortfolioMetadata`; absent resolves through the helper's empty-roster answer (crypto), so the ~24 existing call sites compile and print today's 365.
- Stamp: `computedAt: meta.computedAt ?? new Date().toISOString()` (~L119) becomes `meta.computedAt ?? NEVER_COMPUTED_STAMP` (import from `./never-computed-stamp`, the only file holding the literal; `FactsheetPayload.computedAt` stays a non-null string).
- Caller: `AllocationDashboardV2.tsx` passes `computedAt: analytics?.computed_at ?? null` (~L202); repoint to `derivedCurveComputedAt` (C2 in UI-SPEC: two retirements).

**Do NOT add `recordObservations` to the builder** (RESEARCH Pitfall 7: it flips `figureRecord.crypto` for pure-MT5 books onto the 60-observation rule and changes the withheld copy).

**Test analog:** `src/lib/factsheet/allocator-portfolio-payload.test.ts` (main) and the Terms-row idiom of `src/app/factsheet/[id]/v2/never-computed-date.test.tsx` (main): `withComputedAt(...)`, `renderTerms`, `termsComputedCell(container)` finding the `dt` `Factsheet computed`. For the fake-clock arm use `vi.useFakeTimers(); vi.setSystemTime(...)` and assert no date from the clock prints in the Terms row or the caption.

---

### 8. `src/lib/queries.ts` (service, request-response) - PR-B, 289-gated

**Analog:** 289's wiring in the same function (289@1e1e3791f; read `git show phase-289-bookaum:src/lib/queries.ts`). Anchor on symbols: `MyAllocationDashboardPayload` (field next to `derivedCurveComputedAt: string | null;`, main ~L3248; 289 adds `keyTerminals?: KeyTerminal[] | null;` ~L3400), `derivePhase07Fields` (main ~L5052), its `Pick<MyAllocationDashboardPayload, ...>` return-type list (main ~L5120-5135; 289 adds `| "keyTerminals"` ~L5215), the body (289: `const keyTerminals = equityHistoryState === "ready" ? readKeyTerminals(derivedPayload, apiKeys) : null;` ~L5298), and BOTH return literals (289 ~L5435). The new fields (`keyContributions`, `bookAssetClass`) must be added in all four places, optional on the type (`?:`) so cached or partial payloads compile, exactly as `keyTerminals?` is.

Main's analogous existing derivation to sit beside:
```ts
const derivedCurveComputedAt =
  curveForSource !== null ? (derivedRow?.computed_at ?? null) : null;
```
Compute `bookAssetClass` from `readReturnLegs(derivedPayload)` joined to `apiKeys` (`apiKeys` is every key of the user, no active filter: `getUserApiKeys`; soft-disconnected and revoked keys are present, and 294's tombstone keeps `exchange`). Gate on `equityHistoryState === "ready"` like `keyTerminals`.

`liveBaselineMetricsFromPerKeyDailies` call (main ~L6160) stays: Scenario still reads `liveBaselineMetrics`.

---

### 9. `src/app/(dashboard)/allocations/components/GlancePanel.tsx` (component, request-response) - PR-B, 289-gated

**Analog:** the file on `289@1e1e3791f` (props `aum`, `derivedCurveComputedAt`, `strategyRows`; `AumRow`), over main for the `Cell`/`Group` idiom (symbols `Cell`, `Group`, `GlancePanel`). Plan against main and rebase after 289 lands.

Current main shape to rewrite (symbols, not lines; excerpt ABRIDGED, several lines omitted):
```tsx
const figures = liveBookFigures(liveBaselineMetrics);
const ytd = allKeysStale ? null : figures.ytdTwr;           // stops: OI-11, the glance prints what the factsheet prints
const noLiveFigures = noteBelow && !allKeysStale && figures.seriesEndDay === null;
const noFiguresPointer = (value, withheld = false) => value === null && noLiveFigures && !withheld
  ? <span className="sr-only">No live figures yet. See the note below.</span> : null;
const sharpeContent = sharpeWithheld ? annualizedCell("—", figures.sharpeState, figures.sharpeRecord)
  : sharpe === null ? "—" : annualizedCell(formatNumber(sharpe, 2), figures.sharpeState, figures.sharpeRecord);
...
<Group title="Return"> <Cell label="YTD TWR" term="twr" testId="glance-ytd" value={<>{formatPercent(ytd)}{noFiguresPointer(ytd)}</>} tone={valueColorClass(ytd, 100)} />
<Cell label="Max DD 12m" term="max_drawdown" termContext="last12m" testId="glance-maxdd" ... tone={valueColorClass(maxDdShown, 100, true)} />
<p className="border-t border-border px-4 py-2 text-micro text-text-muted">{BOOK_FIGURES_SERIES_CAPTION}</p>
```
**Edits:** group titles `Return` / `Return · USD`, `Risk` / `Risk · USD` (UI-SPEC OI-13); values from `bookGlanceFigures(factsheetPayload)` (new file, section 10) printed with `formatSignedPercent(v, 1)` / `formatUnsignedPercent(v, 1)` and tones `signTone(v, 1, 100)` / `drawdownTone(v, 1, 100)` (`src/lib/factsheet/display-sign.ts`, main); Sharpe keeps `annualizedCell(formatNumber(sharpe, 2), ...)` with the gate state from `payload.figureRecord` (C9: not the `LIVE_BASELINE_PERIODS_PER_YEAR` record); keep `isImpossibleDrawdown` from `./KpiStrip`; caption becomes the S4 string with `formatDayTime(derivedCurveComputedAt)` (and the first sentence only when absent); the `stamp` first half reads the factsheet payload's last date instead of `figures.seriesEndDay` (OI-14). The new prop is the one `FactsheetPayload | null` (or the derived figures), not another baseline.

**Note:** `liveBaselineMetrics` stays on the dashboard payload for Scenario (`ScenarioComposer.tsx`); only the glance stops reading it.

---

#### 9b. Parity and freshness tests: copy the harness, EXCEPT two mocks (the obvious copy is a trap)

**Analog:** `GlancePanel.test.tsx` (main) mocks the heavy Overview children (`InsightStrip`, `./AlertBanner`, `../widgets/performance/EquityChart`, `factsheet-context`) AND two things that would make the new gate unable to fail:
```tsx
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({ FactsheetBody: () => <div data-testid="mock-factsheet-body" /> }));
vi.mock("@/lib/factsheet/allocator-portfolio-payload", () => ({ buildAllocatorPortfolioFactsheetPayload: () => null }));
```
**Copy, except:** keep the child mocks, DROP those two. With the builder mocked to `null` the glance reads no payload, prints dashes, and the PROOF-01 neuter (point the glance back at `liveBaselineMetrics`) cannot go RED. Render the real `FactsheetBody` and the real builder as `src/app/factsheet/[id]/v2/FactsheetView.kpistrip.test.tsx` (main) does (`buildAllocatorPortfolioFactsheetPayload` -> `FactsheetProvider` -> `FactsheetBody`, with its `localStorage` stub installed per test, `vi.mock("@/lib/sentry-capture", ...)`). Use a payload where the two engines DISAGREE on purpose (RESEARCH Code Examples), and for the freshness test set a fake clock to a known day and assert no date from it prints in the `Factsheet computed` Terms row (`never-computed-date.test.tsx`: `termsComputedCell`) or the glance caption.

---

### 10. `src/app/(dashboard)/allocations/lib/book-glance.ts` (NEW; utility, transform) - lib only

**Analogs:** `liveBookFigures` in `lib/book-figures.ts` (main) for the return shape and null-tolerance doc style; `windowView` in `src/app/factsheet/[id]/v2/basis-context.tsx` (main, export `windowView(view, startIdx, endIdx)`) for the trailing-year drawdown; `src/lib/figure-gate.ts` (`gateAnnualized`, `gatedValue`) for the Sharpe gate; and `compute.ts` for the 12m cutoff.

The cutoff to mirror, so glance and factsheet agree (`src/lib/factsheet/compute.ts`, symbols `offsetDays`, `ytdCutoff`, `windowReturn`, `recordCoversWindow`):
```ts
const ytdCutoff = new Date(`${lastYear}-01-01T00:00:00Z`); ytdCutoff.setUTCDate(0);
const offsetDays = (days: number) => { const d = new Date(lastDate); d.setUTCDate(d.getUTCDate() - days); return d; };
const windowReturn = (cutoff: Date): number | null => recordCoversWindow(dates, cutoff) ? returnFrom(cutoff) : null;
// returnFrom: if (new Date(dates[i]) > cutoff) c *= 1 + rets[i];
```
Read `payload.strategyMetrics.ytd` directly (do not recompute it; it is already `null` when the series starts mid-year, C11/OI-17) and `windowView(...).strategyMetrics.max_dd` for 12m; `windowView` withholds below 2 observations (`short-slice`). `windowView` re-runs `deriveSeriesBundle` (contains a bootstrap), so the caller memoises once per payload (RESEARCH Pitfall 5; cost unmeasured). The pure function takes the payload as an argument; never read the clock.

RESEARCH's `bookGlanceFigures` sketch (Pattern 3) is the starting body. Place the `useMemo` ABOVE the `if (gate === "no_eligible_key")` early return in `AllocationDashboardV2` (rules of hooks), next to the `factsheetPayload` memo.

---

### 11. `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx` (component) - PR-B/C/D, 289-gated

**Analog:** the file on `289@1e1e3791f` (destructures `keyTerminals = null`, `derivedCurveComputedAt = null`; `strategyRows` memo; `<GlancePanel ... derivedCurveComputedAt strategyRows />`; `<AumByStrategyTable ... totalYtdTwr={...}>`). Main symbols to edit: the `factsheetPayload` `useMemo` (builder call with `computedAt: analytics?.computed_at ?? null`, ~L194-225), the `<GlancePanel liveBaselineMetrics=... />` mount (~L301), the `FactsheetBody ... hideHeader hideFooter` mount (~L364), `<section id="risk">` heading (~L400).

289's `totalYtdTwr` line to repoint (symbol `totalYtdTwr`):
```tsx
totalYtdTwr={allKeysStale ? null : liveBookFigures(props.liveBaselineMetrics).ytdTwr}
```
becomes the glance YTD value from `bookGlanceFigures` (no `allKeysStale` collapse: OI-11), and add `keyContributions` and the departed-sum inputs. Risk heading: copy the glance header's idiom for the `Risk · USD` stamp, `flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1` with `<p className="text-micro font-mono font-semibold uppercase tracking-[0.18em] text-text-muted">` (UI-SPEC S7 Place).

---

### 12. `src/lib/degrade-warnings.ts` (three new ids) - PR-C, 289-gated

**Analog (copy, except): 289's `allocation.aum-by-strategy.*` PROVENANCE entries, not a `degrade` entry** (289@1e1e3791f; symbols `allocation.aum-by-strategy.not-priced`, `.wallet-only`):
```ts
{
  id: "allocation.aum-by-strategy.not-priced",
  surface: "my-allocation",
  class: "provenance",
  scope: "key_day",
  action: null,
  text: (a: { day: string }): DegradeSegment[] => [`not priced for ${formatCloseDay(a.day)}`],
},
```
Why: the registry judge (`judgeEntry` in `src/lib/degrade-warnings.test.tsx`, main) requires, for `class: "degrade"`, an action id (`a degrade entry needs an action id`), that every key label and day in the sample appear in the text, and that scope is not `none`/`recipient`. UI-SPEC says all three new ids carry no action (link none), so they cannot be `degrade`. Use `class: "provenance"`, `action: null`, scope `key` (for `no-returns-excluded`) / `key_day` (for `not-priced-excluded`) as 289 did, and add a `judgeRegistry` sample per id (the judge returns `no fixture sample` otherwise). `allocation.risk.decomposition-pending` has no key: scope `none` with class `in_progress` or `empty` (compare `allocation.first-sync`: `class: "in_progress", scope: "none", action: null`, which has no `text`). As printed, `judgeEntry` has no rule against a text-bearing non-`degrade` entry at scope `none` (its `none`/`recipient` refusal sits inside the `degrade` branch), so a `provenance` or `empty` entry with `text` is accepted; only `whole_history` scope is restricted (allowlist). Using `provenance` for `no-returns-excluded` / `not-priced-excluded` repeats the deviation 289-06 recorded in its SUMMARY (the class is the closest honest fit and the judge is not loosened): record it again in the 293 plan. Text uses `labelSegments(labels)` (main `labelSegments(labels: readonly string[]): DegradeSegment[]`) and `formatCloseDay` for `{day}`. Render through `DegradeLine` + `degradeSegments(id, args)` (`src/components/degrade/DegradeLine.tsx`; mount pattern in `AllocationDashboardV2.tsx`: `<DegradeLine id=... segments={degradeSegments("allocation.staleness", { day })} />`). `src/__tests__/degrade-warning-scan.test.ts` polices inline copy.

---

### 13. `.../widgets/lib/book-risk-input.ts` (utility, transform) - PR-C

**Analog:** the same file (main), symbol `perKeyStrategies`. Today:
```ts
const equity = new Map<string, number>();
for (const h of payload.holdingsSummary ?? []) { ... equity.set(h.api_key_id, (equity.get(h.api_key_id) ?? 0) + (holdingEquityContributionLocal(h) ?? 0)); }
...
out.push({ strategy_id: keyId, alias: name, current_weight: Math.max(0, equity.get(keyId) ?? 0), strategy: { id: keyId, name, strategy_analytics: { daily_returns: returns } } });
```
Replace the holdings `equity` map with `payload.keyTerminals` (`levelUsd` by `apiKeyId`). Keep the `contributing` filter, empty-series skip, `apiKeyLabelById` label with `CONNECTED_KEY_FALLBACK_NAME`. Copy `bookRiskInput`'s override-only-what-you-own contract (`...payload`, then `strategies`, `analytics`, `compositeReturns`).

**Key-set rules (UI-SPEC wins over CONTEXT, record the delta in the plan):** terminals present: the decomposition set = key with a terminal AND a non-empty series; the correlation set = every S2 key with a non-empty series (a not-priced key stays in the matrix, out of the decomposition). Terminals absent (`keyTerminals` null): the shipped set is unchanged for correlation, and decomposition shows the pending line for 2+ keys, one bar at 100% for one key. Because both widgets read the one adapter's `strategies`, the adapter has to carry the weight-eligibility apart from the series-eligibility (a field the decomposition reads, such as a `null`/absent `current_weight` meaning "no capital weight", rather than 0).

**The failing-first test is available without UI** (RESEARCH Q6): `bookRiskInput(payload)` on a fixture with a terminal split 60,000 / 40,000 and holdings rows only for the first; today `strategies[1].current_weight === 0`. Extend `book-risk-input.test.ts` using its `perKeyPayload()` fixture and `holding(...)` helper; the arm "weights each key by its equity share ... clamped at 0" (asserts `1250` / `0`) is superseded and must go RED by design first.

---

### 14. `.../widgets/risk/RiskDecomposition.tsx` (component, transform) - PR-C

**Analog:** the same file (main), symbol `RiskDecompositionInner`. Excerpts to change:
```tsx
const weight = s?.current_weight ?? 0;
...
const totalWeight = strategies.reduce((s, st) => s + st.weight, 0);
const weights = totalWeight > 0 ? strategies.map((s) => s.weight / totalWeight) : strategies.map(() => 1 / strategies.length);   // retire: C6
...
if (chartData.length === 0) { return (<div className="flex h-full items-center justify-center text-sm" style={{ color: "#64748B" }}>No strategy data for risk decomposition</div>); }
```
Keep: `useMemo`, `buildCovMatrix`, `computeRiskDecomposition(weights, covMatrix)`, `formatRiskContribution`, `riskContributionFill`, the Recharts block (`accessibilityLayer={false}`), `withWidgetBoundary(riskWidgetDataSchema, RiskDecompositionInner, { area: "risk-decomposition" })`. The empty-state container's classes are the one to reuse for the `allocation.risk.decomposition-pending` line (UI-SPEC: "its shipped empty-state container"). A zero or non-finite capital sum prints the shipped `No strategy data for risk decomposition`, never equal weights.

**Weight table (no code analog inside this widget):** copy the table idiom from `AumByStrategyTable.tsx` (289@1e1e3791f): `<ResponsiveTable label="...">` around `<table className="w-full text-caption">` with the header-row classes `text-micro font-mono font-semibold uppercase tracking-[0.14em] text-text-muted`, `<th scope="col">`, body rows `border-b border-border/50 last:border-0`, figure cells `font-mono tabular-nums text-text-primary`. `ResponsiveTable` import: `@/components/ResponsiveTable` (exists on main as `src/components/ResponsiveTable.tsx`). Weight: `formatPercent(w, 1, { signed: false })` (`src/lib/utils.ts`, main). Risk contribution: the file's own `formatRiskContribution`. Sort by capital share descending then label ascending (the bars follow).

**How the widget learns terminals-absent and which keys were left out:** `bookRiskInput` spreads the whole payload (`{...payload, strategies, analytics, compositeReturns}`) and `riskWidgetDataSchema` is `.loose()` at the top level, so `keyTerminals` (and any excluded-key list the adapter adds) already reaches `RiskDecomposition` as `data` without touching `widget-data.ts`. Declare what the widget reads with the same widget-local pattern `AlphaBetaDecomposition.tsx` uses (`riskWidgetDataSchema.extend({...}).loose()` with the eslint-disable comment verbatim, section 16), and wrap the component with that schema; `widget-data.ts` stays unchanged and no other widget's contract moves (its header comment states that rule). Decide the adapter output once: prefer carrying `keyTerminals` through and an explicit excluded-keys list computed in `bookRiskInput`, so the widget never re-derives S2 membership.

**Test analog:** `RiskDecomposition.names.test.tsx` (main): the `vi.mock("recharts", ...)` that clones `ResponsiveContainer` with a fixed size, `vi.mock("@/lib/sentry-capture", ...)`, `afterEach(cleanup)`, the `base = { timeframe: "1YTD" as TimeframeKey, width: 0, height: 0 }` props, and the `series(seed)` generator. The SC-4 test reads the weight TABLE (Recharts renders no tooltip in jsdom), and must fail first on today's holdings-weighted code (weight `0.0%`).

---

### 15. `.../widgets/risk/CorrelationMatrix.tsx` (component) - PR-C

**Analog:** the same file (main), symbol `CorrelationMatrixInner`. Key set is already whatever `data.strategies` carries (the compute-from-returns path loops `data.strategies` and keeps those with `dr.length > 0`), so the key-set change lives in the adapter (section 13), not here. Only change: one muted caption under the 1x1 matrix. `names.length === 0` keeps `No correlation data available`. There is NO named constant for the 2-day overlap floor: it is the literal `if (n < 2) return null;` inside `pearson` in `src/lib/return-stats.ts` (main; `alignedPair` in `CorrelationMatrix.tsx` only aligns dates). UI-SPEC says read the floor from the code and never retype it, so the plan must either export a constant from `return-stats.ts` that `pearson` and the caption both use (a one-line, behaviour-neutral edit) or pin the caption's number with a test that calls `pearson([1],[1])` and expects `null`. Decide it in the plan; do not hand-type `2` in JSX unpinned. Wrapper is `<div className="flex flex-col gap-3" data-testid="correlation-matrix">`; put the caption inside it.

---

### 16. `.../widgets/attribution/AlphaBetaDecomposition.tsx` - PR-B

**Analog:** the same file (main). Symbols `alphaBetaWidgetDataSchema` and `BOOK_PERIODS_PER_YEAR`:
```ts
export const alphaBetaWidgetDataSchema = riskWidgetDataSchema
  .extend({ equityHistoryState: z.string().optional(), equityDailyReturns: z.array(bookDailyReturnSchema).optional(), btcBenchmarkPrices: btcBenchmarkPricesSchema.nullable().optional() })
  .loose(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: ...
const BOOK_PERIODS_PER_YEAR = annualizationPeriods(ALLOCATOR_PORTFOLIO_ASSET_CLASS);
```
Add `bookAssetClass: z.enum(["crypto","traditional"]).optional()` to the `.extend`, keep `.loose()` and its eslint-disable comment verbatim, and derive the period count per render from the widget `data` (absent -> crypto/365, the helper's answer), replacing the module-level constant. `BOOK_PERIODS_PER_YEAR` is used at two sites (the `periodsPerYear` build arg and `jointMetrics(strat, bench, 0, BOOK_PERIODS_PER_YEAR)`); both must read the same derived value. Remove the `ALLOCATOR_PORTFOLIO_ASSET_CLASS` import.

---

### 17. `.../components/AumByStrategyTable.tsx` (Contribution YTD column) - PR-D, 289-gated, NOT ON MAIN

**Analog:** the same file on `289@1e1e3791f` (symbols `ReturnYtdCell`, `toneClass`, `NO_RETURN_SR`, the `<thead>` header cells, `<tfoot>` Total row, `roundingCaption`). Edit only after 289's UI PR is on main.

Header to copy (between `Return YTD` and `Priced through`):
```tsx
<th scope="col" className="px-4 py-3 text-right font-semibold">Return YTD</th>
```
Cell to copy, with the founder's sr-only pattern (`NO_RETURN_SR`):
```tsx
if (value === null) { return (<>—<span className="sr-only">{NO_RETURN_SR}</span></>); }
<span data-testid="aum-return-ytd" className={toneClass(value)}>{formatPercent(value, 1)}</span>
```
`toneClass` is `signTone(v, 1, 100)` -> `text-positive` / `text-negative`. For points use `formatFixedSigned(v, { dp: 1, scale: 100, suffix: " pts", plus: true })` (main, `display-sign.ts`), wrapped in ONE helper beside the table's other formatters (UI-SPEC: never inline at two sites). New sr-only text `No contribution to show for this year yet.` is a NEW constant next to `NO_RETURN_SR` (do not reuse `NO_RETURN_SR`: OI-8).

Caption to copy: the rounding caption `<p data-testid="aum-rounding-caption" className="mt-4 text-caption text-text-muted">`; the departed caption goes above it with the same `mt-4`, then a 4px gap (`mt-1`) to the rounding caption. `totalYtdTwr` already exists as a prop (289), so the Total Contribution reads the same value, which makes "Total = glance" structural.

**Column absent vs empty:** render the column only when the contributions reader returns present (not absent); UI-SPEC state table.

**Test analog:** `AumByStrategyTable.test.tsx` (289).

---

## Shared Patterns

### Defensive reader for worker-written JSONB
**Source:** `readKeyTerminals` (`src/lib/aum-breakdown.ts`, 289) and `readFailingKeyExits` (`src/lib/queries.ts`, main).
**Apply to:** `book-performance.ts` readers (with the three "copy, except" deviations in section 4).
Finite numbers, strict calendar days, counts-only `console.error` + `captureToSentry` with a `tags: { op: ... }`, `level: "warning"`, never an id or amount in the message.

### Counts-only logging and refusal (T-115-05)
**Source:** `compose_allocator_equity` logger/`NavReconstructionError` messages (`analytics-service/services/allocator_equity_compose.py`, main).
**Apply to:** the Carino refusal arm and any new compose warning.

### Additive payload field + byte pin
**Source:** `"key_terminals": key_terminals,` in the payload literal and `_stable` in `test_allocator_equity_writer_basis.py` (main).
**Apply to:** every new compose field. Never re-pin `_FIELDLESS_STITCHED_SHA256`.

### One venue to clock rule
**Source:** `assetClassForExchange` / `blendPeriodsPerYear` in `src/lib/closed-sets.ts` (main).
**Apply to:** `bookAssetClass` only. No second 365/252 ternary anywhere.

### Copy through the registry
**Source:** `degradeSegments` + `DegradeLine` (`src/lib/degrade-warnings.ts`, `src/components/degrade/DegradeLine.tsx`, main).
**Apply to:** the three new S7 lines. Fixed captions (departed-keys sentence, S4 caption) are fixed JSX like `aum-rounding-caption`, not registry lines (UI-SPEC).

### PROOF-01 neuter record
**Source:** `.planning/phases/290-*/290-01-SUMMARY.md` method: `cp` the file to a byte backup under the scratchpad (outside the repo), apply the neuter, run the command, take the first RED lines, `cp` back, `cmp` (silent = identical), re-run GREEN. No neuter in a commit. Planned neuters are RESEARCH "Wave 0 Gaps" items (1)-(7).

### Tests that move by design (supersede, record RED first)
`GlancePanel.scenario-parity.test.tsx` (RED by design, G3), `GlancePanel.test.tsx` (caption pin on `BOOK_FIGURES_SERIES_CAPTION`, baseline-fed cases), `AllocationDashboardV2.rebuilding.test.tsx`, `MissingDataMessage.test.tsx`, `HoldingsTabPanel.positions-header.test.tsx`, `src/__tests__/copy-census.test.ts` (names `GlancePanel.tsx`), `degrade-warnings.test.tsx`, and the `book-risk-input.test.ts` holdings-weight arm. Grep every census before moving a string.

## No Analog Found

| File / logic | Role | Data Flow | Reason |
|---|---|---|---|
| Carino linking (coefficients `k_t = ln(1+r_t)/r_t`, `K = ln(1+R)/R`, analytic limit near 0, refusal arm) | utility (math) | transform | Nothing in the repo links contributions. `mwr_and_dietz_from_ledger` is a money-weighted scalar, a different method. Use RESEARCH Pattern 2 and Pitfall 3 (probe-verified; threshold 1e-12 is an `[ASSUMED]` design choice). The oracle is the sum identity, not the formula. |
| Weight table inside a Recharts widget | component | transform | `RiskDecomposition` renders a chart only (C4). The table idiom comes from `AumByStrategyTable` (289); the widget-embedded placement is new. |
| One-strategy correlation caption (`Correlations appear once your allocation holds a second strategy. ...`) | component | transform | No caption under `CorrelationMatrix` exists; the 1x1 matrix already falls out of the compute path. Read the floor from `alignedPair`/`pearson`, never retype it. |
| Stored contributions field name and entry shape | config | n/a | UI-SPEC and CONTEXT leave names to the planner (`key_contributions: [{api_key_id, contribution_ytd, ytd_from}]` and a roster, RESEARCH calls it `return_legs`). Closest shape: `key_terminals` entries and the `no_capital_exited_keys` list (`{api_key_id, reason, day}`). |

## Metadata

**Analog search scope:** `analytics-service/services/allocator_equity_compose.py`, `analytics-service/tests/test_allocator_equity_*`, `src/lib/{closed-sets,queries,degrade-warnings,factsheet/*}`, `src/app/(dashboard)/allocations/**`, `src/app/factsheet/[id]/v2/*`, `src/__tests__/*literal-pin*`, and the unpushed branch `phase-289-bookaum` for `aum-breakdown.ts`, `AumByStrategyTable.tsx`, `GlancePanel.tsx`, `AllocationDashboardV2.tsx`, `queries.ts`, `degrade-warnings.ts` (289 backend is already on main: its compose writer and `test_allocator_equity_terminals.py` are read from main).
**Files scanned:** ~45 (read in full or by symbol range; no range read twice).
**Main drift check:** `git rev-list --count HEAD..origin/main` = 0 (HEAD contains origin/main `90cd312ce`); #1563 (`65c49ca2f`, in HEAD) touches none of `allocator_equity_compose.py`, `queries.ts`, `degrade-warnings.ts` (`git show --name-only`). The 289 branch tip is `1e1e3791f` (RESEARCH cited `b4d2760c0`): re-diff the conflict map (RESEARCH Q7) at plan time.
**Planner flags (conflicts surfaced, Rule 7):**
1. CONTEXT says the correlation matrix covers the decomposition's key set; UI-SPEC (later, measured) says S2 keys with a series. Mapped to UI-SPEC.
2. CONTEXT's "legs derived from the stored payload, no persisted contract" was corrected in RESEARCH Q4 (a roster field is persisted); `book-performance-literal-pin` covers it.
3. The `mt5-parity-surfaces.test.ts` surface `allocations_live_baseline` no longer describes the Overview glance after PR-B: a question for the 155.2 owner, not a 293 edit.
**Pattern extraction date:** 2026-12-21

# Phase 285: UPKEEP - Pattern Map

**Mapped:** 2026-12-07
**Files analyzed:** 27 lint files + 8 UPKP-03/04 files (ratelimit pin test is the only new file)
**Analogs found:** 11 in-repo analogs; 1 idiom has NO in-repo analog (`useEffectEvent`)

All analog paths below were checked with `git ls-files` (tracked). This is a fix-in-place phase: the closest analogs are the repo's own earlier fixes for the same react-hooks rules. RESEARCH.md `P1`-`P10` stay the recipe; this file adds the house-style excerpt to copy for each.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `ScenarioComposer.tsx` (19) | component | state sync + decl-order | `useScenarioState.ts:280-286` (P3), FactsheetView `nowMs` (P10) | role-match |
| `MatchQueueIndex.tsx`, `MatchEvalDashboard.tsx`, `AllocatorMatchQueue.tsx`, `ComputeJobsTable.tsx`, `KeyPermissionBadge.tsx`, `PortfolioImpactPanel.tsx`, `ApiKeyManager.tsx`, `OutcomesWidget.tsx` | component | request-response (fetch in effect) | `MonteCarloSection.tsx:109-134` (cancelled flag + setState only in async callbacks), `WizardClient.tsx:468-472` | role-match |
| `BridgeDrawer.tsx`, `ContributionWizardOverlay.tsx`, `CsvUploadStep.tsx`, `MandateSlider.tsx`, `MetadataStep.tsx` (refusal mirror) | component | prop-to-state sync | `useScenarioState.ts:280-286`, `AllocatorExchangeManager.tsx:1325-1331` | exact (P3) |
| `FactsheetView.tsx:2782` `useShareMode` | hook | URL read | `src/hooks/useMediaQuery.ts` (uSES) | exact (P5) |
| `EquityChart.tsx` / `ComputeJobsTable.tsx` / `KeyPermissionBadge.tsx` / `AllocatorMatchQueue.tsx` `Date.now()` | component | purity | `FactsheetView.tsx:1918` | exact (P10) |
| `cross-tab.ts`, `WizardClient.tsx:641`, ScenarioComposer `onRegisterOpenRef` | hook/component | ref write in render | none in repo for `useEffectEvent`; see No Analog | no analog |
| `discovery/layout.tsx`, `recommendations/page.tsx`, `factsheet/[id]/v2/page.tsx` | server component | request-response | recipe only (P9) | none (in-file) |
| `src/lib/ratelimit-wire.test.ts` (NEW, name is planner's choice) | test | request-response (fetch stub) | `route.seam.test.ts` fetch stub + `afterEach` unstub; `tests/redis/seam-breaker.redis.test.ts` header | role-match |
| `public/.well-known/security.txt`, `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` | config/docs | n/a | latest CHANGELOG entry, `SECURITY-TXT-EXPIRES-01` | exact |
| `.github/dependabot.yml` | config | n/a | itself (lines 74-79) | exact |

## Pattern Assignments

### Derive/adjust during render, P3 (BridgeDrawer, ContributionWizardOverlay, CsvUploadStep, MandateSlider, MetadataStep refusal mirror, ScenarioComposer `windowTouched`, StrategyTable)

**Analog:** `src/app/(dashboard)/allocations/hooks/useScenarioState.ts` lines 275-286 (a prior fix for the SAME rule, comment names the lint):
```tsx
const [mismatchDismissed, setMismatchDismissed] = useState(false);
// ... React's "adjust state on a prop change during render" idiom
// (https://react.dev/learn/you-might-not-need-an-effect) rather than an
// effect, which the react-hooks/set-state-in-effect lint forbids.
const [prevAllocatorId, setPrevAllocatorId] = useState(allocatorId);
if (prevAllocatorId !== allocatorId) {
  setPrevAllocatorId(allocatorId);
  setMismatchDismissed(false);
}
```
**Second analog:** `src/components/exchanges/AllocatorExchangeManager.tsx` lines 1325-1346 (same shape with a functional `setKeys` merge; keep its NEW-C29-02 comment style: cite the lint rule and the behaviour the old effect preserved).

House conventions to copy: a `prevX` state beside the state it guards; the comment names `react-hooks/set-state-in-effect`; the guard compares against the previous prop value, never against the derived state.

### Lazy clock, P10 (EquityChart x2, ComputeJobsTable, KeyPermissionBadge, AllocatorMatchQueue)

**Analog:** `src/app/factsheet/[id]/v2/FactsheetView.tsx` lines 1912-1918 (and 2085):
```tsx
// Hooks must run unconditionally ... The initializer runs once per mount so render
// stays pure — Date.now() inline would be flagged impure-in-render.
const [nowMs] = React.useState(() => Date.now());
```
Where the age must advance (ComputeJobsTable 10 s refresh, AllocatorMatchQueue): destructure the setter and call `setNowMs(Date.now())` right after the data lands (inside the async callback, after the await), as RESEARCH P10 says. Test pin precedent: `FactsheetView.trade-fetch-line.test.tsx:43` fakes the clock so the lazy initialiser reads the pinned instant; copy that for any component test that asserts relative times. Do NOT use `useMemo(() => Date.now())` or a `nowMs()` helper (RESEARCH: rejected or laundering).

### uSES for URL/window reads, P5 (`useShareMode` in FactsheetView)

**Analog:** `src/hooks/useMediaQuery.ts` lines 1-30 (whole file):
```tsx
import { useCallback, useSyncExternalStore } from "react";
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === "undefined") return () => {};
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    [query],
  );
  const getSnapshot = useCallback(() => { /* window read */ }, [query]);
  const getServerSnapshot = useCallback(() => false, []);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
```
For `useShareMode`: subscribe to `popstate`, snapshot `new URLSearchParams(window.location.search).get("share") === "1"`, server snapshot `false` (keeps first paint identical). Other uSES users for reference: `AllocationContext.tsx`, `BackLink.tsx`, `DashboardChrome.tsx`.

### Fetch in effect with cancel flag, P2 (the 8 async loaders)

**Analog:** `src/app/(dashboard)/allocations/components/MonteCarloSection.tsx` lines 103-134: setState occurs ONLY inside async callbacks gated by `if (!cancelled)`, teardown sets `cancelled = true`; result is keyed to its input (`setRun({ src: portfolioDaily, value })`, state derived in render, "no stale idle/computing to store") which is exactly P4. Second analog `WizardClient.tsx:468-472`:
```tsx
useEffect(() => {
  let cancelled = false;
  (async () => {
    try {
      const loaded = await loadWizardState();
      if (cancelled) return;
      ...
```
**Starting point to change:** `MatchQueueIndex.tsx:46-77` (`load` = `useCallback` that begins `setLoading(true); setError(null)`, called by the effect at :80-82 `useEffect(() => { load(); }, [load])` and by retry handlers). Target shape is RESEARCH "Code Examples P2" (verified, 3/3 tests). Copy its error/loading semantics unchanged: 503 migration message, `body.error ||` fallbacks, `finally { setLoading(false) }` (guard with `!cancelled`).

Caution for AllocatorMatchQueue (H risk): 11 tests pin `await load()`; read `AllocatorMatchQueue.test.tsx` first and keep an awaitable `load()` for handlers.

### Ref write in render (cross-tab.ts, WizardClient `stepRef`, ScenarioComposer `onRegisterOpenRef`)

**Starting point:** `src/lib/storage/cross-tab.ts` lines 233-239:
```tsx
const codecRef = useRef(codec);
codecRef.current = codec;
const keyRef = useRef(key);
keyRef.current = key;
const enabledRef = useRef(enabled);
enabledRef.current = enabled;
```
Replacement per RESEARCH: one `useEffect` declared FIRST assigning the refs; the lazy `useState` bootstrap at :249 then reads `key`/`codec` directly instead of `keyRef.current`.

**No in-repo `useEffectEvent` analog** (`grep -rn useEffectEvent src` returns nothing). The executor introduces the first one for WizardClient and ScenarioComposer; copy the RESEARCH P6 snippet and import `useEffectEvent` from `react` (verified present in React 19.3.1; the rule accepts it). House comment style: name the rule (`react-hooks/refs`) as `useScenarioState.ts:277` does for its rule.

### error-boundaries, P9 (discovery/layout, recommendations/page, factsheet/[id]/v2/page)

No analog; the pattern is in-file. Tests to cite: the 5 `recommendations/page.*` tests (fail-closed gate), 12 `factsheet/[id]/v2/page.*` tests. `discovery/layout.tsx` has none: add a narrow test or cite recommendations (RESEARCH Wave 0). Keep the single `if (!attestedAt)` gate as the only fail-closed return.

---

### NEW `src/lib/ratelimit-wire.test.ts` (test, request-response with stubbed fetch)

**No existing test drives a REAL `@upstash/redis` client with a stubbed `fetch`.** Every unit test either mocks both packages (`src/test/helpers/upstash-breaker.ts`, `fakeRedisFor` / `fakeRatelimitFor`; hand-typed `FAKE_THRESHOLD` at line 123, independence rule in its header) or runs against real Redis through SRH (`tests/redis/seam-breaker.redis.test.ts`, ZERO module mocking, runs under `vitest.redis.config.ts`, uses `Redis` + `Ratelimit` imported directly at lines 2-3). The pin test is therefore a hybrid; copy house style from three places:

1. **Imports/real client:** `tests/redis/seam-breaker.redis.test.ts:2-3` (`import { Ratelimit } from "@upstash/ratelimit"; import { Redis } from "@upstash/redis";`) with `new Redis({ url: "https://x.upstash.io", token: "t" })` (explicit options, not `fromEnv`, so the main suite's env deletions in ~20 files cannot affect it).
2. **Fetch stub + unconditional cleanup** (`src/app/api/admin/match/recompute/route.seam.test.ts:183-190`):
```ts
afterEach(() => {
  restoreFetchMock();
  // A leaked `vi.stubGlobal("fetch")` is this repo's known CI-only (Node 22)
  // failure cause. Unstub unconditionally, not just on the happy path.
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env = { ...ORIGINAL_ENV };
});
```
   Stub shape precedent: `src/app/api/keys/[id]/permissions/route.seam.test.ts:253` (`vi.stubGlobal("fetch", fetchMock)`).
3. **Oracle independence rule** (`upstash-breaker.ts` header, `tests/redis` "ORACLE RULE, BINDING"): the expected shebang `"#!lua flags=allow-key-locking"` and the host suffix cases are HAND-TYPED literals in the test; never import `KEY_LOCKING_SHEBANG` from `node_modules`. Fail loud: assert an explicit arm count, no `skipIf`.

Assertions (RESEARCH UPKP-03 + assumption A2, check it before relying): `*.upstash.io` client's first body is `["EVALSHA", <hash>, ...]`; after a `NOSCRIPT` answer the next is `["EVAL", "#!lua flags=allow-key-locking" + script, ...]`; `http://localhost:8079` client sends `["EVAL", <script without shebang>, ...]` and never EVALSHA. REST wire form (POST to base URL, `Authorization: Bearer`) is documented in `docs/runbooks/seam-breaker.md` (curl example near line 30). PROOF-01 neuter: flip the host to `localhost`, see RED, restore from a `cp` byte backup, `cmp`, GREEN.

Existing unit-test file that must keep passing but is not the template: `src/lib/ratelimit.test.ts` (mocks `Ratelimit` as `{ limit: vi.fn() }` cast, lines 190-230; `vi.stubEnv` + `vi.unstubAllEnvs()` for the token).

---

### `public/.well-known/security.txt`, test, TODOS, dependabot, CHANGELOG, VERSION

**security.txt target** (RESEARCH: `Expires: 2027-11-01T00:00:00.000Z`, keep `.000Z` style). Current line 10 `Expires: 2027-04-10T00:00:00.000Z`; edit only that line. `src/__tests__/security-txt.test.ts` already pins both bounds (`expect(at).toBeGreaterThan(now); expect(at).toBeLessThan(now + 365 * 24 * 60 * 60 * 1000)`); no test edit needed.

**TODOS `### SECURITY-TXT-EXPIRES-01`** (`TODOS.md:437`): title currently `... lapses on 2027-04-10 and nothing renews it (booked 2026-10-07, Phase 164.6.6.3.5)`. Re-date IN PLACE (do not delete): new Expires, new "Renew by 2027-10-01" trigger (the old line says `Renew by 2027-03-10`, one-month lead), add `re-booked 2026-12-08, Phase 285`. Keep the "What closing it means" paragraph. Add a dated note in the repo's `⛔ CORRECTED <date>` voice if the old wording is kept as lineage.

**TODOS deletions (whole-entry deletes, per the "TODOS.md holds open work only" rule):** `[DEPS-REACT-HOOKS-7.1-LINT]` (`TODOS.md:297`, a single `- [ ]` bullet) with the LINT PR; `### UPSTASH-RATELIMIT-KEY-LOCKING-01` (`TODOS.md:470`, ends before the `- [ ] [164.9.3.2.1-OQ1...` bullet) with the ratelimit PR. Name both ids in the CHANGELOG. Grep for other citations of each id and fix them in the same PR (the `.github/dependabot.yml` comment cites the second).

**dependabot.yml** (`.github/dependabot.yml:74-79`): remove the whole `ignore:` key (its only item is `@upstash/ratelimit`), including the 4-line comment block that begins `# @upstash/ratelimit is held at 2.0.8` and ends `# Remove this entry in the PR that adopts the new version.` The next sibling key is `groups:` (indent 4); leave it and its comment untouched.

**CHANGELOG entry shape** (`CHANGELOG.md:3` and `:21`): header `## [X.Y.Z.B] - YYYY-MM-DD — <name>`; one intro sentence naming the phase, requirement ids and commit/theme count; sections from this repo's vocabulary in the order the latest entries use (`### Security`, `### Fixed`, `### Tests`, `### Notes`, also `### Added/Changed/Removed`). Bullets are bold lead clause then detail, naming TODOS ids closed and recorded-not-fixed limits. Latest version at this checkout is `0.133.141.1` (`VERSION` is a single line `0.133.141.1`). VERSION and `package.json` `version` must be byte-equal 4-digit strings; never `npm version`; entry and bump go in the same `chore(release): vX.Y.Z.B — <name>` commit before push. Three ships, three entries; re-pick the version digit from origin/main before the single CI run.

The UPKP-03 entry MUST carry the caveats (CONTEXT specifics): a real Upstash instance (the local env's) accepted `#!lua flags=allow-key-locking`, NOT "PROD measured"; the `frontend-seam-redis` lane goes green on 2.2.4 without sending the flag (localhost host fails the `.upstash.io` / `.kv.vercel-storage.com` gate); `@upstash/redis` also moved to `^1.41.1` for the new peer. Never write the bracketed CI skip-trailer tokens anywhere in a commit or PR body.

## Shared Patterns

### Comment the rule by name
Prior fixes cite the rule they satisfy (`useScenarioState.ts:277` "react-hooks/set-state-in-effect lint forbids"; `FactsheetView.tsx:1914`; `useMediaQuery.ts` header "setState inside useEffect anti-pattern the React compiler complains about"). New fixes keep the original behavioural comments (e.g. B-27, 164.5.4-D3, NEW-C29-02) and add one line naming the rule.

### Unconditional test cleanup
`vi.unstubAllGlobals()` + `vi.restoreAllMocks()` in `afterEach` (recompute `route.seam.test.ts:183-190`) for any test touching `fetch`; `vi.unstubAllEnvs()` for env.

### Verify before and after
Per RESEARCH: react-hooks 7.1.1 scratch harness on the branch BEFORE the bump, then real `npx eslint --no-cache src/` (expect 0 errors, 4 warnings) and `npm run lint` after. Run the touched component's whole test directory after EVERY reorder (a flood of 1-4 ms failures is a render-time exception, RESEARCH Pitfall 3).

## No Analog Found

| File / idiom | Reason |
|---|---|
| `useEffectEvent` (WizardClient, ScenarioComposer, optionally cross-tab) | Zero uses in `src/`; use RESEARCH P6 snippet. |
| Fetch-stubbed real `@upstash/redis` test | No existing one; hybrid of the three sources above. |
| `discovery/layout.tsx` fail-closed gate test | No test exists; add narrow one or cite recommendations tests. |
| Server-component try/catch JSX hoist (P9) | In-file recipe only. |

## Metadata

**Analog search scope:** `src/hooks`, `src/lib`, `src/components`, `src/app/(dashboard)/allocations`, `src/test/helpers`, `tests/redis`, `src/app/api/**/route.seam.test.ts`, root docs (`TODOS.md`, `CHANGELOG.md`, `VERSION`), `.github/dependabot.yml`.
**Searches:** `useEffectEvent`, `useState(() => Date.now())`, `prev*`/`setPrev*` state, `useSyncExternalStore`, `let cancelled = false`, `stubGlobal("fetch"`, `new Redis(` / `Redis.fromEnv`.
**Pattern extraction date:** 2026-12-07

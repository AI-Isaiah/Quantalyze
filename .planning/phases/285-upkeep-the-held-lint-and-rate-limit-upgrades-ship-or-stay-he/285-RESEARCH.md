# Phase 285: UPKEEP - Research

**Researched:** 2026-12-07
**Domain:** ESLint react-hooks 7.1 compliance (LINT-01), @upstash/ratelimit 2.2.4 adoption (UPKP-03), security.txt renewal (UPKP-04)
**Confidence:** HIGH for LINT-01 and UPKP-04 (reproduced in this worktree); MEDIUM for UPKP-03 (source-read plus one local Redis probe; lane run on 2.2.4 not executed)

<user_constraints>
## User Constraints (from CONTEXT.md)

CONTEXT.md has no `## Decisions` heading; its decisions sit under `### Claude's Discretion`. Copied verbatim in substance:

### Locked Decisions (bound by requirement text and measured constraints)
- `eslint-config-next` version: pick the one matching the installed `next`, which the lockfile pins at 16.5.0. That means `eslint-config-next@16.5.0`, pinned exactly the way 16.3.8 is pinned today. Do not chase the latest release.
- LINT-01 sites are fixed at their root, following the React guidance for each rule: derive state instead of setting it in an effect, move ref reads out of render, keep render pure, and so on. They are never suppressed. Each fix changes component runtime behaviour, so every touched component's tests must run.
- No rule severity in `eslint.config.mjs` changes, and no new `eslint-disable` comment or file-scoped `off` block appears.
- UPKP-03 cannot close until the founder's PROD read comes back. (UPDATE from the orchestrating agent, 2026-12-07: the read came back, `{"result":1}` for both the flagged EVAL and the control. Research the SHIP branch only. Caveat to carry into any artifact: the founder used the repo's local env credentials, so "PROD's exact instance" is not independently confirmed. Write it as "a real Upstash instance (the local env's) accepts the flag", never "PROD measured".)
- Ship shape: split into separate PRs, so the wide lint diff does not hold the two small items in the merge queue. security.txt can ship alone and first.

### Claude's Discretion
All implementation choices not listed above.

### Deferred Ideas (OUT OF SCOPE)
None.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| LINT-01 | `eslint-config-next` at 16.4.2+, react-hooks 7.1.x, `npm run lint` exits 0 by fixing every flagged `src/` site, no severity change, no new disable | Section "LINT-01": full 69-site catalogue, verified fix patterns, 4-plan grouping, prototype diffs |
| UPKP-03 | `@upstash/ratelimit` unpinned (ship branch) with dependabot ignore removed in the same PR, lane evidence recorded honestly | Section "UPKP-03": source read of 2.2.4, peer-dep finding, lane analysis, forced-shebang analysis |
| UPKP-04 | security.txt fresh `Expires` under a year, other fields re-measured, TODOS entry re-booked | Section "UPKP-04" |
</phase_requirements>

## Summary

LINT-01 reproduces exactly as CONTEXT measured: with `eslint-config-next@16.5.0` installed (resolves `eslint-plugin-react-hooks` 7.1.1) `npx eslint --no-cache src/` gives **69 errors in 27 files** and the same 4 `no-unused-vars` warnings as today. `[VERIFIED: ran it in this worktree 2026-12-07, package.json and package-lock.json restored byte-equal, node_modules restored by npm ci]`. The config consumes `reactHooks.configs.recommended.rules` `[VERIFIED: eslint-config-next@16.5.0 dist/index.js, rules spread at the `rules:` object]`, so the errors come from the compiler-backed rules and cannot be avoided except by fixing code.

The bulk of the errors are not 69 independent problems. Prototypes (in a scratch dir, never committed) cleared whole files with a handful of mechanical moves: hoisting declarations above the first closure that captures them (clears every `immutability` error and most `preserve-manual-memoization`), moving ref writes into effects or `useEffectEvent`, deriving state from props or a request key instead of setting it in an effect, and hoisting JSX out of `try/catch`. ScenarioComposer.tsx (19 errors) went to **0 react-hooks errors with 603/603 tests passing** across its 5 test files. One naive prototype (AllocatorMatchQueue) went lint-clean but turned **11 tests red**, so that file is the genuinely non-obvious one.

UPKP-03 ship branch: 2.2.4 gates the shebang on the client's `baseUrl` hostname, so the `frontend-seam-redis` lane (`http://localhost:8079`) sends **no shebang and no EVALSHA** and goes green without exercising the flag. The lane can not be made to exercise it: real Redis refuses `allow-key-locking` (reproduced locally). A second, previously unmentioned blocker: 2.2.4 peers `@upstash/redis ^1.41.1` while the repo has `^1.38.0` resolving 1.39.0, so the bump must also raise `@upstash/redis`.

**Primary recommendation:** Ship three PRs: (1) security.txt with `Expires: 2027-11-01T00:00:00.000Z`, (2) ratelimit 2.2.4 plus `@upstash/redis` ^1.41.1, dependabot ignore removed, plus a wire-form pin test, (3) four parallel LINT-01 fix plans verified with a react-hooks 7.1.1 harness BEFORE the bump, then one final plan that does the bump and runs the real `npm run lint`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Lint gate (`npm run lint`) | Build tooling / CI | none | Static analysis only; no runtime tier |
| Component state/ref fixes | Browser / Client | none | All 27 files are client components except the three server components below |
| error-boundaries fixes (discovery/layout, recommendations/page, factsheet/[id]/v2/page) | Frontend Server (SSR) | none | Async server components; JSX hoist is behaviour-neutral because try/catch never caught render errors |
| `cross-tab.ts` storage hook | Browser / Client | none | localStorage + storage events |
| Rate limiter (`@upstash/ratelimit`) | API / Backend | Database / Storage (Upstash REST) | Route handlers and `resilient-fetch` call it |
| security.txt | CDN / Static | none | `public/.well-known` static file |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| eslint-config-next | 16.5.0 (exact pin) | Lint config, pulls react-hooks 7.1.1 | Matches installed `next` 16.5.0; CONTEXT-locked `[VERIFIED: npm view, package.json:70 shows "16.3.8" today]` |
| eslint-plugin-react-hooks | 7.1.1 (transitive, `^7.1.0`) | Compiler-backed hook rules | Resolved by the bump `[VERIFIED: node_modules after install printed 7.1.1]` |
| @upstash/ratelimit | ^2.2.4 | Rate limiting | Latest, published 2026-11-30 `[VERIFIED: npm view time]` |
| @upstash/redis | ^1.41.1 | REST client, REQUIRED peer of ratelimit 2.2.4 | `peerDependencies: {"@upstash/redis": "^1.41.1"}` `[VERIFIED: pk-ratelimit/package/package.json]`; lockfile has 1.39.0, package.json `^1.38.0` |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Raising `@upstash/redis` | `npm install --legacy-peer-deps` | Hides a real peer violation; rejected |
| Fixing sites | `eslint-disable` / severity downgrade | Forbidden by CONTEXT and by the TODOS entry |

**Installation:**
```bash
npm install --save-exact --no-audit --no-fund eslint-config-next@16.5.0   # LINT-01 final plan
npm install --no-audit --no-fund @upstash/ratelimit@2.2.4 @upstash/redis@1.41.1   # UPKP-03 PR (keeps the ^ ranges, see Pitfall 7)
```

**Version verification:** `npm view @upstash/redis time` : 1.39.0 2026-09-21, 1.40.0 2026-10-26, 1.41.0 2026-11-02, **1.41.1 2026-11-24**. `npm view @upstash/ratelimit time`: 2.0.8 2026-01-12, 2.1.0 2026-09-14, 2.2.0 2026-09-23, 2.2.1 2026-11-12, 2.2.2 2026-11-24, 2.2.3 2026-11-26, **2.2.4 2026-11-30**. `[VERIFIED: npm registry]`. No postinstall script on either (`npm view <pkg>@<v> scripts.postinstall` printed nothing).

## Package Legitimacy Audit

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| @upstash/ratelimit | npm | package since 2023, target version 7 days old, already installed at 2.0.8 | seam returned null | github.com/upstash/ratelimit-js | SUS (`too-new`, `unknown-downloads`: version-age heuristic) | Approved in substance: existing dependency from the vendor org, tarball source read this session. Planner: the executor must still run `npm pack` + the shebang read as the human-verify equivalent, then install |
| @upstash/redis | npm | existing dependency, 1.41.1 is 13 days old | seam lookup failed (all signals null) | none returned | SUS (lookup failure, NOT an observation) | Same treatment: existing dependency, `uncrypto` only transitive dep, no postinstall |
| eslint-config-next | npm | existing dependency | seam lookup failed | none returned | SUS (lookup failure) | Existing dependency from Vercel; `npm pack` of 16.5.0 read, deps are the usual eslint plugins |

`[VERIFIED: gsd-tools query package-legitimacy check]`. A seam lookup that returns `exists: null` is "no observation", not a declared absence. **Packages removed due to SLOP:** none. **Flagged SUS:** all three, for the reasons above; none is a new package name.

## Architecture Patterns

### LINT-01 data flow

```
package.json bump (LAST) -> npm ci -> eslint-config-next 16.5.0
        -> eslint-plugin-react-hooks 7.1.1 (React Compiler analysis per component)
        -> 69 errors, 27 files, 6 rules
Fix plans (parallel, disjoint files) -> verify with 7.1.1 harness on 16.3.8 tree
        -> vitest for each touched component -> final plan: bump + real `npm run lint` (eslint + 5 tsx scripts)
```

### Verification harness (reproducible, touches no repo file)
In a throwaway dir: `npm install eslint-plugin-react-hooks@7.1.1`; write a flat config that imports that plugin, uses `typescript-eslint`'s parser from the worktree's `node_modules`, and enables `reactHooks.configs.recommended.rules` (keys: rules-of-hooks, exhaustive-deps, static-components, use-memo, preserve-manual-memoization, incompatible-library, immutability, globals, refs, set-state-in-effect, error-boundaries, purity, set-state-in-render, unsupported-syntax, config, gating). Run `eslint --no-cache -c <that config> <files>` from the worktree root. `[VERIFIED: reproduced 22 of 22 errors on admin+notes+storage and 19 of 19 on ScenarioComposer]`. It lints only hook rules, so the real `npx eslint --no-cache src/` after the bump stays the gate. It lets fix plans be verified WITHOUT putting the branch in a red state, and lets per-plan worktrees skip a second `npm ci`.

### Pattern catalogue (what the rules accept, tested)

| ID | Pattern | Rule(s) it clears | Verified |
|----|---------|-------------------|----------|
| P1 | Derive instead of mirror: `const effective = chosen \|\| (items[0]?.id ?? "")` | set-state-in-effect | harness: accepted |
| P2 | Fetch INSIDE the effect (inline `async` fn + `cancelled` flag), retry via an `attempt` state bump, pre-fetch state set in the handler; no render-scope function that calls setState is called from the effect | set-state-in-effect | MatchQueueIndex: lint clean, 3/3 tests pass |
| P3 | Adjust state during render keyed on a previous-value state (`if (x !== prev) { setPrev(x); setDraft(x) }`) | set-state-in-effect | harness accepted; StrategyTable applied: 359/359 tests across 20 files |
| P4 | Key the result to its request (`{key, value}` state + `key === currentKey ? value : null`) | set-state-in-effect | ScenarioComposer peer-rank: clean |
| P5 | `useSyncExternalStore` for URL/window reads | set-state-in-effect | harness accepted |
| P6 | Ref writes: in an effect declared first (`useEffect(() => { ref.current = x })`) or `useEffectEvent` for "latest value in a subscription callback" | refs (update during render) | harness accepted; `typeof useEffectEvent === "function"` in React 19.3.1 |
| P7 | Declare hooks/closures BEFORE the first closure that captures them (reorder only) | immutability, preserve-manual-memoization | ScenarioComposer: 6 immutability errors cleared by moving 2 decl groups, 1 useMemo and 1 function |
| P8 | Destructure the hook return instead of keeping the object (`const { setChartEl, onPointerDown } = useTapPin(...)`) | refs ("passing a ref") | EquityChart: 5 refs errors cleared |
| P9 | Hoist JSX out of try/catch (compute data in try, build JSX after) | error-boundaries | harness accepted; discovery layout prototype clean |
| P10 | Clock: `useState(() => Date.now())` (lazy init) or store `Date.now()` at the moment data lands, set after an await | purity | harness: lazy init accepted, `useMemo(() => Date.now())` and render-body `Date.now()` rejected, helper-function `nowMs()` NOT flagged (that is laundering, do not use) |

**What the rule does NOT catch (do not use, they pass lint but keep the cascade or hide it):** `setTimeout(..., 0)` deferral, an inline async IIFE that calls a render-scope function whose first statement is `setState`, a helper function wrapping `Date.now()`, and `useEffectEvent` wrapping a sync setState. The last was tested and IS flagged, so it is no loophole; the first three are. CONTEXT calls suppression "a downgrade by another name"; reviewers should treat these three the same. The repo already uses the `setTimeout(0)` trick in `EquityChart.tsx` and `ForQuantsLeadsTable.tsx` (precedent only; both stay as they are).

**The rule reports ONE diagnostic per effect.** Fixing the first `setState` in an effect can reveal the next. The counts below are lower bounds per effect; re-run the harness after each change. `[VERIFIED: ComputeJobsTable:170 shows only setOffset, while fetchJobs starts with setLoading(true)]`.

### Per-site catalogue (all 69 errors)

Risk: L = mechanical/no runtime change, M = behaviour-adjacent, H = pinned behaviour, verify by tests. "V" = fix prototyped and lint-verified, "R" = reasoned from the code, verify with the harness.

**Plan 1 candidate: `src/app/(dashboard)/allocations/components/ScenarioComposer.tsx` (19) - H, V (0 errors, 603/603 tests)**

| Line | Rule | Offending pattern | Fix |
|------|------|-------------------|-----|
| 1902, 2187 | immutability | `resetWindowToDefaultOnReopen`/`seedWindowLocal` (useCallback at 3752/3700) used before declaration | P7: move both `useCallback` blocks above `handleReset` (:1880) |
| 4866 | immutability | `committedAumText` (:4883) used by the seed effect (:4864) before declaration | P7: move `displayDollars` + `committedAumText` above that effect |
| 4918, 5027, 5634 | immutability | `aumTouchedRef` (declared :1497) is captured by `resetAllTransientState` (:1230) BEFORE its declaration; later writes flagged | P7: move `winStart/winEnd/windowTouchedRef` and `aumInputText/aumTouchedRef` declarations above `resetAllTransientState`. A minimal repro did NOT reproduce it; bisect showed removing the write inside `resetAllTransientState` cleared all three, and the declaration move is the behaviour-neutral fix |
| 2315, 2326 | refs | `onRegisterOpenRef.current = onRegisterOpen` in render (x2) | P6: `useEffectEvent` wrapper, effect calls it; import `useEffectEvent` from react |
| 5977, 5988 | refs | `provenanceOpenNonceRef.current` read in a `key` | State `provenanceOpenNonce` + `setProvenanceOpenNonce(n => n + 1)` at the one write (:2034). The open path already re-renders via its other setStates |
| 3652 | set-state-in-effect | WINDOW-01 default-window seed effect | Convert `windowTouchedRef` to `windowTouched` state; seed during render under `if (!windowTouched)` (P3). Non-obvious: the ref was read synchronously by closures; all 5 write sites become `setWindowTouched(...)`. Tests pass (603) |
| 4215 (+ the two nulls after it) | set-state-in-effect | `setScenarioPeer(null)` at effect start | P4: `peerResult {key, peer}`, `peerRequestKey = JSON.stringify(buildScenarioPeerRankRequest(...))`, derive `scenarioPeer`. The block must be placed AFTER `peerSharpe/peerSortino/peerMaxDD/peerN` are declared (a first attempt threw `ReferenceError: Cannot access 'peerSharpe' before initialization` and 100+ tests failed in milliseconds). Add `peerRequestKey` to the effect deps or `exhaustive-deps` adds a warning (the repo must stay at 4 warnings) |
| 3382 | preserve-manual-memoization | `eligiblePerKeyIds` useMemo used at :2550/:2599 before its declaration | P7: hoist this memo above `handleReset` |
| 3518, 3531, 3544, 3557, 3563 | preserve-manual-memoization | `engineSet`, `blendShareByRef`, `isMixedPerKeyBook` memos are read by `function handleWeightChange` (:1500) before declaration | P7: move `function handleWeightChange` (117 lines incl. comment) to just above `dateMapCache` (:3596). Plain function declaration, no hook-order change |
| 3701 | preserve-manual-memoization | `seedWindowLocal` | cleared by the same hoist as 1902/2187 |

Reference diff: `<session-scratchpad>/proto-diffs/ScenarioComposer.diff` (scratchpad, may be cleared; the recipe above is the durable record). Tests: `ScenarioComposer.{test,added-metrics,constituent-figure-gate,d11,save}.test.tsx`.

**Plan 2 candidate: async loaders (16 errors)**

| File:line | Rule | Pattern | Fix | Risk | Tests |
|-----------|------|---------|-----|------|-------|
| `src/components/admin/MatchQueueIndex.tsx:84` | set-state-in-effect | `load()` starts with `setLoading(true); setError(null)`, called by effect and 2 handlers | P2 (V: clean, 3/3 tests). Handlers call `reload()` which sets loading/error and bumps `attempt` | L-M | MatchQueueIndex.test.tsx |
| `src/components/admin/MatchEvalDashboard.tsx:95` | set-state-in-effect | same, `load` depends on `lookback`,`partnerTag`; Retry button `onClick={load}` | P2 plus derive `loading` from a request key (`lookback|partnerTag|attempt`) so a dependency change shows the spinner without a sync setState (R) | M | MatchEvalDashboard.test.tsx |
| `src/components/admin/AllocatorMatchQueue.tsx:244,393,402,411,714,717` + `:463` | set-state-in-effect, refs x5, purity | `load` (with `loadIdRef`) called from effect, `handleDecision`, `handleRecompute` (`await load()`), Retry; `guard(() => handleDecision(..))` closures reach a ref through `load` | P2 clears 5 of the 6 `refs`; the 6th (the `r` shortcut at :411) needs that one handler written inline without `guard` (`if (readOnly \|\| !isLg) return;`). `Date.now()` at :463: `useState(() => Date.now())` refreshed with `setNowMs(Date.now())` after `setData` (V lint clean). **A prototype with exactly these changes made 11 tests fail** (`handleRecompute observes the outcome`, `TS-18` 424 arms, `the r shortcut pressed twice`...). Do NOT replace `await load()` with a fire-and-forget nonce bump. Extract a module-level pure `fetchQueue(allocatorId)`, used by both the effect (inline) and an awaitable `load()` for handlers; keep `loadIdRef` semantics for handlers | **H** | AllocatorMatchQueue.test.tsx (read it first) |
| `src/components/admin/ComputeJobsTable.tsx:170,205` | set-state-in-effect, purity | `setOffset(0)` then `fetchJobs(0,false)` (sync `setLoading(true)` prefix) shared with the 10 s interval and `loadMore`; `const now = Date.now()` in render used for relative times that must advance on the 10 s refresh | Reset offset in the status/kind filter change handlers (P-handlers), fetch inside the effect (P2); `now`: `useState(() => Date.now())` plus `setNow(Date.now())` after each fetch lands (a frozen lazy-init alone would stop the ages advancing during auto-refresh) (R) | M-H | ComputeJobsTable.test.tsx |
| `src/components/connect/KeyPermissionBadge.tsx:235,423` | set-state-in-effect, purity | `load` has 5 sync invalidation setStates then fetch; shared with the Re-check button (:311); `mountedRef` guards | P2: move the body into the effect, replace `mountedRef` with a `cancelled` flag, "Re-check" does the invalidations then bumps `attempt`. Preserve the ordering comments (B-27, 164.5.4-D3). `Date.now()` at :423: capture when `perms` is set | M-H | KeyPermissionBadge.test.tsx |
| `src/components/portfolio/PortfolioImpactPanel.tsx:242` | set-state-in-effect | `fetchImpact` starts with `setState({kind:"loading"})`; `onRetry={fetchImpact}`; AbortController in `abortRef` | P2: initial state is already `loading`; effect owns the controller; retry bumps attempt and sets loading | M | search `PortfolioImpactPanel*.test.tsx` (not enumerated) |
| `src/components/strategy/ApiKeyManager.tsx:668` | set-state-in-effect | `loadKeys().catch(..)` in effect; `loadKeys` is shared (post-sync reread :725, :1353, retry :1485) | Wrap the first read in an inline async function in the effect ONLY IF `loadKeys` has no synchronous setState before its first `await` (read it: `keysReadSeqRef`, `createClient()` are not setState); otherwise P2. Honest criterion, not a lint trick | M | search `ApiKeyManager*.test.tsx` |
| `src/app/(dashboard)/allocations/widgets/outcomes/OutcomesWidget.tsx:346` | set-state-in-effect | `setError(null)` at effect start, cache-hit branch does `setCurve(...)` synchronously | `curve` already lazily initialises from the cache; give the row a `key={outcome.id}` at the call site so state resets by remount, then the effect only fetches uncached ids. Check the call site is not already keyed (R, non-obvious) | M | OutcomesWidget.{v2,boundary}.test.tsx |

**Plan 3 candidate: wizard/drawer state sync (10 errors)**

| File:line | Rule | Pattern | Fix | Risk | Tests |
|-----------|------|---------|-----|------|-------|
| `BridgeDrawer.tsx:151` | set-state-in-effect | `setState(INITIAL_STATE)` when closed | P3 on `isOpen` (`prevIsOpen`) or key the inner body on open. The existing comment claims it is intentional | L-M | BridgeDrawer.test.tsx |
| `ContributionWizardOverlay.tsx:121,155` | set-state-in-effect | close-resets: `setSource("api")`, `setPreselectDismissed(false)`, `setDraftRead(undefined)` | P3 on `isOpen`: reset the three in the render-time transition block; keep the Esc/focus and fetch effects (the async branch after `await` was NOT flagged). Non-obvious: the two effects share the `!isOpen` branch | M | 4 `ContributionWizardOverlay*.test.tsx` |
| `WizardClient.tsx:641` | refs | `stepRef.current = step` in render | P6: `useEffectEvent` for the `SIGNED_OUT` handler reading `step` (keeps "subscribe once per session id") | L | WizardClient*.test.tsx (4) |
| `ConnectKeyStep.tsx:980` | set-state-in-effect | `setCancelled(false)` on any of 5 field changes | Store `cancelledFor` = joined field values, derive `cancelled = cancelledFor === inputsKey` (keeps the single place the comment demands) (R) | M | ConnectKeyStep*.test.tsx (4) |
| `CsvUploadStep.tsx:264` | set-state-in-effect | prop-to-state backfill with clobber guard | P3 keyed on `initialStrategyName`, keep the `strategyName === ""` guard | M | CsvUploadStep.test + upstream-arm test (pin the guard) |
| `MetadataStep.tsx:617` | set-state-in-effect | `setServerRefusal(serverFieldError)`; the same effect then calls `markBlurred`/`revealAndFocus`, which set state | P3 for the refusal mirror; the reveal/blur setState must also leave the effect (they would be flagged next); only the DOM focus stays in the effect. Non-obvious, iterate with the harness | M-H | MetadataStep.test.tsx |
| `SyncPreviewStep.tsx:770` | set-state-in-effect | `resetInFlightEvidence()` (refs + `setSettledPastGrace(false)`) at effect start | Mount value is already `false` and the Retry handler (:2499) already resets; split refs reset (stays) from the state reset (handler only). Must confirm `strategyId` change remounts the step, else key it | M-H | 13 `SyncPreviewStep.*` tests |
| `MandateSlider.tsx:85` | set-state-in-effect | prop mirrored to `draftValue` | P3 on `renderValue` | L | none sibling: run `src/components/mandate` |
| `StrategyForm.tsx:94` | set-state-in-effect | defaults `categoryId` to first category | P1: derive `categoryId \|\| categories[0]?.id \|\| ""`, use the derived value everywhere `categoryId` is read | L | search `StrategyForm*.test.tsx` |

**Plan 4 candidate: charts, tables, hook, server pages (24 errors)**

| File:line | Rule | Fix | Verified | Tests |
|-----------|------|-----|----------|-------|
| `src/lib/storage/cross-tab.ts:233,235,237,303` | refs | 4 render-time ref writes: one `useEffect` declared FIRST that assigns `codecRef/keyRef/enabledRef/sentryAreaRef` | V | `cross-tab.test.ts`, `codecs.test.ts` |
| `cross-tab.ts:249` | refs | lazy `useState` initializer reads `keyRef.current/codecRef.current`: read `key`/`codec` directly (identical on the one mount run) | V | same |
| `cross-tab.ts:414` | set-state-in-effect | the `!enabled` branch: drop its `setIsHydrated(true)` and return `isHydrated: !enabled \|\| isHydrated` | V: lint clean, 44/44 tests. Edge: a hook that was never hydrated, is disabled, then enabled reads `false` until its effect runs (the old code read a stale `true`); no test pins it | V |
| `src/components/strategy/StrategyTable.tsx:904` | set-state-in-effect | once-on-hydration mirror: P3 with a `prefsMirrored` flag | V: 359/359 tests, 20 files. Risk named in the file comments: SSR/hydration byte pin (`default-mounts`) and the `prefs-applied` e2e mark: both are in those 20 files and pass | `src/components/strategy/StrategyTable*` |
| `StrategyTable.tsx:949` | preserve-manual-memoization | drop `useCallback` on `handleOpenCustomize` (plain function) | V | same |
| `EquityChart.tsx:1673,1681-1684` | refs x5 | P8: destructure `useTapPin(...)` (`tapSelectedIdx` for `tap.selectedIdx`) | V | `EquityChart.*` (8 files) |
| `EquityChart.tsx:1619,2060` | purity x2 | inner `EquityChart` renders `Date.now()` for the sync stamp and the stale dimmer. Options: lazy `useState(() => Date.now())` in the inner component (value is frozen between mounts, today it recomputes per render), or an optional `nowMs` prop fed from the wrapper's existing minute tick (`now` state at :2255). Prefer the prop with the lazy value as the fallback so the Scenario tab (no wrapper) keeps working | R (lazy init lint-accepted) | `EquityChart.*` |
| `BridgeOutcomeNoteSection.tsx:64,153`, `HoldingNoteRow.tsx:180,278` | immutability x4 | P7: move `const [persisted, setPersisted] = useState("")` and `const pendingSaveRef = useRef("")` above the first effect (the load effect already uses both) | V: both files lint clean | `BridgeOutcomeNoteSection.test.tsx`; HoldingNoteRow: run `src/components/notes` |
| `FactsheetView.tsx:2782` | set-state-in-effect | `useShareMode`: P5 `useSyncExternalStore(subscribe popstate, () => ...get("share") === "1", () => false)` (server snapshot `false` keeps first paint identical) | harness accepted | 30 `FactsheetView.*` tests |
| `discovery/layout.tsx:56`, `recommendations/page.tsx:119` | error-boundaries | `return <AccreditedInvestorGate />` inside `try`. P9: an error leaves `attestedAt` null, so the single `if (!attestedAt)` gate below already returns the same JSX; delete the three in-try returns and keep the `console.error` calls. Fail-closed behaviour is unchanged | V (layout) | recommendations has 5 `page.*` tests; layout has none: add a narrow one or cite the recommendations tests for the same shape |
| `factsheet/[id]/v2/page.tsx:1172-1178` (2 errors) | error-boundaries | compute `noteCard = { content, updatedAt }` in the try, build the `<div><StrategyNoteCard/></div>` after the try/catch | R | 12 `page.*` tests |

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Latest-callback refs written in render | a custom `useLatest` | `useEffectEvent` (React 19.3.1) | `useLatest` writes a ref during render, the exact thing rule `refs` bans |
| Prop-to-state sync | an effect that copies | derive (P1) or adjust-during-render (P3) | React docs "You might not need an effect" |
| URL param subscriptions | state + effect + popstate | `useSyncExternalStore` | SSR-safe, no setState in effect |
| Lint suppression | `eslint-disable` or `setTimeout(0)` | fix the site | CONTEXT forbids it |
| Lockfile editing | hand-edit `package-lock.json` | `npm install` then `npm ci` to prove it | integrity hashes |

## Common Pitfalls

### Pitfall 1: one diagnostic per effect hides the next
Fixing the reported `setState` reveals the next one in the same effect. **Avoid:** re-run the harness after each edit; the gate is zero, not "one fewer".

### Pitfall 2: `immutability`/`preserve-manual-memoization` are mostly declaration order
They name the wrong culprit (`aumTouchedRef cannot be modified`). **Avoid:** look for the first closure that captures the symbol before its declaration (grep the symbol, compare line numbers) and hoist; do not rewrite logic.

### Pitfall 3: prototype ordering bugs look like mass test failure
Moving `scenarioPeer`'s block above `peerSharpe` threw a TDZ `ReferenceError` and made 100+ tests fail in milliseconds. **Avoid:** run the file's tests after EVERY reorder; a flood of 1-4 ms failures is a render exception.

### Pitfall 4: AllocatorMatchQueue `await load()` is pinned
See the table. Eleven tests encode it.

### Pitfall 5: lockfile churn
`npm install --save-exact eslint-config-next@16.5.0` rewrote 26 lockfile packages: 16 `@babel/*` 7.29.7 to 7.29.17, `baseline-browser-mapping`, `browserslist`, `caniuse-lite`, `electron-to-chromium`, `node-releases`, `update-browserslist-db`, `@next/eslint-plugin-next` 16.5.0, `eslint-plugin-react-hooks` 7.1.1, and the root `version` string 0.133.137.4 to 0.133.141.1 `[VERIFIED: node diff of package-lock.json in a scratch copy]`. A `--package-lock-only` run additionally removed 14 optional/peer entries (`proxy-agent-negotiate`, `quickjs-wasi`, nested `puppeteer-core/node_modules/*`); whether the real install does the same was not diffed. **Avoid:** review `git diff --stat package-lock.json`, run `npm ci`, and run `src/__tests__/check-banned-packages.test.ts` (it scans the lockfile).

### Pitfall 6: EBADENGINE is not from the bump
The warning lists 5 packages: `@asamuzakjp/css-color@7.1.7`, `@asamuzakjp/dom-selector@10.0.4`, `jsdom@30.1.3`, `vitest@5.0.5`, `w3c-xmlserializer@6.0.0`. They are already in the committed lockfile and appear identically on a plain `npm ci` at HEAD. Cause: the local Node is v25.8.1 (odd-numbered, outside `^22.22.2 || ^24.15.0 || >=26`), while CI uses `node-version: 22`. Nothing to fix; do not record it as a bump regression. `[VERIFIED: npm ci log in this worktree]`

### Pitfall 7: `@upstash/redis` must move with ratelimit
2.2.4 peers `^1.41.1`; the lockfile resolves `@upstash/redis` 1.39.0. Install both in one command so `npm install` resolves a consistent tree, and keep the `^` ranges the repo uses today.

### Pitfall 8: the lane is green without evidence
See UPKP-03. Do not cite the lane as evidence about the flag.

## Code Examples

### P2 (verified on MatchQueueIndex)
```tsx
const [attempt, setAttempt] = useState(0);
const reload = () => { setLoading(true); setError(null); setAttempt((n) => n + 1); };
useEffect(() => {
  let cancelled = false;
  void (async () => {
    try {
      /* fetch ... */
      if (cancelled) return;
      setAllocators(rows ?? []); setKillSwitch(enabled);
    } catch (err) {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      if (!cancelled) setLoading(false);
    }
  })();
  return () => { cancelled = true; };
}, [attempt]);
```

### P3 (verified on StrategyTable)
```tsx
const [prefsMirrored, setPrefsMirrored] = useState(false);
if (prefsHydrated && !prefsMirrored) {
  setPrefsMirrored(true);
  setViewMode(prefs.view);
  /* ...the rest of the former effect body, unchanged... */
}
```

### P6 (verified lint-accepted)
```tsx
const registerOpen = useEffectEvent((fn: typeof openSavedScenario) => { onRegisterOpen?.(fn); });
useEffect(() => { registerOpen(openSavedScenario); }, [openSavedScenario]);
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Ref written in render for "latest" | `useEffectEvent` or effect-written ref | react-hooks 7.x compiler rules | 20 `refs` errors |
| Effect copies prop into state | derive / adjust in render / key remount | React docs, enforced by 7.x | 22 `set-state-in-effect` errors |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The pinned `redis:7-alpine` digest refuses `allow-key-locking` the way local Redis 8.6.2 did (the #951 note in `.github/dependabot.yml` records the same error from the lane's image) | UPKP-03 | Low: the lane never sends the flag on 2.2.4 either way |
| A2 | A `fetch`-stubbed `@upstash/redis` client with a `*.upstash.io` baseUrl surfaces a NOSCRIPT answer as an error whose text includes `NOSCRIPT`, so 2.2.4's fallback fires | UPKP-03 pin test | Medium: not prototyped; the executor must check it before relying on the test shape |
| A3 | SyncPreviewStep and ContributionWizardOverlay are remounted (or reset) the way the proposed P3/derive fixes assume | LINT-01 plan 3 | Medium: confirm by reading call sites and tests |
| A4 | `PortfolioImpactPanel`, `ApiKeyManager`, `StrategyForm`, `HoldingNoteRow`, `MandateSlider` have the test files the planner will search for; I did not enumerate them | LINT-01 | Low: run the directory instead |
| A5 | Dependabot accepts a block with no `ignore:` key after the entry is removed (remove the whole `ignore:` key, not just the item) | UPKP-03 | Low |

## Open Questions (RESOLVED)

1. **UPKP-03 requirement wording vs reality.** UPKP-03 says "either the lane moves to a Redis that accepts it and the new version ships, or the hold stays". The founder's read answers PROD (the local env's instance) and the source read shows the lane never sends the flag, so neither branch fits literally. Recommendation: ship, with the wire-form pin test as the evidence that stands in for a lane arm, record in the SUMMARY that the lane is green without exercising the flag, and tell the founder the requirement's first branch was satisfied by a different mechanism. Ask the orchestrator to confirm the wording is acceptable. **RESOLVED (orchestrator, 2026-12-07):** ship branch, recorded in CONTEXT and as a dated note under ROADMAP SC-2 and REQUIREMENTS UPKP-03; plans 285-02 and 285-03.
2. **Lane run on 2.2.4.** Not executed (needs Docker; a local `redis-server` 8.6.2 exists but SRH is an image). The sliding-window semantics the lane pins (epoch-aligned, no increment on denial) may differ in 2.1/2.2. Run `docker compose -f docker-compose.redis-test.yml up -d && npm run test:redis` on 2.2.4 before merge, or read the CI `frontend-seam-redis` result on the PR, and stop Docker afterwards. **RESOLVED:** plan 285-02 Task 3 runs the lane on 2.2.4 (or makes the PR's CI `frontend-seam-redis` result a merge precondition).
3. **EquityChart `Date.now()`:** prop-fed minute tick vs frozen lazy value. Pick the prop; confirm with `EquityChart.*` tests. **RESOLVED:** the prop with a lazy-state fallback, plan 285-07 Task 2.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | everything | yes | v25.8.1 local, CI 22 | none needed |
| npm | bump | yes | 11.11.0 | none |
| redis-server | forced-shebang probe | yes | 8.6.2 | not needed for gates |
| Docker | `npm run test:redis` lane | yes (`/usr/local/bin/docker`) | not probed | CI job `frontend-seam-redis` |
| gsd-tools | seams | yes | `~/.claude/gsd-core/bin/gsd-tools.cjs` | none |

## UPKP-03: ship branch (founder read already returned)

**Founder read (verbatim, from the orchestrating agent's message):** flagged `{"result":1}`, control `{"result":1}`. Meaning: a real `*.upstash.io` instance (the local env's credentials) accepted `#!lua flags=allow-key-locking`. It is NOT independently confirmed to be PROD's exact instance. It also measured plain `EVAL` only; it did not measure EVALSHA-then-EVAL, which is what 2.2.4 actually sends.

### What 2.2.4 does `[VERIFIED: npm pack @upstash/ratelimit@2.2.4, dist/index.js:517, 605-640]`
```js
var KEY_LOCKING_SHEBANG = "#!lua flags=allow-key-locking";
var UPSTASH_HOST_SUFFIXES = [".upstash.io", ".kv.vercel-storage.com"];
var safeEval = async (ctx, script, keys, args) => {
  if (!isUpstashRedis(ctx.redis)) {
    return await ctx.redis.eval(script.script, keys, args);
  }
  try {
    return await ctx.redis.evalsha(script.hash, keys, args);
  } catch (error) {
    if (`${error}`.includes("NOSCRIPT")) {
      const source = script.keyLocking ? `${KEY_LOCKING_SHEBANG}${script.script}` : script.script;
      return await ctx.redis.eval(source, keys, args);
    }
    throw error;
  }
};
```
- `isUpstashRedis` reads `redis.client.baseUrl`, parses the hostname and tests the two suffixes, cached per client in a `WeakMap`.
- The embedded `hash` is the sha1 of the SHEBANG-prefixed source: computed `b2efc02798c8e9b471a10f9b1d5745db89923ff3` for `fixedWindowLimitScript` with the prefix (matches the table entry); without the prefix `e621cfa1bf79816e236755bae11062fc8a0913c2`. So on Upstash, EVALSHA hits only after the first EVAL has cached the shebang source.
- `keyLocking: true` on every limit/remaining script; `RESET_SCRIPT` is `keyLocking: false` (it scans by pattern).
- Peer: `"@upstash/redis": "^1.41.1"`; dependency `@upstash/core-analytics ^0.0.10`. Current repo: `@upstash/ratelimit ^2.0.8` (locked 2.0.8), `@upstash/redis ^1.38.0` (locked 1.39.0).

### Would the lane exercise the shebang?
No. `UPSTASH_REDIS_REST_URL: http://localhost:8079` (`.github/workflows/ci.yml` `frontend-seam-redis` env, identical in `docker-compose.redis-test.yml`) makes `isUpstashRedis` false, so every script runs as plain `eval(script.script)`: no EVALSHA, no NOSCRIPT, no shebang. The lane will very likely go green on 2.2.4 unchanged (to be confirmed by the PR's CI run). That green is not evidence about Upstash.

### Can a lane test force the shebang source through SRH?
Not usefully. `redis-cli -p 6399 EVAL $'#!lua flags=allow-key-locking\nreturn 1' 0` on a local Redis 8.6.2 answered `ERR Unexpected flag in script shebang: allow-key-locking`, while `EVAL 'return 1' 0` and `#!lua flags=no-writes` returned `1` `[VERIFIED: ran it 2026-12-07]`. SRH forwards EVAL to Redis, so a test that sends the exact `KEY_LOCKING_SHEBANG` source is refused (this is #951's error). Forcing `isUpstashRedis` true (a hostname ending `.upstash.io` resolved to localhost) would send EVALSHA then the shebang EVAL and turn the lane RED. A lane arm would only be an expected-refusal assertion, which documents the gap but proves nothing about Upstash. The honest forcing point is a unit pin, below.

### Recommended evidence in the PR (instead of a lane arm)
A vitest pin (src, not `tests/redis`) that builds a real `Redis` client with `url: "https://x.upstash.io"` and a stubbed global `fetch`, runs one `Ratelimit` call, and asserts: first request body is `["EVALSHA", "<hash>", ...]`; on a `NOSCRIPT` answer the next is `["EVAL", "#!lua flags=allow-key-locking" + script, ...]`; and a `http://localhost:8079` client sends `["EVAL", <script with no shebang>, ...]` and never an EVALSHA. Neuter for PROOF-01 by changing the host constant to `localhost` and expect RED, restore from a byte backup. `[ASSUMED: A2]`.

### Branches
- **Ship (this branch):** `package.json` `@upstash/ratelimit` `^2.2.4`, `@upstash/redis` `^1.41.1`; lockfile via one `npm install`; remove the whole `ignore:` block in `.github/dependabot.yml` (the entry at lines 74-79 is its only item); delete `### UPSTASH-RATELIMIT-KEY-LOCKING-01` from `TODOS.md` (line 470; it ends before the `- [ ] [164.9.3.2.1-OQ1...` bullet); name it in the CHANGELOG. Record in the SUMMARY: lane result, that the lane does not exercise the flag, the founder read with its credential caveat, and the pin test. Run: `src/lib/ratelimit.test.ts`, `src/test/helpers/upstash-breaker.ts` consumers, the `route.seam.test.ts` files, `npm run test:redis` (or the CI lane), `npm run typecheck`.
- **Hold (not chosen):** keep 2.0.8 and the ignore, rewrite the TODOS entry with the measured reason. Not applicable now.

## UPKP-04: security.txt

Current file `[VERIFIED: Read of public/.well-known/security.txt]`: `Expires: 2027-04-10T00:00:00.000Z`, `Contact: https://quantalyze.xyz/contact?topic=security`, `Canonical: https://quantalyze.xyz/.well-known/security.txt`, `Policy: https://quantalyze.xyz/security`, `Acknowledgments: https://quantalyze.xyz/security#acknowledgments`, `Preferred-Languages: en`. CONTEXT already re-measured the live file as byte-identical.

- **New `Expires`: `2027-11-01T00:00:00.000Z`.** 328 days after 2026-12-08, 37 days inside the test's 365-day ceiling (`expect(at).toBeLessThan(now + 365 days)`), so a slipped ship date up to 2026-12-31 still passes. Format matches the existing `.000Z` style.
- **Re-booked entry:** keep `### SECURITY-TXT-EXPIRES-01`, rewrite to: Expires `2027-11-01T00:00:00.000Z`, **renew by 2027-10-01**, same close criteria (the existing entry used a one-month lead: renew 2027-03-10 for 2027-04-10), booked 2026-12-08, Phase 285. Do not delete it. Edit the title (it names 2027-04-10).
- **Re-measure** the four URL lines before the edit: `curl -sI` on Contact (200), Policy (200), the Canonical URL, and `grep -c 'id="acknowledgments"'` on the `/security` page source; record them in the SUMMARY.
- **PROOF-01 neuter** (`src/__tests__/security-txt.test.ts`, 5 tests incl. `it.each` x3): back up the file with `cp`, then (a) set `Expires: 2028-06-01T00:00:00.000Z`: expect `has exactly one Expires...` RED (upper-bound arm); (b) set `Expires: 2026-01-01T00:00:00.000Z`: same test RED (lower-bound arm); (c) change `Contact:` to another host: the Contact test RED. Restore after each with `cp` from the backup and `cmp`, then run GREEN. Run: `npx vitest run src/__tests__/security-txt.test.ts`.
- The file is static under `public/`; no other test pins the date (`grep -rn "2027-04-10" src` before editing to be sure; not run here).

## Repo rules the plans must respect

- **CHANGELOG discipline:** every ship writes `## [X.Y.Z.B] - YYYY-MM-DD` BEFORE the push in the same commit as the VERSION bump (`chore(release): vX.Y.Z.B - <name>`); enumerate `git log <base>..HEAD --oneline`, group by theme, cross-check every commit maps to a bullet; use this repo's section vocabulary (`### Fixed/Added/Changed/Removed/Tests/Notes`). Three ships here (security.txt, ratelimit, lint), so three entries.
- **Never write the CI skip trailer tokens** (the bracketed `skip ci` family and `skip-checks:true`) in any commit message or PR body, not even to deny them.
- **VERSION and package.json must stay byte-equal 4-digit strings** (`src/__tests__/critical-regressions.test.ts`). Never run `npm version`. NOTE for the bump plan: `npm install` rewrites the lockfile root `version`; that is expected and not the same file.
- **TODOS.md holds open work only:** each ship deletes the entries it closes in the same PR and names them in the CHANGELOG: LINT ship deletes `[DEPS-REACT-HOOKS-7.1-LINT]` (line 297); ratelimit ship deletes `UPSTASH-RATELIMIT-KEY-LOCKING-01`; security.txt ship re-dates, does not delete, its entry. No LOW/Info survivor goes in TODOS.
- **Nothing under `.planning/` on a ship branch** (check before push).
- **`npm run lint`** = `eslint --no-cache src/` then `tsx scripts/check-admin-route-manifest.ts && check-route-contract.ts && check-planning-hygiene.ts && check-canonical-domain.ts && check-demo-credential-digests.ts` `[VERIFIED: package.json:11]`. Whole-repo `npx eslint .` is not the gate.
- **No new warnings:** the 4 existing `no-unused-vars` warnings (`MetricsColumn.tsx:14`, `composite-read-path.ts:21`, `queries.stale-analytics-detail.test.ts:187,189`) stay at 4. New `exhaustive-deps` warnings count.
- **No AI authorship trailers** in commits (founder rule 2026-10-20).
- **Banned packages** (react-native-international-phone-number, react-native-country-select): none involved.

## Proposed plan split (disjoint `files_modified`)

| Plan | Files | Errors | Wave |
|------|-------|--------|------|
| 285-A security.txt (own PR, ships first) | `public/.well-known/security.txt`, `TODOS.md`, CHANGELOG/VERSION/package.json | n/a | 1 |
| 285-B ratelimit 2.2.4 + redis (own PR) | `package.json`, `package-lock.json`, `.github/dependabot.yml`, new pin test, `TODOS.md`, CHANGELOG/VERSION | n/a | 1 |
| 285-C1 ScenarioComposer | `ScenarioComposer.tsx` | 19 | 1 |
| 285-C2 async loaders | AllocatorMatchQueue, ComputeJobsTable, MatchEvalDashboard, MatchQueueIndex, KeyPermissionBadge, PortfolioImpactPanel, ApiKeyManager, OutcomesWidget | 16 | 1 |
| 285-C3 wizard/drawer state | BridgeDrawer, ContributionWizardOverlay, WizardClient, ConnectKeyStep, CsvUploadStep, MetadataStep, SyncPreviewStep, MandateSlider, StrategyForm | 10 | 1 |
| 285-C4 charts/hook/pages | EquityChart, StrategyTable, cross-tab.ts, BridgeOutcomeNoteSection, HoldingNoteRow, FactsheetView, discovery/layout, recommendations/page, factsheet/[id]/v2/page | 24 | 1 |
| 285-C5 bump + gate | `package.json`, `package-lock.json`, `TODOS.md`, CHANGELOG/VERSION | n/a | 2 (after C1-C4) |

C1 to C4 touch no shared file. 19+16+10+24 = 69. B and C5 both touch `package.json`/lockfile: they are separate PRs, so the second to merge must be re-picked from `origin/main` and its lockfile regenerated (`npm install`, not a textual merge). Re-run `npx eslint --no-cache src/` after every re-pick: parallel phases merge code linted under the old plugin (CONTEXT).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5, jsdom default env (`vitest.config.ts`); redis lane `vitest.redis.config.ts` |
| Config file | `vitest.config.ts`, `vitest.redis.config.ts` |
| Quick run command | `npx vitest run <path>` |
| Full suite command | `npm test` (sharded in CI) plus `npm run lint`, `npm run typecheck` |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| LINT-01 | 0 errors, 4 warnings after bump | lint | `npx eslint --no-cache src/` then `npm run lint` | yes |
| LINT-01 | react-hooks clean before bump | lint harness | 7.1.1 scratch-config run on the plan's files | recreate (recipe above) |
| LINT-01 | ScenarioComposer behaviour | unit | `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioComposer"` | yes, 603 pass on prototype |
| LINT-01 | storage hook | unit | `npx vitest run src/lib/storage` | yes, 44 pass |
| LINT-01 | StrategyTable | unit | `npx vitest run src/components/strategy/StrategyTable` | yes, 359 pass |
| LINT-01 | admin loaders | unit | `npx vitest run src/components/admin src/components/connect src/components/portfolio src/components/strategy/ApiKeyManager` | yes |
| LINT-01 | wizard | unit | `npx vitest run "src/app/(dashboard)/strategies/new/wizard" "src/app/(dashboard)/allocations/components"` | yes |
| LINT-01 | server pages / factsheet | unit | `npx vitest run "src/app/factsheet/[id]/v2" "src/app/(dashboard)/recommendations"` | yes |
| LINT-01 | lockfile hygiene | unit | `npx vitest run src/__tests__/check-banned-packages.test.ts` and `npm ci` | yes |
| UPKP-03 | 2.2.4 host-gated shebang pinned | unit | `npx vitest run src/lib/ratelimit-wire.test.ts` (name is the plan's choice) | Wave 0 gap |
| UPKP-03 | limiter callers | unit | `npx vitest run src/lib/ratelimit.test.ts "src/app/api"` (seam tests) | yes |
| UPKP-03 | real-Redis breaker | lane | `docker compose -f docker-compose.redis-test.yml up -d && npm run test:redis` or CI `frontend-seam-redis` | yes |
| UPKP-04 | Expires future and < 365 d | unit | `npx vitest run src/__tests__/security-txt.test.ts` | yes |

PROOF-01 neuters (each must go RED then GREEN after a byte-backup restore, never `git checkout`): security.txt (3 variants above); ratelimit pin test (flip the host); for LINT-01 the lint IS the gate, so neuter by re-introducing one removed pattern per plan (for example move a ref write back into render in cross-tab.ts) and confirm the harness reports it, then restore.

### Sampling Rate
- **Per task commit:** harness on the touched files plus that component's test files.
- **Per wave merge:** all plan-listed vitest paths plus `npm run typecheck`.
- **Phase gate:** after the bump: `npm ci && npm run lint && npm run typecheck && npm test`.

### Wave 0 Gaps
- [ ] react-hooks 7.1.1 scratch harness (recipe above), recreated by the executor
- [ ] `ratelimit` wire-form pin test (new)
- [ ] a narrow test for `discovery/layout.tsx` fail-closed gate (none exists) or an explicit citation of the recommendations tests

## Security Domain

`security_enforcement` is not set to false in this phase's inputs; included.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | n/a |
| V3 Session Management | no | n/a |
| V4 Access Control | yes (discovery layout, recommendations page attestation gate) | keep the fail-closed gate: any lookup error or missing row renders `AccreditedInvestorGate`; P9 preserves it, covered by recommendations tests |
| V5 Input Validation | no change | n/a |
| V6 Cryptography | no | n/a |
| V14 Config / supply chain | yes | lockfile review, `check-banned-packages`, `npm ci`, legitimacy audit above |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Fail-open attestation gate after refactor | Elevation of privilege | single `if (!attestedAt)` gate; error leaves `attestedAt` null |
| Rate limiter silently stops enforcing after bump | DoS | wire-form pin test; production still fail-closed via `ratelimit.ts` matrix |
| Typosquatted/new package | Tampering | all three packages are existing deps; tarball read; no postinstall |
| Stale security.txt | Repudiation | Expires renewed; TODOS entry re-booked |

## Sources

### Primary (HIGH confidence)
- This worktree, 2026-12-07: eslint 69-error JSON, `npm ci` logs, harness runs, vitest runs (MatchQueueIndex 3/3, cross-tab 44/44, StrategyTable 359/359, ScenarioComposer 603/603; AllocatorMatchQueue 11 failing on the naive prototype)
- `npm pack` of `eslint-config-next@16.5.0`, `eslint-plugin-react-hooks@7.1.1`, `@upstash/ratelimit@2.2.4` (source read)
- npm registry via `npm view`
- Local `redis-server` 8.6.2 probe

### Secondary (MEDIUM confidence)
- redis.io eval-intro (confirms a `#!lua flags=` shebang exists from 7.0; the flag list is on a linked page not read)
- `.github/dependabot.yml`, `ci.yml` `frontend-seam-redis`, `docker-compose.redis-test.yml`, `TODOS.md`, `package.json`

### Tertiary (LOW confidence)
- A2, A3 in the Assumptions Log

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (versions read from the registry and a real install)
- Architecture/fix patterns: HIGH for verified rows, MEDIUM for rows marked R
- Pitfalls: HIGH (each was hit during prototyping)
- UPKP-03: MEDIUM (source and a local Redis probe; lane not run; founder read caveat)

**Research date:** 2026-12-07
**Valid until:** 2026-12-14 (parallel phases keep merging code under the old plugin; re-measure the 69 count at plan time and after each re-pick)

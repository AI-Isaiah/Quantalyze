---
phase: 252-deribitoptions-a-deribit-options-strategy-s-published-figure
reviewed: 2026-12-01T11:58:33Z
depth: standard
scope: round-2 re-review of the plan 252-12 gap-4 fix round, diff b1be6d4c9..84316bfbf (src only); plan-12 context ef3578446..84316bfbf
files_reviewed: 4
files_reviewed_list:
  - src/lib/factsheet/composite-read-path.ts
  - src/__tests__/smoothed-segment-withheld.test.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.composite.render.test.tsx
findings:
  critical: 0
  warning: 0
  info: 0
  total: 0
  necessity: 0
status: clean
---

# Phase 252: Code Review Report (gap 4, round 2: re-review of the WR-01 and SF-01 fixes)

**Reviewed:** 2026-12-01T11:58:33Z
**Depth:** standard, plus cross-file tracing of the read path's input and of the wizard's remaining readers
**Files Reviewed:** 4
**Status:** clean
**Threshold:** MEDIUM and above only, as briefed.

## Summary

Both round-1 findings are resolved. The fixes introduce no new MEDIUM or higher issue.

**Verdict: PASS. WR-01 is resolved, SF-01 is resolved, and there are 0 new findings at MEDIUM or above.**

### SF-01: resolved (`aa8221b79`)

`composite-read-path.ts:426-429` now reads:

```ts
const smoothedObj = (metricsByBasis as { smoothed_mtm?: unknown } | undefined)?.smoothed_mtm;
const smoothedStored = hasBasisHeadline(smoothedObj);
const smoothedWithheld = smoothedObj != null && isOptionsCashWalletBook(dqf);
const smoothedAvailable = smoothedStored && !smoothedWithheld;
```

I checked each row shape against the code:

- **Promoted composite** (marker present, no reason): `isOptionsCashWalletBook` is false because it reads only `mtm_gated_reason` (`headline-basis.ts:154-157`). So `smoothedWithheld` is false and `smoothedAvailable === smoothedStored`. The series read, `promotedMarker && smoothedAvailable && smoothedSeries !== null` and `headlineBasis` are all unchanged, so the row still opens on smoothed. C1 pins this and is green.
- **Unpromoted options composite with any stored smoothed object:** withheld. The withhold block at `:461-464` omits the key, and `readSmoothedSeries` is skipped because it keys on `smoothedAvailable`. The gate reason is `smoothed_basis_withheld` because `smoothedAvailable` is false and `smoothedWithheld` is true.
- **What "any stored object" means, traced to the input:** the read path receives `rebuildMetricsJsonByBasis(analytics)` (`fetch-and-build-payload.ts:385`, passed in at `:536-540`). `rebuildMetricsJsonByBasis` (`by-basis-projection.ts:59-76`) emits a basis only when at least one of its alias values is finite, and never emits an all-null object or a `null`. So `smoothedObj != null` means exactly "a smoothed basis with at least one stored figure". A row with no smoothed pass has no key, which keeps C2 ("not computed") correct, and C2 is green.
- **Reason plus marker:** still withheld, with no `headlineBasis` (C3, green).
- **Untrusted reason variants:** the strict predicate is unchanged (C4, green).
- **Promoted row with a degenerate smoothed object:** unchanged from the base commit. No reason means no withhold, and `promotedMarker && !smoothedHeadline` still reports to Sentry with the cash basis withheld. The fix did not touch this path.
- **Cache:** `origin/main` (at `8cd82c299`) still keys `factsheet-v2-payload-v32`. HEAD's v33 bump ships in the same merge as this widened trigger, so no v33 entry can have been built by the pre-fix code.
- **Other places that mirror the trigger:** none. `smoothed_basis_withheld` is produced only in `composite-read-path.ts`. The OG route uses `isOptionsCashWalletBook` for the cash dash and not for the smoothed gate. The single-key arm (`:888`) is untouched, which matches the round-1 deferral.

### WR-01: resolved (`bc6d9e63a`)

The sentence is gone, along with the `smoothedMtmAvailable` field, its derivation, its assignment and the `hasBasisHeadline` import. `grep -rn "smoothedMtmAvailable\|available on the published factsheet" src` finds only the flipped test's docstring and its title.

**Nothing else in the wizard reads the removed field.** I traced every `analyticsRow` consumer in `SyncPreviewStep.tsx` (`:1547-1874`). `draftFigureVerdict` (`:451`) reads only the `RecordScalarRow` scalars through `recordFromScalars`. No consumer reads `metrics_json_by_basis`, so the column's only remaining appearance is the select string at `:1478` (see the note below). `npx tsc --noEmit` exits 0 at HEAD.

### The new and flipped tests can fail

I measured this in a scratch detached worktree at `84316bfbf` and removed it afterwards. The reviewed tree was never edited. Baseline: both files green at HEAD, 58 tests (9 + 49).

1. **M1, trigger reverted to `smoothedStored && isOptionsCashWalletBook(dqf)`:** C5 goes RED on the gate (`- "reason": "smoothed_basis_withheld"` / `+ "reason": "smoothed_basis_unavailable"`). 1 failed, 8 passed.
2. **M2, gate kept fixed but the omission narrowed to `if (smoothedWithheld && smoothedStored)`:** C5 goes RED on the leak itself (`expected { cumulative_return: null, …(6) } to be undefined` at `metricsByBasis.smoothed_mtm`). This proves that C5 catches the serialized object independently of the gate reason. 1 failed, 8 passed.
3. **M3, `SyncPreviewStep.tsx` restored from `b1be6d4c9` with the flipped test unchanged:** the WR-01 test goes RED. 1 failed, 48 passed. The same test also positively asserts that the `Mark-to-market view unavailable — …` caveat renders, so its absence assertion runs on a rendered box and is not vacuous.

### Below threshold (recorded here per the repo's LOW rule, not counted, not routed)

- `SyncPreviewStep.tsx:1478` still selects `metrics_json_by_basis`, which now has no reader in the wizard. It is a dead column read, owner-scoped (the owner can read the row under RLS anyway), and nothing is rendered from it. LOW.
- The sibling test `IN-03: NO persisted smoothed headline → the MTM caveat carries NO smoothed addendum` can no longer fail, because the addendum no longer exists in the component. LOW.

---

_Reviewed: 2026-12-01T11:58:33Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

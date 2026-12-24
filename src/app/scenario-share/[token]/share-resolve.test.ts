/**
 * Plan 25-04 / SHARE-02 — the DI-23-01 honest-absence unit test.
 *
 * `resolveSharedScenario` is the PURE decision layer between the leak-scoped
 * `get_shared_scenario` RPC row and the recipient page render. The single
 * load-bearing invariant it encodes is the **DI-23-01 landmine**:
 *
 *   The dashboard codec (`scenarioDraftCodec`) returns `value = defaultDraft`
 *   on its `"readonly"` (version_ahead) and `"reset"` (parse_failed /
 *   schema_invalid / version_mismatch) outcomes. On the dashboard that default
 *   is the VIEWER'S live holdings. On a PUBLIC share page there is no viewer
 *   book, but rendering `.value` on a non-"ok" outcome would still surface a
 *   live-book-SHAPED object to an anonymous recipient. So the helper MUST
 *   branch on `outcome` and NEVER read `.value` unless `outcome === "ok"`.
 *
 * These tests mutation-prove that a version-ahead / garbage draft yields
 * `kind:"honest-absence"` and NEVER a computed curve / metrics object — i.e.
 * the helper cannot regress into reading the codec default and rendering it.
 *
 * They also pin the compute path: a valid v2 draft with a published series
 * resolves to `kind:"ok"` with non-null `computeScenario` metrics, and an
 * empty-`addedStrategies` draft resolves to `kind:"ok"` carrying the engine's
 * degenerate all-null shape (series=[] is expected, not a bug).
 */
import { describe, it, expect } from "vitest";

import { resolveSharedScenario } from "./share-resolve";
import {
  SCENARIO_SCHEMA_VERSION,
  type ScenarioDraft,
} from "@/app/(dashboard)/allocations/lib/scenario-state";
import {
  computeMetricsForDraft,
  type ScenarioCompareInputs,
} from "@/app/(dashboard)/allocations/lib/scenario-compare";
import type { StrategyForBuilderId } from "@/app/(dashboard)/allocations/lib/scenario-adapter";
import { coverageSpanOf, defaultWindowFor } from "@/lib/scenario-window";
import type { DailyPoint } from "@/lib/scenario";
import { convertNativeReturnsToUsd } from "@/lib/factsheet/native-to-usd";

// --- Fixtures --------------------------------------------------------------

const STRAT_A = "11111111-1111-4111-8111-111111111111";
const STRAT_B = "22222222-2222-4222-8222-222222222222";

/** A long, drifting daily-return series so computeScenario clears its n>=10
 *  floor and produces non-null metrics. 40 points, small positive drift. */
function makeSeries(seedOffset: number): DailyPoint[] {
  return makeSeriesFrom("2023-01-01", 40, seedOffset);
}

/** `makeSeries` with an arbitrary start date + length — for RAGGED-span
 *  fixtures where the intersection default must differ from the union. */
function makeSeriesFrom(
  startDate: string,
  days: number,
  seedOffset: number,
): DailyPoint[] {
  const out: DailyPoint[] = [];
  const start = new Date(startDate + "T00:00:00Z");
  for (let i = 0; i < days; i += 1) {
    const d = new Date(start.getTime() + i * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    // Deterministic, non-constant series (avoids zero-variance degeneracy).
    const value = 0.001 + 0.002 * Math.sin((i + seedOffset) / 3);
    out.push({ date, value });
  }
  return out;
}

/** A valid current-version draft with two added strategies at equal weight. */
function okDraft(): ScenarioDraft {
  return {
    schema_version: SCENARIO_SCHEMA_VERSION, // the live constant (4 as of v1.6)
    init_holdings_fingerprint: "BTC:binance:spot",
    toggleByScopeRef: { [STRAT_A]: true, [STRAT_B]: true },
    addedStrategies: [
      { id: STRAT_A as never, name: "Alpha", markets: ["BTC"], strategy_types: ["trend"] },
      { id: STRAT_B as never, name: "Beta", markets: ["ETH"], strategy_types: ["mr"] },
    ],
    weightOverrides: { [STRAT_A]: 0.5, [STRAT_B]: 0.5 },
    // v1.6 MEMBER-01 — a current-version draft carries explicit membership.
    memberKeyIds: [],
    lastEditedAt: "2026-06-22T00:00:00.000Z",
  };
}

/** The RPC series rows for the two added strategies. */
function okSeriesRows() {
  return [
    { strategy_id: STRAT_A, daily_returns: makeSeries(0) },
    { strategy_id: STRAT_B, daily_returns: makeSeries(7) },
  ];
}

// --- Tests -----------------------------------------------------------------

describe("resolveSharedScenario — DI-23-01 honest-absence (SHARE-02)", () => {
  it("version-ahead draft (schema_version > live SCENARIO_SCHEMA_VERSION) → honest-absence, NEVER a curve", () => {
    // SCENARIO_SCHEMA_VERSION + 1 is strictly ahead of the live constant. The
    // codec returns outcome:"readonly" with value=defaultDraft — reading that
    // here would leak a live-book-shaped object. The helper must honest-absence
    // it. (v1.5: the constant bumped 2→3; v1.6 MEMBER-01: 3→4. This fixture uses
    // SCENARIO_SCHEMA_VERSION + 1 so it self-adjusts to 5 and keeps exercising
    // the forward-compat readonly path — Pitfall 2.)
    expect(SCENARIO_SCHEMA_VERSION).toBe(4); // pin against the live constant
    const aheadDraft = { ...okDraft(), schema_version: SCENARIO_SCHEMA_VERSION + 1 };

    const result = resolveSharedScenario(
      {
        name: "Future scenario",
        draft: aheadDraft,
        schema_version: SCENARIO_SCHEMA_VERSION + 1,
        series: okSeriesRows(),
      },
    );

    expect(result.kind).toBe("honest-absence");
    // Mutation-proof: the result carries NO computed/curve fields. A regression
    // that read `.value` on the readonly outcome would produce a kind:"ok".
    expect(result).not.toHaveProperty("metrics");
    expect(result).not.toHaveProperty("portfolioDaily");
  });

  it("unparseable / garbage draft → honest-absence (reset outcome), NEVER a curve", () => {
    // A non-object / shape-invalid draft fails the codec's whole-shape parse →
    // outcome:"reset", value=defaultDraft. Must honest-absence, never render.
    const garbage = { not: "a draft", schema_version: 2 } as unknown as ScenarioDraft;

    const result = resolveSharedScenario(
      { name: "Broken", draft: garbage, schema_version: 2, series: [] },
    );

    expect(result.kind).toBe("honest-absence");
    expect(result).not.toHaveProperty("metrics");
  });

  it("valid ok draft with a published series → kind:'ok' with non-null computeScenario metrics", () => {
    const result = resolveSharedScenario(
      { name: "Two-strategy blend", draft: okDraft(), schema_version: 2, series: okSeriesRows() },
    );

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.name).toBe("Two-strategy blend");
    // Non-degenerate: 40 overlapping days, 2 strategies → real metrics + curve.
    expect(result.metrics.n).toBeGreaterThanOrEqual(10);
    expect(result.metrics.twr).not.toBeNull();
    expect(result.metrics.correlation_matrix).not.toBeNull();
    expect(result.metrics.equity_curve.length).toBeGreaterThan(0);
    expect(result.portfolioDaily.length).toBeGreaterThan(0);
  });

  it("ok draft with EMPTY addedStrategies (series=[]) → honest-absence with reason 'book-only' (RE-BASELINED, P61-BUG-2)", () => {
    // RE-BASELINED 2026-07-02 (reviewed act, P61-BUG-2): this test previously
    // pinned kind:"ok" with the degenerate all-null metrics shape ("the
    // components render their honest empty states"). The Phase-61 authed prod
    // canary proved that shape renders as a DEAD share page — "0 overlapping
    // days", every metric an em-dash — indistinguishable from a broken link.
    // A holdings/book-only draft has nothing this page is ALLOWED to compute
    // (the live-book boundary never resolves the owner's private series here),
    // so the honest state is the designed honest-absence card with the
    // book-only reason, not a computed-looking shell of nulls.
    const emptyDraft: ScenarioDraft = {
      ...okDraft(),
      toggleByScopeRef: {},
      addedStrategies: [],
      weightOverrides: {},
    };

    const result = resolveSharedScenario(
      { name: "Holdings reweight only", draft: emptyDraft, schema_version: 2, series: [] },
    );

    expect(result.kind).toBe("honest-absence");
    expect(
      result.kind === "honest-absence" ? result.reason : undefined,
    ).toBe("book-only");
  });

  it("returns the strategy name map for the resolved series (de-aliased labels for the heatmap)", () => {
    const result = resolveSharedScenario(
      { name: "Blend", draft: okDraft(), schema_version: 2, series: okSeriesRows() },
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.strategyNames[STRAT_A]).toBe("Alpha");
    expect(result.strategyNames[STRAT_B]).toBe("Beta");
  });
});

// ===========================================================================
// WR-05 — the SHARED projection must equal the OWNER's saved projection.
//
// The whole value of the public share page is an HONEST projection. The
// recipient path (resolveSharedScenario) must derive per-strategy effective
// weights EXACTLY as the owner's compare engine (computeMetricsForDraft) does,
// so a recipient never sees a different blend than the owner saved. The bug:
// `weightOverrides[id] ?? 0` (a) silently passed a NaN/Infinity override through
// to computeScenario (the owner rejects non-finite → 0) and (b) the `??`-only
// guard implied "missing → 0" without matching the owner's finite-guard. These
// tests pin owner==recipient for a MIXED explicit/implicit-weight draft and for
// a NON-FINITE override — both would fail under the old `?? 0`.
// ===========================================================================

describe("resolveSharedScenario — owner-projection parity (WR-05)", () => {
  /** Build the owner-side ScenarioCompareInputs for a pure ADDED-strategies
   *  draft (no live holdings) — the recipient page only ever resolves added
   *  strategies (holdings refs are the allocator's live book and never in the
   *  RPC series). Phase 63 ENGINE-02: the holdings-snapshot inputs are deleted;
   *  an empty-membership draft computes series-space added-only via
   *  buildAddedOnlySet, so the owner's adapter still produces the same
   *  StrategyForBuilder set the recipient builds directly. */
  function ownerInputsFor(seriesById: Record<string, DailyPoint[]>): ScenarioCompareInputs {
    return {
      addedStrategyReturnsLookup: seriesById as Record<StrategyForBuilderId, DailyPoint[]>,
      addedStrategyMetadataLookup: {},
    };
  }

  it("a MIXED explicit/implicit-weight draft: shared projection == owner projection (un-weighted add stays 0, matching the engine default)", () => {
    // STRAT_A has an explicit weight; STRAT_B is selected (toggle absent → on)
    // but carries NO weightOverrides entry — the legitimate "override map is not
    // a complete map" state WR-05 describes. The engine default for an
    // un-overridden added strategy is 0 (scenario-adapter invariant), so B
    // contributes nothing — BUT the OWNER sees exactly that too. Parity, not a
    // fabricated equal-weight.
    const mixedDraft: ScenarioDraft = {
      schema_version: SCENARIO_SCHEMA_VERSION,
      init_holdings_fingerprint: "",
      toggleByScopeRef: {}, // both added strategies default to selected
      addedStrategies: [
        { id: STRAT_A as never, name: "Alpha", markets: ["BTC"], strategy_types: ["trend"] },
        { id: STRAT_B as never, name: "Beta", markets: ["ETH"], strategy_types: ["mr"] },
      ],
      weightOverrides: { [STRAT_A]: 0.7 }, // B intentionally absent
      memberKeyIds: [],
      lastEditedAt: "2026-06-22T00:00:00.000Z",
    };
    const seriesA = makeSeries(0);
    const seriesB = makeSeries(7);

    const recipient = resolveSharedScenario(
      {
        name: "Mixed",
        draft: mixedDraft,
        schema_version: 2,
        series: [
          { strategy_id: STRAT_A, daily_returns: seriesA },
          { strategy_id: STRAT_B, daily_returns: seriesB },
        ],
      },
    );
    expect(recipient.kind).toBe("ok");
    if (recipient.kind !== "ok") throw new Error("expected ok");

    const owner = computeMetricsForDraft(
      mixedDraft,
      ownerInputsFor({ [STRAT_A]: seriesA, [STRAT_B]: seriesB }),
    );

    // The metrics the recipient renders are the SAME the owner computes for the
    // same draft + series — proving no divergent weighting.
    expect(recipient.metrics).toEqual(owner);
  });

  it("a partial override map (one weighted, one un-weighted): the recipient never silently equal-weights the un-weighted add", () => {
    // Guard the specific WR-05 honesty defect: a 2-strategy blend where only one
    // strategy is explicitly weighted must render the SAME way the owner saved
    // it — the un-weighted add stays at the engine default (0), NOT a fabricated
    // equal-weight that would misrepresent the saved scenario. Cross-check the
    // recipient against a manual single-strategy projection (A at full weight),
    // which is what the owner's renormalization produces when B's weight is 0.
    const partialDraft: ScenarioDraft = {
      schema_version: SCENARIO_SCHEMA_VERSION,
      init_holdings_fingerprint: "",
      toggleByScopeRef: { [STRAT_A]: true, [STRAT_B]: true },
      addedStrategies: [
        { id: STRAT_A as never, name: "Alpha", markets: ["BTC"], strategy_types: ["trend"] },
        { id: STRAT_B as never, name: "Beta", markets: ["ETH"], strategy_types: ["mr"] },
      ],
      weightOverrides: { [STRAT_A]: 1 }, // B intentionally has no entry
      memberKeyIds: [],
      lastEditedAt: "2026-06-22T00:00:00.000Z",
    };
    const seriesA = makeSeries(2);
    const seriesB = makeSeries(13);

    const recipient = resolveSharedScenario(
      {
        name: "Partial weights",
        draft: partialDraft,
        schema_version: 2,
        series: [
          { strategy_id: STRAT_A, daily_returns: seriesA },
          { strategy_id: STRAT_B, daily_returns: seriesB },
        ],
      },
    );
    expect(recipient.kind).toBe("ok");
    if (recipient.kind !== "ok") throw new Error("expected ok");

    // Owner projection for the SAME draft.
    const owner = computeMetricsForDraft(
      partialDraft,
      ownerInputsFor({ [STRAT_A]: seriesA, [STRAT_B]: seriesB }),
    );
    expect(recipient.metrics).toEqual(owner);

    // And concretely: an A-only draft (B genuinely removed) yields the SAME
    // projection — proving B's un-weighted (weight-0) inclusion is invisible
    // exactly as the engine intends, NOT silently blended at equal weight.
    const aOnlyDraft: ScenarioDraft = {
      ...partialDraft,
      toggleByScopeRef: { [STRAT_A]: true },
      addedStrategies: [
        { id: STRAT_A as never, name: "Alpha", markets: ["BTC"], strategy_types: ["trend"] },
      ],
    };
    const aOnly = resolveSharedScenario(
      {
        name: "A only",
        draft: aOnlyDraft,
        schema_version: 2,
        series: [{ strategy_id: STRAT_A, daily_returns: seriesA }],
      },
    );
    expect(aOnly.kind).toBe("ok");
    if (aOnly.kind !== "ok") throw new Error("expected ok");
    // twr is identical: B at weight 0 contributes nothing, so the partial-weight
    // blend == the A-only blend. If the recipient had equal-weighted B, twr would
    // differ.
    expect(recipient.metrics.twr).toEqual(aOnly.metrics.twr);
  });
});

// ===========================================================================
// PERSIST-02 — the recipient recomputes at the OWNER's saved coverage window,
// VERBATIM. The window rides in the returned `draft` JSONB (get_shared_scenario
// returns it whole — no RPC/SQL change) and share-resolve threads draft.window
// onto the engine state before computeScenario. A SAVED window is never
// re-derived from the recipient's series (which could differ from the owner's
// snapshot → divergent membership; Phase-59 Pitfall 5).
//
// Ship-review RT-1 (DELIBERATE contract correction): a WINDOWLESS draft — a
// pre-v1.5 upgraded-v2 share OR a v3 saved before a window was chosen — now
// defaults to the INTERSECTION of its strategies' coverage spans via the ONE
// shared helper chain (coverageSpanOf → defaultWindowFor), matching the locked
// 59-CONTEXT Area 2 Q4 decision: "Pre-v1.5 shared draft (v2, no window) →
// recipient defaults to intersection (same rule as owner reopen)". The prior
// pins here asserted the legacy UNION path, which made the SAME saved scenario
// compute under a DIFFERENT divisor rule on the share page than in the owner's
// composer (WINDOW-01 intersection auto-default) — re-baselined below.
// ===========================================================================
describe("resolveSharedScenario — owner coverage window verbatim (PERSIST-02)", () => {
  it("a v3 shared draft carrying a window resolves ok with effective bounds == the owner's saved window (recipient == owner, no re-derivation)", () => {
    // Both series span 2023-01-01 … 2023-02-09 (40 days). A window strictly
    // inside that span is covered by both strategies → member_count 2, and the
    // engine sets effective_start/effective_end to the WINDOW bounds verbatim.
    const savedWindow = { start: "2023-01-05", end: "2023-02-05" };
    const windowedDraft: ScenarioDraft = {
      ...okDraft(),
      schema_version: SCENARIO_SCHEMA_VERSION, // 3 — a v3 save carrying a window
      window: savedWindow,
    };

    const result = resolveSharedScenario({
      name: "Windowed blend",
      draft: windowedDraft,
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // The recipient's effective bounds ARE the owner's saved window — proving the
    // window threaded through verbatim (not the union/full-series bounds, which
    // would be 2023-01-01 … 2023-02-09).
    expect(result.metrics.effective_start).toBe(savedWindow.start);
    expect(result.metrics.effective_end).toBe(savedWindow.end);
    // Both strategies cover the window → the windowed blend is a real 2-member
    // projection (the honest recompute-at-owner's-window observable).
    expect(result.metrics.member_count).toBe(2);
  });

  it("a v3 windowless shared draft defaults to the INTERSECTION of its strategies' spans — same rule as owner reopen (RT-1 contract correction)", () => {
    // RE-BASELINED (ship-review RT-1, deliberate contract correction — locked
    // 59-CONTEXT Area 2 Q4): this pin previously asserted the legacy UNION path
    // (effective_start = the earliest series date). RAGGED spans make the two
    // rules observably different:
    //   A — 2023-01-01 … 2023-02-09 (40 days)
    //   B — 2023-01-15 … 2023-02-23 (40 days, ragged head AND tail)
    // Intersection = [2023-01-15, 2023-02-09]; union = [2023-01-01, 2023-02-23].
    const seriesA = makeSeries(0);
    const seriesB = makeSeriesFrom("2023-01-15", 40, 7);
    const windowlessV3: ScenarioDraft = {
      ...okDraft(),
      schema_version: SCENARIO_SCHEMA_VERSION,
    };
    const result = resolveSharedScenario({
      name: "Windowless v3",
      draft: windowlessV3,
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: [
        { strategy_id: STRAT_A, daily_returns: seriesA },
        { strategy_id: STRAT_B, daily_returns: seriesB },
      ],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // Intersection default — NOT the union's 2023-01-01 … 2023-02-23 bounds.
    expect(result.metrics.effective_start).toBe("2023-01-15");
    expect(result.metrics.effective_end).toBe("2023-02-09");
    // Both strategies cover the intersection by construction → a real 2-member
    // blend under the SAME divisor rule the owner's composer defaults to.
    expect(result.metrics.member_count).toBe(2);
  });

  it("a pre-v1.5 v2 (windowless) shared draft resolves ok (NOT honest-absence) after the non-destructive upgrade, at the intersection default", () => {
    // Wave 1 added the non-destructive v2→v3 codec branch; v1.6 MEMBER-01's
    // double bump moved v2 handling to the literal-2 chain branch: a valid v2
    // draft now decodes outcome:"ok" (reason "upgraded_v2_chain"), so
    // share-resolve reaches the compute path instead of honest-absencing every
    // pre-v1.5 share.
    // RE-BASELINED (ship-review RT-1, deliberate contract correction — locked
    // 59-CONTEXT Area 2 Q4: "recipient defaults to intersection, same rule as
    // owner reopen"): the ragged fixture proves the intersection rule, where
    // the prior union pin only held for equal spans.
    const seriesA = makeSeries(0); // 2023-01-01 … 2023-02-09
    const seriesB = makeSeriesFrom("2023-01-15", 40, 7); // 2023-01-15 … 2023-02-23
    const v2Draft: ScenarioDraft = {
      ...okDraft(),
      schema_version: 2, // pre-v1.5, windowless
    };

    const result = resolveSharedScenario({
      name: "Legacy v2 share",
      draft: v2Draft,
      schema_version: 2,
      series: [
        { strategy_id: STRAT_A, daily_returns: seriesA },
        { strategy_id: STRAT_B, daily_returns: seriesB },
      ],
    });

    // MUST be ok — resetting/honest-absencing here would silently 404 every
    // pre-window shared scenario (Phase-59 Pitfall 1 in the share path).
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.metrics.n).toBeGreaterThanOrEqual(10);
    // Windowless v2 → the intersection default, same rule as owner reopen.
    expect(result.metrics.effective_start).toBe("2023-01-15");
    expect(result.metrics.effective_end).toBe("2023-02-09");
  });

  it("determinism: the recipient's derived default == the composer's default for the same series (same shared helper → lexicographically identical window)", () => {
    // RT-1's honesty core: the windowless default is derived through the ONE
    // shared helper chain (coverageSpanOf → defaultWindowFor) that the
    // composer's WINDOW-01 auto-default uses — same helper, same inputs →
    // the lexicographically identical window on every surface. The oracle
    // computes the composer-side default DIRECTLY from the fixture series via
    // those helpers and requires the share page's effective bounds to equal it.
    const seriesA = makeSeriesFrom("2023-01-05", 60, 3);
    const seriesB = makeSeriesFrom("2023-01-20", 60, 11);
    const composerDefault = defaultWindowFor([
      coverageSpanOf(seriesA)!,
      coverageSpanOf(seriesB)!,
    ]);
    expect(composerDefault).not.toBeNull();

    const result = resolveSharedScenario({
      name: "Determinism",
      draft: { ...okDraft(), schema_version: SCENARIO_SCHEMA_VERSION },
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: [
        { strategy_id: STRAT_A, daily_returns: seriesA },
        { strategy_id: STRAT_B, daily_returns: seriesB },
      ],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.metrics.effective_start).toBe(composerDefault!.start);
    expect(result.metrics.effective_end).toBe(composerDefault!.end);
  });

  // Pre-landing review I5 pin (b), share path — an INVERTED (start > end)
  // owner window is well-formed for the codec (deliberately NO start<=end
  // refine: a refine failure would honest-absence/404 a live share over a
  // cosmetic field). The share path must NEVER throw and NEVER fabricate
  // bounds — the engine degrades honestly: zero days fall inside an inverted
  // window, so the blend is the n=0 all-null degenerate shape.
  it("an INVERTED (start > end) owner window resolves ok without throwing, all-null degenerate metrics, no fabricated bounds", () => {
    const invertedDraft: ScenarioDraft = {
      ...okDraft(),
      schema_version: SCENARIO_SCHEMA_VERSION,
      window: { start: "2023-02-05", end: "2023-01-05" }, // inverted, in-range days
    };
    const result = resolveSharedScenario({
      name: "Inverted window",
      draft: invertedDraft,
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // Honest degrade: no overlapping day satisfies start<=d<=end → n=0,
    // null metrics, empty curve — never a fabricated curve.
    expect(result.metrics.n).toBe(0);
    expect(result.metrics.twr).toBeNull();
    expect(result.metrics.equity_curve).toEqual([]);
    // The (frozen) engine echoes the APPLIED window verbatim as the effective
    // bounds — the owner's own saved value, per the PERSIST-02 verbatim
    // contract — it never invents bounds derived from data it didn't blend.
    expect(result.metrics.effective_start).toBe("2023-02-05");
    expect(result.metrics.effective_end).toBe("2023-01-05");
  });
});

// P61-BUG-2 (prod canary 2026-07-02) — a BOOK-ONLY draft (zero added
// strategies; its projection units are the owner's private per-key book
// series, which the live-book boundary never resolves here) must surface the
// designed honest-absence state with the "book-only" reason — not compute an
// empty set into a dead em-dash shell ("0 overlapping days", all metrics "—").
describe("resolveSharedScenario — book-only draft honest-absence (P61-BUG-2)", () => {
  it("a valid draft with ZERO added strategies → honest-absence with reason 'book-only', never a metrics shell", () => {
    const bookOnly: ScenarioDraft = {
      ...okDraft(),
      toggleByScopeRef: {},
      addedStrategies: [],
      weightOverrides: {},
    };
    const result = resolveSharedScenario({
      name: "Book-only scenario",
      draft: bookOnly,
      schema_version: 2,
      series: [], // the RPC resolves no series for book refs (live-book boundary)
    });
    expect(result.kind).toBe("honest-absence");
    expect(
      result.kind === "honest-absence" ? result.reason : undefined,
    ).toBe("book-only");
    // Structurally NOT a computed shell: no metrics/portfolioDaily leak out.
    expect("metrics" in result).toBe(false);
  });

  it("a draft WITH added strategies still resolves ok (the new branch never over-fires)", () => {
    const result = resolveSharedScenario({
      name: "Real share",
      draft: okDraft(),
      schema_version: 2,
      series: okSeriesRows(),
    });
    expect(result.kind).toBe("ok");
  });

  // MEMBER-03 (null-safe unification) — a PRE-v4 / v2 / v3 share arrives with
  // membership UNDERIVED (memberKeyIds ABSENT, not []). Book-only detection here
  // stays on the RESOLVED `strategies.length` (never `draft.memberKeyIds.length`)
  // precisely so this common path is surfaced honestly and the code never reads
  // .length off undefined. This fixture OMITS memberKeyIds entirely to exercise
  // the undefined-membership path — it must honest-absence "book-only", not throw.
  it("a v2 share with UNDEFINED membership (pre-v4) + zero added → honest-absence 'book-only', never throws", () => {
    const preV4BookOnly = {
      schema_version: 2, // pre-v4 — membership underived (undefined)
      init_holdings_fingerprint: "BTC:binance:spot",
      toggleByScopeRef: {},
      addedStrategies: [],
      weightOverrides: {},
      // memberKeyIds intentionally OMITTED — the null-safe path under test.
      // `as unknown as ScenarioDraft`: a pre-v4 blob genuinely lacks the
      // required-at-v4 field, which is exactly the underived-membership case.
      lastEditedAt: "2026-06-22T00:00:00.000Z",
    } as unknown as ScenarioDraft;

    const result = resolveSharedScenario({
      name: "Pre-v4 book-only",
      draft: preV4BookOnly,
      schema_version: 2,
      series: [],
    });
    expect(result.kind).toBe("honest-absence");
    expect(
      result.kind === "honest-absence" ? result.reason : undefined,
    ).toBe("book-only");
  });
});

// ===========================================================================
// Phase 64 / PRESENT-03 — isMixed (mixed-share caption condition).
//
// A MIXED shared draft blends the owner's PERSISTED book members
// (memberKeyIds) with catalog adds (addedStrategies). Only the catalog legs are
// publicly computable here (the live-book boundary never resolves the owner's
// per-key book series), so the rendered projection is the renormalized added
// legs — and the public page owes a one-line honesty caption saying exactly
// that. `resolveSharedScenario` exposes the render condition as a boolean
// `isMixed` on the kind:"ok" return, computed NULL-SAFELY from the already-
// decoded draft JSONB ONLY (no new RPC/SQL/query, zero private data).
//
// Render condition = memberKeyIds non-empty AND addedStrategies non-empty. The
// addedStrategies-non-empty half is GUARANTEED BY CONSTRUCTION on the ok branch
// (the :214 `strategies.length === 0` book-only guard already honest-absences a
// zero-added draft), so the ok-branch live gate is exactly the membership
// check — hence isMixed needs NO book-only case (a book-only-with-members draft
// never reaches the ok branch).
// ===========================================================================
describe("Phase 64 / PRESENT-03 — isMixed (mixed-share caption condition)", () => {
  // An api-key UUID (same id class as membership) — a persisted book member.
  const MEMBER_KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  it("a MIXED draft (memberKeyIds non-empty + added strategies) → kind:'ok' AND isMixed === true", () => {
    // Persisted membership (a book key) PLUS catalog adds with their series —
    // the F3 red-team case. Only the catalog legs are computable → the caption
    // must fire, so isMixed is true.
    const mixedDraft: ScenarioDraft = { ...okDraft(), memberKeyIds: [MEMBER_KEY] };

    const result = resolveSharedScenario({
      name: "Mixed share",
      draft: mixedDraft,
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.isMixed).toBe(true);
  });

  it("MEMBER-03 leak guard — a MIXED ResolvedOk strips memberKeyIds to the isMixed boolean; the raw api-key UUIDs NEVER reach the public projection", () => {
    // The RPC row's draft.memberKeyIds legitimately carries the owner's persisted
    // book membership (api-key UUIDs) — the SQL leak test's Assertion 1 pins that
    // POSITIVE round-trip through get_shared_scenario BY DESIGN (the draft rides
    // whole; the member is the same id class as the strategy ids already in the
    // payload, so it never trips the byte-frozen over-return guard). The honest
    // stripping to `isMixed` happens HERE, in the pure resolve layer the anonymous
    // page consumes: ResolvedOk exposes ONLY the derived boolean, never the raw
    // ids. Grep the serialized resolved object for the seeded member UUID — it
    // must be absent. RED-provable: exposing `memberKeyIds` on ResolvedOk (or
    // spreading the decoded draft into the return) reintroduces the UUID and
    // fails this. This is the vitest counterpart the SQL nuance calls for — the
    // over-return guard stays byte-intact; this pins the layer that CAN honestly
    // assert the strip (the RPC payload legitimately holds the ids).
    const mixedDraft: ScenarioDraft = { ...okDraft(), memberKeyIds: [MEMBER_KEY] };

    const result = resolveSharedScenario({
      name: "Mixed share",
      draft: mixedDraft,
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // The membership is reflected ONLY as the boolean signal…
    expect(result.isMixed).toBe(true);
    // …and the raw api-key UUID is nowhere in the resolved projection the page
    // consumes (name / metrics / portfolioDaily / strategyNames / isMixed).
    expect(JSON.stringify(result)).not.toContain(MEMBER_KEY);
  });

  it("a CATALOG-ONLY draft (memberKeyIds []) → kind:'ok' AND isMixed === false (no caption)", () => {
    // okDraft() carries memberKeyIds: [] — a pure catalog blend, no book member.
    // Nothing to disclose → isMixed false → NO caption.
    const result = resolveSharedScenario({
      name: "Catalog-only share",
      draft: okDraft(),
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.isMixed).toBe(false);
  });

  it("a PRE-v4 draft (membership OMITTED → undefined at runtime) → kind:'ok' AND isMixed === false (never invent a caption for unknown membership)", () => {
    // Copies the :556-568 omitted-membership idiom: a lower-schema-version draft
    // WITH catalog adds whose decode upgrades to ok, but whose memberKeyIds is
    // undefined at runtime (required-at-v4, absent in a pre-v4 blob). The
    // null-safe `(draft.memberKeyIds ?? []).length > 0` idiom must read falsy →
    // isMixed false → NO caption. We NEVER invent a caption for a draft whose
    // membership is unknown (honest-absence-of-membership unchanged).
    const preV4: Partial<ScenarioDraft> = { ...okDraft(), schema_version: 2 };
    delete preV4.memberKeyIds; // membership genuinely absent (undefined) at runtime

    const result = resolveSharedScenario({
      name: "Pre-v4 catalog share",
      draft: preV4 as ScenarioDraft,
      schema_version: 2,
      series: okSeriesRows(),
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.isMixed).toBe(false);
  });
});

// ===========================================================================
// Phase 84 (BLEND-01) — share-page blend-basis threading.
//
// A shared blend must annualize on the SAME rule as the live composer: √365 if
// ANY SELECTED leg is crypto, else √252 (blendPeriodsPerYear). The share page's
// SSR caller derives per-leg asset_class from a published-rows-only strategies
// read (NO get_shared_scenario RPC/migration — the phase-29 exit gate forbids
// /scenario|share/i DDL) and threads it in as the optional `assetClassById`
// second argument. ResolvedOk carries the basis actually used (periodsPerYear)
// so the page threads the IDENTICAL basis into ScenarioBenchmarkSection.
//
// twr is basis-invariant (return space); vol/sharpe ride √basis.
//
// RANK-06 (159-04) REVISED the unknown-leg arm: an all-unknown lookup is a
// SHARE-PAGE PROJECTION GAP (the published-rows read supplies assetClassById;
// a leg missing from it arrives null), and a gap now derives the conservative
// √365 clock rather than silently understating a crypto blend's vol. Only an
// EXPLICITLY-traditional lookup keeps √252. The suite above passes no lookup
// and asserts basis-invariant fields, so it is unaffected.
// ===========================================================================
describe("resolveSharedScenario — blend-basis threading (BLEND-01)", () => {
  it("a crypto-tagged lookup → the projection annualizes on √365 and ResolvedOk.periodsPerYear === 365", () => {
    const row = {
      name: "Crypto blend",
      draft: okDraft(), // STRAT_A + STRAT_B both selected
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    };

    const crypto = resolveSharedScenario(row, { [STRAT_A]: "crypto" });
    const tradfi = resolveSharedScenario(row, {
      [STRAT_A]: "traditional",
      [STRAT_B]: "traditional",
    });

    expect(crypto.kind).toBe("ok");
    expect(tradfi.kind).toBe("ok");
    if (crypto.kind !== "ok" || tradfi.kind !== "ok")
      throw new Error("expected ok");

    // A SELECTED crypto leg → √365; an explicitly-traditional blend → √252.
    expect(crypto.periodsPerYear).toBe(365);
    expect(tradfi.periodsPerYear).toBe(252);

    // twr is basis-invariant — identical underlying blended series.
    expect(crypto.metrics.twr).toBe(tradfi.metrics.twr);
    // …but the RISK-clock metric genuinely differs (the basis reached compute).
    expect(crypto.metrics.volatility).not.toBe(tradfi.metrics.volatility);
    expect(crypto.metrics.volatility).not.toBeNull();
  });

  it("RANK-06: no lookup and an EMPTY lookup are byte-identical, and both are the √365 projection-gap case", () => {
    const row = {
      name: "Unknown blend",
      draft: okDraft(),
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    };

    const bare = resolveSharedScenario(row);
    const empty = resolveSharedScenario(row, {});
    const tradfi = resolveSharedScenario(row, {
      [STRAT_A]: "traditional",
      [STRAT_B]: "traditional",
    });

    expect(bare.kind).toBe("ok");
    expect(tradfi.kind).toBe("ok");
    if (bare.kind !== "ok" || tradfi.kind !== "ok")
      throw new Error("expected ok");
    // RANK-06: a share row whose published-rows read supplied no class for a
    // SELECTED leg is a projection gap, not a tradfi blend → the conservative
    // √365 clock. This was 252 before 159-04 (a deliberate economics change).
    expect(bare.periodsPerYear).toBe(365);
    // Supplying an empty lookup changes NOTHING (both are the same gap).
    expect(empty).toEqual(bare);
    // Non-vacuous: the stated-traditional blend over the SAME row is genuinely
    // the other clock, and its RISK metric genuinely differs.
    expect(tradfi.periodsPerYear).toBe(252);
    expect(bare.metrics.volatility).not.toBe(tradfi.metrics.volatility);
    // RETURN space is unmoved by the clock (#597 scope).
    expect(bare.metrics.twr).toBe(tradfi.metrics.twr);
  });

  it("an added-only draft's asset_class comes from the lookup; ONE crypto leg among stated-traditional legs still flips the blend to √365", () => {
    // Two selected added legs, only ONE tagged crypto → any-crypto rule → √365.
    const row = {
      name: "One crypto leg",
      draft: okDraft(),
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: okSeriesRows(),
    };
    // STRAT_B is STATED traditional (a 252 leg — RANK-06: leaving it absent
    // would make it a 365 projection-gap leg and this pin vacuous, since the
    // blend would ride 365 with or without STRAT_A's crypto tag).
    const result = resolveSharedScenario(row, {
      [STRAT_A]: "crypto",
      [STRAT_B]: "traditional",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.periodsPerYear).toBe(365);

    // All-traditional lookup → √252 (no crypto leg selected).
    const tradfi = resolveSharedScenario(row, {
      [STRAT_A]: "traditional",
      [STRAT_B]: "traditional",
    });
    expect(tradfi.kind).toBe("ok");
    if (tradfi.kind !== "ok") throw new Error("expected ok");
    expect(tradfi.periodsPerYear).toBe(252);
  });

  it("the lookup NEVER resurrects an honest-absence branch (book-only stays book-only)", () => {
    const bookOnly: ScenarioDraft = {
      ...okDraft(),
      toggleByScopeRef: {},
      addedStrategies: [],
      weightOverrides: {},
    };
    const result = resolveSharedScenario(
      { name: "Book-only", draft: bookOnly, schema_version: 2, series: [] },
      { [STRAT_A]: "crypto" }, // a lookup must not conjure a projection
    );
    expect(result.kind).toBe("honest-absence");
    expect(
      result.kind === "honest-absence" ? result.reason : undefined,
    ).toBe("book-only");
    // No periodsPerYear leaks onto an honest-absence result.
    expect(result).not.toHaveProperty("periodsPerYear");
  });
});

// ===========================================================================
// LEV-02 (round-2 H-1) — the SHARE page must APPLY the owner's persisted
// per-strategy leverage. Pre-fix, resolveSharedScenario built the engine state
// with NO leverage key ("no leverage is persisted... transient UI state"), so a
// 3× share rendered the recipient a 1× track under the same scenario name — the
// v1.5 PERSIST-02 cross-surface-divergence class. The persisted leverage is now
// part of what the scenario MEANS: the recipient projects at the owner's saved
// multipliers (sanitize-on-read) AND the page labels the modeled state.
// ===========================================================================
describe("resolveSharedScenario — persisted leverage applied + labeled (round-2 H-1)", () => {
  const STRAT = "11111111-1111-4111-8111-111111111111";

  function oneLegDraft(leverageOverrides: Record<string, number>): ScenarioDraft {
    return {
      schema_version: SCENARIO_SCHEMA_VERSION,
      init_holdings_fingerprint: "",
      toggleByScopeRef: { [STRAT]: true },
      addedStrategies: [
        { id: STRAT as never, name: "Alpha", markets: ["BTC"], strategy_types: ["trend"] },
      ],
      weightOverrides: { [STRAT]: 1 },
      leverageOverrides,
      memberKeyIds: [],
      lastEditedAt: "2026-06-22T00:00:00.000Z",
    };
  }

  const rowFor = (draft: ScenarioDraft) => ({
    name: "Levered",
    draft,
    schema_version: SCENARIO_SCHEMA_VERSION,
    series: [{ strategy_id: STRAT, daily_returns: makeSeries(0) }],
  });

  it("a shared draft with leverageOverrides {A:3} projects a LEVERED curve (≠ the un-levered curve) and flags leveraged", () => {
    const levered = resolveSharedScenario(rowFor(oneLegDraft({ [STRAT]: 3 })));
    const unlevered = resolveSharedScenario(rowFor(oneLegDraft({})));
    expect(levered.kind).toBe("ok");
    expect(unlevered.kind).toBe("ok");
    if (levered.kind !== "ok" || unlevered.kind !== "ok") throw new Error("expected ok");

    // The persisted 3× moved the projection — the recipient sees the SAME
    // levered track the owner saved, never a silently un-levered one.
    expect(levered.metrics.twr).not.toEqual(unlevered.metrics.twr);
    // …and the page is told to LABEL the modeled state (composer caveat parity).
    expect(levered.leveraged).toBe(true);
    expect(unlevered.leveraged).toBe(false);
  });

  it("owner==recipient parity under leverage — the recipient curve equals the composer's computeMetricsForDraft output", () => {
    const draft = oneLegDraft({ [STRAT]: 3 });
    const recipient = resolveSharedScenario(rowFor(draft));
    expect(recipient.kind).toBe("ok");
    if (recipient.kind !== "ok") throw new Error("expected ok");

    const owner = computeMetricsForDraft(draft, {
      addedStrategyReturnsLookup: {
        [STRAT]: makeSeries(0),
      } as Record<StrategyForBuilderId, DailyPoint[]>,
      addedStrategyMetadataLookup: {},
    });
    // The SAME saved scenario computes identically on the owner's compare engine
    // and the recipient's share page — no cross-surface divergence.
    expect(recipient.metrics).toEqual(owner);
  });

  it("a toggled-OFF leg carrying leverage does NOT raise the modeled caption (composer leverageApplied parity)", () => {
    const draft = oneLegDraft({ [STRAT]: 3 });
    draft.toggleByScopeRef = { [STRAT]: false };
    const result = resolveSharedScenario(rowFor(draft));
    // strategies.length is still 1 (an added leg exists) so it stays kind:"ok",
    // but the leg is not selected → not effective → no modeled caption.
    if (result.kind === "ok") expect(result.leveraged).toBe(false);
  });
});

// --- Phase 147 / SCEN-01 — returns_series resolution ------------------------

/**
 * WHY these exist: the `get_shared_scenario` RPC's `series` jsonb carries ONLY
 * the `daily_returns` column, which is populated by CSV ingest alone. An
 * analytics-service-only strategy leaves it null and writes the real track to
 * `strategy_analytics.returns_series` as a CUMPROD WEALTH INDEX. Pre-147 this
 * layer called `normalizeDailyReturns(s.daily_returns)` — so a share recipient
 * silently received an EMPTY leg for exactly the strategies whose series exists,
 * while the owner's composer showed the real blend. The RPC cannot be widened
 * (the phase-29 frozen-spine gate fails the build on any /scenario|share/i
 * migration), so the wealth index arrives caller-side and is threaded in here.
 *
 * The economic invariant under test is the DIFFERENCING: a wealth index must be
 * converted to returns via successive ratios, never forwarded raw (a raw-forward
 * reads a 1.0 wealth base as a +100% day and inflates every downstream metric).
 */
const SC_STRAT = "33333333-3333-4333-8333-333333333333";

/**
 * The ORACLE — a known daily-return series. The wealth-index fixture below is
 * built from it by CUMPRODUCT, the mathematical INVERSE of the differencing
 * under test, so these expectations are never re-derived through
 * `equityCurveToDailyReturns` (self-referential oracles let three money bugs
 * survive six review passes; the oracle must pin the economics, not the impl).
 * 11 returns → n ≥ 10, clearing computeScenario's metrics floor so the blended
 * per-day values are observable on `portfolioDaily` at all.
 */
const KNOWN_RETURNS = [
  0.05, -0.1, 0.1, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01,
];

/**
 * Build an ANCHORED cumprod wealth index: a 1.0 base row on day 0, then
 * w_i = w_{i-1}·(1+r_i). ⚠️ The 1.0 base row is a TEST CONVENIENCE (it makes
 * every KNOWN_RETURNS entry recoverable by differencing) — the analytics-service
 * writer never persists it. Production's `returns_series` is `(1+r).cumprod()`
 * over the returns' OWN date index, so its first element is (1 + r_0)
 * (metrics.py day-0-exclusion semantics); the production-shaped companion test
 * below (`.slice(1)` of this fixture) pins that N−1 reality.
 * Explicit consecutive UTC dates, no randomness. With KNOWN_RETURNS the head is
 * the hand-computed [1.0, 1.05, 0.945, 1.0395] (asserted below as a fixture
 * integrity check — a broken builder must not silently weaken these tests).
 */
function makeWealthIndex(startDate: string, returns: number[]): DailyPoint[] {
  const start = new Date(startDate + "T00:00:00Z");
  const out: DailyPoint[] = [{ date: startDate, value: 1 }];
  let w = 1;
  for (let i = 0; i < returns.length; i += 1) {
    w *= 1 + returns[i];
    const d = new Date(start.getTime() + (i + 1) * 86_400_000);
    out.push({ date: d.toISOString().slice(0, 10), value: w });
  }
  return out;
}

/** A single fully-weighted, toggled-on added leg, so the blended
 *  `portfolioDaily` IS that leg's resolved series (weight renormalizes to 1). */
function scDraft(): ScenarioDraft {
  return {
    schema_version: SCENARIO_SCHEMA_VERSION,
    init_holdings_fingerprint: "",
    toggleByScopeRef: { [SC_STRAT]: true },
    addedStrategies: [
      {
        id: SC_STRAT as never,
        name: "Analytics-only",
        markets: ["BTC"],
        strategy_types: ["trend"],
      },
    ],
    weightOverrides: { [SC_STRAT]: 1 },
    memberKeyIds: [],
    lastEditedAt: "2026-06-22T00:00:00.000Z",
  };
}

function scRow(dailyReturns: unknown): Parameters<typeof resolveSharedScenario>[0] {
  return {
    name: "Analytics-only share",
    draft: scDraft(),
    schema_version: SCENARIO_SCHEMA_VERSION,
    series: [{ strategy_id: SC_STRAT, daily_returns: dailyReturns }],
  };
}

describe("resolveSharedScenario — returns_series resolution (SCEN-01)", () => {
  it("SC1-share: a returns_series-only leg (daily_returns null) projects the REAL differenced series", () => {
    const wealth = makeWealthIndex("2026-01-01", KNOWN_RETURNS);
    // Fixture integrity — the head is the plan's hand-computed wealth index.
    expect(wealth[0].value).toBeCloseTo(1.0, 10);
    expect(wealth[1].value).toBeCloseTo(1.05, 10);
    expect(wealth[2].value).toBeCloseTo(0.945, 10);
    expect(wealth[3].value).toBeCloseTo(1.0395, 10);

    const result = resolveSharedScenario(scRow(null), {}, { [SC_STRAT]: wealth });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // G3-1 (a): the stored curve is anchored at an implicit 1.0, so the 12 wealth points
    // (the 1.0 base point included) read as 12 returns: day 0 = 1.0 / 1 − 1 = 0.0.
    expect(result.portfolioDaily).toHaveLength(KNOWN_RETURNS.length + 1);
    // Day 0, then the three literals the plan hand-computed: 1.05/1.0−1, 0.945/1.05−1,
    // 1.0395/0.945−1.
    expect(result.portfolioDaily[0].value).toBeCloseTo(0.0, 10);
    expect(result.portfolioDaily[1].value).toBeCloseTo(0.05, 10);
    expect(result.portfolioDaily[2].value).toBeCloseTo(-0.1, 10);
    expect(result.portfolioDaily[3].value).toBeCloseTo(0.1, 10);
    // …and the whole series round-trips back to the oracle (0.0 for the base day).
    result.portfolioDaily.forEach((p, i) => {
      expect(p.value).toBeCloseTo(i === 0 ? 0 : KNOWN_RETURNS[i - 1], 10);
    });
  });

  it("SC1b-share: a PRODUCTION-shaped index (first element 1+r_0, no base row) yields N returns — day one's return is recovered", () => {
    // The writer never persists a 1.0 base row. Before G3-1 (a) differencing consumed the
    // first STORED point (N points → N−1 returns, the +5% baked into element 0 absent);
    // reading element 0 against the implicit 1.0 recovers it: N points → N returns, the
    // derived series starts on the stored curve's first date.
    const wealth = makeWealthIndex("2026-01-01", KNOWN_RETURNS).slice(1);
    expect(wealth[0].value).toBeCloseTo(1.05, 10); // (1 + r_0), NOT a 1.0 base

    const result = resolveSharedScenario(scRow(null), {}, { [SC_STRAT]: wealth });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // N stored points → N returns; metrics.n counts them honestly.
    expect(result.portfolioDaily).toHaveLength(KNOWN_RETURNS.length);
    expect(result.metrics.n).toBe(KNOWN_RETURNS.length);
    // The recovered series is KNOWN_RETURNS itself — day one's +0.05 (1.05 / 1 − 1) is present.
    expect(result.portfolioDaily[0].value).toBeCloseTo(0.05, 10);
    result.portfolioDaily.forEach((p, i) => {
      expect(p.value).toBeCloseTo(KNOWN_RETURNS[i], 10);
    });
    // The derived series starts on the stored curve's first date.
    expect(result.portfolioDaily[0].date).toBe("2026-01-02");
  });

  it("SC3-share: the wealth index is DIFFERENCED at the wiring, never forwarded raw", () => {
    // Wiring, not helper: this asserts the SHARE layer invokes the resolver.
    // Neutering the call site (back to bare normalizeDailyReturns) reds this.
    const wealth = makeWealthIndex("2026-01-01", KNOWN_RETURNS);
    const result = resolveSharedScenario(scRow(null), {}, { [SC_STRAT]: wealth });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // A raw forward emits the wealth points AS returns — day one would be the
    // 1.0 base read as a +100% day. The length no longer tells the two apart since
    // G3-1 (a) (12 points → 12 returns); the values do: day 0 is 1.0 / 1 − 1 = 0.0 and
    // day 1 is 1.05 / 1.0 − 1 = +0.05, never 1.0 and 1.05.
    expect(result.portfolioDaily[0].value).not.toBeCloseTo(1.0, 10);
    expect(result.portfolioDaily[1].value).toBeCloseTo(0.05, 10);
    // Day 0 is read now, so n counts it.
    expect(result.metrics.n).toBe(KNOWN_RETURNS.length + 1);
  });

  it("164.6.6.2.2 D-05: returnsMethodById 'simple' reads the stored curve as DIFFERENCES; omitted keeps geometric", () => {
    // A `simple` curve is 1 + cumsum of the known returns (the inverse of the
    // difference under test, so the oracle is KNOWN_RETURNS itself, never the
    // resolver). Head, hand-computed: 1.00, 1.05, 0.95, 1.05.
    const simpleCurve: DailyPoint[] = [{ date: "2026-01-01", value: 1 }];
    let level = 1;
    KNOWN_RETURNS.forEach((r, i) => {
      level += r;
      const d = new Date(Date.UTC(2026, 0, 1) + (i + 1) * 86_400_000);
      simpleCurve.push({ date: d.toISOString().slice(0, 10), value: level });
    });
    expect(simpleCurve[1].value).toBeCloseTo(1.05, 10);
    expect(simpleCurve[2].value).toBeCloseTo(0.95, 10);
    expect(simpleCurve[3].value).toBeCloseTo(1.05, 10);

    const simple = resolveSharedScenario(
      scRow(null),
      {},
      { [SC_STRAT]: simpleCurve },
      undefined,
      undefined,
      { [SC_STRAT]: "simple" },
    );
    expect(simple.kind).toBe("ok");
    if (simple.kind !== "ok") throw new Error("expected ok");
    // G3-1 (a): the 1.0 base point reads as day 0 = 1 − 1 = 0.0, then the known returns.
    expect(simple.portfolioDaily).toHaveLength(KNOWN_RETURNS.length + 1);
    simple.portfolioDaily.forEach((p, i) => {
      expect(p.value).toBeCloseTo(i === 0 ? 0 : KNOWN_RETURNS[i - 1], 10);
    });

    // No method map: geometric, so day 2 is 0.95 / 1.05 - 1 = -0.0952..., not -0.1.
    const geometric = resolveSharedScenario(scRow(null), {}, { [SC_STRAT]: simpleCurve });
    expect(geometric.kind).toBe("ok");
    if (geometric.kind !== "ok") throw new Error("expected ok");
    // (index 2 now: index 0 is day 0 = 1 / 1 − 1 = 0.0.)
    expect(geometric.portfolioDaily[2].value).toBeCloseTo(0.95 / 1.05 - 1, 10);
    expect(Math.abs(geometric.portfolioDaily[2].value - -0.1)).toBeGreaterThan(0.004);
  });

  it("returnsSeriesById omitted / id absent → the pre-147 daily_returns-only projection, unchanged", () => {
    // The conservative default: with no lookup (or a lookup that does not carry
    // this id) the resolver falls back to s.daily_returns alone — exactly what
    // the pre-147 line did. This is the regression pin for every existing share.
    const row = {
      name: "Two-strategy blend",
      draft: okDraft(),
      schema_version: 2,
      series: okSeriesRows(),
    };
    const pre147 = resolveSharedScenario(row);
    const emptyLookup = resolveSharedScenario(row, {}, {});
    const missingId = resolveSharedScenario(row, {}, {
      "99999999-9999-4999-8999-999999999999": makeWealthIndex(
        "2026-01-01",
        KNOWN_RETURNS,
      ),
    });

    expect(JSON.stringify(emptyLookup)).toBe(JSON.stringify(pre147));
    expect(JSON.stringify(missingId)).toBe(JSON.stringify(pre147));
    expect(pre147.kind).toBe("ok");
    if (pre147.kind !== "ok") throw new Error("expected ok");
    expect(pre147.metrics.n).toBeGreaterThanOrEqual(10);
  });

  it("BOTH populated → the direct daily_returns wins (the resolver's direct-first contract)", () => {
    // A CSV-ingested strategy that ALSO has an analytics wealth curve must keep
    // projecting its own daily_returns — deriving instead would silently swap
    // the recipient onto a different track.
    const direct = makeSeriesFrom("2026-01-01", 20, 0);
    const decoy = makeWealthIndex("2026-01-01", KNOWN_RETURNS);

    const result = resolveSharedScenario(scRow(direct), {}, { [SC_STRAT]: decoy });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // 20 direct days, not the decoy's 11 derived ones.
    expect(result.portfolioDaily).toHaveLength(direct.length);
    expect(result.portfolioDaily).not.toHaveLength(KNOWN_RETURNS.length);
    expect(result.portfolioDaily[0].value).toBeCloseTo(direct[0].value, 10);
  });
});

// Phase 167.1.2 SC-4 caller walk: a shared draft reads its weights from
// `weightOverrides` and defaults an absent one to 0, so a draft saved with no
// weight at all has zero mass. The public page must receive the engine's honest
// empty shape (the same one an empty-`addedStrategies` draft already carries),
// never a flat 0% curve an anonymous recipient would read as a real result.
describe("resolveSharedScenario — [167.1.2 SC-4] zero weight mass", () => {
  it("a draft whose every weight is 0 → kind 'ok' with n 0, null metrics, empty series (today: a flat 0% curve)", () => {
    const zeroWeightDraft = {
      ...okDraft(),
      weightOverrides: { [STRAT_A]: 0, [STRAT_B]: 0 },
    };
    const result = resolveSharedScenario({
      name: "No weight",
      draft: zeroWeightDraft,
      schema_version: 2,
      series: okSeriesRows(),
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.metrics.n).toBe(0);
    expect(result.metrics.equity_curve).toEqual([]);
    expect(result.metrics.twr).toBeNull();
    expect(result.metrics.sharpe).toBeNull();
    expect(result.portfolioDaily).toEqual([]);
    // No NaN anywhere in the numeric fields the page renders.
    for (const v of [
      result.metrics.twr,
      result.metrics.cagr,
      result.metrics.volatility,
      result.metrics.sharpe,
      result.metrics.sortino,
      result.metrics.max_drawdown,
    ]) {
      expect(v === null || Number.isFinite(v)).toBe(true);
    }
  });
});

// Phase 164.6.6.2 plan 10 (D-18, D-22): a BTC-denominated leg of a shared
// scenario is converted to USD at the daily BTC close BEFORE it is blended, so a
// recipient sees the blend the owner's composer shows for the same draft.
//
// WHY the oracle is hand-computed rather than read back from
// `convertNativeReturnsToUsd`: a parity test that only compares the resolver to
// the function can pass if both are wrong the same way. The closes ALTERNATE
// 60000 / 66000, so an up day is (1 + 0.10) x (66000 / 60000) - 1 = 0.21 and a
// down day is (1 + 0.10) x (60000 / 66000) - 1 = 0 exactly (1.1 x 10 / 11 = 1).
// Blending the raw BTC return would read 0.10 on every day; two literals that
// differ by day also fail a swapped or additive formula.
const BTC_DAYS = 12;
function btcDates(): string[] {
  const start = new Date("2026-02-01T00:00:00Z");
  return Array.from({ length: BTC_DAYS }, (_, i) =>
    new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10),
  );
}
const BTC_NATIVE_SERIES: DailyPoint[] = btcDates().map((date) => ({ date, value: 0.1 }));
const BTC_ALTERNATING = {
  prices: btcDates().map((date, i) => ({ date, close: i % 2 === 0 ? 60000 : 66000 })),
  dropped: [] as string[],
};

describe("resolveSharedScenario — BTC leg converts to USD before the blend (164.6.6.2 D-22)", () => {
  it("a BTC leg's blended series is the USD series, hand-computed 0.21 on an up day and 0 on a down day", () => {
    const result = resolveSharedScenario(
      scRow(BTC_NATIVE_SERIES),
      {},
      {},
      { [SC_STRAT]: "BTC" },
      BTC_ALTERNATING,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    // Day 0 has no prior priced day, so 11 USD days come out of 12.
    expect(result.portfolioDaily).toHaveLength(BTC_DAYS - 1);
    result.portfolioDaily.forEach((p, i) => {
      const upDay = (i + 1) % 2 === 1;
      expect(p.value).toBeCloseTo(upDay ? 0.21 : 0, 12);
    });
  });

  it("WR-02: a native curve with absent days prices the day after the gap over its OWN day (+10%, not +120%)", () => {
    // 24 days (the engine needs 10 overlapping), native +10% every day, so the
    // geometric curve is 1.1^i, EXCEPT
    // level 5, which is null: days 5 and 6 are absent (day 6 pairs with the null
    // level, never bridged). BTC is flat at 60000 until day 5, then jumps to
    // 120000 on day 6 and stays. Day 7's native return is the one-day +10% and
    // BTC did not move that day, so USD is (1 + 0.1) * (120000 / 120000) - 1 =
    // 0.1. Priced across the gap, against the last present date (day 4, close
    // 60000), it is 1.1 * 2 - 1 = 1.2.
    const start = new Date("2026-02-01T00:00:00Z");
    const dates = Array.from({ length: 24 }, (_, i) =>
      new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10),
    );
    const curve = dates.map((date, i) => ({
      date,
      value: i === 5 ? null : Math.pow(1.1, i),
    }));
    const btc = {
      prices: dates.map((date, i) => ({ date, close: i < 6 ? 60000 : 120000 })),
      dropped: [] as string[],
    };
    const result = resolveSharedScenario(
      scRow(null),
      {},
      { [SC_STRAT]: curve },
      { [SC_STRAT]: "BTC" },
      btc,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.portfolioDaily.map((p) => p.date)).toEqual(
      // G3-1 (a): day 0 is read (1.0 / 1 - 1 = 0.0, the converter's interval anchor), so day 1
      // is now priced over [day 0, day 1] on flat BTC: 1.1 * 1 - 1 = 0.1. Days 5 and 6 are absent.
      [1, 2, 3, 4, ...Array.from({ length: 17 }, (_, j) => 7 + j)].map((i) => dates[i]),
    );
    for (const p of result.portfolioDaily) expect(p.value).toBeCloseTo(0.1, 9);
  });

  it("parity: the shared blend equals the blend of the same leg handed over already in USD (the owner's composer path)", () => {
    const usdLeg = convertNativeReturnsToUsd(BTC_NATIVE_SERIES, "BTC", BTC_ALTERNATING);
    const shared = resolveSharedScenario(
      scRow(BTC_NATIVE_SERIES),
      {},
      {},
      { [SC_STRAT]: "BTC" },
      BTC_ALTERNATING,
    );
    const owner = resolveSharedScenario(scRow(usdLeg));
    expect(shared.kind).toBe("ok");
    expect(owner.kind).toBe("ok");
    if (shared.kind !== "ok" || owner.kind !== "ok") throw new Error("expected ok");
    expect(shared.portfolioDaily).toEqual(owner.portfolioDaily);
    expect(shared.metrics.twr).toBe(owner.metrics.twr);
    expect(shared.metrics.twr).not.toBeNull();
  });

  it("a mixed blend converts ONLY the BTC leg; the USD leg passes through untouched", () => {
    const usdSeries = makeSeriesFrom("2026-02-01", BTC_DAYS, 3);
    const draft = {
      ...okDraft(),
      weightOverrides: { [STRAT_A]: 0.5, [STRAT_B]: 0.5 },
    };
    const rowFor = (a: DailyPoint[]) => ({
      name: "Mixed",
      draft,
      schema_version: SCENARIO_SCHEMA_VERSION,
      series: [
        { strategy_id: STRAT_A, daily_returns: a },
        { strategy_id: STRAT_B, daily_returns: usdSeries },
      ],
    });
    const shared = resolveSharedScenario(
      rowFor(BTC_NATIVE_SERIES),
      {},
      {},
      { [STRAT_A]: "BTC", [STRAT_B]: null },
      BTC_ALTERNATING,
    );
    const owner = resolveSharedScenario(
      rowFor(convertNativeReturnsToUsd(BTC_NATIVE_SERIES, "BTC", BTC_ALTERNATING)),
    );
    const raw = resolveSharedScenario(rowFor(BTC_NATIVE_SERIES));
    if (shared.kind !== "ok" || owner.kind !== "ok" || raw.kind !== "ok") {
      throw new Error("expected ok");
    }
    expect(shared.portfolioDaily).toEqual(owner.portfolioDaily);
    // The conversion is not a no-op: the unconverted blend differs.
    expect(shared.portfolioDaily).not.toEqual(raw.portfolioDaily);
  });

  it("no unit map, or a null unit, resolves exactly as before (USD family is byte-identical)", () => {
    const base = resolveSharedScenario(scRow(BTC_NATIVE_SERIES));
    const withNullUnit = resolveSharedScenario(
      scRow(BTC_NATIVE_SERIES),
      {},
      {},
      { [SC_STRAT]: null },
      BTC_ALTERNATING,
    );
    const emptyMap = resolveSharedScenario(scRow(BTC_NATIVE_SERIES), {}, {}, {}, BTC_ALTERNATING);
    expect(withNullUnit).toEqual(base);
    expect(emptyMap).toEqual(base);
  });

  it("a BTC leg with NO price source resolves to an empty series, never the raw BTC returns", () => {
    const result = resolveSharedScenario(
      scRow(BTC_NATIVE_SERIES),
      {},
      {},
      { [SC_STRAT]: "BTC" },
      null,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.portfolioDaily).toEqual([]);
    expect(result.metrics.n).toBe(0);
    expect(result.metrics.twr).toBeNull();
  });
});

// --- 188 D-07 round 1 (MEDIUM-4): a strategy leg sits out of its tiny-base days ---------------

describe("resolveSharedScenario - a leg names the tiny-base days its series lacks (188 D-07)", () => {
  const NAMED = ["2023-01-10", "2023-01-11"];
  const rowWithGap = () => ({
    name: "Tiny",
    draft: okDraft(),
    schema_version: SCENARIO_SCHEMA_VERSION,
    series: [
      { strategy_id: STRAT_A, daily_returns: makeSeries(0) },
      {
        strategy_id: STRAT_B,
        daily_returns: makeSeries(7).filter((p) => !NAMED.includes(p.date)),
      },
    ],
  });
  const dayOf = (r: ReturnType<typeof resolveSharedScenario>, date: string): number => {
    if (r.kind !== "ok") throw new Error("expected ok");
    const p = r.portfolioDaily.find((x) => x.date === date);
    if (!p) throw new Error(`no portfolio day ${date}`);
    return p.value;
  };
  // Leg A on 2023-01-10 (i = 9, seed 0): 0.001 + 0.002 * sin(9 / 3).
  const A_ON_0110 = 0.001 + 0.002 * Math.sin(9 / 3);

  it("reads a named day as the other leg alone, never as the leg's flat 0%", () => {
    const r = resolveSharedScenario(rowWithGap(), {}, {}, {}, null, {}, { [STRAT_B]: NAMED });
    expect(dayOf(r, "2023-01-10")).toBeCloseTo(A_ON_0110, 12);
  });

  it("hands the page the selected legs' left-out days for the BTC pairing (Phase 308)", () => {
    const r = resolveSharedScenario(rowWithGap(), {}, {}, {}, null, {}, { [STRAT_B]: NAMED });
    expect(r.kind === "ok" && r.tinyBaseDays).toEqual(NAMED);
    const none = resolveSharedScenario(rowWithGap());
    expect(none.kind === "ok" && none.tinyBaseDays).toEqual([]);
  });

  it("a selected leg that is not in the figures (311 D-04) hands over no left-out day", () => {
    const row = rowWithGap();
    const cut = {
      ...row,
      draft: { ...row.draft, window: { start: "2023-01-01", end: "2023-02-09" } },
      series: [row.series[0], { ...row.series[1], daily_returns: row.series[1].daily_returns.slice(0, 20) }],
    };
    const r = resolveSharedScenario(cut, {}, {}, {}, null, {}, { [STRAT_B]: NAMED });
    if (r.kind !== "ok") throw new Error("expected ok");
    expect(r.leftOut.names).toHaveLength(1);
    expect(r.tinyBaseDays).toEqual([]);
  });

  it("without the lookup the day 0-fills at the leg's weight (the old arithmetic)", () => {
    const r = resolveSharedScenario(rowWithGap());
    expect(dayOf(r, "2023-01-10")).toBeCloseTo(A_ON_0110 / 2, 12);
  });
});

// 311 D-04: a selected strategy that is not in the figures is reported to the page.
describe("311 — leftOut names what the figures leave out, and discloses nothing new", () => {
  const resolve = (draft: ScenarioDraft, series = okSeriesRows()) => {
    const r = resolveSharedScenario({
      name: "S",
      draft,
      schema_version: SCENARIO_SCHEMA_VERSION,
      series,
    });
    if (r.kind !== "ok") throw new Error("expected ok");
    return r;
  };

  it("every selected strategy in the figures: nothing is left out", () => {
    expect(resolve(okDraft()).leftOut).toEqual({ names: [], unnamed: 0 });
  });

  it("a strategy whose series does not reach the saved window's end is named", () => {
    const rows = okSeriesRows();
    const short = rows[1];
    const r = resolve({ ...okDraft(), window: { start: "2023-01-01", end: "2023-02-09" } }, [
      rows[0],
      { ...short, daily_returns: (short.daily_returns as DailyPoint[]).slice(0, 20) },
    ]);
    const name = okDraft().addedStrategies.find((a) => a.id === short.strategy_id)!.name;
    expect(r.metrics.member_count).toBe(1);
    expect(r.leftOut).toEqual({ names: [name], unnamed: 0 });
  });

  it("a strategy the RPC returned no series for (no longer published) is counted, never named", () => {
    expect(resolve(okDraft(), okSeriesRows().slice(0, 1)).leftOut).toEqual({
      names: [],
      unnamed: 1,
    });
  });

  it("a strategy the owner switched off is not reported as left out", () => {
    const rows = okSeriesRows();
    const draft = { ...okDraft(), toggleByScopeRef: { [rows[1].strategy_id]: false } };
    expect(resolve(draft as ScenarioDraft, rows.slice(0, 1)).leftOut).toEqual({
      names: [],
      unnamed: 0,
    });
  });
});

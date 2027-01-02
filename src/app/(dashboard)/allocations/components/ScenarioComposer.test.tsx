/**
 * Phase 10 Plan 06b / Task 1 — RED tests for ScenarioComposer.
 *
 * Pins the contract for the full Scenario tab body assembly:
 *   - empty-state branch (zero holdings + zero added) → EmptyState with dual CTA
 *   - dynamic transition (M3): empty → Browse → add → composer body renders
 *   - normal path: KpiStrip mode=scenario + Equity/Drawdown overlays + composition
 *     list + Browse strategies CTA row + ScenarioFooter
 *   - composition row toggle (role=switch + aria-label)
 *   - toggle-off row visual treatment (opacity + strikethrough + disabled weight)
 *   - flagged-holdings card section visible iff flaggedHoldings.length > 0
 *   - Compare → deep-link routes to /compare?ids={scopeRef},{candidateUuid}
 *   - Remove × on added strategies
 *   - Footer Commit disabled when diff_count = 0 (no diff)
 *   - Reset → confirmation modal (Discard your scenario draft?)
 *   - Confirm Reset clears draft; Cancel keeps draft
 *   - Fingerprint-mismatch banner with default-focused "Keep my draft" button
 *   - Equity_curve +1 wealth conversion applied (Pitfall 1)
 *   - data-widget-id="scenario-composer" attribute for PostHog analytics hook
 *   - B4-pinned adapter call: addedStrategies as AddedStrategy[] (lightweight),
 *     addedStrategyReturnsLookup + addedStrategyMetadataLookup built from
 *     payload.strategies, NO pre-casting in composer source
 *   - M5 multi-venue tooltip on rows with shared symbol across venues
 *   - M4 live baseline read from payload.liveBaselineMetrics (NOT re-derived)
 *
 * Mocks (N4-pinned vi.mock + vi.mocked technique):
 *   - EquityChart / DrawdownChart / KpiStrip / StrategyBrowseDrawer / BridgeDrawer
 *     are mocked to inert spies so the composer's prop wiring is asserted via
 *     mock.calls without exercising the chart / drawer internals.
 *   - scenario-adapter is used REAL (ENGINE-01, Phase 63) so the composer's
 *     engine set exercises the genuine per-key + added series-space pipeline
 *     (the former holdings-snapshot builder spy was removed with the holdings
 *     path — see the :140 note).
 *
 * The full vitest suite (1973 baseline) must continue green; downstream
 * ScenarioStub / ScenarioFlaggedHoldingsList / AllocationDashboardV2 tests
 * are untouched by Plan 06b.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
  cleanup,
  waitFor,
  within,
} from "@testing-library/react";
// Phase 152 SCEN-03 — the detail affordance is a NATIVE <button>, so Enter and
// Space must be exercised through the real activation path. `fireEvent.keyDown`
// would dispatch a key event the source deliberately does not listen for and
// would pass against a component with no keyboard support at all.
import userEvent from "@testing-library/user-event";
import type {
  EquityHistoryRebuildReason,
  MyAllocationDashboardPayload,
} from "@/lib/queries";
import { isoDayFromDate } from "@/lib/dateday";
import { ANALYTICS_UPDATING_LINE } from "@/lib/status-surface-copy";

// --- next/navigation mock -------------------------------------------------

const mockPush = vi.fn();
const mockReplace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/allocations",
  useSearchParams: () => new URLSearchParams(),
}));

// --- Component / module mocks ---------------------------------------------
// N4-pinned vi.mock + vi.mocked technique. Each mock keeps shape-compat with
// the real component so the composer's prop wiring is the unit-under-test.

vi.mock("../widgets/performance/EquityChart", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../widgets/performance/EquityChart")
  >();
  return {
    ...actual,
    EquityChart: vi.fn(() => <div data-testid="equity-chart-mock" />),
  };
});

vi.mock("../widgets/performance/DrawdownChart", () => {
  // DrawdownChart has a default export AND named export; the composer
  // imports the default per the existing widget contract.
  const Mock = vi.fn(() => <div data-testid="drawdown-chart-mock" />);
  return { default: Mock, deriveSnapshotDrawdowns: vi.fn(() => []) };
});

// Phase 38-03 (PARITY-01): the composer's two chart call sites now render the
// factsheet-backed ScenarioFactsheetChart (equity + drawdown stacked under ONE
// provider) instead of the legacy EquityChart + DrawdownChart. Mocked here so
// the composer's prop wiring (equityDailyPoints / scenarioSeries / benchmark /
// scenarioDailyPoints) is the unit-under-test. The mock keeps the equity +
// drawdown sub-testids so present-panel assertions still read the mount.
vi.mock("../widgets/performance/ScenarioFactsheetChart", () => ({
  ScenarioFactsheetChart: vi.fn(() => (
    <div data-testid="scenario-factsheet-chart-mock">
      <div data-testid="equity-chart-mock" />
      <div data-testid="drawdown-chart-mock" />
    </div>
  )),
}));

vi.mock("./KpiStrip", () => ({
  KpiStrip: vi.fn(() => <div data-testid="kpi-strip-mock" />),
}));

// Phase 167.1.2 plan 11 (D-06): a pass-through spy, so a test can read the
// own-book return series the Scenario "vs your book" delta is computed from.
// The real function runs; only its arguments are recorded. The composer is
// the module's only importer.
vi.mock("@/lib/sample-basis-ratios", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/lib/sample-basis-ratios")>();
  return { ...m, sampleBasisRatios: vi.fn(m.sampleBasisRatios) };
});

vi.mock("./StrategyBrowseDrawer", () => ({
  StrategyBrowseDrawer: vi.fn(
    ({ isOpen }: { isOpen: boolean }) =>
      isOpen ? <div data-testid="browse-drawer-mock" /> : null,
  ),
}));

// Phase 110 CONTRIB-05 — the contribution overlay is mounted by the composer as
// a sibling of the browse drawer. Mocked to an inert spy so the composer's
// onAddOwn/onSuccess wiring is the unit-under-test.
vi.mock("./ContributionWizardOverlay", () => ({
  ContributionWizardOverlay: vi.fn(
    ({ isOpen }: { isOpen: boolean }) =>
      isOpen ? <div data-testid="contribution-overlay-mock" /> : null,
  ),
}));

vi.mock("./BridgeDrawer", () => ({
  BridgeDrawer: vi.fn(
    ({ isOpen }: { isOpen: boolean }) =>
      isOpen ? <div data-testid="bridge-drawer-mock" /> : null,
  ),
}));

// Plan 07 — composer imports ScenarioCommitDrawer to wire onCommitRequested
// to its open handler. Mocked here so the composer's wire-in is the
// unit-under-test rather than the drawer internals.
// Phase 308: records the left-out days each BTC section is handed; the real section still renders.
const btcSectionTinyDays = vi.hoisted(() => ({ benchmark: undefined as unknown, stress: undefined as unknown }));
// Whether each was told that the blend counts weekend returns on the next weekday.
const btcSectionFolds = vi.hoisted(() => ({ benchmark: undefined as unknown, stress: undefined as unknown }));
vi.mock("./ScenarioBenchmarkSection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ScenarioBenchmarkSection")>();
  return {
    ...actual,
    ScenarioBenchmarkSection: (props: Parameters<typeof actual.ScenarioBenchmarkSection>[0]) => {
      btcSectionTinyDays.benchmark = props.tinyBaseDays;
      btcSectionFolds.benchmark = props.foldsWeekends;
      return <actual.ScenarioBenchmarkSection {...props} />;
    },
  };
});
vi.mock("./StressVarSection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./StressVarSection")>();
  return {
    ...actual,
    StressVarSection: (props: Parameters<typeof actual.StressVarSection>[0]) => {
      btcSectionTinyDays.stress = props.tinyBaseDays;
      btcSectionFolds.stress = props.foldsWeekends;
      return <actual.StressVarSection {...props} />;
    },
  };
});

vi.mock("./ScenarioCommitDrawer", () => ({
  ScenarioCommitDrawer: vi.fn(
    ({ isOpen }: { isOpen: boolean }) =>
      isOpen ? <div data-testid="commit-drawer-mock" /> : null,
  ),
}));

// Mock ScenarioFlaggedHoldingsList — it's embedded in the Bridge inline card
// section; we don't want the table internals running in this test.
vi.mock("../ScenarioFlaggedHoldingsList", () => ({
  ScenarioFlaggedHoldingsList: vi.fn(() => (
    <div data-testid="flagged-list-mock" />
  )),
}));

// ENGINE-01 (Phase 63): the scenario-adapter is used REAL (no mock). The
// composer's engine set is built from the genuine per-key + added constructions
// (mergeAddedIntoPerKeySet / buildAddedOnlySet / buildPerKeyStrategyForBuilderSet)
// feeding the frozen `computeScenario` (also never mocked), so every KPI / curve /
// window / correlation oracle exercises the real series-space pipeline. The
// former holdings-snapshot builder spy was removed with the holdings path.

// Phase 30 — mock the five blend-graph LEAF charts to inert spies (same :70-127
// precedent as EquityChart/DrawdownChart/KpiStrip). This keeps the unit-under-
// test the composer's PANEL CHROME (Card / heading / disclosure / empty branch /
// the prop wiring) rather than the recharts internals, and lets the histogram
// prop be asserted via vi.mocked(ReturnHistogram).mock.calls[0][0]. The leaves
// render a testid div so a present-panel assert can also read their mount.
vi.mock("@/components/charts/ReturnHistogram", () => ({
  ReturnHistogram: vi.fn(() => <div data-testid="return-histogram-mock" />),
}));
vi.mock("@/components/charts/ReturnQuantiles", () => ({
  ReturnQuantiles: vi.fn(() => <div data-testid="return-quantiles-mock" />),
}));
vi.mock("@/components/charts/RollingMetrics", () => ({
  RollingMetrics: vi.fn(() => <div data-testid="rolling-metrics-mock" />),
}));
vi.mock("@/components/charts/RollingVolatilityChart", () => ({
  RollingVolatilityChart: vi.fn(() => <div data-testid="rolling-vol-mock" />),
}));
vi.mock("@/components/charts/RollingSortinoChart", () => ({
  RollingSortinoChart: vi.fn(() => <div data-testid="rolling-sortino-mock" />),
}));

// Phase 57 (WINDOW-*) — capturing CustomRangePicker mock. The composer mounts
// the REAL picker for the coverage-window control; here it is replaced by an
// inert spy that captures `onApply` (mirrors the browse-drawer capture pattern
// at :318) so a window test can drive an apply without piloting the real
// two-month calendar grid. It renders a testid div when open and records its
// min/max/initialRange props so the mount-bounds assertions can read them.
let pickerOnApply: ((r: { start: string; end: string }) => void) | null = null;
let lastPickerProps: {
  isOpen: boolean;
  min: Date;
  max: Date;
  initialRange?: { start: string; end: string } | null;
} | null = null;
// Item 1 (WR-01 wiring regression) — capturing WeightOptimizerSection mock. The
// composer mounts the REAL optimizer section; here it is replaced by an inert
// spy that records `onApply` + the `strategies` prop (the ENGINE basis the
// optimizer allocates over — `engineSet.strategies.filter(selected)`), mirroring
// the CustomRangePicker/browse-drawer capture pattern. No existing test asserts
// the real optimizer's render (it owns a Python-worker lifecycle), so the inert
// stub is safe and lets the wiring test drive the optimizer's onApply directly
// and prove the CALL SITE renormalizes over the engine basis (not the toggle
// basis) — the "helper tested ≠ wiring tested" gap the pure helper test can't see.
let optimizerOnApply: ((weights: Record<string, number>) => void) | null = null;
let optimizerStrategies:
  | Array<{ id: string; name: string; dailyReturns: unknown; asset_class?: string | null }>
  | null = null;
// 194 D-15 — the composer's "Scenario blend" strip shows the annualised blend
// figures only for a record that clears the gate, and most fixtures in this file
// are 12-60 day blends built to test engine PLUMBING (does a leverage edit move
// the volatility the strip receives). `gateAnnualized` is wrapped as a
// pass-through spy so those plumbing tests can open the gate with
// `openFigureGate()`; the gate's own behavior is tested below with the real
// function, and every test starts from the real one (see the afterEach).
vi.mock("@/lib/figure-gate", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/figure-gate")>();
  return { ...actual, gateAnnualized: vi.fn(actual.gateAnnualized) };
});
function openFigureGate() {
  vi.mocked(gateAnnualizedSpy).mockImplementation(() => "full");
}
afterEach(async () => {
  const actual = await vi.importActual<typeof import("@/lib/figure-gate")>("@/lib/figure-gate");
  vi.mocked(gateAnnualizedSpy).mockImplementation(actual.gateAnnualized);
});

// Phase 57 — engine-arg recorder. `@/lib/scenario` stays REAL (computeScenario
// still computes genuine metrics — the member_count oracle depends on it), but
// `computeScenario` is wrapped so each invocation's `state` arg is captured. The
// composed-branch call is the one whose strategies include the window fixtures;
// the "no window key when empty-intersection" assertion reads its state arg.
const computeScenarioStateArgs: Array<{
  strategyIds: string[];
  // ENGINE-01 (Phase 63): the per-strategy series the REAL engine set carries
  // into computeScenario. With the holdings-snapshot builder deleted, this is
  // the faithful observable of "what series reached the engine for id X" that
  // the old holdings-snapshot returns-lookup arg used to provide.
  returnsById: Record<string, Array<{ date: string; value: number }>>;
  // Phase 84 (BLEND-01) — the per-leg asset_class the REAL engine set carries,
  // plus the periodsPerYear basis the composer threads as the 4th arg. Together
  // they let the blend-basis regression pins observe "≥1 crypto leg → 365 /
  // all-unknown → 252" directly at the computeScenario call site (the existing
  // engine-call spy — the harness the plan says to reuse).
  assetClassById: Record<string, string | null>;
  // 188 D-07 round 1 (MEDIUM-4) — the per-leg days the engine set sits out of (undefined when none).
  undefinedReturnDaysById: Record<string, readonly string[] | undefined>;
  weekendMarketById: Record<string, string | null | undefined>;
  periodsPerYear: number | undefined;
  state: Record<string, unknown>;
}> = [];
vi.mock("@/lib/scenario", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scenario")>();
  return {
    ...actual,
    computeScenario: vi.fn(
      (
        strategies: Parameters<typeof actual.computeScenario>[0],
        state: Parameters<typeof actual.computeScenario>[1],
        cache: Parameters<typeof actual.computeScenario>[2],
        periodsPerYear?: Parameters<typeof actual.computeScenario>[3],
      ) => {
        computeScenarioStateArgs.push({
          strategyIds: strategies.map((s) => s.id),
          returnsById: Object.fromEntries(
            strategies.map((s) => [s.id, s.daily_returns]),
          ) as Record<string, Array<{ date: string; value: number }>>,
          assetClassById: Object.fromEntries(
            strategies.map((s) => [s.id, s.asset_class ?? null]),
          ) as Record<string, string | null>,
          undefinedReturnDaysById: Object.fromEntries(
            strategies.map((s) => [s.id, s.undefined_return_days]),
          ),
          weekendMarketById: Object.fromEntries(strategies.map((s) => [s.id, s.weekend_market])),
          periodsPerYear,
          state: state as unknown as Record<string, unknown>,
        });
        // Forward the 4th periodsPerYear arg (undefined when a caller omits it →
        // the engine's own 252 default, byte-identical to the pre-#597 behavior)
        // so the threaded blend basis actually reaches the real engine.
        return actual.computeScenario(strategies, state, cache, periodsPerYear);
      },
    ),
  };
});

// Phase 167.1 review round 2 WR-04 (silent-failure-hunter) — the composer's
// Sentry captures are recorded here so the missing-key capture can be pinned
// (level, tags, count only, never a key id). Same shape as the
// ScenarioCommitDrawer suite's recorder; no other case in this file asserts on
// Sentry, so replacing the lazy capture with a recorder is additive-safe.
const composerSentryCalls = vi.hoisted(
  () =>
    [] as Array<{
      err: unknown;
      options: {
        tags: Record<string, string>;
        extra?: Record<string, unknown>;
        level?: string;
      };
    }>,
);
vi.mock("@/lib/sentry-capture", () => ({
  captureToSentry: (
    err: unknown,
    options: {
      tags: Record<string, string>;
      extra?: Record<string, unknown>;
      level?: string;
    },
  ) => {
    composerSentryCalls.push({ err, options });
    return Promise.resolve();
  },
  addSentryBreadcrumb: () => Promise.resolve(),
  shouldCaptureNow: () => true,
  __resetCaptureThrottleForTests: () => {},
}));

// Phase 164.6.6.2 plan 11 (D-22) — the CROSS-SEAM parity test below runs the REAL
// returns-route `GET`, the REAL `getMyAllocationDashboard` and the REAL
// `resolveSharedScenario` against ONE stored BTC series and ONE price window. Only
// the DATABASE layer is faked: the Supabase client (rows per table) and
// `readBtcCloses`, which is the stored-closes read and returns the window the
// database would. No seam's OUTPUT is mocked. Every mock here is inert for the
// other ~420 cases in this file, which never import a route, a query helper or a
// server client.
const parityDb = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  closes: null as unknown,
  closesReads: 0,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => parityDbClient(),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => parityDbClient(),
}));
vi.mock("@/lib/ratelimit", () => ({
  strategyReturnsLimiter: { __mock: "strategyReturnsLimiter" },
  checkLimit: async () => ({ success: true, retryAfter: 0 }),
  isRateLimitMisconfigured: () => false,
}));
vi.mock("next/server", async (importActual) => ({
  ...(await importActual<typeof import("next/server")>()),
  after: () => {},
}));
vi.mock("@/lib/queries", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/queries")>()),
  // The route reads the published trust tier through this helper; the dashboard
  // reads its own embed, so only the route's call is faked (no tier).
  readPublicVerificationSignals: async () => new Map(),
}));
vi.mock("@/lib/factsheet/benchmark-source", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/factsheet/benchmark-source")>()),
  readBtcCloses: async () => {
    parityDb.closesReads += 1;
    return parityDb.closes;
  },
}));
/** A PostgREST-shaped builder that ignores filters and answers each table with
 *  the rows `parityDb.rows` holds for it. Enough for the three seams' reads. */
function parityDbClient() {
  const builderFor = (table: string) => {
    const rows = parityDb.rows[table] ?? [];
    const result = { data: rows, error: null, count: rows.length };
    const builder: Record<string, unknown> = {};
    const self = new Proxy(builder, {
      get(_t, prop: string) {
        if (prop === "then") {
          return (res: (v: unknown) => unknown) => Promise.resolve(res(result));
        }
        if (prop === "maybeSingle" || prop === "single") {
          return async () => ({ data: rows[0] ?? null, error: null });
        }
        return () => self;
      },
    });
    return self;
  };
  return {
    auth: {
      getUser: async () => ({
        data: { user: { id: "user-1" } },
        error: null,
      }),
    },
    from: (table: string) => builderFor(table),
    rpc: async () => ({ data: [], error: null }),
  };
}

vi.mock("./CustomRangePicker", () => ({
  CustomRangePicker: vi.fn(
    (props: {
      isOpen: boolean;
      onClose: () => void;
      onApply: (r: { start: string; end: string }) => void;
      min: Date;
      max: Date;
      initialRange?: { start: string; end: string } | null;
    }) => {
      pickerOnApply = props.onApply;
      lastPickerProps = {
        isOpen: props.isOpen,
        min: props.min,
        max: props.max,
        initialRange: props.initialRange,
      };
      return props.isOpen ? (
        <div data-testid="custom-range-picker-mock" />
      ) : null;
    },
  ),
}));

vi.mock("./WeightOptimizerSection", () => ({
  WeightOptimizerSection: vi.fn(
    (props: {
      strategies: Array<{ id: string; name: string; dailyReturns: unknown; asset_class?: string | null }>;
      onApply: (weights: Record<string, number>) => void;
    }) => {
      optimizerOnApply = props.onApply;
      optimizerStrategies = props.strategies;
      return <div data-testid="weight-optimizer-mock" />;
    },
  ),
}));

// Phase 170.6 WR-03: a test seam over the REAL computeDiversification. When `pcrOverride` is
// set, the real result is returned with its `pcr` replaced, so a near-zero percent contribution
// to risk (not reachable from a hand-built return series) can be rendered. Null by default,
// so every other test runs the real computation untouched.
const diversificationSeam = vi.hoisted(() => ({
  pcrOverride: null as ((ids: string[]) => Record<string, number>) | null,
}));
vi.mock("@/lib/diversification", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/diversification")>();
  return {
    ...actual,
    computeDiversification: (...args: Parameters<typeof actual.computeDiversification>) => {
      const result = actual.computeDiversification(...args);
      const override = diversificationSeam.pcrOverride;
      return override ? { ...result, pcr: override(args[0].ids) } : result;
    },
  };
});

// --- Imports after mocks --------------------------------------------------

import { ScenarioComposer } from "./ScenarioComposer";
import { MissingDataMessage, missingDataLines } from "./MissingDataMessage";
import {
  degradePlainText,
  degradeSegments,
  type DegradeId,
} from "@/lib/degrade-warnings";
// Real (un-mocked) — used to build a valid current-schema draft so the
// onRegisterOpen handler decodes "ok" in the WR-02 regression test below.
import {
  defaultDraftFromHoldings,
  type ScenarioDraft,
} from "../lib/scenario-state";
import { ScenarioFactsheetChart } from "../widgets/performance/ScenarioFactsheetChart";
import { KpiStrip } from "./KpiStrip";
import { gateAnnualized as gateAnnualizedSpy } from "@/lib/figure-gate";
import { StrategyBrowseDrawer } from "./StrategyBrowseDrawer";
// 311: the two other readers of a scenario draft, real, compared with the composer.
import { resolveSharedScenario } from "@/app/scenario-share/[token]/share-resolve";
import { computeMetricsForDraft } from "../lib/scenario-compare";
import { ContributionWizardOverlay } from "./ContributionWizardOverlay";
import { ScenarioCommitDrawer } from "./ScenarioCommitDrawer";
// Phase 37 / DSRC-03 — the REAL per-key builder + REAL engine for the independent
// two→one recompute oracle. The adapter is used REAL (importOriginal), and
// @/lib/scenario is never mocked, so these are the genuine functions the composer
// runs. ENGINE-01: no alias collapse is involved — the engine set is series-space.
import { buildPerKeyStrategyForBuilderSet } from "../lib/scenario-adapter";
import {
  computeScenario as realComputeScenario,
  buildDateMapCache as realBuildDateMapCache,
} from "@/lib/scenario";
// Phase 84 (BLEND-01) — the parity-pinned replica, used to derive the EXPECTED
// blend Sharpe at a given basis from the engine's own portfolio_daily_returns
// (single source of truth — never a hand-rolled √N formula in the test).
import { sampleBasisRatios } from "@/lib/sample-basis-ratios";
// Phase 84 (BLEND-01) — the single blend-basis rule, so the per-key recompute
// oracle mirrors the composer's derived basis (crypto legs → √365) rather than
// hardcoding the pre-#597 √252 default.
import { blendPeriodsPerYear } from "@/lib/closed-sets";
// Phase 112 (WEIGHTS-02) — the shared leverage ceiling, asserted as the max
// attribute on the per-key leverage inputs the phase adds.
import { MAX_LEVERAGE } from "@/lib/leverage";
import { formatCurrency } from "@/lib/utils";
import {
  buildHoldingRef,
  type FlaggedHolding,
} from "../lib/holding-outcome-adapter";
// IMPACT-02 — imported REAL (never mocked) so the R3 guard's positive control
// renders a genuine PercentileRankBadge in isolation, proving the testid query
// that asserts ABSENCE on the projection is non-vacuous.
import { PercentileRankBadge } from "@/components/strategy/PercentileRankBadge";
// Phase 30 — imported (mocked above) so the histogram's CUMULATIVE-wealth input
// contract is asserted via vi.mocked(ReturnHistogram).mock.calls[0][0].
import { ReturnHistogram } from "@/components/charts/ReturnHistogram";
import { RollingVolatilityChart } from "@/components/charts/RollingVolatilityChart";
import { btcClosesFromReturns } from "../lib/btc-closes.test-utils";
import { btcLevelsFromCloses } from "../lib/scenario-benchmark";

// Phase 169.4 plan 169.4-04 (D-67): the composer reads BTC CLOSES from
// `/api/benchmark/btc/prices`. A stub that only has to keep the benchmark fetch
// out of the way answers an empty closes body, which the composer reads as "no
// benchmark" (the state the old empty returns array gave).
const EMPTY_BTC_CLOSES = { prices: [], dropped: [], through: null };
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * 164.8.2 — an index lookup whose MISS is a finding, not a value.
 *
 * `indexOf` returns -1 on a miss, and every consumer of that -1 in this file was
 * a silent degeneracy: `src.slice(mountIdx, -1)` is the whole rest of the FILE
 * (so a mount-block assertion silently re-aims at unrelated source), and
 * `Math.abs(-1 - 0)` is `1` (so an adjacency assertion passes precisely when one
 * of the two labels it is about is MISSING). Both shapes pass for a reason
 * unrelated to what they claim. There is deliberately no default here — an
 * absent anchor means the subject is not the shape the assertion assumes.
 *
 * Calibrated by "CALIBRATION (164.8.2) — requireIndex bites…" below.
 */
function requireIndex(index: number, anchor: string): number {
  if (index < 0) {
    throw new Error(
      `requireIndex: anchor ${JSON.stringify(anchor)} is ABSENT from the ` +
        "subject, so the narrowing that follows would read something else",
    );
  }
  return index;
}

// --- localStorage mock (vi.stubGlobal — Phase 08 / 06a precedent) --------

const lsStore = new Map<string, string>();
const localStorageMock = {
  getItem: vi.fn((k: string) => lsStore.get(k) ?? null),
  setItem: vi.fn((k: string, v: string) => {
    lsStore.set(k, v);
  }),
  removeItem: vi.fn((k: string) => {
    lsStore.delete(k);
  }),
  clear: vi.fn(() => {
    lsStore.clear();
  }),
  get length() {
    return lsStore.size;
  },
  key: vi.fn(() => null),
};
// Global-stub isolation (file-scoped). Several tests below install a per-test
// `vi.stubGlobal("fetch", …)`; `vi.clearAllMocks()` in the per-describe
// beforeEach does NOT undo a stubGlobal, so without this the last fetch stub
// leaks into every subsequent test. On Node 22 (CI's runtime) that leaked stub
// deterministically corrupted the per-key weight/leverage/notional renders in
// the Phase 37 + Phase 112 blocks (a real cross-test-pollution bug that Node 25
// happened to mask). Re-establish the localStorage stub before each test and
// clear ALL global stubs after each test so every test starts from a clean
// global surface.
beforeEach(() => {
  vi.stubGlobal("localStorage", localStorageMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// --- Fixtures -------------------------------------------------------------

const ALLOCATOR_A = "allocator-a-uuid";

const HOLDING_BTC = {
  symbol: "BTC",
  venue: "binance",
  holding_type: "spot" as const,
  value_usd: 60_000,
  quantity: 1,
  mark_price_usd: 60_000,
  api_key_id: "key-binance",
  // NEW-C03-10: required-but-nullable fields
  side: null as "long" | "short" | "flat" | null,
  entry_price: null as number | null,
  unrealized_pnl_usd: null as number | null,
};
const HOLDING_ETH = {
  symbol: "ETH",
  venue: "binance",
  holding_type: "spot" as const,
  value_usd: 30_000,
  quantity: 10,
  mark_price_usd: 3_000,
  api_key_id: "key-binance",
  // NEW-C03-10: required-but-nullable fields
  side: null as "long" | "short" | "flat" | null,
  entry_price: null as number | null,
  unrealized_pnl_usd: null as number | null,
};
const HOLDING_SOL = {
  symbol: "SOL",
  venue: "binance",
  holding_type: "spot" as const,
  value_usd: 10_000,
  quantity: 100,
  mark_price_usd: 100,
  api_key_id: "key-binance",
  // NEW-C03-10: required-but-nullable fields
  side: null as "long" | "short" | "flat" | null,
  entry_price: null as number | null,
  unrealized_pnl_usd: null as number | null,
};
const FLAGGED_BTC: FlaggedHolding = {
  venue: "binance",
  symbol: "BTC",
  holding_type: "spot",
  value_usd: 60_000,
  top_candidate_strategy_id: "uuid-candidate-1",
  top_candidate_name: "Momentum Alpha",
  top_candidate_composite: 78,
  breach_reasons: ["max_weight"],
};

const REF_BTC = "holding:binance:BTC:spot";
const REF_ETH = "holding:binance:ETH:spot";
const REF_SOL = "holding:binance:SOL:spot";

// Phase 167.1.2 plan 07 (SC-5) — per-key units are NAMED by their key's label
// (`<Exchange> — <nickname>`), so the heatmap / PCR / caveat tests that address
// a leg by its displayed name give each REF a connected-key record with a
// distinct nickname. Before plan 07 those surfaces printed `key <id>`.
const REF_LABEL: Record<string, string> = {
  [REF_BTC]: "Binance — Alpha",
  [REF_ETH]: "Binance — Beta",
  [REF_SOL]: "Binance — Gamma",
};
const REF_NICK: Record<string, string> = {
  [REF_BTC]: "Alpha",
  [REF_ETH]: "Beta",
  [REF_SOL]: "Gamma",
};
/** Attach a labelled apiKeys record for every REF_* per-key unit in `p`. */
function withRefLabels(
  p: Partial<MyAllocationDashboardPayload>,
): Partial<MyAllocationDashboardPayload> {
  const ids = Object.keys(p.perKeyReturnsByApiKeyId ?? {});
  return {
    ...p,
    apiKeys: ids
      .filter((id) => id in REF_NICK)
      .map((id) => ({ ...winApiKey(id), label: REF_NICK[id] })),
  };
}

// Read-only-tokens model: live holdings are fixed context with NO per-holding
// toggle / weight / leverage controls. Every interactive gesture (toggle,
// reweight, lever, remove) now lives on the ADDED-STRATEGY rows. The browse
// drawer is module-mocked to capture its onAdd so any test can inject an added
// strategy without driving the (mocked) drawer internals; `addStrategy` is the
// shared "make an interactive row / make a diff" helper that replaces the old
// "toggle a holding" gesture.
let browseOnAdd: ((s: unknown) => void) | null = null;

interface AddStrategyInput {
  id: string;
  name: string;
  markets: string[];
  strategy_types: string[];
}

/** Inject an added strategy via the (mocked) browse drawer's captured onAdd.
 *  The capturing mock records onAdd on first render even while the drawer is
 *  closed, so no Browse click is needed. Works in both the empty-state branch
 *  and the main body. */
function addStrategy(s: AddStrategyInput): void {
  expect(browseOnAdd).not.toBeNull();
  act(() => {
    browseOnAdd!(s);
  });
}

// Phase 198 plan 01 (C6): the live strip's Sharpe is judged on the live baseline's own
// record (194 D-15), and `makePayload`'s two-day baseline is withheld. A test that pins
// "the live Sharpe reaches the strip" needs a record that clears the gate (400 days).
function longLiveBaseline(): MyAllocationDashboardPayload["liveBaselineMetrics"] {
  const start = Date.parse("2025-01-01T00:00:00Z");
  return {
    ...makePayload().liveBaselineMetrics,
    equity: Array.from({ length: 400 }, (_, i) => ({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      value: 1 + i * 0.001,
    })),
  };
}

// Build a baseline payload — every test extends/overrides specific fields.
function makePayload(
  overrides: Partial<MyAllocationDashboardPayload> = {},
): MyAllocationDashboardPayload {
  const base: MyAllocationDashboardPayload = {
    portfolio: null,
    analytics: null,
    strategies: [],
    apiKeys: [],
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    outcomes: [],
    holdingsSummary: [HOLDING_BTC, HOLDING_ETH, HOLDING_SOL],
    snapshotCount: 60,
    allKeysStale: false,
    lastSyncAt: null,
    hasSyncing: false,
    equityDailyPoints: [
      { date: "2026-01-01", value: 100_000 },
      { date: "2026-01-02", value: 101_000 },
    ],
    derivedCurveComputedAt: null,
    // Phase 167.1.2 / D-02: the producer emits "rebuilding" for every allocator.
    equityHistoryState: "rebuilding",
    equityDailyReturns: [],
    equityHistoryRebuildReason: null,
    activeVenues: ["Binance"],
    hasConnectedKeys: true,
    flaggedHoldings: [],
    matchDecisionsByHoldingRef: {},
    mandate: null,
    allocator_id: ALLOCATOR_A,
    liveBaselineMetrics: {
      aum: 100_000,
      ytdTwr: 0.05,
      sharpe: 1.2,
      maxDd: -0.08,
      avgRho: 0.4,
      equity: [
        { date: "2026-01-01", value: 1.0 },
        { date: "2026-01-02", value: 1.01 },
      ],
      drawdown: [
        { date: "2026-01-01", value: 0 },
        { date: "2026-01-02", value: 0 },
      ],
    },
    // Phase 37 / DSRC-01 — per-key channel additive fields.
    // ENGINE-03 repoint (Phase 63): the default payload is a gate-SATISFIED book
    // holder so the composer initializes to BOOK mode — the historical default
    // every pre-Phase-63 book test assumed (before ENGINE-03 made book entry
    // gate-dependent). Tests exercising the gate=false forced-blank path set
    // `perKeyDailiesGateSatisfied: false` explicitly (e.g. the ENGINE-03 suite).
    // The per-key returns map stays empty by default (no per-key engine units
    // unless a test supplies fixtures); per-key metric tests override it.
    perKeyReturnsByApiKeyId: {},
    perKeyDailiesGateSatisfied: true,
    eligibleApiKeyIds: [],
    // Phase 151 / AUM-04 — the split book-entry gate. Placeholders only: the
    // real values are DERIVED below from the (possibly overridden) legacy
    // fields, so a fixture that predates the split keeps its legacy behaviour.
    allocatorEligibleApiKeyIds: [],
    contributingApiKeyIds: [],
    bookEntryGateSatisfied: false,
    // Phase 11 / 11-05 — onboarding visibility predicate inputs. The
    // composer fixture assumes a connected allocator (synced holdings),
    // so apiKeysCount is non-zero (banner+card never render here).
    apiKeysCount: 1,
    mandateIsSet: false,
    ...overrides,
  };

  // Phase 151 / AUM-04 — LEGACY-EQUIVALENT defaults for the three split-gate
  // fields, so the ~200 fixtures written before the split keep behaving exactly
  // as they did when `canEnterBook` / `usePerKeySources` read the old
  // all-or-nothing flag. In a pre-split world every eligible key is an allocator
  // key (no manager-role notion existed) and the all-or-nothing gate is true iff
  // they all contribute — which is precisely this mapping:
  //     allocatorEligible = eligible
  //     contributing      = gate ? eligible : []
  //     bookEntryGate     = gate
  // An explicit override always wins (`??` only falls through on undefined), so
  // the AUM-04 suite's partial-book fixtures set all three deliberately.
  //
  // Note the base fixture's `gate: true` + `eligibleApiKeyIds: []` combination
  // reproduces the OLD flag's own vacuous truth (`allActiveKeysHavePerKeyDailies([])`),
  // not a production-reachable state; `perKeyBook` is the real-book helper.
  const legacyEligible = base.eligibleApiKeyIds ?? [];
  return {
    ...base,
    allocatorEligibleApiKeyIds:
      overrides.allocatorEligibleApiKeyIds ?? legacyEligible,
    contributingApiKeyIds:
      overrides.contributingApiKeyIds ??
      (base.perKeyDailiesGateSatisfied ? legacyEligible : []),
    bookEntryGateSatisfied:
      overrides.bookEntryGateSatisfied ?? base.perKeyDailiesGateSatisfied,
  };
}

// Phase 84 (BLEND-01) — module-scope readers over the engine-call spy for the
// blend-basis regression pins. The last computeScenario invocation is the
// composed-branch call whose strategies are the current engine set.
function latestPeriodsPerYear(): number | undefined {
  expect(computeScenarioStateArgs.length).toBeGreaterThan(0);
  return computeScenarioStateArgs[computeScenarioStateArgs.length - 1]
    .periodsPerYear;
}
/** The real engine output (ComputedMetrics) last handed to the mocked KpiStrip
 *  — used to prove the threaded basis actually reached the engine's numbers. */
function lastKpiScenarioMetrics() {
  return vi.mocked(KpiStrip).mock.calls.at(-1)?.[0]?.scenarioMetrics;
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe("ScenarioComposer — Phase 10 Plan 06b", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    // Reset adapter mock to default deterministic return
    // Capturing browse-drawer mock — records onAdd so `addStrategy` can inject
    // an added strategy. Same render output as the factory default (isOpen ? div
    // : null); tests that need a custom drawer still override it inline.
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // -------------------------------------------------------------------------
  // T_C1 — Empty state (zero holdings)
  // -------------------------------------------------------------------------
  it("T_C1 holdingsSummary=[] → renders EmptyState with dual CTA; clicking Browse opens StrategyBrowseDrawer", () => {
    // 170.4 D-05: the connect prompt is the NO-KEY front door, so the intent of
    // this case is stated explicitly (the fixture default has an eligible key).
    const payload = makePayload({
      holdingsSummary: [],
      hasConnectedKeys: false,
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByText("Start a scenario"),
    ).toBeInTheDocument();
    // 201 D-04: the no-key prompt names the live allocation and a scenario.
    expect(
      screen.getByText(
        "Connect a read-only exchange API key to project scenarios from your live allocation — or start from a blank slate and browse strategies to compose one.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Connect Exchange/i }),
    ).toBeInTheDocument();
    const browseBtn = screen.getByRole("button", { name: /Browse strategies/i });
    expect(browseBtn).toBeInTheDocument();
    // FLOW-02 (landmine #2) — the blank slate must NOT link back to the retired
    // /scenarios Sandbox: after retirement that link 307-loops the user from the
    // composer's front door straight back into the composer. Non-vacuous: this
    // FAILED before the ScenarioComposer.tsx L1619-1624 self-loop <p> deletion.
    expect(
      document.querySelector('a[href="/scenarios"]'),
    ).toBeNull();
    expect(screen.queryByText(/Strategy Sandbox/i)).toBeNull();
    fireEvent.click(browseBtn);
    expect(screen.getByTestId("browse-drawer-mock")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C1_KEYS — 170.4 D-05 / D-07: an allocator WITH an eligible key and an
  //   empty book is never told to connect one. The signal is the payload's
  //   server-side `hasConnectedKeys`, not the (empty) holdings.
  // -------------------------------------------------------------------------
  it("T_C1_KEYS eligible key + empty book → says the accounts hold no open positions, links Manage exchanges, no connect prompt", () => {
    const payload = makePayload({
      holdingsSummary: [],
      hasConnectedKeys: true,
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(screen.getByText("Start a scenario")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your connected exchange accounts hold no open positions yet. Start from a blank slate and browse strategies to compose one.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Manage exchanges/i }),
    ).toHaveAttribute("href", "/profile?tab=exchanges");
    expect(
      screen.queryByRole("link", { name: /Connect Exchange/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/^Connect a read-only/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Browse strategies/i }));
    expect(screen.getByTestId("browse-drawer-mock")).toBeInTheDocument();
  });

  it("T_C1_KEYS_ABSENT a payload without hasConnectedKeys reads as no eligible key (conservative default)", () => {
    const payload = makePayload({ holdingsSummary: [] });
    delete (payload as { hasConnectedKeys?: boolean }).hasConnectedKeys;
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByRole("link", { name: /Connect Exchange/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Manage exchanges/i }),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C_CONTRIB — Phase 110 CONTRIB-05 Browse → "Add your own" → overlay chain
  // -------------------------------------------------------------------------
  it("T_C_CONTRIB onAddOwn closes Browse + opens the contribution overlay; overlay onSuccess reopens Browse (CONTRIB-05)", () => {
    let capturedOnAddOwn: (() => void) | null = null;
    let capturedOnSuccess: ((id: string) => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAddOwn?: () => void;
    }) => {
      capturedOnAddOwn = props.onAddOwn ?? null;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    vi.mocked(ContributionWizardOverlay).mockImplementation(((props: {
      isOpen: boolean;
      onSuccess?: (id: string) => void;
    }) => {
      capturedOnSuccess = props.onSuccess ?? null;
      return props.isOpen ? (
        <div data-testid="contribution-overlay-mock" />
      ) : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);

    const payload = makePayload({ holdingsSummary: [] });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // Open Browse from the empty-state CTA.
    fireEvent.click(
      screen.getByRole("button", { name: /Browse strategies/i }),
    );
    expect(screen.getByTestId("browse-drawer-mock")).toBeInTheDocument();
    expect(screen.queryByTestId("contribution-overlay-mock")).toBeNull();

    // The drawer's "Add your own" CTA (onAddOwn) closes Browse + opens overlay.
    expect(capturedOnAddOwn).not.toBeNull();
    act(() => capturedOnAddOwn!());
    expect(screen.queryByTestId("browse-drawer-mock")).toBeNull();
    expect(
      screen.getByTestId("contribution-overlay-mock"),
    ).toBeInTheDocument();

    // A successful contribution closes the overlay and REOPENS Browse (which
    // refetches per its once-per-open contract → the new private row appears).
    expect(capturedOnSuccess).not.toBeNull();
    act(() => capturedOnSuccess!("new-private-id"));
    expect(screen.queryByTestId("contribution-overlay-mock")).toBeNull();
    expect(screen.getByTestId("browse-drawer-mock")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C_ADDALLOC_BROWSE — Phase 116 / ADDALLOC-01: the header "+ Strategy"
  // Browse seam. The composer hands the host an imperative open-Browse handler
  // (onRegisterOpenBrowse) that opens StrategyBrowseDrawer, and fires
  // onBrowseClosed when the drawer closes — but NOT on the onAddOwn handoff.
  // -------------------------------------------------------------------------
  it("T_C_ADDALLOC_BROWSE1 onRegisterOpenBrowse hands out an open fn that opens StrategyBrowseDrawer", () => {
    let openBrowse: (() => void) | null = null;
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpenBrowse={(open) => {
          openBrowse = open;
        }}
      />,
    );
    expect(openBrowse).not.toBeNull();
    expect(screen.queryByTestId("browse-drawer-mock")).toBeNull();
    act(() => openBrowse!());
    expect(screen.getByTestId("browse-drawer-mock")).toBeInTheDocument();
  });

  it("T_C_ADDALLOC_BROWSE2 drawer onClose fires onBrowseClosed once; onAddOwn (wizard handoff) does NOT", () => {
    let capturedOnClose: (() => void) | null = null;
    let capturedOnAddOwn: (() => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onClose?: () => void;
      onAddOwn?: () => void;
    }) => {
      capturedOnClose = props.onClose ?? null;
      capturedOnAddOwn = props.onAddOwn ?? null;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);

    const onBrowseClosed = vi.fn();
    let openBrowse: (() => void) | null = null;
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpenBrowse={(open) => {
          openBrowse = open;
        }}
        onBrowseClosed={onBrowseClosed}
      />,
    );

    // Open Browse → close it: onBrowseClosed fires exactly once.
    act(() => openBrowse!());
    expect(screen.getByTestId("browse-drawer-mock")).toBeInTheDocument();
    expect(capturedOnClose).not.toBeNull();
    act(() => capturedOnClose!());
    expect(onBrowseClosed).toHaveBeenCalledTimes(1);

    // Reopen Browse → "Add your own" (onAddOwn) is a modal-to-modal handoff, not
    // a close: it must NOT fire onBrowseClosed.
    act(() => openBrowse!());
    expect(capturedOnAddOwn).not.toBeNull();
    act(() => capturedOnAddOwn!());
    expect(onBrowseClosed).toHaveBeenCalledTimes(1);
  });

  it("T_C_ADDALLOC_BROWSE3 onAddOwn (wizard handoff) fires onBrowseHandoff so the host can disarm its focus-return flag (WR-01)", () => {
    let capturedOnClose: (() => void) | null = null;
    let capturedOnAddOwn: (() => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onClose?: () => void;
      onAddOwn?: () => void;
    }) => {
      capturedOnClose = props.onClose ?? null;
      capturedOnAddOwn = props.onAddOwn ?? null;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);

    const onBrowseHandoff = vi.fn();
    const onBrowseClosed = vi.fn();
    let openBrowse: (() => void) | null = null;
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpenBrowse={(open) => {
          openBrowse = open;
        }}
        onBrowseClosed={onBrowseClosed}
        onBrowseHandoff={onBrowseHandoff}
      />,
    );

    // Open Browse → "Add your own": the composer fires onBrowseHandoff (WR-01
    // wiring) so a header-initiated open's focus-return is disarmed, and does
    // NOT fire onBrowseClosed (the handoff is not a close).
    act(() => openBrowse!());
    expect(capturedOnAddOwn).not.toBeNull();
    act(() => capturedOnAddOwn!());
    expect(onBrowseHandoff).toHaveBeenCalledTimes(1);
    expect(onBrowseClosed).not.toHaveBeenCalled();

    // A genuine close still fires onBrowseClosed (and not another handoff).
    act(() => openBrowse!());
    expect(capturedOnClose).not.toBeNull();
    act(() => capturedOnClose!());
    expect(onBrowseClosed).toHaveBeenCalledTimes(1);
    expect(onBrowseHandoff).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------
  // T_C2 — Normal path renders KpiStrip / charts / composition / footer
  // -------------------------------------------------------------------------
  it("T_C2 holdingsSummary present → KpiStrip + EquityChart + DrawdownChart + composition list + Browse CTA + ScenarioFooter", () => {
    const payload = makePayload(oneKeyBook());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(screen.getByTestId("kpi-strip-mock")).toBeInTheDocument();
    expect(screen.getByTestId("equity-chart-mock")).toBeInTheDocument();
    expect(screen.getByTestId("drawdown-chart-mock")).toBeInTheDocument();
    // CONSTIT-01/03: the ONE unified constituent list renders; per-coin holdings
    // are NOT rows here (they live on the Holdings tab). The default payload has
    // no per-key sources and no added strategies → no toggle switches.
    expect(
      screen.getByTestId("scenario-constituent-list"),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    // ScenarioFooter — Commit + Reset buttons
    expect(screen.getByTestId("scenario-footer-commit")).toBeInTheDocument();
    expect(screen.getByTestId("scenario-footer-reset")).toBeInTheDocument();
    // Browse strategies CTA row exists outside the empty-state branch
    expect(
      screen.getByRole("button", { name: /^Browse strategies$/i }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C3 — KpiStrip receives mode=scenario + scenarioMetrics + liveMetrics
  // -------------------------------------------------------------------------
  it("T_C3 KpiStrip receives mode='scenario' + scenarioMetrics + liveMetrics props", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(KpiStrip).toHaveBeenCalled();
    const props = vi.mocked(KpiStrip).mock.calls[0][0];
    expect(props.mode).toBe("scenario");
    expect(props.scenarioMetrics).toBeDefined();
    expect(props.liveMetrics).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // T_C3b — Blank-slate live-data leak regression. `equityDailyPoints` is the
  // live book's server-blended equity baseline, a payload field separate from
  // holdingsSummary. In "Blank slate" mode the allocator started from nothing,
  // so the live curve must NOT render — only the (empty) scenario overlay.
  // Non-vacuous: book mode still passes the real baseline; switching to blank
  // must zero it. Without the gate this asserts RED (the chart would still
  // receive the 2-point live baseline).
  //
  // 38-03 (PARITY-01): the composer now feeds ScenarioFactsheetChart. The
  // `equityDailyPoints` blank-mode gate is preserved as a real prop on the new
  // component. The old `stale`/`lastSyncAt` sync-stamp props no longer flow to
  // the chart — the factsheet-backed mount renders NO sync stamp (the synth
  // csv-arm payload has no `computedAt`), so the H-1226 "stamp lies in blank
  // mode" failure mode is structurally impossible now (see the honesty test
  // below). This test pins the surviving baseline-leak gate.
  // -------------------------------------------------------------------------
  it("T_C3b Blank slate gates the live equity baseline out of the scenario chart", () => {
    const payload = makePayload({
      ...oneKeyBook(),
      lastSyncAt: "2026-06-24T00:00:00.000Z",
      allKeysStale: true,
      // Phase 167.1.2 / D-02: moved to "ready" explicitly. While "rebuilding"
      // the own-book series is withheld in BOTH modes, so the blank-mode gate
      // this test pins is only observable once the history may be shown.
      equityHistoryState: "ready",
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // Book mode (default for an allocator with a live book): real baseline flows through.
    const bookProps = vi.mocked(ScenarioFactsheetChart).mock.calls[0][0];
    expect(bookProps.equityDailyPoints).toHaveLength(2);

    // Switch to Blank slate — the live baseline must be gated out. A blank slate
    // with nothing in it does not mount the chart (COPY-01), so one added strategy
    // puts the chart back and the gate is read on a chart that is actually there.
    fireEvent.click(screen.getByRole("radio", { name: /blank slate/i }));
    addStrategy({
      id: "t-c3b-added",
      name: "T C3b Added",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    const calls = vi.mocked(ScenarioFactsheetChart).mock.calls;
    const blankProps = calls[calls.length - 1][0];
    expect(blankProps.equityDailyPoints).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // H-0487/H-0493 RETIRED (Phase 63 ENGINE-01): this guarded the composer's
  // CLIENT call site of the symbol-keyed alias collapse — two same-symbol
  // multi-venue BTC holdings merged into ONE exposure before computeScenario so
  // avg-ρ was not fabricated 1.0. That premise (holdings units reaching the
  // engine via the composer) DIES with the holdings-snapshot path removal: the
  // aliasing source (symbol-keyed holdings series) no longer reaches any engine,
  // so the fabricated-ρ hazard it guarded is structurally impossible. RESEARCH
  // nominally allocated this retirement to the ENGINE-04 re-baseline, but a green
  // wave gate requires retiring it here, as its own reviewed act; the Pitfall-3
  // count-preserved block (~:4839) remains the living avg-ρ honesty pin.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // T_C4 — ScenarioFactsheetChart receives scenarioSeries
  // -------------------------------------------------------------------------
  it("T_C4 ScenarioFactsheetChart receives scenarioSeries (DailyPoint[])", () => {
    const payload = makePayload(oneKeyBook());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(ScenarioFactsheetChart).toHaveBeenCalled();
    const props = vi.mocked(ScenarioFactsheetChart).mock.calls[0][0];
    expect(Array.isArray(props.scenarioSeries)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // B14 / NEW-C09-04 (H-1226) — the original lie: the legacy Scenario-tab
  // EquityChart rendered an inner sync-stamp header, so a synced allocator saw
  // "sync just now" / "no sync yet" unless the composer plumbed stale/lastSyncAt.
  //
  // 38-03 (PARITY-01) closes that failure mode STRUCTURALLY: the composer now
  // renders ScenarioFactsheetChart, which mounts the factsheet TimeSeriesChart +
  // MasterBrush off a synthesized csv-arm payload that carries NO sync stamp
  // (`computedAt: ""`) and renders NO header. There is no sync-stamp surface to
  // lie, so the composer no longer passes — and the chart no longer accepts —
  // stale/lastSyncAt. This pins that honest contract: the scenario chart receives
  // NEITHER sync prop, so a future refactor can't reintroduce a stamp lie.
  // -------------------------------------------------------------------------
  it("ScenarioFactsheetChart receives NO sync-stamp props — the Scenario-tab stamp lie is structurally gone (B14/H-1226)", () => {
    const lastSync = "2026-02-01T00:00:00.000Z";
    const payload = makePayload({ ...oneKeyBook(), allKeysStale: true, lastSyncAt: lastSync });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(ScenarioFactsheetChart).toHaveBeenCalled();
    const props = vi.mocked(ScenarioFactsheetChart).mock.calls[0][0] as unknown as Record<
      string,
      unknown
    >;
    // No sync-stamp surface ⇒ no sync-stamp props. The chart renders the brush +
    // factsheet panels only; there is no header that could show a false stamp.
    expect(props.stale).toBeUndefined();
    expect(props.lastSyncAt).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // T_C5 — ScenarioFactsheetChart receives the scenario wealth series. The
  // factsheet-backed mount renders equity + drawdown (stacked under one
  // provider) from the single scenario series — drawdowns are derived inside
  // the adapter, so the scenario wealth IS the chart's source of truth.
  // -------------------------------------------------------------------------
  it("T_C5 ScenarioFactsheetChart receives the scenario wealth series", () => {
    const payload = makePayload(oneKeyBook());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(ScenarioFactsheetChart).toHaveBeenCalled();
    const props = vi.mocked(ScenarioFactsheetChart).mock.calls[0][0];
    expect(Array.isArray(props.scenarioSeries)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // T_C6 — CONSTIT-03: per-coin holdings are NOT constituent rows. A book seed
  // collapses to strategy/key-level constituents; per-coin detail lives on the
  // Holdings tab. The composer's unified list must therefore carry NO
  // `holding:`-scoped rows (and no per-holding toggle/weight/leverage).
  // -------------------------------------------------------------------------
  it("T_C6 per-coin holdings are NOT rendered as constituent rows (they live on the Holdings tab)", () => {
    const payload = makePayload();
    const { container } = render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // No per-holding toggle: holdings are not constituents here.
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    // No `holding:`-scoped constituent row survives the CONSTIT-03 collapse.
    expect(
      container.querySelector(`[data-scope-ref="${REF_BTC}"]`),
    ).toBeNull();
    expect(
      container.querySelectorAll('[data-scope-ref^="holding:"]'),
    ).toHaveLength(0);
    // The unified list itself still renders (empty of rows for this payload).
    expect(
      screen.getByTestId("scenario-constituent-list"),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // Schema v2 (read-only-tokens) — a LEGACY v1 draft that disabled a holding
  // under the OLD per-token UI must be DROPPED on load (version mismatch →
  // reset), so the holding is never silently excluded from the projection /
  // scenarioAum with no affordance to re-enable it. Pins the
  // SCENARIO_SCHEMA_VERSION 1→2 bump as the fix for the stale-draft silent-drop
  // bug (caught by adversarial review). Discriminator: with the bump, scenarioAum
  // is the full portfolio (100k, BTC included) → ScenarioCommitDrawer.scenarioAum
  // =100000; WITHOUT it the adopted v1 draft would exclude the toggled-off BTC
  // (aum 40k). (Phase 64 / PRESENT-01 re-pointed this off the removed KpiStrip
  // `aum` prop onto the same scenarioAum value at its commit-boundary consumer.)
  // -------------------------------------------------------------------------
  it("legacy v1 draft with a holding toggled off is dropped on load (holding not stuck-excluded)", () => {
    lsStore.set(
      `allocations.scenario_v0_15.${ALLOCATOR_A}`,
      JSON.stringify({
        schema_version: 1, // legacy version → MUST reset under the v2 bump
        init_holdings_fingerprint:
          "BTC:binance:spot|ETH:binance:spot|SOL:binance:spot",
        toggleByScopeRef: {
          [REF_BTC]: false,
          [REF_ETH]: true,
          [REF_SOL]: true,
        },
        addedStrategies: [],
        weightOverrides: { [REF_BTC]: 0, [REF_ETH]: 0.75, [REF_SOL]: 0.25 },
        lastEditedAt: "2026-01-01T00:00:00Z",
      }),
    );
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Legacy draft dropped (schema mismatch) → fresh default with ALL holdings
    // included; scenarioAum = the full portfolio (60+30+10k). Phase 64 /
    // PRESENT-01: the AUM KPI left the strip, so KpiStrip no longer receives an
    // `aum` prop. Read the SAME scenarioAum off its surviving commit-boundary
    // consumer (ScenarioCommitDrawer) — an equivalent observable of the identical
    // reset behavior; the oracle value (100_000, BTC restored) is unchanged.
    const commitProps = vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0];
    expect(commitProps?.scenarioAum).toBe(100_000);
  });

  // -------------------------------------------------------------------------
  // T_C7 — Toggle off an ADDED STRATEGY → row dims, weight input disabled,
  // KpiStrip re-renders. (Holdings are read-only; the toggle gesture now lives
  // only on added-strategy rows.)
  // -------------------------------------------------------------------------
  it("T_C7 Toggle off an added strategy → row strikethrough+opacity-50; weight input disabled; KpiStrip re-renders", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: "strat-toggle",
      name: "Toggle Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const callsBefore = vi.mocked(KpiStrip).mock.calls.length;
    const stratSwitch = screen.getByRole("switch", {
      name: /Toggle Toggle Strat on\/off in scenario/i,
    });
    fireEvent.click(stratSwitch);
    // Row visual treatment — weight input disabled
    const weightInput = screen.getByLabelText(/Toggle Strat weight/i);
    expect((weightInput as HTMLInputElement).disabled).toBe(true);
    // Strikethrough is signaled via line-through style or class
    const row = weightInput.closest("[data-scope-ref]");
    expect(row).not.toBeNull();
    expect(row?.className).toMatch(/opacity-50|line-through/);
    // KpiStrip re-rendered with updated props
    expect(vi.mocked(KpiStrip).mock.calls.length).toBeGreaterThan(callsBefore);
  });

  // -------------------------------------------------------------------------
  // T_C8 / T_C9 — flagged-holdings card visible iff flaggedHoldings.length>0
  //
  // Plan 201-30 (F-04, U-26): the card no longer names the retired feature. The
  // title reads `{n} holding{s} outside your mandate`, the accent button reads
  // `Review replacements` (it still opens the composer-owned replacement
  // drawer), and no text, aria-label or title renders the retired word.
  // -------------------------------------------------------------------------
  it("T_C8 flaggedHoldings.length>0 → card reads '1 holding outside your mandate' and 'Review replacements' opens the drawer", () => {
    const payload = makePayload({ flaggedHoldings: [FLAGGED_BTC] });
    const { container } = render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(screen.getByText("1 holding outside your mandate")).toBeInTheDocument();
    // The old button label is gone.
    expect(screen.queryByRole("button", { name: /Open Bridge/i })).toBeNull();
    const reviewBtn = screen.getByRole("button", { name: "Review replacements" });
    fireEvent.click(reviewBtn);
    expect(screen.getByTestId("bridge-drawer-mock")).toBeInTheDocument();
    // ScenarioFlaggedHoldingsList embedded as the inline section body
    expect(screen.getByTestId("flagged-list-mock")).toBeInTheDocument();
    // F-04: the retired word renders nowhere in the composer — text, aria-label
    // or title — and no Term carries the retired key.
    expect(container.textContent ?? "").not.toMatch(/\bBridge\b/);
    for (const attr of ["aria-label", "title"]) {
      for (const el of Array.from(container.querySelectorAll(`[${attr}]`))) {
        expect(el.getAttribute(attr) ?? "").not.toMatch(/\bBridge\b/);
      }
    }
    expect(container.querySelector('[data-term="bridge"]')).toBeNull();
  });

  it("T_C8b two flagged holdings → '2 holdings outside your mandate' (plural)", () => {
    const payload = makePayload({
      flaggedHoldings: [FLAGGED_BTC, { ...FLAGGED_BTC, symbol: "ETH" }],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(screen.getByText("2 holdings outside your mandate")).toBeInTheDocument();
  });

  it("T_C8c the add-more card points to the catalog beyond the suggested replacements", () => {
    const payload = makePayload({ flaggedHoldings: [] });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByText(
        "Browse the verified-strategies catalog to add candidates beyond the suggested replacements.",
      ),
    ).toBeInTheDocument();
  });

  it("T_C9 flaggedHoldings.length=0 → flagged-holdings card section hidden", () => {
    const payload = makePayload({ flaggedHoldings: [] });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(screen.queryByText(/outside your mandate/i)).not.toBeInTheDocument();
    expect(document.querySelector('[data-term="bridge"]')).toBeNull();
    expect(screen.queryByTestId("flagged-list-mock")).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C10 — Browse drawer Add → row appears + footer count increments
  //   (T_C_empty_to_composer covers the empty→composer transition path)
  // -------------------------------------------------------------------------
  it("T_C10 Browse strategies CTA opens drawer; clicking Add adds the strategy to composition list", () => {
    const payload = makePayload();
    // Capture the onAdd callback the StrategyBrowseDrawer receives so we can
    // simulate a row-Add from inside the (mocked) drawer.
    let capturedOnAdd: ((s: unknown) => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      capturedOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Browse strategies$/i }),
    );
    expect(screen.getByTestId("browse-drawer-mock")).toBeInTheDocument();
    // Simulate a row-Add inside the drawer
    act(() => {
      capturedOnAdd!({
        id: "strat-uuid-1",
        name: "Browse Strategy 1",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
    });
    // Composition list now shows the added strategy (the visible name +
    // the toggle aria-label both carry the strategy name; getAllByText is
    // the accurate matcher).
    expect(screen.getAllByText(/Browse Strategy 1/i).length).toBeGreaterThan(
      0,
    );
    // Footer diff count chip moved off "No changes yet"
    expect(screen.queryByText("No changes yet")).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_C_LAZY1 — UNIFY-04 (TDD): adding a catalog strategy NOT in the book
  //   lazy-fetches /api/strategies/<id>/returns; once resolved, the series
  //   passed to the engine set as its returns-lookup
  //   carries the non-empty daily_returns for the added id, so the projection
  //   recomputes through the frozen engine. NON-VACUOUS: BEFORE the fetch
  //   resolves the lookup is [] (warm-up-gated — no fabricated series); a
  //   rejected fetch leaves it [] and degrades honestly.
  // -------------------------------------------------------------------------
  const LAZY_ID = "aaaaaaaa-1111-2222-3333-444444444444";
  const LAZY_SERIES = [
    { date: "2026-02-01", value: 0.01 },
    { date: "2026-02-02", value: -0.005 },
    { date: "2026-02-03", value: 0.02 },
  ];

  /** The per-id series the REAL engine set last carried into computeScenario —
   *  ENGINE-01 repoint of the old holdings-snapshot returns-lookup arg
   *  (arg index 4). An added strategy whose lazy series has NOT resolved carries
   *  [] here (warm-up-gated); once resolved it carries the real daily_returns. */
  function latestReturnsLookup(): Record<string, unknown[]> {
    expect(computeScenarioStateArgs.length).toBeGreaterThan(0);
    return computeScenarioStateArgs[computeScenarioStateArgs.length - 1]
      .returnsById as Record<string, unknown[]>;
  }

  /** The per-leg asset_class the REAL engine set last carried into
   *  computeScenario — the observable for Task 1's "every added leg resolves an
   *  honest asset_class (or null)" behavior. */
  function latestAssetClassLookup(): Record<string, string | null> {
    expect(computeScenarioStateArgs.length).toBeGreaterThan(0);
    return computeScenarioStateArgs[computeScenarioStateArgs.length - 1]
      .assetClassById;
  }

  it("T_C_ASSETCLASS a drawer-added non-book strategy resolves its asset_class from the widened lazy returns response (the engine leg carries 'crypto')", async () => {
    let resolveReturns: (v: unknown) => void = () => {};
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        return new Promise((resolve) => {
          resolveReturns = () =>
            resolve({
              ok: true,
              status: 200,
              // The widened route body carries asset_class alongside the series.
              json: async () => ({
                daily_returns: LAZY_SERIES,
                asset_class: "crypto",
              }),
            });
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // A catalog strategy NOT in the book (payload.strategies is []): its
    // asset_class can ONLY come from the lazy returns response.
    addStrategy({
      id: LAZY_ID,
      name: "Lazy Catalog Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // BEFORE resolve — no lazily-fetched asset_class yet → the leg is null
    // (unknown, conservative 252 default). Non-vacuous half.
    await waitFor(() => {
      expect(latestAssetClassLookup()[LAZY_ID]).toBeDefined();
    });
    expect(latestAssetClassLookup()[LAZY_ID]).toBeNull();

    await act(async () => {
      resolveReturns(undefined);
      await Promise.resolve();
    });

    // AFTER resolve — the engine leg now carries the fetched asset_class.
    await waitFor(() => {
      expect(latestAssetClassLookup()[LAZY_ID]).toBe("crypto");
    });
  });

  it("T_C_ASSETCLASS_PURGE remove + re-add purges the fetched asset_class (a re-add starts clean, re-null until the retry resolves)", async () => {
    let resolveReturns: (v: unknown) => void = () => {};
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        return new Promise((resolve) => {
          resolveReturns = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({
                daily_returns: LAZY_SERIES,
                asset_class: "crypto",
              }),
            });
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    addStrategy({
      id: LAZY_ID,
      name: "Purge Catalog Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await act(async () => {
      resolveReturns(undefined);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(latestAssetClassLookup()[LAZY_ID]).toBe("crypto");
    });

    // Remove the strategy (the real CompositionList Remove button) —
    // handleRemoveAdded must purge the fetched asset_class alongside the returns,
    // so the id drops out of the engine set entirely.
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Remove from scenario/i }),
      );
    });
    await waitFor(() => {
      expect(latestAssetClassLookup()[LAZY_ID]).toBeUndefined();
    });
  });

  it("T_C_PROVENANCE the widened returns body (trust_tier + is_composite, CONSTIT-02) is tolerated: the asset_class + series flow still resolves (settle-parse widening is non-breaking)", async () => {
    // Phase 111 / CONSTIT-02 widened the lazy-returns settle to also parse
    // trust_tier + is_composite. This guards that adding those fields to the 200
    // body does NOT regress the existing series + asset_class settle (a revert of
    // the widened parse, or a throw on the new fields, would fail here). Provenance
    // itself is presentation metadata (NOT a StrategyForBuilder / engine field,
    // Pitfall 3), so it is not observable at the computeScenario call site — its
    // derivation is unit-pinned in `provenance.test.ts` and its badge render lands
    // in 111-03; this test pins the wiring tolerance at the settle seam.
    let resolveReturns: (v: unknown) => void = () => {};
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        return new Promise((resolve) => {
          resolveReturns = () =>
            resolve({
              ok: true,
              status: 200,
              // The CONSTIT-02-widened body: series + asset_class + provenance.
              json: async () => ({
                daily_returns: LAZY_SERIES,
                asset_class: "crypto",
                trust_tier: "api_verified",
                is_composite: true,
              }),
            });
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    addStrategy({
      id: LAZY_ID,
      name: "Provenance Catalog Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    await act(async () => {
      resolveReturns(undefined);
      await Promise.resolve();
    });

    // The engine leg still resolves its series AND asset_class — the two new
    // provenance fields rode the same 200 body without disturbing the settle.
    await waitFor(() => {
      expect(latestAssetClassLookup()[LAZY_ID]).toBe("crypto");
    });
    expect(latestReturnsLookup()[LAZY_ID]).toEqual(LAZY_SERIES);
  });

  it("T_C_LAZY1 add a catalog strategy → lazy GET /api/strategies/<id>/returns; once resolved the adapter's returns-lookup carries the non-empty series (and was [] before resolve)", async () => {
    // A deferred fetch so we can observe the in-flight [] state, then resolve.
    let resolveReturns: (v: unknown) => void = () => {};
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        return new Promise((resolve) => {
          resolveReturns = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({ daily_returns: LAZY_SERIES }),
            });
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // Add a catalog strategy that is NOT in the book (payload.strategies is []).
    addStrategy({
      id: LAZY_ID,
      name: "Lazy Catalog Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // The lazy fetch fired for this id.
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes(`/api/strategies/${LAZY_ID}/returns`),
        ),
      ).toBe(true);
    });

    // BEFORE resolve — the lookup for the added id is [] (warm-up-gated, NOT a
    // fabricated flat series). This is the non-vacuous half of the assertion.
    expect(latestReturnsLookup()[LAZY_ID]).toEqual([]);

    // Resolve the lazy fetch.
    await act(async () => {
      resolveReturns(undefined);
      await Promise.resolve();
    });

    // AFTER resolve — the lookup now carries the real series for the added id,
    // so the adapter (and the frozen engine downstream) sees a non-empty series.
    await waitFor(() => {
      expect(latestReturnsLookup()[LAZY_ID]).toEqual(LAZY_SERIES);
    });
  });

  it("T_C_LAZY2 a rejected lazy fetch leaves the added strategy's lookup [] and degrades honestly (no fabricated series, no crash)", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        return Promise.reject(new Error("network down"));
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    addStrategy({
      id: LAZY_ID,
      name: "Doomed Catalog Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes(`/api/strategies/${LAZY_ID}/returns`),
        ),
      ).toBe(true);
    });

    // The failed fetch settles; the lookup stays [] (honest degrade — the
    // strategy is added but contributes nothing until a real series exists).
    await waitFor(() => {
      expect(latestReturnsLookup()[LAZY_ID]).toEqual([]);
    });
    // The component did not crash — the composition list still shows the row.
    expect(screen.getAllByText(/Doomed Catalog Strat/i).length).toBeGreaterThan(
      0,
    );
  });

  // -------------------------------------------------------------------------
  // WR-01 (Phase 29 review) — a FAILED lazy fetch must NOT poison the strategy's
  //   series for the session. Pre-fix, the error path called `settle([])`, which
  //   wrote `addedReturnsById[id] = []` (an array, not undefined). The add seam
  //   guards re-fetch with `addedReturnsById[s.id] === undefined`, so a remove +
  //   re-add of the SAME id never re-fetched — it reused the poisoned [] and the
  //   strategy was warm-up-gated out of the projection forever. NON-VACUOUS:
  //   asserts a SECOND fetch fires on re-add (fails on pre-fix code where the
  //   re-add is a silent no-op), and that the retried (now-succeeding) fetch
  //   lands the real series into the adapter's returns-lookup.
  // -------------------------------------------------------------------------
  it("WR-01 a failed lazy fetch leaves the id retryable: remove + re-add re-fetches and the retry's series reaches the projection", async () => {
    let attempt = 0;
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        attempt += 1;
        // First add → fail (network down). Second add (the retry) → succeed.
        if (attempt === 1) return Promise.reject(new Error("network down"));
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ daily_returns: LAZY_SERIES }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    const returnsCalls = () =>
      fetchMock.mock.calls.filter((c) =>
        String(c[0]).includes(`/api/strategies/${LAZY_ID}/returns`),
      ).length;

    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // First add → the fetch fires and FAILS.
    addStrategy({
      id: LAZY_ID,
      name: "Retryable Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await waitFor(() => expect(returnsCalls()).toBe(1));
    // The failed fetch settled to an honest [] in the lookup.
    await waitFor(() => expect(latestReturnsLookup()[LAZY_ID]).toEqual([]));

    // Remove the added strategy (the real CompositionList Remove button).
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Remove from scenario/i }),
      );
    });

    // Re-add the SAME id. WR-01: because the failed fetch left the entry
    // undefined (and WR-02 purged it on remove), the add seam MUST re-fetch.
    addStrategy({
      id: LAZY_ID,
      name: "Retryable Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // The non-vacuous assertion: a SECOND fetch fired (pre-fix this stays 1).
    await waitFor(() => expect(returnsCalls()).toBe(2));

    // The retry succeeded, so the real series now reaches the adapter lookup —
    // the projection is no longer permanently gated out by the transient fail.
    await waitFor(() =>
      expect(latestReturnsLookup()[LAZY_ID]).toEqual(LAZY_SERIES),
    );
  });

  // -------------------------------------------------------------------------
  // WR-02 (Phase 29 review) — removing an added strategy mid-flight must ABORT
  //   the in-flight fetch and PURGE the loading affordance. Pre-fix,
  //   onRemoveAdded={scenario.removeAddedStrategy} only mutated the draft; the
  //   AbortController was never aborted (only unmount aborted) and
  //   loadingReturnsIds/addedReturnsById kept the removed id. NON-VACUOUS:
  //   asserts the fetch's AbortSignal fired `abort` (fails on pre-fix code) and
  //   the "Loading returns…" affordance disappears.
  // -------------------------------------------------------------------------
  it("WR-02 removing an added strategy mid-flight aborts the in-flight fetch and clears the loading affordance", async () => {
    let capturedSignal: AbortSignal | null = null;
    const fetchMock = vi.fn((url: string, init?: { signal?: AbortSignal }) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        capturedSignal = init?.signal ?? null;
        // Never resolves — the fetch stays in flight so the remove must abort it.
        return new Promise(() => {});
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    addStrategy({
      id: LAZY_ID,
      name: "In-flight Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // The in-flight fetch fired and handed an un-aborted signal to the request.
    await waitFor(() => expect(capturedSignal).not.toBeNull());
    expect(capturedSignal!.aborted).toBe(false);
    // The honest in-flight affordance is showing while the fetch is pending.
    await waitFor(() =>
      expect(screen.getByTestId("scenario-loading-returns")).toBeInTheDocument(),
    );

    // Remove the strategy mid-flight.
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Remove from scenario/i }),
      );
    });

    // WR-02: the in-flight request's signal was aborted (pre-fix: stays false).
    await waitFor(() => expect(capturedSignal!.aborted).toBe(true));
    // And the loading affordance is purged (the removed id dropped from state).
    await waitFor(() =>
      expect(screen.queryByTestId("scenario-loading-returns")).toBeNull(),
    );
  });

  // -------------------------------------------------------------------------
  // WR-05 (Phase 29 review) — the book-returns boundary must NOT silently drop a
  //   correctly-shaped series, and must honestly normalize the year-keyed-record
  //   shape rather than the pre-fix `raw as unknown as DailyPoint[]` cast (which
  //   relied on Array.isArray and dropped the typed nested-record shape to []).
  //   NON-VACUOUS: a year-keyed-record book series is FLATTENED into the
  //   projection lookup (pre-fix it was dropped to []), and a DailyPoint[] book
  //   series survives intact.
  // -------------------------------------------------------------------------
  const BOOK_ID = "bbbbbbbb-1111-2222-3333-444444444444";

  function makePayloadWithBookStrategy(
    dailyReturns: unknown,
  ): MyAllocationDashboardPayload {
    // A book strategy is one already in payload.strategies — no lazy fetch fires.
    return makePayload({
      strategies: [
        {
          // Minimal StrategyWithAnalytics-shaped row; only the fields the
          // composer's returns/metadata lookups read are populated.
          strategy: {
            id: BOOK_ID,
            disclosure_tier: "verified",
            strategy_analytics: {
              cagr: 0.1,
              sharpe: 1.0,
              daily_returns: dailyReturns,
            },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
      ],
    });
  }

  it("WR-05 a correctly-shaped DailyPoint[] book series survives into the adapter returns-lookup (not silently dropped)", () => {
    const series = [
      { date: "2026-03-01", value: 0.01 },
      { date: "2026-03-02", value: -0.004 },
    ];
    render(
      <ScenarioComposer
        payload={makePayloadWithBookStrategy(series)}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: BOOK_ID,
      name: "Book Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(latestReturnsLookup()[BOOK_ID]).toEqual(series);
  });

  it("188 D-07 round 1 (MEDIUM-4) a book strategy's tiny_base_days reach the engine as the leg's undefined_return_days", () => {
    const series = [
      { date: "2026-03-01", value: 0.01 },
      { date: "2026-03-02", value: -0.004 },
    ];
    const payload = makePayloadWithBookStrategy(series);
    (payload.strategies[0].strategy as unknown as { tiny_base_days: string[] }).tiny_base_days = [
      "2026-03-03",
      "2026-03-04",
    ];
    payload.strategies[0].strategy.weekend_market = "closed";
    render(
      <ScenarioComposer payload={payload} allocatorId={ALLOCATOR_A} allocatorMandate={null} />,
    );
    addStrategy({
      id: BOOK_ID,
      name: "Tiny Book Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const last = computeScenarioStateArgs[computeScenarioStateArgs.length - 1];
    expect(last.undefinedReturnDaysById[BOOK_ID]).toEqual(["2026-03-03", "2026-03-04"]);
    // The MT5 weekend marker rides the same book row.
    expect(last.weekendMarketById[BOOK_ID]).toBe("closed");
    // Phase 308: and the two BTC sections.
    expect(btcSectionTinyDays).toEqual({
      benchmark: ["2026-03-03", "2026-03-04"],
      stress: ["2026-03-03", "2026-03-04"],
    });
  });

  it("WR-05 a year-keyed-record book series is FLATTENED into a date-sorted DailyPoint[] (pre-fix it was silently dropped to [])", () => {
    // The TYPED shape of StrategyAnalytics.daily_returns: a year-keyed nested
    // record. Pre-fix Array.isArray(raw) was false → null → [] (real returns
    // silently dropped). The normalizer flattens it.
    const nested = {
      "2026": {
        "2026-04-02": 0.02,
        "2026-04-01": 0.01,
      },
    };
    render(
      <ScenarioComposer
        payload={makePayloadWithBookStrategy(nested)}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: BOOK_ID,
      name: "Nested Book Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    // Flattened + date-sorted — and crucially NON-EMPTY (the regression the cast
    // masked). Pre-fix this would be [].
    expect(latestReturnsLookup()[BOOK_ID]).toEqual([
      { date: "2026-04-01", value: 0.01 },
      { date: "2026-04-02", value: 0.02 },
    ]);
  });

  it("WR-05 a genuinely unexpected book shape warns (fail-loud) and degrades to [] (no crash)", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(
      <ScenarioComposer
        payload={makePayloadWithBookStrategy("totally-wrong-shape")}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: BOOK_ID,
      name: "Bad Shape Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(latestReturnsLookup()[BOOK_ID]).toEqual([]);
    expect(
      warnSpy.mock.calls.some((c) =>
        String(c[0]).includes("unexpected shape"),
      ),
    ).toBe(true);
    warnSpy.mockRestore();
  });

  // -------------------------------------------------------------------------
  // Phase 164.6.6.2 plan 11 (D-18, D-22, D-23) — a BTC strategy enters the blend
  // in USD, converted ONCE, server-side. The composer holds no conversion code:
  // a lazily-added leg blends the returns route's `daily_returns_usd`, a book leg
  // blends the dashboard payload's already-converted series, and neither is ever
  // converted again here.
  //
  // Oracle rule (money math): every expected value is a hand-computed literal.
  // (1.1 x 66000) / (1.0 x 60000) - 1 = 0.21, so a BTC-unit day of +10% on a day
  // BTC itself rose 10% is +21% in USD. The expected 0.21 is NEVER produced by
  // calling the converter; a test that ran the implementation's own formula could
  // not fail when that formula drifted.
  // -------------------------------------------------------------------------
  const NATIVE_RAW = [
    { date: "2026-02-01", value: 0.05 },
    { date: "2026-02-02", value: 0.1 },
  ];
  const NATIVE_USD = [{ date: "2026-02-02", value: 0.21 }];

  /** Stub fetch so the lazy returns route answers with `body` for LAZY_ID. */
  function stubLazyReturns(body: Record<string, unknown>) {
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => EMPTY_BTC_CLOSES,
        });
      }
      if (String(url).includes(`/api/strategies/${LAZY_ID}/returns`)) {
        return Promise.resolve({ ok: true, status: 200, json: async () => body });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  /** Add LAZY_ID and wait until its returns fetch has been made and settled. */
  async function addLazyLeg(fetchMock: ReturnType<typeof stubLazyReturns>) {
    addStrategy({
      id: LAZY_ID,
      name: "Lazy Native Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes(`/api/strategies/${LAZY_ID}/returns`),
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByTestId("scenario-loading-returns")).toBeNull();
    });
  }

  function renderEmptyBook() {
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  it("T_BTC_LAZY_USD a lazily-added BTC leg blends the route's daily_returns_usd, never the raw BTC daily_returns", async () => {
    const fetchMock = stubLazyReturns({
      daily_returns: NATIVE_RAW,
      returns_unit: "BTC",
      daily_returns_usd: NATIVE_USD,
    });
    renderEmptyBook();
    await addLazyLeg(fetchMock);
    await waitFor(() => {
      expect(latestReturnsLookup()[LAZY_ID]).toEqual(NATIVE_USD);
    });
  });

  it("T_BTC_LAZY_STALE a lazily-added BTC leg whose body lacks daily_returns_usd (stale deploy) contributes [] and is warm-up-gated, never the raw 0.10", async () => {
    const fetchMock = stubLazyReturns({
      daily_returns: NATIVE_RAW,
      returns_unit: "BTC",
    });
    renderEmptyBook();
    await addLazyLeg(fetchMock);
    expect(latestReturnsLookup()[LAZY_ID]).toEqual([]);
  });

  it("T_BTC_LAZY_UNPRICED a native leg with daily_returns_usd [] (no price source) contributes [], not the raw BTC series", async () => {
    const fetchMock = stubLazyReturns({
      daily_returns: NATIVE_RAW,
      returns_unit: "BTC",
      daily_returns_usd: [],
    });
    renderEmptyBook();
    await addLazyLeg(fetchMock);
    expect(latestReturnsLookup()[LAZY_ID]).toEqual([]);
  });

  it("T_BTC_LAZY_MALFORMED_UNIT a malformed returns_unit (lowercase) degrades to a USD leg: the raw series passes through unchanged", async () => {
    const fetchMock = stubLazyReturns({
      daily_returns: NATIVE_RAW,
      returns_unit: "btc",
      daily_returns_usd: NATIVE_USD,
    });
    renderEmptyBook();
    await addLazyLeg(fetchMock);
    await waitFor(() => {
      expect(latestReturnsLookup()[LAZY_ID]).toEqual(NATIVE_RAW);
    });
  });

  it("T_BTC_LAZY_USD_LEG a USD lazy leg (returns_unit null, daily_returns_usd null) is identical to today: the route's daily_returns", async () => {
    const fetchMock = stubLazyReturns({
      daily_returns: LAZY_SERIES,
      returns_unit: null,
      daily_returns_usd: null,
    });
    renderEmptyBook();
    await addLazyLeg(fetchMock);
    await waitFor(() => {
      expect(latestReturnsLookup()[LAZY_ID]).toEqual(LAZY_SERIES);
    });
  });

  it("T_BTC_LAZY_PURGE remove + re-add purges the fetched unit and USD series: while the retry is in flight the leg is [], not the first answer", async () => {
    const first = stubLazyReturns({
      daily_returns: NATIVE_RAW,
      returns_unit: "BTC",
      daily_returns_usd: NATIVE_USD,
    });
    renderEmptyBook();
    await addLazyLeg(first);
    await waitFor(() => {
      expect(latestReturnsLookup()[LAZY_ID]).toEqual(NATIVE_USD);
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Remove from scenario/i }),
    );
    // The retry never answers while we look. A leaked unit + USD series would
    // keep blending the PREVIOUS answer here; a clean purge is [] (warm-up-gated).
    const retry = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => EMPTY_BTC_CLOSES,
        });
      }
      return new Promise(() => {});
    });
    vi.stubGlobal("fetch", retry);
    addStrategy({
      id: LAZY_ID,
      name: "Lazy Native Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await waitFor(() => {
      expect(
        retry.mock.calls.some((c) =>
          String(c[0]).includes(`/api/strategies/${LAZY_ID}/returns`),
        ),
      ).toBe(true);
    });
    expect(latestReturnsLookup()[LAZY_ID]).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // CROSS-SEAM PARITY (D-22). Four seams blend a BTC strategy and they must hand
  // the engine the SAME USD series for it: the lazy returns route (read by the
  // composer), the dashboard payload (a book leg), and the shared-scenario
  // resolver. One stored series, one stored price window, the REAL code on every
  // seam; only the database is faked (see `parityDb` at the top of the file). The
  // hand-computed literals are the independent invariant, and
  // `convertNativeReturnsToUsd` called directly on the same inputs is the second
  // witness: a parity test that only compared the seams to each other would pass
  // if all of them were wrong the same way.
  // -------------------------------------------------------------------------
  describe("cross-seam parity: one BTC strategy, one price window, four seams", () => {
    const PARITY_ID = "aaaaaaaa-1111-4222-8333-444444444444";
    const DAYS = 12;
    const dates = Array.from({ length: DAYS }, (_, i) =>
      new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10),
    );
    // A flat +10% BTC-unit day, every day. BTC's own close alternates 60000 /
    // 66000, so an up day is (1 + 0.10) x (66000 / 60000) - 1 = 0.21 and a down
    // day is (1 + 0.10) x (60000 / 66000) - 1 = 0 exactly. Day 0 has no prior
    // priced day and drops, leaving 11 USD days.
    const NATIVE = dates.map((date) => ({ date, value: 0.1 }));
    const CLOSES = {
      prices: dates.map((date, i) => ({ date, close: i % 2 === 0 ? 60_000 : 66_000 })),
      dropped: [] as string[],
      through: dates[DAYS - 1],
    };
    const EXPECTED = dates.slice(1).map((date, k) => ({
      date,
      value: (k + 1) % 2 === 1 ? 0.21 : 0,
    }));

    function expectUsdSeries(got: unknown) {
      const pts = got as Array<{ date: string; value: number }>;
      expect(pts.map((p) => p.date)).toEqual(EXPECTED.map((p) => p.date));
      pts.forEach((p, i) => expect(p.value).toBeCloseTo(EXPECTED[i].value, 12));
    }

    beforeEach(() => {
      parityDb.closes = CLOSES;
      parityDb.closesReads = 0;
      parityDb.rows = {
        profiles: [{ role: "allocator" }],
        strategies: [{ id: PARITY_ID, asset_class: "crypto" }],
        strategy_analytics: [
          {
            daily_returns: NATIVE,
            returns_series: null,
            computation_status: "complete",
            data_quality_flags: { native_unit: "BTC" },
            cagr: 0.2,
            sharpe: 1.1,
          },
        ],
        portfolios: [
          {
            id: "real-1",
            user_id: "user-1",
            name: "Active Allocation",
            description: null,
            created_at: "2024-06-01T00:00:00Z",
            is_test: false,
          },
        ],
        portfolio_strategies: [
          {
            portfolio_id: "real-1",
            strategy_id: PARITY_ID,
            current_weight: 1,
            allocated_amount: 30000,
            alias: null,
            strategy: {
              id: PARITY_ID,
              name: "Native Parity Strat",
              codename: null,
              disclosure_tier: "institutional",
              strategy_types: [],
              markets: [],
              start_date: null,
              asset_class: "crypto",
              created_at: null,
              organization: null,
              strategy_verifications: [],
              strategy_analytics: {
                daily_returns: NATIVE,
                cagr: 0.2,
                sharpe: 1.1,
                volatility: 0.2,
                max_drawdown: -0.1,
                data_quality_flags: { native_unit: "BTC" },
                returns_series: null,
                computation_status: "complete",
              },
            },
          },
        ],
      };
    });

    it("T_BTC_PARITY the composer's lazy leg, the shared-scenario blend and the dashboard payload carry the same USD series, equal to the hand-computed oracle and to the converter on the same inputs", async () => {
      // Witness 0: the independent invariant, and the converter on the same
      // inputs, agree with each other before any seam is involved.
      const { convertNativeReturnsToUsd } = await import(
        "@/lib/factsheet/native-to-usd"
      );
      expectUsdSeries(convertNativeReturnsToUsd(NATIVE, "BTC", CLOSES));

      // Seam 1 — the REAL returns route. Its body goes to the composer UNMODIFIED.
      const { NextRequest } = await import("next/server");
      const { GET } = await import("@/app/api/strategies/[id]/returns/route");
      const res = await GET(
        new NextRequest(`http://localhost:3000/api/strategies/${PARITY_ID}/returns`, {
          method: "GET",
          headers: { origin: "http://localhost:3000" },
        }),
        { params: Promise.resolve({ id: PARITY_ID }) },
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.returns_unit).toBe("BTC");
      // Non-vacuity: the route really converted, and the raw series is not it.
      expectUsdSeries(body.daily_returns_usd);
      expect(body.daily_returns).toEqual(NATIVE);

      // Seam 2 — the composer, fed that body through its lazy fetch.
      const fetchMock = vi.fn((url: string) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: async () =>
            String(url).startsWith("/api/benchmark/btc/prices")
              ? EMPTY_BTC_CLOSES
              : body,
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      render(
        <ScenarioComposer
          payload={makePayload()}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      addStrategy({
        id: PARITY_ID,
        name: "Native Parity Strat",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
      await waitFor(() => {
        expect(
          (latestReturnsLookup()[PARITY_ID] as unknown[] | undefined)?.length,
        ).toBe(DAYS - 1);
      });
      const composerLeg = latestReturnsLookup()[PARITY_ID];
      expectUsdSeries(composerLeg);

      // Seam 3 — the REAL shared-scenario resolver, handed the RAW stored series
      // and the unit (what its page reads), converting on the same window. A
      // single fully-weighted leg makes the blend IS the leg.
      const { resolveSharedScenario } = await import(
        "@/app/scenario-share/[token]/share-resolve"
      );
      const { SCENARIO_SCHEMA_VERSION } = await import(
        "@/app/(dashboard)/allocations/lib/scenario-state"
      );
      const shared = resolveSharedScenario(
        {
          name: "Parity share",
          draft: {
            schema_version: SCENARIO_SCHEMA_VERSION,
            init_holdings_fingerprint: "",
            toggleByScopeRef: { [PARITY_ID]: true },
            addedStrategies: [
              {
                id: PARITY_ID as never,
                name: "Native Parity Strat",
                markets: ["BTC"],
                strategy_types: ["trend"],
              },
            ],
            weightOverrides: { [PARITY_ID]: 1 },
            memberKeyIds: [],
            lastEditedAt: "2026-06-22T00:00:00.000Z",
          },
          schema_version: SCENARIO_SCHEMA_VERSION,
          series: [{ strategy_id: PARITY_ID, daily_returns: NATIVE }],
        },
        {},
        {},
        { [PARITY_ID]: "BTC" },
        CLOSES,
      );
      expect(shared.kind).toBe("ok");
      if (shared.kind !== "ok") throw new Error("expected ok");
      expectUsdSeries(shared.portfolioDaily);

      // Seam 4 — the REAL dashboard query, reading the stored BTC series of a
      // book row through the faked database.
      const { getMyAllocationDashboard } = await import("@/lib/queries");
      const dash = await getMyAllocationDashboard("user-1");
      const row = dash.strategies.find((r) => r.strategy_id === PARITY_ID);
      expect(row, "the book row did not reach the payload").toBeDefined();
      const dashLeg = (
        row!.strategy as unknown as {
          strategy_analytics: { daily_returns: unknown };
        }
      ).strategy_analytics.daily_returns;
      expectUsdSeries(dashLeg);
      expect((row!.strategy as unknown as { returns_unit: unknown }).returns_unit).toBe(
        "BTC",
      );

      // All four, equal to each other point for point.
      expect(composerLeg).toEqual(body.daily_returns_usd);
      expect(shared.portfolioDaily.map((p) => p.date)).toEqual(
        (composerLeg as Array<{ date: string }>).map((p) => p.date),
      );
      expect(dashLeg).toEqual(composerLeg);
    });
  });

  describe("book legs (the payload series is ALREADY USD)", () => {
    // Two points: a second conversion pairs day 2 against BTC's own +10% and
    // would return 1.21 x 1.10 - 1 = 0.331 in place of the payload's 0.21.
    const BOOK_USD = [
      { date: "2026-02-01", value: 0.05 },
      { date: "2026-02-02", value: 0.21 },
    ];
    const BTC_CLOSES = {
      prices: [
        { date: "2026-02-01", close: 60_000 },
        { date: "2026-02-02", close: 66_000 },
      ],
      dropped: [],
      through: "2026-02-02",
    };

    it("T_BTC_BOOK_ONCE a BTC book leg is blended as the payload delivered it: not converted a second time, even with BTC closes in hand", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn((url: string) =>
          Promise.resolve({
            ok: true,
            status: 200,
            json: async () =>
              String(url).startsWith("/api/benchmark/btc/prices")
                ? BTC_CLOSES
                : {},
          }),
        ),
      );
      const payload = makePayload({
        strategies: [
          {
            strategy: {
              id: BOOK_ID,
              disclosure_tier: "verified",
              returns_unit: "BTC",
              strategy_analytics: {
                cagr: 0.1,
                sharpe: 1.0,
                daily_returns: BOOK_USD,
              },
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        ],
      });
      render(
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      addStrategy({
        id: BOOK_ID,
        name: "Native Book Strat",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
      // Let the benchmark closes land in the composer's own `btc` state, so a
      // client-side conversion would have a window to convert with.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(latestReturnsLookup()[BOOK_ID]).toEqual(BOOK_USD);
    });
  });

  // -------------------------------------------------------------------------
  // WR-04 (Phase 29 review) — opening a saved portfolio whose draft is not
  //   JSON-safe (a BigInt throws in JSON.stringify) must route to the honest
  //   "older format" reset notice rather than letting the TypeError escape (or
  //   silently hydrating the default draft). NON-VACUOUS: asserts the notice
  //   renders and the open did NOT throw.
  // -------------------------------------------------------------------------
  it("WR-04 opening a saved portfolio with a non-JSON-safe draft (BigInt) shows the honest reset notice, no throw", () => {
    let registeredOpen: ((row: {
      id: string;
      name: string;
      draft: unknown;
    }) => void) | null = null;
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open as typeof registeredOpen;
        }}
      />,
    );
    expect(registeredOpen).not.toBeNull();
    // A BigInt in the draft makes JSON.stringify throw a TypeError. The open
    // must catch it and show the honest reset notice (never let it escape).
    expect(() => {
      act(() => {
        registeredOpen!({
          id: "saved-bigint-row",
          name: "BigInt Portfolio",
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          draft: { schema_version: 2, bad: BigInt(1) } as any,
        });
      });
    }).not.toThrow();
    expect(
      screen.getByText(
        /This saved scenario uses an older format and can't be reopened\./i,
      ),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C11 — Footer Commit disabled when diff_count = 0
  // -------------------------------------------------------------------------
  it("T_C11 Sticky footer Commit disabled when diff_count=0; enabled after adding one strategy", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const commit = screen.getByTestId(
      "scenario-footer-commit",
    ) as HTMLButtonElement;
    expect(commit.disabled).toBe(true);
    // Read-only-tokens model: a diff is produced by ADDING a strategy, not by
    // toggling a holding.
    addStrategy({
      id: "strat-c11",
      name: "C11 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(commit.disabled).toBe(false);
  });

  // -------------------------------------------------------------------------
  // T_C12 — Reset opens destructive confirmation modal
  // -------------------------------------------------------------------------
  it("T_C12 Click Reset → destructive confirmation modal with title/buttons per UI-SPEC", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(screen.getByTestId("scenario-footer-reset"));
    expect(
      screen.getByText(/Discard your scenario draft\?/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Discard draft/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Cancel$/i }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C13 — Confirm Reset clears draft + footer back to "No changes yet"
  // -------------------------------------------------------------------------
  it("T_C13 Confirm Reset → draft reset; footer back to No changes yet", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: "strat-c13",
      name: "C13 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(
      (screen.getByTestId("scenario-footer-commit") as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(screen.getByTestId("scenario-footer-reset"));
    fireEvent.click(screen.getByRole("button", { name: /Discard draft/i }));
    // The destructive modal closed; commit goes back to disabled
    expect(
      (screen.getByTestId("scenario-footer-commit") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  // -------------------------------------------------------------------------
  // T_C14 — Cancel Reset keeps draft
  // -------------------------------------------------------------------------
  it("T_C14 Cancel Reset → modal closes; draft unchanged", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: "strat-c14",
      name: "C14 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-reset"));
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(
      screen.queryByText(/Discard your scenario draft\?/i),
    ).not.toBeInTheDocument();
    // Diff still present
    expect(
      (screen.getByTestId("scenario-footer-commit") as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  // T_C14b — Escape dismisses the reset modal (keyboard parity with Cancel).
  // Regression guard for the CR-03 a11y fix (WCAG 2.1.2): the destructive
  // confirmation must be Escape-dismissable, and Escape must behave like
  // Cancel (keep the draft), never like Confirm (wipe it).
  it("T_C14b Escape on the reset modal closes it (keyboard dismissal) and KEEPS the draft", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: "strat-c14b",
      name: "C14b Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-reset"));
    // The destructive confirmation is open…
    const dialog = screen.getByRole("dialog");
    expect(
      screen.getByText(/Discard your scenario draft\?/i),
    ).toBeInTheDocument();
    // …and Escape dismisses it (the onKeyDown handler on the dialog).
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(
      screen.queryByText(/Discard your scenario draft\?/i),
    ).not.toBeInTheDocument();
    // Escape == Cancel: the draft is preserved (commit still enabled), NOT
    // wiped — an Escape that silently confirmed would be a data-loss
    // regression.
    expect(
      (screen.getByTestId("scenario-footer-commit") as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  // -------------------------------------------------------------------------
  // T_C_MODE1 — entry-mode segmented control renders two accessible segments
  //   (UNIFY-01/02). radiogroup + two radios; the live book defaults to
  //   "From my allocation". Active segment carries the accent OUTLINE, never a fill
  //   (accent = action/verified, a mode toggle is neither — 29-UI-SPEC §1).
  // -------------------------------------------------------------------------
  it("T_C_MODE1 entry-mode control renders an accessible radiogroup with 'From my allocation' (default) + 'Blank slate'; active = accent outline, NOT a fill", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const group = screen.getByRole("radiogroup", {
      name: /Composition entry mode/i,
    });
    expect(group).toBeInTheDocument();
    const book = screen.getByRole("radio", { name: /From my allocation/i });
    const blank = screen.getByRole("radio", { name: /Blank slate/i });
    // Live book present → "From my allocation" is the default selected segment.
    expect(book).toHaveAttribute("aria-checked", "true");
    expect(blank).toHaveAttribute("aria-checked", "false");
    // Active segment uses the accent OUTLINE recipe, never a fill.
    expect(book.className).toMatch(/border-accent/);
    expect(book.className).toMatch(/text-accent/);
    expect(book.className).not.toMatch(/bg-accent/);
    expect(blank.className).not.toMatch(/bg-accent/);
  });

  // -------------------------------------------------------------------------
  // T_C_MODE2 — no live book → "From my allocation" is NOT rendered as a dead
  //   default; the composer defaults to Blank slate (29-UI-SPEC §1).
  //   With nothing added, the no-book allocator sees the empty-state front
  //   door; once a strategy is added the main body renders with the control.
  // -------------------------------------------------------------------------
  it("T_C_MODE2 no live book → defaults to Blank slate, never a dead 'From my allocation' segment", () => {
    const payload = makePayload({
      holdingsSummary: [],
      hasConnectedKeys: false,
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // No-book + nothing added → empty-state front door (the blank-slate door).
    expect(
      screen.getByRole("link", { name: /Connect Exchange/i }),
    ).toBeInTheDocument();
    // Add a strategy → main body renders; the control shows Blank-slate-only
    // (no dead "From my allocation" default for a no-book allocator).
    addStrategy({
      id: "strat-mode2",
      name: "Mode2 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const blank = screen.getByRole("radio", { name: /Blank slate/i });
    expect(blank).toHaveAttribute("aria-checked", "true");
    expect(
      screen.queryByRole("radio", { name: /From my allocation/i }),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C_MODE3 — NON-VACUOUS (acceptance criterion): a mode switch with a DIRTY
  //   draft (diffCount > 0) MUST open the existing ResetConfirmationModal and
  //   must NOT change the active segment until the user confirms. On confirm
  //   the mode applies and the draft is discarded. This test FAILS if the
  //   onClick re-seeds / flips the mode directly (the silent-wipe regression,
  //   Pitfall 5).
  // -------------------------------------------------------------------------
  it("T_C_MODE3 dirty-draft mode switch opens the reset confirmation and does NOT flip the mode until confirm (no silent wipe)", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Dirty the draft (an add is a diff) so the switch must route through the
    // reset confirmation rather than apply silently.
    addStrategy({
      id: "strat-mode3",
      name: "Mode3 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const blank = screen.getByRole("radio", { name: /Blank slate/i });
    const book = screen.getByRole("radio", { name: /From my allocation/i });
    expect(book).toHaveAttribute("aria-checked", "true");

    // Click the inactive "Blank slate" segment with a dirty draft.
    fireEvent.click(blank);

    // The reset confirmation modal opens (the SAME modal the footer Reset uses).
    expect(
      screen.getByText(/Discard your scenario draft\?/i),
    ).toBeInTheDocument();
    // CRITICAL non-vacuous assertion: the mode did NOT flip — "From my allocation" is
    // still the active segment, and the added strategy is still present (the
    // draft was NOT silently wiped). A naive onClick that calls setEntryMode /
    // reset directly would already have flipped aria-checked here and this would
    // fail.
    expect(
      screen.getByRole("radio", { name: /From my allocation/i }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "false");
    expect(screen.getAllByText(/Mode3 Strat/i).length).toBeGreaterThan(0);

    // Confirm → the discard happens AND the parked mode applies.
    fireEvent.click(screen.getByRole("button", { name: /Discard draft/i }));
    expect(
      screen.queryByText(/Discard your scenario draft\?/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");
  });

  // -------------------------------------------------------------------------
  // T_C_MODE4 — a CLEAN draft (diffCount === 0) switches immediately (nothing
  //   to lose) — no confirmation modal.
  // -------------------------------------------------------------------------
  it("T_C_MODE4 clean-draft mode switch applies immediately without a confirmation modal", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // No edits → clean draft. Switching is lossless.
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(
      screen.queryByText(/Discard your scenario draft\?/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");
  });

  // -------------------------------------------------------------------------
  // ENGINE-03 (Phase 63 Plan 01) — gate=false book holders initialize to BLANK
  //   mode (added-only) with the DSRC-02 note repointed so it still renders,
  //   and book entry is UNREACHABLE (no engineless book mode). Landing this
  //   BEFORE the ENGINE-01 holdings-path deletion means no intermediate state
  //   ever shows a gate=false book mode with no engine behind it (D1 locked).
  //
  //   Pitfall 2: the init flip and the note repoint are pinned as a PAIR — the
  //   first test asserts blank-init AND note-present, so flipping the init
  //   without repointing the note (old condition `entryMode === "book"` would
  //   kill it once blank is forced) fails this test.
  // -------------------------------------------------------------------------
  it("ENGINE-03 gate=false book holder → initial mode is BLANK and the DSRC-02 note still renders (Pitfall 2 pair)", () => {
    const payload = makePayload({
      // hasLiveBook (default 3 holdings) + gate NOT satisfied + eligible keys.
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: ["key-binance"],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Init is BLANK (added-only), NOT book — no engine-less book mode.
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");
    // The calm DSRC-02 note still renders (repointed to hasLiveBook, so forcing
    // blank does NOT silently drop it) — never a broken or empty book UI.
    const fallback = screen.getByTestId("scenario-constituent-fallback");
    expect(fallback).toBeInTheDocument();
    expect(
      screen.getByText(/Per-source modeling needs per-key history\./i),
    ).toBeInTheDocument();
    // 199-15 (D-04, UI-SPEC): the body is the registry line. The payload carries no
    // apiKeys row for the eligible key, so no label resolves and the line reads about
    // the connected keys (a key id is never printed in a label's place).
    expect(fallback.textContent).toContain(
      "Your connected keys have no per-key return series yet, so this projection blends your whole allocation. Per-source toggles appear after their next sync.",
    );
    expect(fallback.querySelector('[data-degrade-id="scenario.per-source-fallback"]')).not.toBeNull();
  });

  it("ENGINE-03 gate=false book holder → 'From my allocation' segment is ABSENT and an arrow-key cannot enter book mode", () => {
    const payload = makePayload({
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: ["key-binance"],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Book entry is unreachable — the segment is not rendered at all.
    expect(
      screen.queryByRole("radio", { name: /From my allocation/i }),
    ).not.toBeInTheDocument();
    // Arrow-key navigation must not conjure or enter the (engineless) book mode.
    const group = screen.getByRole("radiogroup", {
      name: /Composition entry mode/i,
    });
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.queryByRole("radio", { name: /From my allocation/i }),
    ).not.toBeInTheDocument();
  });

  it("ENGINE-03 gate=TRUE book holder → initial mode is BOOK and the note does NOT render (gate=true byte-identical)", () => {
    const payload = makePayload({
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: ["key-binance"],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByRole("radio", { name: /From my allocation/i }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.queryByTestId("scenario-constituent-fallback"),
    ).not.toBeInTheDocument();
  });

  it("ENGINE-03 no live book → blank init, DSRC-02 note absent (no book, existing behavior preserved)", () => {
    const payload = makePayload({
      holdingsSummary: [],
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: [],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // No live book → the note (which needs hasLiveBook + eligible keys) is absent.
    expect(
      screen.queryByTestId("scenario-constituent-fallback"),
    ).not.toBeInTheDocument();
  });

  it("CR-01 case (a): forced-blank gate=false reopen of a BOOK draft matching the live book APPLIES the draft — no false drift banner, Commit reflects the applied draft, MEMBER-04 disclosure intact", () => {
    const payload = makePayload({
      perKeyDailiesGateSatisfied: false,
      // key-binance eligible; a persisted member "key-gone" is no longer eligible.
      eligibleApiKeyIds: ["key-binance"],
    });
    let registeredOpen:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open as typeof registeredOpen;
        }}
      />,
    );
    expect(registeredOpen).not.toBeNull();
    // A saved BOOK draft whose fingerprint matches the live book
    // ([BTC,ETH,SOL] = the makePayload holdingsSummary). Under gate=false the
    // composer initializes to forced-blank (holdingsSummary gated to []).
    const savedBook = {
      ...defaultDraftFromHoldings([
        HOLDING_BTC,
        HOLDING_ETH,
        HOLDING_SOL,
      ] as Parameters<typeof defaultDraftFromHoldings>[0]),
      memberKeyIds: ["key-binance", "key-gone"],
    };
    // The forced-blank composer must hydrate the saved book draft without throwing.
    expect(() =>
      act(() => {
        registeredOpen!({ id: "book-row", name: "Saved book", draft: savedBook });
      }),
    ).not.toThrow();
    // Still forced blank (init gate=false) …
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");
    // … and the MEMBER-04 ineligible disclosure surfaces the dropped "key-gone".
    expect(
      screen.getByTestId("scenario-membership-note"),
    ).toBeInTheDocument();

    // CR-01 root cause: openSavedScenario's drift base and the hook's
    // storedMismatch base must AGREE. The saved book draft matches the LIVE
    // book, so it is NOT drifted — the draft must be APPLIED, not fall back to
    // the blank default.
    //
    // (1) No false "your live holdings have changed" banner — holdings did not
    //     change; pre-fix the hook fingerprinted the gated [] against fp(book)
    //     and raised this banner spuriously.
    expect(
      screen.queryByText(/Your live holdings have changed/i),
    ).not.toBeInTheDocument();
    // (2) The working draft carries the saved book (3 holdings toggled on) — the
    //     dirty-count footer reflects the APPLIED draft ("3 changes"), NOT the
    //     empty blank default ("No changes yet") the pre-fix hook fell back to.
    //     This is the "Update persists what is shown" oracle: the working draft
    //     is the saved book, so a save round-trips the book — no blank-default
    //     overwrite / silent data loss.
    //
    //     111-05: the DIRTY-COUNT chip ("3 changes") is the distinguishing
    //     oracle here, NOT the Commit button. A book-only draft (holdings toggled
    //     on, no strategy added) is dirty-but-uncommittable under the
    //     read-only-tokens model (`handleCommit` emits only voluntary_add diffs),
    //     so Commit is correctly DISABLED — as it is for the blank default too.
    //     Asserting the dirty chip is what separates applied-book from blank.
    expect(screen.getByText(/3 changes/i)).toBeInTheDocument();
    expect(screen.getByTestId("scenario-footer-commit")).toBeDisabled();
  });

  // -------------------------------------------------------------------------
  // T_C15 — Fingerprint mismatch banner
  // -------------------------------------------------------------------------
  it("T_C15 fingerprintMismatch=true → banner visible with copy + 2 buttons; default-focus on Keep my draft", () => {
    // Pre-seed localStorage with a draft whose fingerprint does NOT match
    // the current holdings. Hook detects this on mount and surfaces the banner.
    lsStore.set(
      `allocations.scenario_v0_15.${ALLOCATOR_A}`,
      JSON.stringify({
        schema_version: 2,
        init_holdings_fingerprint: "STALE_FINGERPRINT_NOT_MATCHING",
        toggleByScopeRef: { [REF_BTC]: true },
        addedStrategies: [],
        weightOverrides: { [REF_BTC]: 1 },
        lastEditedAt: "2026-01-01T00:00:00Z",
      }),
    );
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByText(
        /Your live holdings have changed since you last edited the scenario/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Reset and start over/i }),
    ).toBeInTheDocument();
    const keepBtn = screen.getByRole("button", { name: /Keep my draft/i });
    expect(keepBtn).toBeInTheDocument();
    // The "Keep my draft" button carries the autoFocus attribute (or document
    // activeElement matches it) so the alert defaults to the non-destructive
    // option per UI-SPEC.
    expect(
      keepBtn.hasAttribute("autoFocus") || document.activeElement === keepBtn,
    ).toBe(true);
  });

  // -------------------------------------------------------------------------
  // M-0097 — T_C15's focus assertion is OR'd with hasAttribute("autoFocus"),
  // which React compiles AWAY (the JSX `autoFocus` prop never lands as a DOM
  // attribute — React calls .focus() on mount instead). So the OR weakens the
  // check: the hasAttribute side is always false, and a regression dropping
  // the prop could still pass if focus happened to land on the button. This
  // case pins the strict invariant: on mount, focus IS on "Keep my draft" —
  // the non-destructive default per UI-SPEC — and NOT on "Reset and start
  // over". Dropping `autoFocus` makes this fail.
  // -------------------------------------------------------------------------
  it("M-0097 fingerprint banner — mount focus lands strictly on 'Keep my draft' (autoFocus), not Reset", () => {
    lsStore.set(
      `allocations.scenario_v0_15.${ALLOCATOR_A}`,
      JSON.stringify({
        schema_version: 2,
        init_holdings_fingerprint: "STALE_FINGERPRINT_NOT_MATCHING",
        toggleByScopeRef: { [REF_BTC]: true },
        addedStrategies: [],
        weightOverrides: { [REF_BTC]: 1 },
        lastEditedAt: "2026-01-01T00:00:00Z",
      }),
    );
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const keepBtn = screen.getByRole("button", { name: /Keep my draft/i });
    const resetBtn = screen.getByRole("button", {
      name: /Reset and start over/i,
    });
    // Strict: focus is on the non-destructive default, not the destructive one.
    expect(document.activeElement).toBe(keepBtn);
    expect(document.activeElement).not.toBe(resetBtn);
  });

  // -------------------------------------------------------------------------
  // (Removed T_C16) — CONSTIT-03 deletes the per-coin holding rows from the
  // composer's constituent list, so the per-row inline "Compare →" deep-link is
  // gone with them. The Compare flow survives via the flagged-holdings card +
  // replacement drawer ("Review replacements"), covered by T_C8.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // T_C17 — Remove × on added strategies
  // -------------------------------------------------------------------------
  it("T_C17 Composition row for an added strategy renders Remove × with aria-label='Remove from scenario'", () => {
    const payload = makePayload();
    let capturedOnAdd: ((s: unknown) => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      capturedOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Browse strategies$/i }),
    );
    act(() => {
      capturedOnAdd!({
        id: "strat-uuid-removable",
        name: "Removable Strategy",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
    });
    expect(
      screen.getByRole("button", { name: /Remove from scenario/i }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_C18 — Click Commit fires onCommitRequested callback
  // -------------------------------------------------------------------------
  it("T_C18 Click Commit (with diff_count>0, useInternalCommitDrawer=false) → onCommitRequested callback fires", () => {
    // Review-pass P2 fix: when useInternalCommitDrawer is left at its
    // default (true), the composer opens its own ScenarioCommitDrawer and
    // SUPPRESSES the legacy onCommitRequested callback so two
    // confirmation surfaces cannot stack. T_C18 exercises the legacy
    // host-owned-UI path — opt out of the internal drawer to verify the
    // callback still fires for callers that prefer to own the commit UI.
    const payload = makePayload();
    const onCommitRequested = vi.fn();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onCommitRequested={onCommitRequested}
        useInternalCommitDrawer={false}
      />,
    );
    // Read-only-tokens model: the only committable decision is adding a strategy.
    addStrategy({
      id: "strat-c18",
      name: "C18 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    expect(onCommitRequested).toHaveBeenCalled();
    const diffs = onCommitRequested.mock.calls[0][0];
    expect(Array.isArray(diffs)).toBe(true);
    // Adding a strategy should produce a voluntary_add diff for it.
    expect(
      diffs.some(
        (d: { kind: string; strategy_id?: string }) =>
          d.kind === "voluntary_add" && d.strategy_id === "strat-c18",
      ),
    ).toBe(true);
  });

  // -------------------------------------------------------------------------
  // T_C_P1933 — P1933 CRITICAL: empty-state add flow + commit must refuse
  //   when scenarioAum=0 (every voluntary_add row would land with
  //   size_at_decision_usd:0, a decision recorded with no magnitude).
  //
  // Phase 151 / AUM-03 (Tests 10 + 12) — REWRITTEN, not replaced: the refusal
  // SEMANTICS below (no drawer, no callback) are the original guard and are
  // kept verbatim. What changed is the COPY. The old string told the allocator
  // to "Connect an exchange API key or toggle on a live holding" — the founder
  // hit it with four venues already connected, and the live-holding toggle was
  // deliberately never built (CONSTIT-03). The copy is pinned by EQUALITY
  // against a literal typed into this test, not a regex: a regex match cannot
  // catch a sentence that grows a second, false clause.
  // -------------------------------------------------------------------------
  it("T_C_P1933 / AUM-03 Tests 10+12 — refuses commit when AUM is unset; copy names ONLY the AUM input (no book to offer) and no never-string", () => {
    // Empty holdings + added-strategy via the empty-state Browse drawer
    // transitions the composer out of the empty-state branch and into the
    // main body with scenarioAum === 0 (no live holdings contribute).
    const payload = makePayload({
      holdingsSummary: [],
    });
    let capturedOnAdd: ((s: unknown) => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      capturedOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);

    const onCommitRequested = vi.fn();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onCommitRequested={onCommitRequested}
        useInternalCommitDrawer={false}
      />,
    );
    // Empty-state branch → click Browse → simulate Add. The browse drawer
    // in the empty-state branch is rendered (and mocked) so onAdd is wired.
    fireEvent.click(
      screen.getByRole("button", { name: /^Browse strategies$/i }),
    );
    act(() => {
      capturedOnAdd!({
        id: "strat-uuid-zero-aum",
        name: "Zero AUM Strategy",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
    });

    // Composer now in main-body render. Click Commit — the handler should
    // refuse and surface an inline role="alert" naming the AUM input.
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));

    // Test 10 — EXACT copy. No live book here, so "From my allocation" does not
    // render and the refusal must not offer it.
    const banner = screen.getByTestId("scenario-commit-error");
    expect(banner).toHaveAttribute("role", "alert");
    // It sits in the bar that stays in view: in the page flow it was screens below the click.
    expect(
      screen.getByRole("region", { name: "Scenario draft summary and actions" }),
    ).toContainElement(banner);
    expect(banner.textContent).toBe(
      "Can't record a scenario commit: scenario AUM is not set. Set scenario AUM before submitting.",
    );

    // Test 12 — the never-strings. Both name affordances that do not exist on
    // this surface: the live-holding toggle was never built (CONSTIT-03), and
    // telling a connected allocator to connect a key is simply false.
    const allAlerts = screen
      .queryAllByRole("alert")
      .map((a) => a.textContent ?? "")
      .join(" ");
    expect(allAlerts).not.toContain("toggle on a live holding");
    expect(allAlerts).not.toContain("Connect an exchange API key");

    // Retained refusal semantics: the drawer must NOT have opened (no internal
    // drawer per the useInternalCommitDrawer={false} prop) and the legacy
    // callback must NOT have fired either — the commit is refused outright.
    expect(onCommitRequested).not.toHaveBeenCalled();
    expect(screen.queryByTestId("commit-drawer-mock")).toBeNull();

    // The bar must not keep a refusal whose cause is gone. Dollars typed in the row set the AUM.
    const usd = screen.getByLabelText("Zero AUM Strategy allocation (USD)");
    fireEvent.change(usd, { target: { value: "1000" } });
    fireEvent.blur(usd);
    expect(screen.queryByTestId("scenario-commit-error")).toBeNull();

    // Nor one from the draft that Reset throws away.
    const leverage = screen.getByLabelText("Zero AUM Strategy leverage multiplier");
    fireEvent.change(leverage, { target: { value: "9999" } });
    fireEvent.blur(leverage);
    expect(screen.getByTestId("scenario-commit-error")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("scenario-footer-reset"));
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    act(() => {
      capturedOnAdd!({
        id: "strat-uuid-after-reset",
        name: "After Reset",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
    });
    expect(screen.getByTestId("scenario-footer-commit")).toBeInTheDocument();
    expect(screen.queryByTestId("scenario-commit-error")).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_C19 — Equity_curve +1 wealth conversion (Pitfall 1)
  // -------------------------------------------------------------------------
  it("T_C19 ScenarioFactsheetChart scenarioSeries values are wealth-form (>=0.95 — i.e. +1 conversion applied)", () => {
    // The mocked adapter returns empty strategies so computeScenario yields
    // n=0 + equity_curve=[]. To exercise the +1 conversion path we feed a
    // synthetic equity_curve via override of the adapter return AND mock
    // computeScenario through the scenario-state path is not reachable here;
    // instead, override the adapter to return a STATE that drives the
    // scenarioMetrics.equity_curve we want. Simplest: spy on the props the
    // composer passes and assert: every passed scenarioSeries point has
    // value >= 0.95 (no negative cumulative-RETURN form leaked through —
    // wealth form starts at ~1.0).
    const payload = makePayload(oneKeyBook());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(ScenarioFactsheetChart).toHaveBeenCalled();
    const props = vi.mocked(ScenarioFactsheetChart).mock.calls[0][0];
    const series = (props.scenarioSeries ?? []) as Array<{
      date: string;
      value: number;
    }>;
    for (const p of series) {
      // Wealth-form values for a fresh scenario start at ~1.0, can dip to
      // ~0.95 in a brutal drawdown. The +1 conversion is what keeps them
      // from being centered around 0.
      expect(p.value).toBeGreaterThanOrEqual(0.95);
    }
  });

  // -------------------------------------------------------------------------
  // M-0096 — T_C19's for-loop runs over an EMPTY series (the global adapter
  // mock returns no strategies → computeScenario yields equity_curve=[]), so
  // every `expect(p.value >= 0.95)` is skipped and the +1 wealth conversion is
  // never actually exercised. This case overrides the adapter to return a real
  // selected strategy with >= 10 daily returns so computeScenario produces a
  // NON-EMPTY equity_curve, then fails loud if the precondition is unmet AND
  // pins that every scenarioSeries point is wealth-form (>= 0.95).
  // -------------------------------------------------------------------------
  it("M-0096 ScenarioFactsheetChart scenarioSeries is NON-EMPTY and wealth-form (+1 conversion genuinely exercised)", () => {
    // 12 business days of small positive returns → cumulative wealth ~1.0, so
    // each equity_curve value (cumulative-1) is tiny and +1 → ~1.0 >= 0.95.
    const dates = [
      "2026-01-01",
      "2026-01-02",
      "2026-01-03",
      "2026-01-04",
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
      "2026-01-11",
      "2026-01-12",
    ];
    const strat = {
      id: "strat-real-1",
      name: "Real Strategy",
      codename: null,
      disclosure_tier: "verified",
      strategy_types: ["momentum"],
      markets: ["binance"],
      start_date: "2026-01-01",
      daily_returns: dates.map((date) => ({ date, value: 0.001 })),
      cagr: 0.1,
      sharpe: 1.0,
      volatility: 0.1,
      max_drawdown: -0.02,
    };
    // ENGINE-01 repoint: the single leg arrives as a REAL per-key source.
    const payload = makePayload(
      perKeyBook([{ id: strat.id, returns: strat.daily_returns }]),
    );
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(ScenarioFactsheetChart).toHaveBeenCalled();
    const props = vi.mocked(ScenarioFactsheetChart).mock.calls[0][0];
    const series = (props.scenarioSeries ?? []) as Array<{
      date: string;
      value: number;
    }>;
    // Fail loud: the +1 conversion check is meaningless without points.
    expect(series.length).toBeGreaterThan(0);
    for (const p of series) {
      expect(p.value).toBeGreaterThanOrEqual(0.95);
      // Wealth-form (not raw cumulative-return form, which would be ~0.0).
      expect(p.value).toBeGreaterThan(0.5);
    }
  });

  // -------------------------------------------------------------------------
  // Phase 39 (PAYLOAD-01) — ScenarioFactsheetChart receives portfolioDaily in
  // daily-RETURN form (the engine's portfolio_daily_returns), the input the
  // adapter feeds to compute(). This is DISTINCT from scenarioSeries (wealth,
  // ~1.0). A rewire that accidentally passed the wealth series instead would
  // make the metrics garbage (~+100%/day) — pin it: portfolioDaily values are
  // returns-form (near 0, both signs), NOT wealth-form (>= 0.5).
  // -------------------------------------------------------------------------
  it("ScenarioFactsheetChart receives portfolioDaily = the engine's portfolio_daily_returns (daily-RETURN form, not wealth)", () => {
    // A sign-varying return series → the engine emits portfolio_daily_returns
    // with both positive and negative decimals (≈0), unambiguously distinct
    // from the cumulative-wealth scenarioSeries (≈1.0).
    const dates = Array.from({ length: 12 }, (_, i) =>
      new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
    );
    const strat = {
      id: "strat-real-rets",
      name: "Real Strategy",
      codename: null,
      disclosure_tier: "verified",
      strategy_types: ["momentum"],
      markets: ["binance"],
      start_date: "2026-01-01",
      daily_returns: dates.map((date, i) => ({
        date,
        value: i % 2 === 0 ? 0.01 : -0.006,
      })),
      cagr: 0.1,
      sharpe: 1.0,
      volatility: 0.1,
      max_drawdown: -0.02,
    };
    // ENGINE-01 repoint: the sign-varying leg arrives as a REAL per-key source.
    const payload = makePayload(
      perKeyBook([{ id: strat.id, returns: strat.daily_returns }]),
    );
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(ScenarioFactsheetChart).toHaveBeenCalled();
    const props = vi.mocked(ScenarioFactsheetChart).mock.calls[0][0] as {
      portfolioDaily?: Array<{ date: string; value: number }>;
      scenarioSeries?: Array<{ date: string; value: number }>;
    };
    const daily = props.portfolioDaily ?? [];
    // Fail loud: a vacuous pass (empty array) would hide a broken wiring.
    expect(daily.length).toBeGreaterThan(0);
    // Returns-form: values are decimals near 0 with BOTH signs (the engine
    // blended a sign-varying series). NOT wealth-form (every value >= 0.5).
    for (const p of daily) {
      expect(Math.abs(p.value)).toBeLessThan(0.5);
    }
    expect(daily.some((p) => p.value > 0)).toBe(true);
    expect(daily.some((p) => p.value < 0)).toBe(true);
    // Cross-check the sibling wealth series IS wealth-form (~1.0), proving the
    // two props carry genuinely different data models (no wealth/returns mixup).
    const wealth = props.scenarioSeries ?? [];
    expect(wealth.length).toBeGreaterThan(0);
    for (const p of wealth) expect(p.value).toBeGreaterThan(0.5);
  });

  // -------------------------------------------------------------------------
  // T_C20 — data-widget-id="scenario-composer" attribute
  // -------------------------------------------------------------------------
  it("T_C20 outer container has data-widget-id='scenario-composer' for PostHog widget_viewed hook", () => {
    const payload = makePayload();
    const { container } = render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      container.querySelector('[data-widget-id="scenario-composer"]'),
    ).not.toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_C_empty_to_composer (M3) — empty → browse-add → composer body renders
  // -------------------------------------------------------------------------
  it("T_C_empty_to_composer (M3) holdingsSummary=[] → empty state → Browse → Add → composer body renders (no crash)", () => {
    const payload = makePayload({
      holdingsSummary: [],
    });
    let capturedOnAdd: ((s: unknown) => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      capturedOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Initial: empty-state branch
    expect(
      screen.getByText("Start a scenario"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /Browse strategies/i }),
    );
    act(() => {
      capturedOnAdd!({
        id: "strat-uuid-from-empty",
        name: "Hypothetical Strategy",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
    });
    // Composer body now renders — KpiStrip + footer visible
    expect(screen.getByTestId("kpi-strip-mock")).toBeInTheDocument();
    expect(screen.getByTestId("scenario-footer-commit")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // (Removed T_C_M5_multi_venue_tooltip) — the per-coin "Returns merged with"
  // caveat lived on the read-only holding rows, which CONSTIT-03 removes from the
  // composer (per-coin detail is a Holdings-tab concern). The merged-returns
  // BEHAVIOR (same-symbol holdings fold into one per-key series) is engine-level
  // and unaffected; only the row-level tooltip moved off this surface.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // The live side of the comparisons is the current allocation over the scenario's own period,
  // never the payload's whole-record figures.
  // -------------------------------------------------------------------------
  it("KpiStrip's liveMetrics is the current allocation over the scenario's period, not payload.liveBaselineMetrics", () => {
    const payload = makePayload({ ...oneKeyBook(), liveBaselineMetrics: longLiveBaseline() });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expectCurrentAllocationOnStrip(payload);
  });

  // -------------------------------------------------------------------------
  // Phase 198 plan 01 (D-06, research C6): the live strip's Sharpe is judged on
  // the live baseline's own record through the shared book-figures module, as
  // the Overview's at-a-glance panel judges it. Before, `metrics` carried the
  // raw baseline Sharpe, so a short record printed an annualised figure the
  // 194 D-15 gate withholds everywhere else.
  // -------------------------------------------------------------------------
  describe("198 plan 01: the live strip reads the shared, gated live Sharpe (C6)", () => {
    function liveEquity(days: number) {
      const start = Date.parse("2026-01-01T00:00:00Z");
      return Array.from({ length: days }, (_, i) => ({
        date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
        value: 1 + i * 0.001,
      }));
    }
    function liveStripMetrics(days: number) {
      const base = makePayload();
      const payload = makePayload({
        liveBaselineMetrics: {
          ...base.liveBaselineMetrics,
          sharpe: 1.2,
          equity: liveEquity(days),
        },
      });
      render(
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      const props = vi.mocked(KpiStrip).mock.calls[0][0];
      return {
        metrics: props.metrics as unknown as { sharpe: number | null; twr: number | null },
        liveMetrics: props.liveMetrics as unknown as { sharpe: number | null },
      };
    }

    it("a 60-day live record: the strip's Sharpe is withheld (null), not the raw 1.2", () => {
      const { metrics, liveMetrics } = liveStripMetrics(60);
      expect(metrics.sharpe).toBeNull();
      // The "Current book" tooltip never shows a Sharpe the primary cell withholds.
      expect(liveMetrics.sharpe).toBeNull();
    });

    // 311 D-03: `liveBaselineMetrics.ytdTwr` is a whole-period return, so the live side of
    // the two calendar cells comes from the allocator's own daily returns, or is absent.
    it("311: the live year-to-date comes from the own-book returns, never from the baseline's ytdTwr", () => {
      const start = Date.parse("2025-07-01T00:00:00Z");
      const equityDailyReturns = Array.from({ length: 400 }, (_, i) => {
        const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
        return { date, value: date === "2025-08-01" ? 0.5 : date === "2026-02-01" ? 0.1 : 0 };
      });
      const props = (overrides: Partial<MyAllocationDashboardPayload>) => {
        cleanup();
        vi.mocked(KpiStrip).mockClear();
        render(
          <ScenarioComposer
            payload={makePayload(overrides)}
            allocatorId={`${ALLOCATOR_A}-311-live`}
            allocatorMandate={null}
          />,
        );
        return vi.mocked(KpiStrip).mock.calls[0][0];
      };
      const withBook = props({ equityDailyReturns, equityHistoryState: "ready" });
      expect(withBook.metrics.ytd_twr).toBeCloseTo(0.1, 10);
      // The comparison side reads the keys over the scenario's window, whatever the composed
      // record holds: without a composed record it is still there.
      const without = props({ ...winUnits([{ id: REF_WIN_A, dates: WIN_DATES }]), equityDailyReturns: [] });
      expect(without.scenarioMetrics?.ytd_twr).not.toBeNull();
      expect(without.liveMetrics?.ytd_twr).toBe(without.scenarioMetrics?.ytd_twr);
      expect(without.liveMetrics?.max_drawdown_12m).toBe(without.scenarioMetrics?.max_drawdown_12m);
    });

    it("a 400-day live record: the strip's Sharpe is the stored 1.2, and the other fields are untouched", () => {
      const { metrics } = liveStripMetrics(400);
      expect(metrics.sharpe).toBe(1.2);
      expect(metrics.twr).toBe(0.05);
    });
  });

  // -------------------------------------------------------------------------
  // B4 — adapter signature pin tests (T_C_ADAPT1/2/3) RETIRED (Phase 63
  // ENGINE-01): these pinned the positional call contract of the deleted
  // deleted holdings-snapshot builder — that the composer
  // passed it a lightweight AddedStrategy[] plus the returns/metadata lookups
  // constructed from payload.strategies. The composer no longer calls that
  // builder at all (the engine set is series-space only), so the call contract
  // they pinned has no subject. The surviving added-strategy invariants (returns
  // lookup from payload.strategies, weight-0/warm-up defaults) are pinned on the
  // real path by scenario-adapter.test.ts (buildAddedOnlySet) and the T_C_LAZY /
  // WR-05 returns-lookup tests below.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Weight input fail-loud — typing Infinity in the weight input must surface
  // a visible inline error instead of silently dropping the change (the
  // controlled input would otherwise display a value that doesn't match
  // underlying state).
  // -------------------------------------------------------------------------
  it("non-finite weight input surfaces an inline role='alert' (fail-loud, no silent drop)", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Read-only-tokens model: weight inputs live on added-strategy rows.
    addStrategy({
      id: "strat-nf",
      name: "NF Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const btcInput = screen.getByLabelText(/NF Strat weight/i) as HTMLInputElement;
    // Force a non-finite synthetic event through React's controlled-input
    // bridge. We can't just write `target: { value: "Infinity" }` because
    // jsdom's `<input type="number">` sanitizes the value to "" before
    // React reads it — Number("") is 0, which would take the happy path.
    // Patching the input's `valueAsNumber` getter to return NaN delivers a
    // non-finite Number(e.target.value) to the composer's wrapper without
    // depending on string-parsing semantics.
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    );
    Object.defineProperty(btcInput, "value", {
      configurable: true,
      get: () => "Infinity",
    });
    fireEvent.change(btcInput);
    const errEl = screen.getByTestId("scenario-commit-error");
    expect(errEl.textContent).toMatch(/Invalid weight/i);

    // Restore so the next assertion exercises the cleared-error path.
    if (originalDescriptor) {
      Object.defineProperty(btcInput, "value", originalDescriptor);
    }
    fireEvent.change(btcInput, { target: { value: "0.5" } });
    expect(screen.queryByTestId("scenario-commit-error")).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_C21 — Plan 07 wire-in: Click Commit footer button → ScenarioCommitDrawer
  //         opens with the diffs prop.
  // -------------------------------------------------------------------------
  it("T_C21 (Plan 07) Click Commit → ScenarioCommitDrawer opens with diffs prop", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Add a strategy → at least one diff exists
    addStrategy({
      id: "strat-c21",
      name: "C21 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    // Drawer not yet open
    expect(screen.queryByTestId("commit-drawer-mock")).toBeNull();
    // Click commit
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    // Drawer opens with isOpen=true
    expect(screen.getByTestId("commit-drawer-mock")).toBeInTheDocument();
    // The diffs prop carries the voluntary_add for the strategy
    const drawerProps = vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0];
    expect(drawerProps).toBeDefined();
    expect(drawerProps?.isOpen).toBe(true);
    expect(Array.isArray(drawerProps?.diffs)).toBe(true);
    expect(
      drawerProps?.diffs.some(
        (d) =>
          d.kind === "voluntary_add" &&
          d.strategy_id === "strat-c21",
      ),
    ).toBe(true);
  });

  // -------------------------------------------------------------------------
  // B11 / NEW-C18-10 — Click Commit freezes the draft's holdings fingerprint
  //   and passes it to the drawer (so the RPC can reject a stale-draft commit).
  // -------------------------------------------------------------------------
  it("B11/NEW-C18-10: Click Commit → drawer receives the frozen holdings fingerprint (current holdings set)", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Produce at least one diff so the commit pipeline opens.
    addStrategy({
      id: "strat-b11a",
      name: "B11a Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));

    const drawerProps = vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0];
    const fp = drawerProps?.initHoldingsFingerprint;
    // A fresh draft's fingerprint is computeHoldingsFingerprint over the live
    // holdings; asserting the SET (order-robust) proves the composer froze the
    // correct shape rather than null / a stale value.
    expect(typeof fp).toBe("string");
    expect(new Set((fp as string).split("|"))).toEqual(
      new Set([
        "BTC:binance:spot",
        "ETH:binance:spot",
        "SOL:binance:spot",
      ]),
    );
  });

  // B11 / NEW-C18-10 — the fingerprint must be FROZEN at handleCommit, not read
  // live. If holdings change while the drawer is open (position cron / another
  // tab), the drawer must keep sending the at-build-time fingerprint so the
  // server rejects the now-stale commit. A live read would send the CURRENT
  // (rebased) fingerprint, the server would accept, and the stale diffs would
  // commit as a lost-update — the exact hole this closes. This test fails if the
  // drawer prop is sourced from scenario.draft.init_holdings_fingerprint live.
  it("B11/NEW-C18-10: a holdings change after Commit does NOT update the frozen fingerprint sent to the drawer", () => {
    const { rerender } = render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: "strat-b11b",
      name: "B11b Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    const frozen = vi
      .mocked(ScenarioCommitDrawer)
      .mock.calls.at(-1)?.[0]?.initHoldingsFingerprint;
    expect(new Set((frozen as string).split("|"))).toEqual(
      new Set(["BTC:binance:spot", "ETH:binance:spot", "SOL:binance:spot"]),
    );

    // Holdings change mid-dwell: SOL is divested. The LIVE current fingerprint
    // is now {BTC,ETH}; the FROZEN one must stay {BTC,ETH,SOL}.
    rerender(
      <ScenarioComposer
        payload={makePayload({ holdingsSummary: [HOLDING_BTC, HOLDING_ETH] })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const afterChange = vi
      .mocked(ScenarioCommitDrawer)
      .mock.calls.at(-1)?.[0]?.initHoldingsFingerprint;
    expect(new Set((afterChange as string).split("|"))).toEqual(
      new Set(["BTC:binance:spot", "ETH:binance:spot", "SOL:binance:spot"]),
    );
    // And explicitly NOT the new live set (which is what a live read would send).
    expect(new Set((afterChange as string).split("|"))).not.toEqual(
      new Set(["BTC:binance:spot", "ETH:binance:spot"]),
    );
  });

  // -------------------------------------------------------------------------
  // Phase 170.4 plan 07 (plan-checker N2) — the composer wires
  // `payload.holdingsFingerprintRows ?? rawHoldingsSummary` into the hook as the
  // fingerprint source. `holdingsSummary` carries only the WINNING key per
  // exchange account, so a same-account same-day key pair whose losing key holds
  // a SOL-PERP derivative would drop that token from the client fingerprint,
  // while `commit_scenario_batch` computes its recompute over the full
  // contributing set and would refuse the commit as `portfolio_fingerprint_stale`.
  // The expected string is hand-typed from the fingerprint rows (the RPC's token
  // shape), never derived from `holdingsSummary`. Falling back to
  // `rawHoldingsSummary` here drops the SOL-PERP token and turns this RED.
  // -------------------------------------------------------------------------
  it("plan 07 N2: the commit fingerprint is the fingerprint rows' tokens, not the winner-only holdingsSummary's", () => {
    render(
      <ScenarioComposer
        payload={makePayload({
          // The winner-only dollar rows: BTC + ETH.
          holdingsSummary: [HOLDING_BTC, HOLDING_ETH],
          // The RPC's contributing set: the same two plus the losing same-account
          // key's SOL-PERP derivative (and a duplicate BTC from that losing key).
          holdingsFingerprintRows: [
            { symbol: "BTC", venue: "binance", holding_type: "spot" },
            { symbol: "BTC", venue: "binance", holding_type: "spot" },
            { symbol: "ETH", venue: "binance", holding_type: "spot" },
            { symbol: "SOL-PERP", venue: "binance", holding_type: "derivative" },
          ],
        })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: "strat-n2",
      name: "N2 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    const sent = vi
      .mocked(ScenarioCommitDrawer)
      .mock.calls.at(-1)?.[0]?.initHoldingsFingerprint;
    // Hand-typed token set (the RPC's DISTINCT tokens for those rows).
    expect(new Set((sent as string).split("|"))).toEqual(
      new Set([
        "BTC:binance:spot",
        "ETH:binance:spot",
        "SOL-PERP:binance:derivative",
      ]),
    );
    // Dedup: the duplicated BTC row contributes exactly one token.
    expect((sent as string).split("|")).toHaveLength(3);
  });

  // -------------------------------------------------------------------------
  // Read-only-tokens model — live holdings are FIXED context: they cannot be
  // toggled off or reweighted, so a commit emits ONLY voluntary_add (for added
  // strategies) and NEVER a voluntary_remove / voluntary_modify for a holding.
  // (Replaces the prior NEW-C18-01 voluntary_modify-on-holding-reweight test,
  // whose behavior was removed with the per-token controls.) Adding a strategy
  // renormalizes holding weights for the blend, but that dilution is a
  // mechanical consequence of the add, not a recorded holding decision.
  // -------------------------------------------------------------------------
  it("Read-only tokens: commit emits ONLY voluntary_add (no voluntary_modify/remove for fixed holdings)", () => {
    const payload = makePayload();
    const onCommitRequested = vi.fn();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        useInternalCommitDrawer={false}
        onCommitRequested={onCommitRequested}
      />,
    );

    addStrategy({
      id: "strat-only-add",
      name: "OnlyAdd Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    expect(onCommitRequested).toHaveBeenCalled();

    const diffs = onCommitRequested.mock.calls[0][0] as Array<{
      kind: string;
      strategy_id?: string;
    }>;
    // The added strategy is committed as voluntary_add…
    expect(
      diffs.some(
        (d) => d.kind === "voluntary_add" && d.strategy_id === "strat-only-add",
      ),
    ).toBe(true);
    // …and NOTHING is a holding modify/remove (those paths no longer exist).
    expect(
      diffs.some(
        (d) => d.kind === "voluntary_modify" || d.kind === "voluntary_remove",
      ),
    ).toBe(false);
  });

  // -------------------------------------------------------------------------
  // NEW-C18-10 — fingerprint mismatch blocks commit button
  // Before this fix, a user could commit against a stale snapshot even after
  // seeing the "holdings have changed" banner. The commit button must be
  // disabled while fingerprintMismatch is true, regardless of diffCount.
  // After the user resolves the mismatch (Reset or Keep), the block lifts.
  // -------------------------------------------------------------------------
  it("NEW-C18-10 fingerprint mismatch → Commit button disabled while banner visible; unblocked after Keep or Reset", () => {
    // Pre-seed a stale draft so the hook detects a mismatch on mount.
    // Note: when a fingerprint mismatch is detected, the hook re-initializes
    // from current holdings (defaultDraftFromHoldings), so diffCount starts
    // at 0. The commit button is disabled for BOTH reasons initially.
    // After "Keep my draft", fingerprintMismatch clears; then toggling a holding
    // produces a diff and the button enables. This pins the commitBlocked path.
    lsStore.set(
      `allocations.scenario_v0_15.${ALLOCATOR_A}`,
      JSON.stringify({
        schema_version: 2,
        init_holdings_fingerprint: "STALE_FINGERPRINT_NOT_MATCHING",
        toggleByScopeRef: { [REF_BTC]: true, [REF_ETH]: true, [REF_SOL]: true },
        addedStrategies: [],
        weightOverrides: { [REF_BTC]: 0.6, [REF_ETH]: 0.3, [REF_SOL]: 0.1 },
        lastEditedAt: "2026-01-01T00:00:00Z",
      }),
    );
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    const commit = screen.getByTestId(
      "scenario-footer-commit",
    ) as HTMLButtonElement;
    // Banner visible, commit blocked (fingerprintMismatch=true).
    expect(
      screen.getByText(/Your live holdings have changed since you last edited the scenario/i),
    ).toBeInTheDocument();
    expect(commit.disabled).toBe(true);

    // Dismiss: "Keep my draft" clears the mismatch flag.
    fireEvent.click(screen.getByRole("button", { name: /Keep my draft/i }));
    // Banner gone, fingerprintMismatch=false. Now add a strategy to produce a diff.
    expect(
      screen.queryByText(/Your live holdings have changed since you last edited the scenario/i),
    ).not.toBeInTheDocument();
    // Add a strategy to produce a diff → button enables.
    addStrategy({
      id: "strat-c18-10",
      name: "C18-10 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(commit.disabled).toBe(false);
  });

  // -------------------------------------------------------------------------
  // NEW-C18-13 — commitDiffs cleared on success
  // After a successful commit, reopening the drawer must not re-submit.
  // -------------------------------------------------------------------------
  it("NEW-C18-13 onSubmitSuccess clears commitDiffs so a second drawer-open starts empty", () => {
    const payload = makePayload();
    let capturedOnSubmitSuccess: (() => void) | null = null;
    vi.mocked(ScenarioCommitDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onSubmitSuccess: () => void;
    }) => {
      capturedOnSubmitSuccess = props.onSubmitSuccess;
      return props.isOpen ? <div data-testid="commit-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Add a strategy to produce a diff.
    addStrategy({
      id: "strat-c18-13",
      name: "C18-13 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    expect(screen.getByTestId("commit-drawer-mock")).toBeInTheDocument();
    // Simulate a successful commit.
    act(() => {
      capturedOnSubmitSuccess?.();
    });
    // After success, the draft is reset (added strategy cleared, diff=0).
    const commit = screen.getByTestId(
      "scenario-footer-commit",
    ) as HTMLButtonElement;
    expect(commit.disabled).toBe(true);
    // Now add another strategy — the ScenarioCommitDrawer should receive a
    // fresh (non-stale) diffs array when opened again.
    addStrategy({
      id: "strat-c18-13b",
      name: "C18-13b Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    const drawerCalls = vi.mocked(ScenarioCommitDrawer).mock.calls;
    const lastCall = drawerCalls.at(-1)?.[0];
    // Read-only-tokens model: the fresh diff array is a single voluntary_add for
    // the newly-added strategy (no stale rows from the prior commit).
    expect(lastCall?.diffs).toBeDefined();
    expect(
      lastCall?.diffs.some(
        (d: { kind: string; strategy_id?: string }) =>
          d.kind === "voluntary_add" && d.strategy_id === "strat-c18-13b",
      ),
    ).toBe(true);
    // No stale row from the first (already-committed) strategy.
    expect(
      lastCall?.diffs.some(
        (d: { kind: string; strategy_id?: string }) =>
          d.strategy_id === "strat-c18-13",
      ),
    ).toBe(false);
  });

  // -------------------------------------------------------------------------
  // NEW-C18-07 — weight >1 surfaces a commit error with the value forwarded
  // (state-layer clamping is still applied; the error is just made visible).
  // Before this fix, entering 1.5 in the weight input silently clamped to 1.0
  // with no user-visible feedback, making the discrepancy invisible.
  // -------------------------------------------------------------------------
  it("NEW-C18-07: entering a weight >1 surfaces an inline error alert", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        useInternalCommitDrawer={false}
        onCommitRequested={vi.fn()}
      />,
    );

    // Read-only-tokens model: weight inputs live on added-strategy rows.
    addStrategy({
      id: "strat-w1",
      name: "W1 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    // Enter a weight exceeding 1 for the strategy.
    const wInput = screen.getByLabelText(/W1 Strat weight/i) as HTMLInputElement;
    fireEvent.change(wInput, { target: { value: "1.5" } });

    // An inline error must appear explaining the clamping.
    const alert = screen.getByRole("alert");
    expect(alert).toBeDefined();
    expect(alert.textContent).toMatch(/clamped to 1/i);
  });

  // -------------------------------------------------------------------------
  // NEW-C18-05 regression — per-row size gate: a voluntary_add with weight=0
  // (positive AUM, non-zero scenarioAum) must be refused with a named error.
  // Before this fix, a weight-0 add passed the global AUM>0 guard and committed
  // size_at_decision_usd:0, a decision recorded with no magnitude. (167.1.1.2
  // P-01: the size is recorded only in `audit_log.metadata` and nothing reads
  // it after the commit, so no downstream divide was ever at stake.)
  // -------------------------------------------------------------------------
  it("NEW-C18-05: voluntary_add with weight=0 and positive AUM → named error, no commit", () => {
    // Payload with live holdings so scenarioAum > 0.
    const payload = makePayload();

    // Capture the StrategyBrowseDrawer onAdd callback to simulate adding a strategy.
    let capturedOnAdd: ((s: unknown) => void) | null = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      capturedOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);

    const onCommitRequested = vi.fn();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        useInternalCommitDrawer={false}
        onCommitRequested={onCommitRequested}
      />,
    );

    // Open Browse and add a strategy — default weight starts at 0.
    fireEvent.click(screen.getByRole("button", { name: /^Browse strategies$/i }));
    act(() => {
      capturedOnAdd!({
        id: "strat-zero-weight",
        name: "Zero Weight Strategy",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
    });

    // Explicitly set the added strategy weight to 0. The initial add via
    // the browse drawer distributes weights equally (non-zero), so we must
    // explicitly zero-out the strategy's weight to trigger the per-row gate.
    // The weight input's label is "{strategy.name} weight" (ScenarioComposer.tsx:1203-1204).
    const addedInput = screen.getByLabelText(/Zero Weight Strategy weight/i) as HTMLInputElement;
    fireEvent.change(addedInput, { target: { value: "0" } });

    // Now attempt commit — with weight=0 the per-row size gate should fire.
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));

    // The commit must be refused with a named error referencing the strategy.
    const alerts = screen.getAllByRole("alert");
    expect(
      alerts.some((a) =>
        /zero allocation size|zero weight/i.test(a.textContent ?? ""),
      ),
    ).toBe(true);
    expect(onCommitRequested).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // NEW-C18-14 regression — synthetic-baseline disclosure label
  // When scenarioAum <= 0 the drawdown chart is scaled against a synthetic
  // $1 baseline. Before this fix, there was no visible marker so the allocator
  // could mistake an illustrative curve for one backed by real capital.
  // -------------------------------------------------------------------------
  it("NEW-C18-14: scenarioAum=0 renders synthetic-baseline disclosure text", () => {
    // Read-only-tokens model: holdings can't be toggled off, so scenarioAum=0 is
    // reached the only way left — no live holdings at all, plus an added strategy
    // (which moves the composer out of the empty-state branch into the body).
    const payload = makePayload({
      holdingsSummary: [],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    addStrategy({
      id: "strat-zero-aum",
      name: "Zero AUM Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // Disclosure must now be visible (no live capital → synthetic $1 baseline).
    expect(
      screen.getByText(/Illustrative shape only — no live capital connected/i),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // F-01 regression — an uncommittable (exclusion/stale-toggle-only) draft must
  // keep Commit DISABLED, so the empty-diff dead-end is never reachable via the
  // button.
  //
  // Scenario: seed a draft whose fingerprint MATCHES the current holdings
  // (so the draft is loaded as-is, no fingerprint mismatch banner), but
  // includes an extra toggle-off entry for a holding NOT in holdingsSummary.
  // diffCount counts the stale toggle as 1 diff (the draft is dirty), but there
  // is NO added strategy → `handleCommit` would emit zero diffs and hit the F-01
  // guard.
  //
  // 111-05 (red-team HIGH fix): pre-fix the footer gated Commit on diffCount, so
  // the button was ENABLED and clicking it dead-ended at the misleading F-01
  // "Nothing to commit" error. The fix gates Commit on the COMMITTABLE count
  // (added strategies), so the button is DISABLED here and the dead-end is never
  // reached from the UI. The F-01 setCommitError guard REMAINS in `handleCommit`
  // as a defense-in-depth backstop (kept, not weakened), now unreachable by
  // design via the disabled button.
  // -------------------------------------------------------------------------
  it("F-01: an uncommittable stale-toggle-only draft keeps Commit DISABLED (dirty chip still shows) and cannot reach the 'Nothing to commit' dead-end", () => {
    const payload = makePayload();
    const STALE_REF = "holding:kraken:DOT:spot"; // NOT in holdingsSummary

    // Fingerprint for makePayload()'s holdingsSummary [BTC, ETH, SOL]:
    // sorted("BTC:binance:spot", "ETH:binance:spot", "SOL:binance:spot")
    const MATCHING_FP = "BTC:binance:spot|ETH:binance:spot|SOL:binance:spot";

    lsStore.set(
      `allocations.scenario_v0_15.${ALLOCATOR_A}`,
      JSON.stringify({
        schema_version: 2,
        // Correct fingerprint → draft is loaded, no mismatch banner.
        init_holdings_fingerprint: MATCHING_FP,
        toggleByScopeRef: {
          [REF_BTC]: true,
          [REF_ETH]: true,
          [REF_SOL]: true,
          // Extra stale entry toggled off — not in holdingsSummary.
          // diffCount will count this as 1 diff, enabling the button.
          [STALE_REF]: false,
        },
        addedStrategies: [],
        // Value-proportional defaults for makePayload() holdings (total=100k):
        //   BTC=60k→0.6, ETH=30k→0.3, SOL=10k→0.1
        // handleCommit's voluntary_modify loop computes the same defaults and
        // compares per-row; matching weights → no voluntary_modify diffs.
        weightOverrides: {
          [REF_BTC]: 0.6,
          [REF_ETH]: 0.3,
          [REF_SOL]: 0.1,
        },
        lastEditedAt: "2026-01-01T00:00:00Z",
      }),
    );
    const onCommitRequested = vi.fn();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        useInternalCommitDrawer={false}
        onCommitRequested={onCommitRequested}
      />,
    );

    // No fingerprint mismatch banner (fingerprint matches).
    expect(
      screen.queryByText(/Your live holdings have changed/i),
    ).toBeNull();

    // The stale toggle makes the draft DIRTY (diffCount=1 → "1 change" chip,
    // CF-05) — the dirty indicator still counts the exclusion.
    expect(screen.getByText(/1 change/i)).toBeInTheDocument();

    // 111-05: Commit is DISABLED — there is no committable (voluntary_add) diff,
    // so the button never advertises the change that would dead-end at F-01.
    const commitBtn = screen.getByTestId("scenario-footer-commit") as HTMLButtonElement;
    expect(commitBtn.disabled).toBe(true);

    // Clicking the disabled button is a no-op: no F-01 error surfaces and the
    // commit handler never runs (the dead-end is unreachable from the UI).
    act(() => {
      fireEvent.click(commitBtn);
    });
    expect(
      screen.queryAllByRole("alert").some((a) =>
        /Nothing to commit/i.test(a.textContent ?? ""),
      ),
    ).toBe(false);
    expect(onCommitRequested).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // (Removed) F-02 — voluntary_modify zero-size gate. The read-only-tokens
  // model dropped the holding voluntary_modify path entirely (live holdings are
  // fixed context and can't be reweighted), so the zero-value-holding modify
  // hazard it guarded against no longer exists. The remaining zero-size gate on
  // voluntary_add is still covered by NEW-C18-05.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // IMP-3 regression — commitError clears unconditionally on weight <= 1
  // Before this fix: after a >1 paste the state layer clamped to 1.0 and
  // fired handleWeightChange(ref, 1.0). With `else if (commitError)`, the
  // stale "clamped" error stuck until another input event.
  // -------------------------------------------------------------------------
  it("IMP-3: clamped-error is cleared when a valid (<=1) weight is subsequently entered", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Read-only-tokens model: weight inputs live on added-strategy rows.
    addStrategy({
      id: "strat-imp3",
      name: "IMP3 Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const wInput = screen.getByLabelText(/IMP3 Strat weight/i) as HTMLInputElement;

    // Trigger the >1 error.
    fireEvent.change(wInput, { target: { value: "1.5" } });
    expect(screen.getByRole("alert").textContent).toMatch(/clamped to 1/i);

    // Enter a valid weight — error must disappear.
    fireEvent.change(wInput, { target: { value: "0.5" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // -------------------------------------------------------------------------
  // H-0133 (P1 blocker) + R4 leverage — the projection must reflect the draft's
  // weight AND leverage edits, not just the commit diff. These drive the REAL
  // computeScenario via the genuine per-key / added engine set (ENGINE-01), so a
  // regression that re-severs the projection wiring fails here, not silently.
  // -------------------------------------------------------------------------
  // Read-only-tokens model: weight + leverage + toggle live ONLY on added
  // strategies. To drive the projection from the UI we mock the adapter to
  // return one fixed live holding (REF_BTC) plus one added strategy (STRAT_A);
  // the test adds STRAT_A so its weight/leverage/toggle inputs render and feed
  // projectionState. Two distinct series → a real pairwise correlation exists
  // (so the toggle-off-collapses-to-null isolator works).
  const STRAT_A = "strat-proj-a";
  // ENGINE-01 repoint: REF_BTC is a REAL per-key source; STRAT_A is a catalog
  // ADD (its weight/leverage/toggle inputs are added-strategy UI — per-key units
  // have none), so H-0133/R4 drive the projection via the added leg exactly as
  // before. The added series is supplied through payload.strategies (book wins,
  // no lazy fetch) so `addStratA()` yields a non-empty engine leg immediately.
  function mockHoldingPlusStrategy(): Partial<MyAllocationDashboardPayload> {
    const dates = Array.from({ length: 12 }, (_, i) =>
      `2026-01-${String(i + 1).padStart(2, "0")}`,
    );
    const btc = dates.map((date, i) => ({
      date,
      value: [0.02, -0.01, 0.03, -0.02, 0.01][i % 5],
    }));
    const strat = dates.map((date, i) => ({
      date,
      value: [-0.01, 0.005, -0.02][i % 3],
    }));
    return {
      ...perKeyBook([{ id: REF_BTC, returns: btc }]),
      strategies: [catalogStrategy(STRAT_A, "Strat A", strat)],
    };
  }
  /** Add STRAT_A so its row (weight + leverage + toggle inputs) renders. */
  function addStratA() {
    addStrategy({
      id: STRAT_A,
      name: "Strat A",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
  }
  const lastScenarioMetrics = () => {
    const calls = vi.mocked(KpiStrip).mock.calls;
    return calls[calls.length - 1][0].scenarioMetrics;
  };

  // Phase 21 CORR-01/02/03 + IMPACT helper — mock the scenario-adapter to return
  // TWO active de-aliased strategies sharing 12 overlapping days (above the
  // <10-day correlation gate, below the 60-day distributional floor). Re-added
  // after the #507 merge dropped it (the merge took #507's top-of-file region).
  function mockTwoStrategies(): Partial<MyAllocationDashboardPayload> {
    const dates = Array.from({ length: 12 }, (_, i) =>
      `2026-01-${String(i + 1).padStart(2, "0")}`,
    );
    const btc = dates.map((date, i) => ({
      date,
      value: [0.02, -0.01, 0.03, -0.02, 0.01][i % 5],
    }));
    const eth = dates.map((date, i) => ({
      date,
      value: [-0.01, 0.005, -0.02][i % 3],
    }));
    // ENGINE-01 repoint: the two correlated legs arrive as REAL per-key sources
    // (unit id === scopeRef, series verbatim) so the genuine engine matrix drives
    // the heatmap/DR/PCR oracles unchanged.
    return perKeyBook([
      { id: REF_BTC, returns: btc },
      { id: REF_ETH, returns: eth },
    ]);
  }

  it("H-0133 — moving a weight slider MOVES the projection (reweighting changes scenarioMetrics, not just the commit diff)", () => {
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStratA();
    const beforeTwr = lastScenarioMetrics()?.twr;
    // Re-weight the strategy to 90% — the blend must shift toward its profile.
    const input = document.getElementById(
      `weight-${STRAT_A}`,
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    act(() => {
      fireEvent.change(input, { target: { value: "0.9" } });
    });
    const afterTwr = lastScenarioMetrics()?.twr;
    expect(afterTwr).not.toBe(beforeTwr);
  });

  it("R4 — a per-strategy leverage edit reaches the projection (2× changes vol) and surfaces the caveat", () => {
    openFigureGate();
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStratA();
    const beforeVol = lastScenarioMetrics()?.volatility;
    // Caveat hidden until a non-default multiplier is applied.
    expect(screen.queryByTestId("scenario-leverage-caveat")).toBeNull();
    const lev = document.getElementById(
      `leverage-${STRAT_A}`,
    ) as HTMLInputElement;
    expect(lev).not.toBeNull();
    act(() => {
      fireEvent.change(lev, { target: { value: "2" } });
    });
    expect(lastScenarioMetrics()?.volatility).not.toBe(beforeVol);
    expect(
      screen.getByTestId("scenario-leverage-caveat"),
    ).toBeInTheDocument();
  });

  it("R4 — leverage clamps LOUDLY: a >MAX paste surfaces an error (never silently swallowed)", () => {
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStratA();
    const lev = document.getElementById(
      `leverage-${STRAT_A}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(lev, { target: { value: "999" } });
    });
    // 151 UAT — derived, not a literal: the cap moved 10 → 200 and a hardcoded
    // "clamped to 10" here would pin the OLD bound.
    expect(screen.getByRole("alert").textContent).toMatch(
      new RegExp(`clamped to ${MAX_LEVERAGE}`, "i"),
    );
  });

  it("R3 guard — the projection renders NO peer/allocator/comparator factsheet panels (no false precision on a hypothetical blend)", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Positive control: the projection DID render its KPI surface.
    expect(screen.getByTestId("kpi-strip-mock")).toBeInTheDocument();
    // Phase 30 — the guard must run WITH the new blend-graph panels mounted, so
    // a future regression that wires a peer/percentile panel ALONGSIDE them is
    // still caught (not a vacuous pass on an unmounted surface). Assert both new
    // Cards ARE present on the projection here.
    expect(
      document.querySelector('[data-panel="blend-returns-distribution"]'),
      "the Returns-distribution Card must be mounted so the R3 guard runs with the new surface present",
    ).not.toBeNull();
    expect(
      document.querySelector('[data-panel="blend-rolling"]'),
      "the Rolling-metrics Card must be mounted so the R3 guard runs with the new surface present",
    ).not.toBeNull();
    // The hazard: FactsheetBody's api-only panels (peer percentile, allocator
    // blends, returns signatures) peer-rank a blend that doesn't exist — a
    // no-invented-data violation. The composer builds from scenarioMetrics +
    // KpiStrip, NEVER FactsheetBody / buildAllocatorPortfolioFactsheetPayload
    // (which hardcodes ingestSource:"api"), so these are structurally absent.
    // A future Impact view that wires FactsheetBody into the projection trips
    // this guard. (The payload/type-level ingestSource gate — api shows / csv
    // suppresses — is pinned in src/lib/factsheet/audit-c20.test.ts.)
    expect(document.getElementById("factsheet-allocator")).toBeNull();
    expect(document.getElementById("factsheet-signatures")).toBeNull();
    // IMPACT-02 — after FLOW-02 (Phase 32) retired the ScenarioBuilder Sandbox
    // and its honesty test, THIS is the SOLE peer-rank-suppression coverage in
    // the codebase. It is a verified superset of the deleted
    // ScenarioBuilder.honesty.test.tsx guard (it runs with the Phase-30 blend
    // panels mounted). Do not weaken it.
    // The ABSENT assertion for the peer badge keys on a UNIQUE
    // render-only data-testid, NOT queryByText(/percentile/i) (which matched
    // NOTHING because "percentile" lives only in PercentileRankBadge's title=
    // attribute — a vacuous pass) and NOT a visible label like "Sharpe" (which
    // collides with the honest KPI strip / MetricCards on this surface). If a
    // PercentileRankBadge is ever wired into the projection, this FAILS.
    expect(screen.queryByTestId("percentile-rank-badge")).toBeNull();
    expect(screen.queryByText(/ranked against peers/i)).toBeNull();

    // Positive control — prove the testid query is NON-VACUOUS. Render a real
    // PercentileRankBadge in isolation and assert the SAME query FINDS it. If
    // the testid were ever renamed/removed (silently breaking the ABSENT guard
    // above into a vacuous pass), this control fails loudly.
    cleanup();
    render(<PercentileRankBadge metric="sharpe" percentile={95} />);
    expect(screen.getByTestId("percentile-rank-badge")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // Phase 30 (GRAPH-02/03/04) — blend-graph panel chrome on the composer.
  // Drives the REAL computeScenario via the adapter mock (like H-0133 above)
  // so the panels read genuine `portfolio_daily_returns`. The five leaf charts
  // are inert-mocked at module scope, so these assert the host's PANEL CHROME
  // (Card / heading / disclosure / honest empty branch / histogram prop), not
  // recharts internals.
  // -------------------------------------------------------------------------

  /**
   * Mock the adapter to return a single blended strategy with `nDays`
   * overlapping daily returns, so the engine emits a `portfolio_daily_returns`
   * of length `nDays`. Deterministic (no Math.random) — a sign-varying series
   * so the histogram + rolling-Sortino downside arms are non-degenerate.
   */
  function mockBlendSeries(nDays: number): Partial<MyAllocationDashboardPayload> {
    const start = new Date(2024, 0, 1).getTime();
    const series = Array.from({ length: nDays }, (_, i) => ({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      value: Math.sin(i / 7) * 0.01 + 0.0002,
    }));
    // ENGINE-01 repoint: the single blended leg arrives as a REAL per-key source.
    return perKeyBook([{ id: REF_BTC, returns: series }]);
  }

  it("blend panel empty branch — below the sample floor both panels render a role=status PartialDataBanner and NEVER role=alert", () => {
    // Default adapter mock returns zero strategies → portfolio_daily_returns is
    // empty (length 0 < 10), so BOTH panels hit their honest empty branch.
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The Card chrome + headings stay (heading-matches-body, #509): each panel
    // is present, and inside each the body is a role="status" banner.
    const distCard = document.querySelector(
      '[data-panel="blend-returns-distribution"]',
    );
    const rollCard = document.querySelector('[data-panel="blend-rolling"]');
    expect(distCard).not.toBeNull();
    expect(rollCard).not.toBeNull();
    expect(
      distCard!.querySelector('[role="status"]'),
      "below floor, the distribution panel body must be a role=status PartialDataBanner",
    ).not.toBeNull();
    expect(
      rollCard!.querySelector('[role="status"]'),
      "below floor, the rolling panel body must be a role=status PartialDataBanner",
    ).not.toBeNull();
    // Heading stays present even on the empty branch.
    expect(screen.getByText("Returns distribution")).toBeInTheDocument();
    expect(screen.getByText("Rolling metrics")).toBeInTheDocument();
    // The prescribed empty copy (UI-SPEC §Copywriting) is rendered.
    expect(
      screen.getByText(
        /This scenario needs at least 10 overlapping daily returns to chart its distribution/i,
      ),
    ).toBeInTheDocument();
    // CRITICAL honesty invariant: a derived-client panel has no fetch to fail,
    // so absence below the floor is NEVER an error. No role=alert anywhere in
    // either panel region. (Falsifiable: switching PartialDataBanner→a red
    // role=alert error state fails this assert.)
    expect(distCard!.querySelector('[role="alert"]')).toBeNull();
    expect(rollCard!.querySelector('[role="alert"]')).toBeNull();
  });

  it("blend panel disclosure — above floor each panel renders its own overlap-N + 'not a forecast' line, and the histogram is fed the CUMULATIVE-wealth series", () => {
    // 252 overlapping days clears every window floor (63/126/252) AND the
    // 10-point distribution floor, so both panels render their populated body.
    const payload = makePayload(mockBlendSeries(252));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // GRAPH-04 — each panel owns its disclosure. The page-level PROJECTED badge
    // is NOT sufficient. Both lines carry "overlapping" + "not a forecast".
    const overlapDisclosures = screen.getAllByText(/overlapping/i);
    expect(overlapDisclosures.length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/not a forecast/i).length).toBeGreaterThanOrEqual(
      2,
    );
    expect(
      screen.getByText(/historical realized · not a forecast/i),
    ).toBeInTheDocument();
    // 194 review WR-03: the caption names the blend's own basis. This fixture is one
    // crypto per-key leg, so the basis is 365, not the old hardcoded 252.
    expect(
      screen.getByText(/365-day annualized/i),
    ).toBeInTheDocument();
    // The leaf charts mounted (populated body, not the empty banner).
    expect(screen.getByTestId("return-histogram-mock")).toBeInTheDocument();
    expect(screen.getByTestId("return-quantiles-mock")).toBeInTheDocument();
    expect(screen.getByTestId("rolling-metrics-mock")).toBeInTheDocument();
    expect(screen.getByTestId("rolling-vol-mock")).toBeInTheDocument();
    expect(screen.getByTestId("rolling-sortino-mock")).toBeInTheDocument();
    // Pitfall 1 — ReturnHistogram derives daily returns internally from a
    // CUMULATIVE series. Assert it received the cumprod-wealth series (first
    // point ≈ 1 + r[0]), NOT the raw daily returns (which start near 0). If a
    // future edit feeds raw daily returns, value[0] would be ~0.0002 and this
    // fails loudly.
    const histProps = vi.mocked(ReturnHistogram).mock.calls[0][0];
    expect(histProps.returns.length).toBe(252);
    const firstWealth = histProps.returns[0].value;
    expect(firstWealth).toBeGreaterThan(0.9);
    expect(firstWealth).toBeLessThan(1.1);
    // bins contract held verbatim.
    expect(histProps.bins).toBe(20);
  });

  it("blend rolling panel — selecting 12M when history is below 252 swaps the body to the role=status per-window empty banner (never role=alert)", () => {
    // 126 days: the 6M (126) default renders, but 12M (252) is below floor.
    // The 12M toggle option is disabled; the panel body for the default window
    // renders. Assert the panel mounts with no role=alert regardless of window.
    const payload = makePayload(mockBlendSeries(126));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const rollCard = document.querySelector('[data-panel="blend-rolling"]');
    expect(rollCard).not.toBeNull();
    // 6M (126) clears the floor → populated body, real disclosure.
    expect(screen.getByTestId("rolling-metrics-mock")).toBeInTheDocument();
    expect(screen.getByText(/126-day rolling window/i)).toBeInTheDocument();
    // 12M is below the 252 floor → its toggle option is disabled (aria-disabled).
    const twelveM = screen.getByText("12M").closest("button");
    expect(twelveM).not.toBeNull();
    expect(twelveM!.getAttribute("aria-disabled")).toBe("true");
    // Honest-neutral: never role=alert in the rolling panel.
    expect(rollCard!.querySelector('[role="alert"]')).toBeNull();
  });

  it("WR-02 — distribution panel gates on the adapter's degenerate verdict, not a re-derived length<10: a ≥10-length series the adapter collapses shows the honest role=status banner, NOT a headed-but-empty body", () => {
    // The composer's distribution gate USED to read `portfolioDaily.length < 10`,
    // a heuristic that DIVERGES from the adapter's actual emptiness signal. The
    // adapter (deriveBlendPanels) collapses EVERY series — including
    // histogramSeries/quantiles — on the STRICTER `hasNonFinite || length <
    // MIN_USABLE || length < window`. So a series with length in [10, window)
    // makes the adapter return histogramSeries=[] / quantiles={} while the old
    // gate (10 ≤ length) took the POPULATED branch: two empty sub-headings + a
    // "{n} overlapping daily returns" disclosure with NO "Awaiting more data"
    // banner — the opposite of the honest-empty contract.
    //
    // 50 days clears the 10-point distribution floor but is BELOW the default
    // 126-day (6M) rolling window, so deriveBlendPanels collapses to []/{}. The
    // distribution panel must still show the role=status banner (it keys off the
    // adapter), not a broken populated body. Falsifiable: revert the gate back to
    // `portfolioDaily.length < 10` and the populated branch renders (the
    // sub-headings + leaf mocks appear, the banner does not) — this fails.
    const payload = makePayload(mockBlendSeries(50));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const distCard = document.querySelector(
      '[data-panel="blend-returns-distribution"]',
    );
    expect(distCard).not.toBeNull();
    // Heading stays (heading-matches-body), but the BODY must be the honest banner.
    expect(screen.getByText("Returns distribution")).toBeInTheDocument();
    expect(
      distCard!.querySelector('[role="status"]'),
      "a ≥10-length series the adapter collapsed must render the role=status banner, not a populated body",
    ).not.toBeNull();
    expect(
      screen.getByText(
        /This scenario needs at least 10 overlapping daily returns to chart its distribution/i,
      ),
    ).toBeInTheDocument();
    // The populated body MUST NOT render: no histogram/quantile leaf mounts and
    // no "Return histogram" / "Return quantiles" sub-headings inside the card.
    expect(distCard!.querySelector('[data-testid="return-histogram-mock"]')).toBeNull();
    expect(distCard!.querySelector('[data-testid="return-quantiles-mock"]')).toBeNull();
    expect(within(distCard as HTMLElement).queryByText("Return histogram")).toBeNull();
    expect(within(distCard as HTMLElement).queryByText("Return quantiles")).toBeNull();
    // Honest-neutral: a derived-client panel never errors on absence.
    expect(distCard!.querySelector('[role="alert"]')).toBeNull();
  });

  it("no factsheet import on the blend path — ScenarioComposer source imports no FactsheetBody/MetricsColumn/payload-builder and contains no api-ingest literal (static guard, T-30-05)", () => {
    // Non-vacuous: reads the REAL .tsx source off disk (not the bundled/mocked
    // module). The forbidden api-only peer path would land structurally here, so
    // the guard FAILS LOUD if any of these strings are reintroduced — even in a
    // comment. (This is why the source comments avoid the literal token spelling.)
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, "ScenarioComposer.tsx"), "utf8");
    // Positive control — prove the read is real (the file IS the composer).
    expect(source).toMatch(/deriveBlendPanels/);
    expect(source).not.toMatch(
      /FactsheetBody|MetricsColumn|buildAllocatorPortfolioFactsheetPayload/,
    );
    expect(source).not.toMatch(/ingestSource:\s*["']api["']/);
    // Belt-and-suspenders: no per-strategy *Panel.tsx wrapper or PercentileRankBadge.
    expect(source).not.toMatch(/PercentileRankBadge/);
    expect(source).not.toMatch(/from\s+["']@\/components\/strategy-v2\/\w+Panel["']/);
  });

  it("H-0133 regression — toggling a REAL strategy OFF removes it from the active set (the explicit-toggle arm, isolated from weight rescaling)", () => {
    // Pre-H-0133 the projection read adapterOutput.state directly, so a toggle
    // only ever moved the COMMIT diff — the live metrics ignored it. The fix
    // routes `selected` through the toggle map, so dropping a leg must actually
    // EXCLUDE it from computeScenario's activeStrategies. A plain "twr changed"
    // assertion is NOT a valid discriminator: toggleHolding PRESERVES the off-
    // row's weight and rescales the OTHER rows, so the curve moves even if the
    // toggled leg stays selected. The clean isolator is the correlation: with
    // both legs active there is one off-diagonal pair (avg_pairwise_correlation
    // is a number); once ETH is genuinely excluded only BTC is active, there are
    // no pairs, so avg_pairwise_correlation collapses to null. If the memo's
    // `toggle === undefined ? … : toggle` FALSE arm were re-severed, ETH would
    // stay in the active set and this would remain a number.
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStratA();
    // Positive control: two active legs (BTC holding + Strat A) → a real
    // pairwise correlation exists.
    expect(typeof lastScenarioMetrics()?.avg_pairwise_correlation).toBe("number");
    act(() => {
      fireEvent.click(
        screen.getByRole("switch", {
          name: /Toggle Strat A on\/off in scenario/i,
        }),
      );
    });
    // Strat A dropped from the active set → only BTC remains → no pairs → null.
    expect(lastScenarioMetrics()?.avg_pairwise_correlation).toBeNull();
  });

  it("R4 — a NEGATIVE leverage clamps LOUDLY to 0 (shorting isn't modeled — never silently swallowed)", () => {
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStratA();
    const lev = document.getElementById(
      `leverage-${STRAT_A}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(lev, { target: { value: "-3" } });
    });
    expect(screen.getByRole("alert").textContent).toMatch(/negative/i);
  });

  it("R4 — a non-finite leverage paste surfaces an inline error and KEEPS the prior value (fail-loud, no silent drop)", () => {
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStratA();
    const lev = document.getElementById(
      `leverage-${STRAT_A}`,
    ) as HTMLInputElement;
    // jsdom sanitizes a non-numeric `<input type=number>` value to "" before
    // React reads it (Number("") = 0 → happy path), so force a non-finite
    // value through the controlled-input bridge by patching the value getter —
    // mirrors the non-finite WEIGHT test above.
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    );
    Object.defineProperty(lev, "value", {
      configurable: true,
      get: () => "Infinity",
    });
    act(() => {
      fireEvent.change(lev);
    });
    expect(screen.getByTestId("scenario-commit-error").textContent).toMatch(
      /invalid leverage/i,
    );
    // Restore the native getter so the read-back reflects React's controlled
    // value (not the patched "Infinity"): the rejected paste left the displayed
    // multiplier untouched at the 1× default.
    if (originalDescriptor) {
      Object.defineProperty(lev, "value", originalDescriptor);
    }
    expect(lev.value).toBe("1");
  });

  // -------------------------------------------------------------------------
  // CORR-01 / CORR-03 — own-book composer mounts the CorrelationHeatmap with
  // de-aliased labels and a single-sourced Avg |ρ| value. The real
  // CorrelationHeatmap is NOT mocked here, so these assertions exercise the
  // genuine presentational component fed by the composer's scenarioMetrics.
  // -------------------------------------------------------------------------
  it("CORR-01 — with ≥2 active de-aliased strategies (≥10 overlapping days) the composer renders the heatmap with de-aliased axis labels", () => {
    const payload = makePayload(withRefLabels(mockTwoStrategies()));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The de-aliased strategy names (REF_BTC / REF_ETH = the holding scopeRefs,
    // which mkRealStrat sets as both id AND name) appear as heatmap axis labels.
    // Each name renders twice (column header + row header), so use getAllByText.
    // Phase 167.1.2 plan 07 (SC-5): per-key units render their key's LABEL
    // (was `key {api_key_id}` under ENGINE-01), so the heatmap axis labels
    // carry the label.
    expect(
      screen.getAllByText(REF_LABEL[REF_BTC]).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByText(REF_LABEL[REF_ETH]).length,
    ).toBeGreaterThanOrEqual(2);
    // The heatmap figure is present (the real component's role="figure" wrapper).
    expect(
      screen.getByRole("figure", { name: /Pairwise correlation heatmap/i }),
    ).toBeInTheDocument();
    // Sanity: two active legs → a real pairwise correlation exists (not the
    // empty-state branch).
    expect(typeof lastScenarioMetrics()?.avg_pairwise_correlation).toBe("number");
  });

  it("CORR-02/03 — with <2 active strategies the Diversification section renders the honest 'add a second strategy' empty state, never a 1×1 grid", () => {
    // Default adapter mock returns ZERO strategies → diversification.clusterOrderIds
    // .length < 2 → the new CollapsibleSection body collapses to the EmptyStateCard
    // (Phase 41 CORR-03: the 0/1-constituent case is routed to "add a second
    // strategy" at the SECTION level, BEFORE the heatmap's own reason-routing —
    // this is the wrapped-in-place behavior, supersedes the prior heatmap-empty
    // assertion). The heatmap's strategy-count empty is now reachable only via the
    // n<10 path (covered by the CORR-03 short-overlap test below).
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByText("Add a second strategy to see diversification"),
    ).toBeInTheDocument();
    // No degenerate grid: the figure (which only renders for ≥2 strategies) is absent.
    expect(screen.queryByRole("figure", { name: /Pairwise correlation heatmap/i }))
      .toBeNull();
  });

  it("CORR-03 — the heatmap caption Avg |ρ| value is single-sourced: it equals scenarioMetrics.avg_pairwise_correlation passed to KpiStrip (no second average)", () => {
    const payload = makePayload(mockTwoStrategies());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The exact value the composer fed to KpiStrip (the single source of truth).
    const stripValue = lastScenarioMetrics()?.avg_pairwise_correlation;
    expect(typeof stripValue).toBe("number");
    const expected = (stripValue as number).toFixed(2);
    // The heatmap caption renders that SAME value (2dp), not a self-computed one.
    // "Avg |ρ|" text only exists in the heatmap caption here (KpiStrip is mocked).
    const caption = screen.getByText("Avg |ρ|").closest("div");
    expect(caption?.textContent?.replace(/\s+/g, " ")).toContain(
      `Avg |ρ| ${expected}`,
    );
  });

  // -------------------------------------------------------------------------
  // Phase 41 CORR-01..06 — the "Diversification" CollapsibleSection enhances the
  // own-book heatmap IN PLACE: a ρ≥0.85 too-similar badge, the cluster-reordered
  // matrix (de-aliased labels), the DR + ENB headline (formula disclosed), and the
  // descending per-constituent PCR list, with honest empties for 0/1-constituent
  // and n<10. The real diversification lib + CorrelationHeatmap are NOT mocked, so
  // these exercise the genuine end-to-end math (mirroring the un-mocked CORR-01
  // test above).
  // -------------------------------------------------------------------------

  // Three active de-aliased strategies sharing 12 overlapping days: BTC and ETH
  // move together (ρ≥0.85 → too-similar pair + adjacent in the cluster order),
  // SOL is near-orthogonal (the cluster outlier). Drives the REAL engine matrix.
  function mockThreeStrategies() {
    const dates = Array.from({ length: 12 }, (_, i) =>
      `2026-01-${String(i + 1).padStart(2, "0")}`,
    );
    // BTC and ETH: ETH = BTC scaled + tiny jitter → strongly correlated (ρ≈1).
    const base = [0.02, -0.01, 0.03, -0.02, 0.015, -0.025, 0.01, -0.005, 0.02, -0.018, 0.012, -0.022];
    const btc = dates.map((date, i) => ({ date, value: base[i] }));
    const eth = dates.map((date, i) => ({ date, value: base[i] * 0.9 + 0.0005 }));
    // SOL: an independent zig-zag uncorrelated with `base`.
    const solSeries = [-0.01, 0.02, 0.005, -0.015, -0.02, 0.018, 0.022, -0.008, -0.012, 0.025, -0.004, 0.016];
    const sol = dates.map((date, i) => ({ date, value: solSeries[i] }));
    // ENGINE-01 repoint: three legs as REAL per-key sources (series verbatim).
    return perKeyBook([
      { id: REF_BTC, returns: btc },
      { id: REF_ETH, returns: eth },
      { id: REF_SOL, returns: sol },
    ]);
  }

  it("CORR-02 — the DR + Effective-Bets headline renders real values (not 0.00) with the ENB formula disclosed", () => {
    const payload = makePayload(mockTwoStrategies());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The headline labels + the disclosed formula are present.
    expect(screen.getByText("Diversification Ratio")).toBeInTheDocument();
    expect(screen.getByText("Effective Bets")).toBeInTheDocument();
    expect(screen.getByText("ENB = 1 / Σ PCRᵢ²")).toBeInTheDocument();
    // The interpretation line names the live constituent count (2) — proving the
    // values are computed from the real blend, not a placeholder.
    expect(
      screen.getByText(/effective bets? across 2 constituents/i),
    ).toBeInTheDocument();
  });

  it("CORR-02 — the ρ≥0.85 'too similar' badge renders when a pair crosses the threshold", () => {
    const payload = makePayload(mockThreeStrategies());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // BTC≈ETH → exactly one pair ≥0.85 → the aggregate amber badge appears.
    const badge = screen.getByText(/above the 0.85 similarity threshold/i);
    expect(badge).toBeInTheDocument();
    // Singular/plural is correct for one pair.
    expect(badge.textContent).toMatch(/^\s*1 pair above the 0.85 similarity threshold\s*$/);
    // Amber chip, NOT red (DESIGN.md: high-ρ is concentration-risk, not an error).
    expect(badge.className).toContain("text-warning");
    expect(badge.className).not.toMatch(/text-negative|bg-negative/);
  });

  it("CORR-02 — no too-similar badge when no pair reaches ρ≥0.85 (absence is the signal)", () => {
    // mockTwoStrategies: BTC vs ETH series are weakly/negatively correlated, far
    // below 0.85 → the badge must be ABSENT (no 'all clear' affirmative).
    const payload = makePayload(mockTwoStrategies());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.queryByText(/above the 0.85 similarity threshold/i),
    ).toBeNull();
  });

  it("D-01 — a PCR constituent with no name reads 'Unnamed strategy' in its label and title, never an id slice", () => {
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // An added strategy that reaches the composer without a name (a lookup miss).
    addStrategy({
      id: STRAT_A,
      name: undefined as unknown as string,
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const list = screen
      .getByText("Risk contribution per constituent (% of total)")
      .closest("div")
      ?.querySelector('ul[role="list"]') as HTMLElement;
    expect(list).not.toBeNull();
    const unnamed = within(list).getByText("Unnamed strategy");
    expect(unnamed).toHaveAttribute("title", "Unnamed strategy");
    expect(list.innerHTML).not.toContain(STRAT_A.slice(0, 8));
  });

  it("CORR-05 — the PCR list renders one role=listitem per constituent, de-aliased, sorted descending", () => {
    const payload = makePayload(withRefLabels(mockThreeStrategies()));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByText("Risk contribution per constituent (% of total)"),
    ).toBeInTheDocument();
    const list = screen
      .getByText("Risk contribution per constituent (% of total)")
      .closest("div")
      ?.querySelector('ul[role="list"]') as HTMLElement;
    expect(list).not.toBeNull();
    const items = within(list).getAllByRole("listitem");
    // One row per active constituent (Phase 167.1.2 plan 07: per-key units
    // render their key's label, was `key {api_key_id}`).
    expect(items.length).toBe(3);
    for (const ref of [REF_BTC, REF_ETH, REF_SOL]) {
      expect(
        within(list).getAllByText(REF_LABEL[ref]).length,
      ).toBeGreaterThanOrEqual(1);
    }
    // Descending sort: each row's signed % is ≥ the next row's %.
    const pcts = items.map((li) => {
      const m = li.textContent?.match(/(-?\d+\.\d)%/);
      return m ? parseFloat(m[1]) : NaN;
    });
    for (let i = 1; i < pcts.length; i++) {
      expect(pcts[i - 1]).toBeGreaterThanOrEqual(pcts[i]);
    }
  });

  // WR-02/WR-03/IN-01 — a HEDGE blend: ETH is strongly NEGATIVELY correlated to
  // BTC (ρ≈−1) and lightly weighted, so signed PCRs put BTC > 100% and ETH < 0
  // (the lib's own hedge test pins exactly this shape), and Σ PCRᵢ² > 1 → ENB < 1.
  // This is the reachable case the three findings are about (a negatively-
  // correlated leg is precisely what this panel exists to surface).
  function mockHedgeBlend() {
    const dates = Array.from({ length: 12 }, (_, i) =>
      `2026-01-${String(i + 1).padStart(2, "0")}`,
    );
    const base = [0.02, -0.01, 0.03, -0.02, 0.015, -0.025, 0.01, -0.005, 0.02, -0.018, 0.012, -0.022];
    const btc = dates.map((date, i) => ({ date, value: base[i] }));
    // ETH = −1.1 × BTC → ρ ≈ −1 (a hedge).
    const eth = dates.map((date, i) => ({ date, value: -1.1 * base[i] }));
    // ENGINE-01 repoint: hedge legs as REAL per-key sources with BTC heavy / ETH
    // light (70k/30k equity → 0.7/0.3 weights, the shape that drives BTC's signed
    // PCR past 100% and ENB < 1).
    return perKeyBook([
      { id: REF_BTC, returns: btc, valueUsd: 70_000 },
      { id: REF_ETH, returns: eth, valueUsd: 30_000 },
    ]);
  }

  it("WR-02 — the PCR bar track is overflow-hidden and the >100% fill is clamped to 100%", () => {
    const payload = makePayload(withRefLabels(mockHedgeBlend()));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const list = screen
      .getByText("Risk contribution per constituent (% of total)")
      .closest("div")
      ?.querySelector('ul[role="list"]') as HTMLElement;
    const items = within(list).getAllByRole("listitem");
    // BTC's signed PCR exceeds 100% (the hedge forces it past 1.0).
    const btcRow = items.find((li) =>
      (li.textContent ?? "").includes(REF_LABEL[REF_BTC]),
    )!;
    const btcPct = parseFloat(btcRow.textContent!.match(/(-?\d+\.\d)%/)![1]);
    expect(btcPct).toBeGreaterThan(100);
    // Every bar track clamps overflow so a >100% fill can never bleed out.
    for (const li of items) {
      const track = li.querySelector("div[aria-hidden]") as HTMLElement;
      expect(track.className).toContain("overflow-hidden");
      const fill = track.firstElementChild as HTMLElement;
      const w = parseFloat((fill.style.width || "0").replace("%", ""));
      // Decorative bar magnitude is clamped to [0,100]% regardless of sign/size.
      expect(w).toBeLessThanOrEqual(100);
      expect(w).toBeGreaterThanOrEqual(0);
    }
  });

  it("WR-03 — a negative-PCR (hedge) leg renders a 'risk-reducing' affordance, not a broken empty bar", () => {
    const payload = makePayload(withRefLabels(mockHedgeBlend()));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const list = screen
      .getByText("Risk contribution per constituent (% of total)")
      .closest("div")
      ?.querySelector('ul[role="list"]') as HTMLElement;
    // The hedge leg (ETH) carries a negative % AND the risk-reducing tag.
    const ethRow = within(list)
      .getAllByRole("listitem")
      .find((li) => (li.textContent ?? "").includes(REF_LABEL[REF_ETH]))!;
    expect(ethRow.textContent).toMatch(/-\d+\.\d%/); // signed % preserved
    const tag = within(ethRow).getByTestId("pcr-risk-reducing-tag");
    expect(tag).toBeInTheDocument();
    expect(tag.textContent).toMatch(/risk-reducing/i);
    // GUARD-01 (43-01) — the tag uses the NEUTRAL accent (muted teal) token,
    // NOT the P&L-positive green: "risk-reducing" is a structural attribute of
    // the leg, not a good/bad P&L outcome. Never an error/negative red either.
    expect(tag.className).toContain("text-accent");
    expect(tag.className).not.toMatch(/text-positive|text-negative|text-warning/);
    // The hedge bar is the positive token and has NON-zero width (|PCR| scaled),
    // i.e. it is no longer a 0-width "broken" bar.
    const fill = ethRow.querySelector(
      "div[aria-hidden] > div",
    ) as HTMLElement;
    expect(fill.className).toContain("bg-positive");
    expect(parseFloat((fill.style.width || "0").replace("%", ""))).toBeGreaterThan(0);
  });

  it("WR-03 (170.6, D-03) — a PCR that prints 0.0% is neither risk-reducing nor green; -0.1% is", () => {
    // Hand-typed: -0.0004 x 100 = -0.04 -> "-0.0" -> prints "0.0%", a rounded zero.
    //             -0.0006 x 100 = -0.06 -> "-0.1" -> prints "-0.1%", a real (tiny) hedge.
    diversificationSeam.pcrOverride = (ids) => ({
      [ids[0]]: -0.0004,
      [ids[1]]: -0.0006,
    });
    try {
      const payload = makePayload(withRefLabels(mockHedgeBlend()));
      render(
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      const list = screen
        .getByText("Risk contribution per constituent (% of total)")
        .closest("div")
        ?.querySelector('ul[role="list"]') as HTMLElement;
      const rows = within(list).getAllByRole("listitem");
      expect(rows).toHaveLength(2);
      const zeroRow = rows.find((li) => li.textContent!.endsWith("0.0%") && !li.textContent!.endsWith("-0.0%") && !li.textContent!.endsWith("-0.1%"))!;
      const hedgeRow = rows.find((li) => li.textContent!.endsWith("-0.1%"))!;
      expect(zeroRow).toBeDefined();
      expect(hedgeRow).toBeDefined();
      // Rounded zero: no chip, accent (neutral) bar, never green.
      expect(within(zeroRow).queryByTestId("pcr-risk-reducing-tag")).toBeNull();
      const zeroFill = zeroRow.querySelector("div[aria-hidden] > div") as HTMLElement;
      expect(zeroFill.className).toContain("bg-accent");
      expect(zeroFill.className).not.toContain("bg-positive");
      // A figure that prints -0.1% is still a hedge.
      expect(within(hedgeRow).getByTestId("pcr-risk-reducing-tag")).toBeInTheDocument();
      const hedgeFill = hedgeRow.querySelector("div[aria-hidden] > div") as HTMLElement;
      expect(hedgeFill.className).toContain("bg-positive");
    } finally {
      diversificationSeam.pcrOverride = null;
    }
  });

  it("IN-01 — ENB < 1 surfaces the 'below 1 — a hedge offsets risk' disclosure", () => {
    const payload = makePayload(mockHedgeBlend());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The hedge pushes Σ PCRᵢ² > 1 → ENB < 1; the disclosure caption appears.
    const disclosure = screen.getByTestId("enb-below-one-disclosure");
    expect(disclosure).toBeInTheDocument();
    expect(disclosure.textContent).toMatch(/below 1/i);
    expect(disclosure.textContent).toMatch(/hedge offsets risk/i);
  });

  it("IN-01 — a non-hedged blend (ENB ≥ 1) does NOT render the sub-1 disclosure", () => {
    // Two mildly-positively-correlated legs (ρ≈0.2) → both PCR ≥ 0, ENB ≈ 1.68.
    const payload = makePayload({
      holdingsSummary: [HOLDING_BTC, HOLDING_ETH],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(screen.queryByTestId("enb-below-one-disclosure")).toBeNull();
    // And no row carries the risk-reducing tag (no negative PCR).
    expect(screen.queryByTestId("pcr-risk-reducing-tag")).toBeNull();
  });

  it("CORR-06 — the heatmap axis labels follow the cluster order (correlated legs adjacent, outlier separated)", () => {
    const payload = makePayload(withRefLabels(mockThreeStrategies()));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Read the heatmap COLUMN-HEADER order (keys `ch-${id}` render in matrix order,
    // which the composer reordered to the cluster order before passing the matrix).
    const figure = screen.getByRole("figure", {
      name: /Pairwise correlation heatmap/i,
    });
    // Phase 167.1.2 plan 07: per-key units render their key's label.
    const kBtc = REF_LABEL[REF_BTC];
    const kEth = REF_LABEL[REF_ETH];
    const kSol = REF_LABEL[REF_SOL];
    const order = Array.from(
      figure.querySelectorAll<HTMLElement>('[class*="text-center"]'),
    )
      .map((el) => el.textContent?.trim() ?? "")
      .filter((t) => t === kBtc || t === kEth || t === kSol);
    expect(order.length).toBe(3);
    // The two correlated legs (BTC, ETH) must be ADJACENT; SOL is the outlier
    // (either end), never wedged between them.
    // 164.8.2: `Math.abs(btcIdx - ethIdx) === 1` is TRUE when one of the two is
    // -1 and the other is 0 — i.e. this arm used to pass exactly when a leg it
    // is about had vanished from the axis. `order.length === 3` does not close
    // it: three entries drawn from three allowed labels can repeat one and drop
    // another. Require both anchors before measuring the distance between them.
    const btcIdx = requireIndex(order.indexOf(kBtc), kBtc);
    const ethIdx = requireIndex(order.indexOf(kEth), kEth);
    expect(Math.abs(btcIdx - ethIdx)).toBe(1);
  });

  it("CORR-03 — a single-constituent blend renders the 'add a second strategy' empty state and NO DR/ENB headline", () => {
    // One active strategy → diversification.clusterOrderIds.length < 2 → the
    // CollapsibleSection body collapses to the honest EmptyStateCard.
    function mockOneStrategy(): Partial<MyAllocationDashboardPayload> {
      const dates = Array.from({ length: 12 }, (_, i) =>
        `2026-01-${String(i + 1).padStart(2, "0")}`,
      );
      const btc = dates.map((date, i) => ({
        date,
        value: [0.02, -0.01, 0.03][i % 3],
      }));
      // ENGINE-01 repoint: one leg as a REAL per-key source.
      return perKeyBook([{ id: REF_BTC, returns: btc }]);
    }
    const payload = makePayload(mockOneStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByText("Add a second strategy to see diversification"),
    ).toBeInTheDocument();
    // The DR/ENB headline and PCR list are absent (the single-constituent guard).
    expect(screen.queryByText("Diversification Ratio")).toBeNull();
    expect(screen.queryByText("ENB = 1 / Σ PCRᵢ²")).toBeNull();
    expect(
      screen.queryByText("Risk contribution per constituent (% of total)"),
    ).toBeNull();
  });

  it("CORR-03 — an n<10 blend routes to the heatmap's own empty (NO DR/ENB headline, no 'add a second strategy')", () => {
    // Two active strategies but only 6 shared days → the engine nulls the matrix
    // (n<10) → computeDiversification returns all-null → the section shows the
    // heatmap's reason-routed empty, and the DR/ENB headline + PCR are hidden.
    function mockShortOverlap(): Partial<MyAllocationDashboardPayload> {
      const dates = Array.from({ length: 6 }, (_, i) =>
        `2026-01-${String(i + 1).padStart(2, "0")}`,
      );
      const btc = dates.map((date, i) => ({
        date,
        value: [0.02, -0.01, 0.03][i % 3],
      }));
      const eth = dates.map((date, i) => ({
        date,
        value: [-0.01, 0.005, -0.02][i % 3],
      }));
      // ENGINE-01 repoint: two 6-day legs as REAL per-key sources (n<10).
      return perKeyBook([
        { id: REF_BTC, returns: btc },
        { id: REF_ETH, returns: eth },
      ]);
    }
    const payload = makePayload(mockShortOverlap());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The heatmap's reason-routed "few overlapping days" empty state shows.
    expect(
      screen.getByText("Not enough overlap to correlate"),
    ).toBeInTheDocument();
    // The 0/1-constituent EmptyStateCard is NOT used (≥2 constituents exist).
    expect(
      screen.queryByText("Add a second strategy to see diversification"),
    ).toBeNull();
    // The DR/ENB headline + PCR list are hidden (the lib returned all-null).
    expect(screen.queryByText("Diversification Ratio")).toBeNull();
    expect(screen.queryByText("ENB = 1 / Σ PCRᵢ²")).toBeNull();
    expect(
      screen.queryByText("Risk contribution per constituent (% of total)"),
    ).toBeNull();
  });

  // -------------------------------------------------------------------------
  // IMPACT-01 — persistent PROJECTED honesty badge + coverage caveat. The
  // badge is always visible (not a tooltip) and uses the neutral-outline token,
  // NOT bg-accent / warning / role="alert" / <Badge>. The caveat names the live
  // N + the shortest-history strategy via shortestHistoryName.
  // -------------------------------------------------------------------------
  it("IMPACT-01 — the composer renders the PROJECTED badge unconditionally (even with no leverage applied)", () => {
    // No mockTwoStrategies → default adapter (no strategies, no leverage).
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Leverage caveat is absent (nothing levered) — proves the PROJECTED badge
    // is NOT gated on leverage.
    expect(screen.queryByTestId("scenario-leverage-caveat")).toBeNull();
    const badge = screen.getByTestId("scenario-projected-badge");
    expect(badge).toBeInTheDocument();
    expect(badge.textContent).toBe(
      "PROJECTED — hypothetical, not your live allocation",
    );
  });

  it("IMPACT-01 — the PROJECTED badge is a neutral-outline pill (border-text-muted/text-text-muted), NOT bg-accent / warning / role=alert / <Badge>", () => {
    const payload = makePayload();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const badge = screen.getByTestId("scenario-projected-badge");
    // Neutral outline tokens present.
    expect(badge.className).toContain("border-text-muted");
    expect(badge.className).toContain("text-text-muted");
    // Wrong signals absent: no accent fill, no warning amber, no alert role.
    expect(badge.className).not.toContain("bg-accent");
    expect(badge.className).not.toMatch(/warning|amber/);
    expect(badge.getAttribute("role")).not.toBe("alert");
    // It is a plain <span> pill, not the filled <Badge> primitive (which
    // carries a fill + a distinct class signature).
    expect(badge.tagName.toLowerCase()).toBe("span");
  });

  it("IMPACT-01 — the coverage caveat names the live N overlapping days AND the shortest-history strategy name", () => {
    const payload = makePayload(withRefLabels(mockTwoStrategies()));
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const caveat = screen.getByTestId("scenario-coverage-caveat");
    const n = lastScenarioMetrics()?.n;
    expect(typeof n).toBe("number");
    const text = caveat.textContent?.replace(/\s+/g, " ").trim() ?? "";
    // HONEST-01 — the canonical methodology line names the ACTUAL method
    // ("Historical realized"), the live N overlapping days, and the honest
    // horizon ("not a forecast"), middot-separated, folded into the one caveat.
    expect(text).toContain("Historical realized");
    expect(text).toContain("not a forecast");
    // Live N (not a hardcoded number) from scenarioMetrics.n, in the canonical
    // middot-separated form.
    expect(text).toContain(`Historical realized · ${n} overlapping days · not a forecast`);
    // The shortest-history strategy name (REF_BTC/REF_ETH share window length
    // 12, so first-by-input-order REF_BTC wins the deterministic tiebreak).
    // Phase 167.1.2 plan 07: per-key units render their key's label.
    expect(text).toContain(`Shortest history: ${REF_LABEL[REF_BTC]}.`);
  });

  // Phase 167.1.2 plan 07 (SC-5) — no raw api key id reaches a Scenario
  // surface. Real per-key units carry UUID ids; before plan 07 the heatmap
  // headers and the shortest-history caveat printed `key <uuid>`, because only
  // the gantt resolved the label. The third key has no apiKeys record, so it
  // exercises the "Connected key" fallback on the same surfaces.
  it("SC-5 — the heatmap headers and the shortest-history caveat carry key labels, never a key UUID", () => {
    const UUID_RE =
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const K_NICK = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const K_TAIL = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
    const K_NONE = "2c3d4e5f-6a7b-4c8d-8e9f-1a2b3c4d5e6f";
    const dates = Array.from({ length: 12 }, (_, i) =>
      `2026-01-${String(i + 1).padStart(2, "0")}`,
    );
    const series = (vals: number[]) =>
      dates.map((date, i) => ({ date, value: vals[i % vals.length] }));
    const payload = makePayload({
      ...perKeyBook([
        { id: K_NICK, returns: series([0.02, -0.01, 0.03, -0.02, 0.01]) },
        { id: K_TAIL, returns: series([-0.01, 0.005, -0.02]) },
        { id: K_NONE, returns: series([0.004, -0.006, 0.012, -0.003]) },
      ]),
      apiKeys: [
        { ...winApiKey(K_NICK), exchange: "okx", label: "Main" },
        // No nickname → the masked tail (last 4 of the id), never the id.
        { ...winApiKey(K_TAIL), exchange: "bybit", label: "" },
      ],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={`${ALLOCATOR_A}-sc5-labels`}
        allocatorMandate={null}
      />,
    );
    const figure = screen.getByRole("figure", {
      name: /Pairwise correlation heatmap/i,
    });
    const headers = figure.textContent ?? "";
    expect(headers).not.toMatch(UUID_RE);
    expect(headers).not.toMatch(/\bkey [0-9a-f]/i);
    expect(headers).toContain("OKX — Main");
    expect(headers).toContain("Bybit — ••••4d5e");
    expect(headers).toContain("Connected key");
    const caveat = screen.getByTestId("scenario-coverage-caveat");
    const caveatText = caveat.textContent ?? "";
    expect(caveatText).toContain("Shortest history:");
    expect(caveatText).not.toMatch(UUID_RE);
    expect(caveatText).not.toMatch(/\bkey [0-9a-f]/i);
  });

  // -------------------------------------------------------------------------
  // BENCH-01 overlay wiring — RUNTIME pin (not a static grep).
  //
  // The overlay (`EquityChart.benchmark={btcWealth}`) was previously pinned
  // ONLY by static grep: a bad rewire (wrong prop, or raw daily returns
  // instead of a ~1.0-base level) would pass the whole vitest suite. This
  // drives the real mount-effect fetch to resolve with BTC closes and asserts
  // the chart actually RECEIVES the benchmark prop, as close LEVELS (~1.0
  // base), via mock.calls — mirroring the wealth-form assertion pattern in
  // T_C19 / M-0096 above.
  //
  // Phase 169.4 plan 169.4-04 (D-66, D-67): the fetch is the closes route and
  // the overlay is `close / first close` at each stored close. Two literals
  // moved because of that: the curve has 4 points, not 3 (one per close; the
  // base close the day before the first return is now a point), and its first
  // point is 1.0, not 1.01 (the level at the first close, not the first
  // compounded return). The second test pins the dropped-close case (SC11).
  // -------------------------------------------------------------------------
  it("BENCH-01 ScenarioFactsheetChart.benchmark is wired as the BTC close level (~1.0 base) once the closes fetch resolves", async () => {
    // BTC closes whose daily returns are these three (base close 100 on
    // 2024-01-01). The composer derives btcWealth = btcLevelsFromCloses(the
    // closes) → a ~1.0-base level curve, and passes it as the chart's
    // benchmark (showBenchmark defaults to true, so the toggle is on).
    const btcCloses = btcClosesFromReturns([
      { date: "2024-01-02", value: 0.01 },
      { date: "2024-01-03", value: -0.008 },
      { date: "2024-01-04", value: 0.012 },
    ]);
    const fetchStub = vi.fn(async () => ({
      ok: true,
      json: async () => btcCloses,
    }));
    vi.stubGlobal("fetch", fetchStub);

    try {
      // The overlay is anchored at the scenario's first date (169.4 WR-01), so the
      // book's series starts on the base close's day: all four closes stay in.
      const payload = makePayload(
        winUnits([
          {
            id: "repair-key-a",
            dates: ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"],
          },
        ]),
      );
      render(
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );

      // The benchmark fetch fires on mount; wait until the scenario chart has
      // been re-rendered with a defined `benchmark` prop (the post-resolve render).
      await waitFor(() => {
        expect(fetchStub).toHaveBeenCalledWith("/api/benchmark/btc/prices");
        const calls = vi.mocked(ScenarioFactsheetChart).mock.calls;
        const withBenchmark = calls.find(
          (c) => (c[0] as { benchmark?: unknown }).benchmark !== undefined,
        );
        expect(withBenchmark).toBeTruthy();
      });

      const calls = vi.mocked(ScenarioFactsheetChart).mock.calls;
      const last = calls[calls.length - 1][0] as {
        benchmark?: Array<{ date: string; value: number }>;
      };
      // Defined (toggle on + closes available) — NOT undefined/raw returns.
      expect(last.benchmark).toBeDefined();
      const benchmark = last.benchmark ?? [];
      expect(benchmark.length).toBe(btcCloses.prices.length);
      expect(benchmark.length).toBe(4);

      // Level form (~1.0 base), NOT raw daily returns (~0.0). A rewire passing
      // the raw returns would fail this (values ≈ 0.01). First point = the
      // first close's level = 1.0; the next = 1·(1+0.01) = 1.01.
      expect(benchmark[0]).toEqual({ date: "2024-01-01", value: 1 });
      expect(benchmark[1].value).toBeCloseTo(1.01, 6);
      for (const pt of benchmark) {
        expect(pt.value).toBeGreaterThan(0.5);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("D-67 — a closes body with no close leaves the benchmark unavailable: the toggle is disabled (the old empty-series state)", async () => {
    // Control first: the same flow with one real close ENABLES the toggle, so
    // the disabled assertion below is not just the pre-fetch initial state.
    const oneClose = { prices: [{ date: "2026-06-01", close: 100 }], dropped: [], through: "2026-06-01" };
    for (const [body, disabled] of [
      [oneClose, false],
      [EMPTY_BTC_CLOSES, true],
    ] as const) {
      const fetchStub = vi.fn(async () => ({ ok: true, json: async () => body }));
      vi.stubGlobal("fetch", fetchStub);
      try {
        const view = render(
          <ScenarioComposer
            payload={makePayload(oneKeyBook())}
            allocatorId={ALLOCATOR_A}
            allocatorMandate={null}
          />,
        );
        await waitFor(() => expect(fetchStub).toHaveBeenCalledWith("/api/benchmark/btc/prices"));
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
        const toggle = () =>
          within(view.container)
            .getByText("BTC Benchmark")
            .closest("label")!
            .querySelector("input") as HTMLInputElement;
        // AWAIT the toggle state. `setBtc` runs at the end of the fetch's
        // promise chain, usually while the waitFor above is polling, which is
        // OUTSIDE act, so the update goes to the Scheduler rather than the act
        // queue and the act drain above does not flush it. When the Scheduler
        // yields, a sync read here saw the pre-fetch DOM and the control arm
        // read disabled (forced-yield harness, 2026-10-15).
        await waitFor(() => expect(toggle().disabled).toBe(disabled));
        view.unmount();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it("SC11 / D-66 — the overlay is the close level after a DROPPED close and a missing day: no point on either, every later level close / first close", async () => {
    // 06-03 is a DROPPED (corrupt) close and 06-05 a plain missing day. The
    // level at 06-04 is 121/100 = 1.21 and at 06-06 133.1/100 = 1.331.
    // Compounding the returns instead loses the move across the dropped 06-03
    // for good (the returns rule refuses to bridge it), so its curve has no
    // 06-04 point and ends at 1.21, not 1.331.
    const btcCloses = {
      prices: [
        { date: "2026-06-01", close: 100 },
        { date: "2026-06-02", close: 110 },
        { date: "2026-06-04", close: 121 },
        { date: "2026-06-06", close: 133.1 },
      ],
      dropped: ["2026-06-03"],
      through: "2026-06-06",
    };
    const fetchStub = vi.fn(async () => ({ ok: true, json: async () => btcCloses }));
    vi.stubGlobal("fetch", fetchStub);

    try {
      render(
        <ScenarioComposer
          payload={makePayload(oneKeyBook())}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      await waitFor(() => {
        const calls = vi.mocked(ScenarioFactsheetChart).mock.calls;
        expect(
          calls.some((c) => (c[0] as { benchmark?: unknown }).benchmark !== undefined),
        ).toBe(true);
      });
      const calls = vi.mocked(ScenarioFactsheetChart).mock.calls;
      const benchmark = (calls[calls.length - 1][0] as {
        benchmark?: Array<{ date: string; value: number }>;
      }).benchmark ?? [];

      expect(benchmark).toEqual(btcLevelsFromCloses(btcCloses.prices));
      expect(benchmark.map((p) => p.date)).toEqual([
        "2026-06-01",
        "2026-06-02",
        "2026-06-04",
        "2026-06-06",
      ]);
      expect(benchmark[2].value).toBeCloseTo(1.21, 12);
      expect(benchmark[3].value).toBeCloseTo(1.331, 12);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("169.4 review WR-01 — the overlay is based at the scenario's first date, not at the served series' first close years earlier", async () => {
    // The closes route puts the bundled fixture's 2023-04-26 close first. A
    // base there drew BTC at 90000 / 28000 ≈ 3.2 on the scenario's first day,
    // beside a portfolio line at 1.0. The overlay must read 1.0 on that day
    // and carry no point before it.
    const dates = Array.from({ length: 12 }, (_, i) =>
      new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
    );
    const payload = makePayload(
      perKeyBook([
        {
          id: "wr01-overlay-key",
          returns: dates.map((date, i) => ({ date, value: i % 2 === 0 ? 0.01 : -0.006 })),
        },
      ]),
    );
    const btcCloses = {
      prices: [
        { date: "2023-04-26", close: 28_000 },
        ...dates.map((date, i) => ({ date, close: 90_000 + 1_000 * i })),
      ],
      dropped: [],
      through: dates[dates.length - 1],
    };
    const fetchStub = vi.fn(async () => ({ ok: true, json: async () => btcCloses }));
    vi.stubGlobal("fetch", fetchStub);

    try {
      render(
        <ScenarioComposer payload={payload} allocatorId={ALLOCATOR_A} allocatorMandate={null} />,
      );
      await waitFor(() => {
        const calls = vi.mocked(ScenarioFactsheetChart).mock.calls;
        expect(
          calls.some((c) => (c[0] as { benchmark?: unknown }).benchmark !== undefined),
        ).toBe(true);
      });
      const calls = vi.mocked(ScenarioFactsheetChart).mock.calls;
      const last = calls[calls.length - 1][0] as {
        benchmark?: Array<{ date: string; value: number }>;
        portfolioDaily?: Array<{ date: string; value: number }>;
      };
      const firstDate = last.portfolioDaily?.[0]?.date;
      // Fail loud: the scenario must actually have returns to anchor to.
      expect(firstDate).toBeDefined();
      const benchmark = last.benchmark ?? [];
      expect(benchmark[0]).toEqual({ date: firstDate, value: 1 });
      expect(benchmark.some((p) => p.date < firstDate!)).toBe(false);
      expect(benchmark).toEqual(btcLevelsFromCloses(btcCloses.prices, firstDate));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // -------------------------------------------------------------------------
  // LAYOUT-02 (Phase 31 / Pitfall 5) — collapsing the composition controls
  // PRESERVES in-progress weight + leverage edits, and the projection behind
  // the collapsed panel STILL reflects them. This is the load-bearing
  // hide-don't-unmount gate: CompositionList is wrapped in the lifted
  // CollapsibleSection (native <details id="composer-composition-controls">),
  // so collapse HIDES it but never unmounts it, and the edit state lives in the
  // parent ScenarioComposer (leverageByRef + scenario.draft.weightOverrides),
  // ABOVE the collapsible boundary. A naive `{open && <CompositionList />}`
  // would wipe the edits on collapse — this test fails on that regression.
  //
  // NON-VACUITY: a default-state collapse proves nothing (the inputs already
  // hold their defaults). So we type a NON-DEFAULT weight (0.250 ≠ the 0.000
  // default) AND a NON-DEFAULT leverage (2 ≠ the 1× default) FIRST, assert the
  // projection MOVED off its pre-edit baseline (the edit is real), THEN collapse
  // + expand and assert (a) both inputs still show the edited values and (b) the
  // projection still reflects the edited composition (unchanged from the
  // post-edit capture — never reverted to the default-weight projection).
  // -------------------------------------------------------------------------
  it("LAYOUT-02 collapsing the composition controls preserves in-progress weight + leverage edits and the projection still reflects them", () => {
    openFigureGate();
    const payload = makePayload(mockHoldingPlusStrategy());
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStratA();

    // --- Baseline (default composition: weight 0.000, leverage 1×) -----------
    const baselineMetrics = lastScenarioMetrics();
    const baselineTwr = baselineMetrics?.twr;
    const baselineVol = baselineMetrics?.volatility;

    const weightInput = document.getElementById(
      `weight-${STRAT_A}`,
    ) as HTMLInputElement;
    const leverageInput = document.getElementById(
      `leverage-${STRAT_A}`,
    ) as HTMLInputElement;
    expect(weightInput).not.toBeNull();
    expect(leverageInput).not.toBeNull();
    // Capture the pre-edit input values so the edits below are provably
    // NON-DEFAULT (the seeded adapter weight is 0.500 and leverage defaults to
    // 1×; we edit to values distinct from both). Leverage starts at the 1×
    // default (ephemeral leverageByRef has no entry for the added row yet).
    const weightBefore = weightInput.value;
    expect(leverageInput.value).toBe("1");

    // --- Edit: a NON-DEFAULT weight AND a NON-DEFAULT leverage ---------------
    act(() => {
      fireEvent.change(weightInput, { target: { value: "0.25" } });
    });
    act(() => {
      fireEvent.change(leverageInput, { target: { value: "2" } });
    });
    // The controlled inputs reflect the edits (weight rounds to 3dp), and both
    // are genuinely NON-DEFAULT (distinct from the pre-edit values).
    expect(weightInput.value).toBe("0.250");
    expect(weightInput.value).not.toBe(weightBefore);
    expect(leverageInput.value).toBe("2");

    // Capture the post-edit projection signal and prove it MOVED off baseline
    // (non-vacuity — the edits actually reached the blend, so "survives" means
    // something). The weight reweight shifts the blend's TWR; the 2× leverage
    // shifts its volatility.
    const editedMetrics = lastScenarioMetrics();
    const editedTwr = editedMetrics?.twr;
    const editedVol = editedMetrics?.volatility;
    expect(editedTwr).not.toBe(baselineTwr);
    expect(editedVol).not.toBe(baselineVol);

    // --- Collapse the controls (toggle the <details> closed) -----------------
    const detailsEl = () =>
      document.getElementById(
        "composer-composition-controls",
      ) as HTMLDetailsElement;
    expect(detailsEl()).not.toBeNull();
    // The wrapper is a native <details> (not a `{open && ...}` conditional), so
    // the controls are still in the DOM while collapsed — the load-bearing
    // hide-don't-unmount fact.
    expect(detailsEl().tagName).toBe("DETAILS");
    act(() => {
      detailsEl().open = false;
      fireEvent(detailsEl(), new Event("toggle"));
    });
    // CompositionList stays MOUNTED while collapsed — its inputs are still
    // queryable (a conditional unmount would make these null).
    expect(document.getElementById(`weight-${STRAT_A}`)).not.toBeNull();
    expect(document.getElementById(`leverage-${STRAT_A}`)).not.toBeNull();

    // While collapsed, the projection behind the hidden panel STILL reflects the
    // edited composition (it never reverted to the default-weight projection).
    const collapsedMetrics = lastScenarioMetrics();
    expect(collapsedMetrics?.twr).toBe(editedTwr);
    expect(collapsedMetrics?.volatility).toBe(editedVol);

    // --- Re-expand the controls ----------------------------------------------
    act(() => {
      detailsEl().open = true;
      fireEvent(detailsEl(), new Event("toggle"));
    });

    // SURVIVAL: after expand, the SAME inputs still show the non-default edits —
    // no reset to defaults (the parent-held state survived collapse→expand).
    const weightAfter = document.getElementById(
      `weight-${STRAT_A}`,
    ) as HTMLInputElement;
    const leverageAfter = document.getElementById(
      `leverage-${STRAT_A}`,
    ) as HTMLInputElement;
    expect(weightAfter.value).toBe("0.250");
    expect(leverageAfter.value).toBe("2");

    // And the projection STILL reflects the edited composition after expand
    // (LAYOUT-02 — the blend behind the panel never lost the edits).
    const afterMetrics = lastScenarioMetrics();
    expect(afterMetrics?.twr).toBe(editedTwr);
    expect(afterMetrics?.volatility).toBe(editedVol);
  });
});

// ===========================================================================
// Phase 37 / DSRC-02 + DSRC-03 — honest per-data-source toggle
// ===========================================================================
//
// The load-bearing suite. Each per-key exchange source is a constituent row in
// the unified list (CONSTIT-01); its include/exclude toggle lets a book allocator
// drop each connected exchange api_key from the projection; toggling
// a source off must HONESTLY recompute the curve + every KPI from the remaining
// per-key series (DSRC-03), never a cosmetic hide. These tests drive the REAL
// per-key builder + REAL frozen computeScenario (only the former holdings-snapshot builder
// and the leaf charts are mocked), so a cosmetic-hide regression — wiring the
// toggle to only dim a row without threading projectionState.selected — turns
// the honesty oracle RED.
describe("ScenarioComposer — Phase 37 data sources honest per-source toggle", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // --- Per-key fixtures ----------------------------------------------------
  // Two connected exchange keys with MATERIALLY different series over a shared
  // window (≥10 points so the engine clears its n<10 floor):
  //   key-A — steady small-positive (low vol, positive drift)
  //   key-B — volatile, net-negative (high vol, negative drift)
  // Their equity shares come from the holdings grouped by api_key_id, so the
  // blend is genuinely weighted; excluding B must move the blend toward A.
  const PK_DATES = Array.from({ length: 14 }, (_, i) =>
    `2026-02-${String(i + 1).padStart(2, "0")}`,
  );
  const KEY_A_SERIES = PK_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const KEY_B_SERIES = PK_DATES.map((date, i) => ({
    date,
    value: [-0.03, 0.04, -0.05, 0.02, -0.01][i % 5],
  }));

  const PK_KEY_A = {
    id: "key-A",
    exchange: "binance",
    label: "Main desk",
    is_active: true,
    sync_status: null,
    last_sync_at: null,
    account_balance_usdt: null,
    created_at: "2026-01-01T00:00:00Z",
    sync_error: null,
    last_429_at: null,
    disconnected_at: null,
  };
  const PK_KEY_B = {
    id: "key-B",
    exchange: "okx",
    label: "", // no nickname → masked-tail fallback exercises the mask path
    is_active: true,
    sync_status: null,
    last_sync_at: null,
    account_balance_usdt: null,
    created_at: "2026-01-01T00:00:00Z",
    sync_error: null,
    last_429_at: null,
    disconnected_at: null,
  };

  // Holdings grouped by api_key_id supply the per-key equity weights (D2). Key A
  // holds $70k spot, key B holds $30k spot → raw equity-share weights 70k / 30k
  // (the engine renormalizes per-day over the selected set — Pitfall 1).
  const PK_HOLDING_A = {
    ...HOLDING_BTC,
    symbol: "BTC",
    venue: "binance",
    value_usd: 70_000,
    api_key_id: "key-A",
  };
  const PK_HOLDING_B = {
    ...HOLDING_ETH,
    symbol: "ETH",
    venue: "okx",
    value_usd: 30_000,
    api_key_id: "key-B",
  };

  /** A book-mode payload with the D3 gate satisfied and two eligible per-key
   *  sources (key-A, key-B). Per-key tests extend this. */
  function makePerKeyPayload(
    overrides: Partial<MyAllocationDashboardPayload> = {},
  ): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [PK_KEY_A, PK_KEY_B],
      holdingsSummary: [PK_HOLDING_A, PK_HOLDING_B],
      perKeyReturnsByApiKeyId: {
        "key-A": KEY_A_SERIES,
        "key-B": KEY_B_SERIES,
      },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: ["key-A", "key-B"],
      ...overrides,
    });
  }

  function renderPerKey(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  /** The scenarioMetrics last handed to the (mocked) KpiStrip. */
  function lastKpiScenarioMetrics() {
    return vi.mocked(KpiStrip).mock.calls.at(-1)?.[0]?.scenarioMetrics;
  }

  /** Independent two→one recompute oracle: run the REAL per-key builder + REAL
   *  collapse + REAL engine with the given set of INCLUDED keys, returning the
   *  ComputedMetrics the composer should produce. Mirrors the composer's
   *  pipeline exactly (raw equity-share weights, selected map, no symbol map for
   *  per-key UUIDs). This is what makes the honesty assertion an oracle, not a
   *  "something changed" check. */
  function independentRecompute(
    includedKeyIds: string[],
    // 188 D-07 — optional: the per-key series and the tiny-base day lists the
    // real builder gets as its fourth argument. Absent = the unchanged call.
    seriesByKey: Record<string, { date: string; value: number }[]> = {
      "key-A": KEY_A_SERIES,
      "key-B": KEY_B_SERIES,
    },
    tinyBaseDaysByApiKeyId?: Record<string, string[]>,
  ) {
    const equityByApiKeyId: Record<string, number> = {
      "key-A": 70_000,
      "key-B": 30_000,
    };
    const built = buildPerKeyStrategyForBuilderSet(
      seriesByKey,
      equityByApiKeyId,
      new Map(),
      tinyBaseDaysByApiKeyId,
    );
    const selected: Record<string, boolean> = {};
    const weights: Record<string, number> = {};
    const leverage: Record<string, number> = {};
    for (const s of built.strategies) {
      selected[s.id] = includedKeyIds.includes(s.id);
      weights[s.id] = built.state.weights[s.id] ?? 0;
      leverage[s.id] = 1;
    }
    const state = {
      selected,
      weights,
      startDates: built.state.startDates,
      leverage,
    };
    // ENGINE-01 (Phase 63): the composer's engine set is the identity pair (no
    // alias collapse — per-key UUID units are non-aliasing by construction), so
    // the independent oracle mirrors that exactly.
    const engineSet = { strategies: built.strategies, state };
    const cache = realBuildDateMapCache(engineSet.strategies);
    // BLEND-01: mirror the composer's blend-basis derivation exactly — the
    // periods-per-year over the SELECTED legs (per-key legs are crypto → √365
    // whenever any key is included; the all-excluded case has no selected leg →
    // 252, though the engine yields null KPIs there anyway).
    const basis = blendPeriodsPerYear(
      engineSet.strategies.filter((s) => engineSet.state.selected[s.id]),
    );
    return realComputeScenario(
      engineSet.strategies,
      engineSet.state,
      cache,
      basis,
    );
  }

  // 293 (D2): key-B reports no holdings rows, as every Deribit key does, and holds 70% of
  // the capital. By hand each day is 0.7 * 1% - 0.3 * 1% = +0.4%, over 14 days. The
  // holdings weights gave key-B 0 and the blend was key-A alone, -1% a day.
  it("weighs a key by its capital in the allocation, also when it reports no holdings rows", () => {
    const flat = (value: number) => PK_DATES.map((date) => ({ date, value }));
    const terminal = (apiKeyId: string, levelUsd: number) => ({
      apiKeyId,
      levelUsd,
      pricedThrough: "2026-02-14",
      readingDay: "2026-02-14",
      basis: "account_equity" as const,
    });
    renderPerKey(
      makePerKeyPayload({
        holdingsSummary: [PK_HOLDING_A],
        perKeyReturnsByApiKeyId: { "key-A": flat(-0.01), "key-B": flat(0.01) },
        keyTerminals: [terminal("key-A", 30_000), terminal("key-B", 70_000)],
      }),
    );
    expect(lastKpiScenarioMetrics()?.twr).toBeCloseTo(1.004 ** 14 - 1, 6);
    // The size is the same dollars: 30,000 + 70,000, not key-A's holdings alone.
    expect(screen.getByTestId("scenario-aum-input")).toHaveValue(100_000);
  });

  // While the history is rebuilt no key's capital is known. The payload then has no
  // contributing key, so the scenario of the allocation is not offered and the reason is said.
  it("does not offer a scenario of the allocation while the capital is not known, and says why", () => {
    renderPerKey(
      makePerKeyPayload({
        holdingsSummary: [PK_HOLDING_A],
        keyTerminals: null,
        contributingApiKeyIds: [],
        bookEntryGateSatisfied: false,
        equityHistoryState: "rebuilding",
        equityHistoryRebuildReason: "derivation_rejected",
      }),
    );
    expect(screen.queryByRole("radio", { name: "From my allocation" })).toBeNull();
    expect(screen.getByTestId("scenario-ownbook-rebuilding").textContent).not.toBe("");
    expect(screen.queryByTestId("scenario-constituent-fallback")).toBeNull();
    expect(screen.queryByText(/no live capital connected/)).toBeNull();
  });

  // -------------------------------------------------------------------------
  // CONSTIT-01 — per-key sources render as uniform constituent rows in the ONE
  // unified list (no separate "Data sources" section / group).
  // -------------------------------------------------------------------------
  it("CONSTIT-01 book mode + D3 gate satisfied → each eligible key is a constituent row in the unified list (no separate Data-sources group)", () => {
    renderPerKey(makePerKeyPayload());
    // The separate Data-sources section is GONE — no such group anywhere.
    expect(
      screen.queryByRole("group", { name: "Data sources" }),
    ).not.toBeInTheDocument();
    // The unified constituent list holds one per-key constituent row per key.
    const list = screen.getByTestId("scenario-constituent-list");
    const perKeyRows = within(list).getAllByTestId("scenario-constituent-perkey");
    expect(perKeyRows).toHaveLength(2);
    // One switch per eligible key, each with its per-row aria-label — now inside
    // the unified list.
    expect(
      within(list).getByRole("switch", {
        name: "Include Binance — Main desk in projection",
      }),
    ).toBeInTheDocument();
    // key-B has no nickname → masked tail (last 4 of the id).
    expect(
      within(list).getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    ).toBeInTheDocument();
    // No InfoBanner fallback when the sources ARE shown.
    expect(
      screen.queryByTestId("scenario-constituent-fallback"),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // DSRC-02 — gating: absent in blank mode
  // -------------------------------------------------------------------------
  it("DSRC-02 blank mode → no per-key constituent rows, no InfoBanner, no EmptyStateCard", () => {
    // No live book → blank mode is forced (entry-mode book segment absent).
    renderPerKey(
      makePerKeyPayload({ holdingsSummary: [] }),
    );
    expect(
      screen.queryAllByTestId("scenario-constituent-perkey"),
    ).toHaveLength(0);
    expect(
      screen.queryByTestId("scenario-constituent-fallback"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("scenario-constituent-empty"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Data sources" }),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // DSRC-02 — gating: gate NOT satisfied → control hidden, calm InfoBanner note
  // -------------------------------------------------------------------------
  it("DSRC-02 book mode + D3 gate NOT satisfied → no per-key rows, InfoBanner fallback note (NOT role=alert)", () => {
    renderPerKey(
      makePerKeyPayload({ perKeyDailiesGateSatisfied: false, perKeyReturnsByApiKeyId: {} }),
    );
    expect(
      screen.queryAllByTestId("scenario-constituent-perkey"),
    ).toHaveLength(0);
    const fallback = screen.getByTestId("scenario-constituent-fallback");
    expect(fallback).toBeInTheDocument();
    expect(
      screen.getByText(/Per-source modeling needs per-key history\./i),
    ).toBeInTheDocument();
    // Honest absence — NOT an error. No role="alert" inside the fallback.
    expect(fallback.querySelector('[role="alert"]')).toBeNull();
  });

  // Phase 199 plan 15 (D-04, UI-SPEC "Scenario per-source fallback"): the fallback
  // names the keys that have no per-key series, then says the projection blends the
  // whole book, then names the wait. It renders from the registry entry
  // `scenario.per-source-fallback`, so the key labels are the ones the Data-sources
  // rows used (`{Exchange} — {nickname}`), and the shipped "One or more connected
  // keys" wording is gone.
  it("the per-source fallback names the eligible keys that have no per-key series and ends on the named wait (199-15)", () => {
    renderPerKey(makePerKeyPayload({ perKeyDailiesGateSatisfied: false, perKeyReturnsByApiKeyId: {} }));
    const fallback = screen.getByTestId("scenario-constituent-fallback");
    const line = fallback.querySelector('[data-degrade-id="scenario.per-source-fallback"]');
    expect(line).not.toBeNull();
    // Key A has a nickname; key B has none, so its label carries the masked id tail.
    expect(line!.textContent).toBe(
      "Binance — Main desk and OKX — ••••ey-B have no per-key return series yet, so this projection blends your whole allocation. Per-source toggles appear after their next sync.",
    );
    expect(fallback.textContent).not.toContain("One or more connected keys");
  });

  it("the per-source fallback names only the keys that lack a series, not the contributing ones (199-15)", () => {
    // Key A contributes, key B does not: the book gate is then satisfied (SOME
    // semantics) and the fallback does not render at all, so only the keys without a
    // series can be named when it does. Zero contributing is the only way in.
    renderPerKey(
      makePerKeyPayload({
        perKeyDailiesGateSatisfied: false,
        perKeyReturnsByApiKeyId: {},
        eligibleApiKeyIds: ["key-A"],
      }),
    );
    const line = screen
      .getByTestId("scenario-constituent-fallback")
      .querySelector('[data-degrade-id="scenario.per-source-fallback"]');
    expect(line!.textContent).toContain("Binance — Main desk has no per-key return series yet");
    expect(line!.textContent).not.toContain("OKX");
  });

  // -------------------------------------------------------------------------
  // DSRC-03 — THE LOAD-BEARING HONESTY TEST. Toggling key B off must move the
  // KPI/curve NUMBERS and match an independent two→one recompute. A cosmetic
  // hide (dim the row, leave projectionState.selected intact) FAILS this.
  // -------------------------------------------------------------------------
  it("DSRC-03 toggling a source off honestly recomputes Sharpe/maxDD/return + curve endpoint, matching an independent two→one recompute", () => {
    openFigureGate();
    renderPerKey(makePerKeyPayload());

    // Baseline (both included) — must equal the independent two-key blend.
    const before = lastKpiScenarioMetrics();
    const bothRecompute = independentRecompute(["key-A", "key-B"]);
    expect(before?.sharpe).toBeCloseTo(bothRecompute.sharpe as number, 10);
    expect(before?.max_drawdown).toBeCloseTo(
      bothRecompute.max_drawdown as number,
      10,
    );
    expect(before?.twr).toBeCloseTo(bothRecompute.twr as number, 10);

    // Toggle key B OFF.
    const switchB = screen.getByRole("switch", {
      name: "Include OKX — ••••ey-B in projection",
    });
    fireEvent.click(switchB);

    // After: the recomputed numbers must (a) DIFFER from the two-key blend and
    // (b) MATCH the independent key-A-only recompute. This is the honesty core:
    // a cosmetic hide would leave `after` equal to `before`.
    const after = lastKpiScenarioMetrics();
    const aOnlyRecompute = independentRecompute(["key-A"]);

    // (a) numbers MOVED (mutation-falsifiable: a cosmetic hide leaves them equal)
    expect(after?.sharpe).not.toBeCloseTo(before?.sharpe as number, 6);
    expect(after?.twr).not.toBeCloseTo(before?.twr as number, 6);

    // (b) numbers MATCH the honest single-key recompute (oracle, not "changed")
    expect(after?.sharpe).toBeCloseTo(aOnlyRecompute.sharpe as number, 10);
    expect(after?.max_drawdown).toBeCloseTo(
      aOnlyRecompute.max_drawdown as number,
      10,
    );
    expect(after?.twr).toBeCloseTo(aOnlyRecompute.twr as number, 10);

    // Curve endpoint also moves and matches the key-A-only curve endpoint.
    const afterCurve = after?.equity_curve ?? [];
    const aOnlyCurve = aOnlyRecompute.equity_curve ?? [];
    expect(afterCurve.length).toBeGreaterThan(0);
    expect(afterCurve.at(-1)?.value).toBeCloseTo(
      aOnlyCurve.at(-1)?.value as number,
      10,
    );
    expect(afterCurve.at(-1)?.value).not.toBeCloseTo(
      (before?.equity_curve ?? []).at(-1)?.value as number,
      6,
    );

    // aria-checked reflects the exclusion (state visible, not silent).
    expect(switchB).toHaveAttribute("aria-checked", "false");
  });

  // -------------------------------------------------------------------------
  // 285 review WR-03 — "never a stale real rank". The peer rank is stored WITH
  // the request key it answers, and `scenarioPeer` is derived only while that
  // key matches the current blend's. A new blend (a different metric triple,
  // hence a different key) must therefore show NO rank at all until its own
  // response lands, and never keep painting the PREVIOUS blend's real decile rank
  // as the current blend's. Before this test, replacing the derivation with
  // `peerResult?.peer ?? null` (ignoring the key) left every ScenarioComposer
  // test green.
  //
  // The two responses are distinguishable (cohortSize 100 vs 200), the debounce is
  // driven by fake timers, and the load-bearing assertion sits BEFORE the second
  // blend's debounce and response land.
  // -------------------------------------------------------------------------
  it("285 WR-03: a new blend shows NO peer rank until its own response lands, never the previous blend's", async () => {
    vi.useFakeTimers();
    try {
      const peerBodies: Array<{ sharpe: number }> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          if (String(url).includes("/api/scenario/peer-rank")) {
            peerBodies.push(JSON.parse(String(init?.body)));
            return new Response(
              JSON.stringify({
                peer: {
                  cohortSize: peerBodies.length * 100,
                  sharpe: 50,
                  sortino: 50,
                  max_dd: 50,
                },
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify(EMPTY_BTC_CLOSES), { status: 200 });
        }),
      );
      const shownPeer = () =>
        vi.mocked(ScenarioFactsheetChart).mock.calls.at(-1)?.[0].scenarioPeer;
      const settle = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(500);
        });

      renderPerKey(makePerKeyPayload());
      await settle();
      expect(peerBodies).toHaveLength(1);
      expect(shownPeer()?.cohortSize, "blend A's own rank did not arrive").toBe(100);

      // Blend B: dropping key A (key B alone, which has downside days so every
      // ranked metric stays finite) moves the metric triple, so the request key
      // moves. Dropping key B instead leaves an all-positive series with no
      // finite Sortino, which would suppress the request and prove nothing.
      fireEvent.click(
        screen.getByRole("switch", {
          name: "Include Binance — Main desk in projection",
        }),
      );
      expect(
        shownPeer(),
        "the composer kept showing blend A's real peer rank for blend B. The " +
          "stored rank must be keyed to the request it answered.",
      ).toBeUndefined();
      expect(peerBodies, "blend B's request left before its debounce").toHaveLength(1);

      await settle();
      expect(peerBodies).toHaveLength(2);
      expect(peerBodies[1]!.sharpe).not.toBe(peerBodies[0]!.sharpe);
      expect(shownPeer()?.cohortSize, "blend B's own rank did not arrive").toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  // -------------------------------------------------------------------------
  // 188 D-07 (plan 10) — the composer sits a key out of its tiny-base days.
  //
  // key-B's stored series LACKS 2026-02-07 and 2026-02-08 (the days the
  // tiny-base rule left out of it) and the dashboard payload names them in
  // `tinyBaseDaysByApiKeyId`. The composer must hand those lists to the per-key
  // builder so every unit carries them: on a named day the blend is key-A alone,
  // not (0.7*rA + 0.3*0). Two oracles, neither is "something changed":
  //   (1) the REAL builder + REAL engine run with the same lists (the
  //       `independentRecompute` idiom of this describe), and
  //   (2) a hand product of typed per-day returns written out below from the two
  //       typed series, which does not run the engine at all.
  // Non-vacuity: the field-less recompute (today's 0-fill) has a different twr.
  // -------------------------------------------------------------------------
  it("188 D-07 a key's tiny-base days are left out of the composer's blend, matching an independent recompute and a hand product (not read as 0%)", () => {
    openFigureGate();
    const NAMED = ["2026-02-07", "2026-02-08"];
    const keyBWithoutNamed = KEY_B_SERIES.filter((p) => !NAMED.includes(p.date));
    expect(keyBWithoutNamed).toHaveLength(12);

    renderPerKey(
      makePerKeyPayload({
        perKeyReturnsByApiKeyId: {
          "key-A": KEY_A_SERIES,
          "key-B": keyBWithoutNamed,
        },
        tinyBaseDaysByApiKeyId: { "key-B": NAMED },
      }),
    );
    const got = lastKpiScenarioMetrics();

    const withLists = independentRecompute(
      ["key-A", "key-B"],
      { "key-A": KEY_A_SERIES, "key-B": keyBWithoutNamed },
      { "key-B": NAMED },
    );
    const withoutLists = independentRecompute(["key-A", "key-B"], {
      "key-A": KEY_A_SERIES,
      "key-B": keyBWithoutNamed,
    });

    // (1) the engine run with the lists.
    expect(got?.twr).toBeCloseTo(withLists.twr as number, 10);
    expect(got?.sharpe).toBeCloseTo(withLists.sharpe as number, 10);
    expect(got?.max_drawdown).toBeCloseTo(withLists.max_drawdown as number, 10);
    expect(got?.avg_pairwise_correlation).toBeCloseTo(
      withLists.avg_pairwise_correlation as number,
      10,
    );
    // non-vacuity: today's reading (the named days as r = 0) is a different twr.
    expect(withoutLists.twr as number).not.toBeCloseTo(withLists.twr as number, 6);
    expect(got?.twr as number).not.toBeCloseTo(withoutLists.twr as number, 6);

    // (2) hand product. Weights 70k : 30k renormalised per day. Typed returns:
    // key-A cycles [0.002, 0.0015, 0.0025, 0.001]; key-B cycles
    // [-0.03, 0.04, -0.05, 0.02, -0.01]. Day i (0-based) = 2026-02-(i+1).
    const A = [0.002, 0.0015, 0.0025, 0.001];
    const B = [-0.03, 0.04, -0.05, 0.02, -0.01];
    let growth = 1;
    for (let i = 0; i < 14; i++) {
      const rA = A[i % 4];
      const rB = B[i % 5];
      const named = i === 6 || i === 7; // 2026-02-07, 2026-02-08
      const r = named ? rA : 0.7 * rA + 0.3 * rB;
      growth *= 1 + r;
    }
    // the engine rounds twr to 5 dp, so compare to 5 dp here.
    expect(got?.twr as number).toBeCloseTo(growth - 1, 5);
  });

  it("an MT5 key's weekend marker from the payload reaches the engine and decides the blend's clock", () => {
    const lastCall = (marker: "open" | "closed") => {
      cleanup();
      renderPerKey(
        makePerKeyPayload({
          perKeyReturnsByApiKeyId: { "key-A": KEY_A_SERIES, "key-B": KEY_B_SERIES },
          apiKeys: [{ ...PK_KEY_A, exchange: "mt5" }, { ...PK_KEY_B, exchange: "mt5" }],
          weekendMarketByApiKeyId: { "key-A": marker },
        }),
      );
      return computeScenarioStateArgs[computeScenarioStateArgs.length - 1];
    };
    expect(lastCall("closed")).toMatchObject({ weekendMarketById: { "key-A": "closed" }, periodsPerYear: 252 });
    expect(lastCall("open")).toMatchObject({ weekendMarketById: { "key-A": "open" }, periodsPerYear: 365 });
  });

  // -------------------------------------------------------------------------
  // 111-05 (red-team HIGH) — an EXCLUSION-ONLY draft must NOT enable Commit.
  //
  // Repro the dead-end the red team traced: book mode, per-key gate satisfied,
  // NO strategy added → toggle one data source off. That makes the draft dirty
  // (diffCount counts the toggle → the footer shows "1 change"), but
  // `handleCommit` emits ONLY voluntary_add diffs from added strategies — of
  // which there are none — so clicking Commit would hit the F-01 "Nothing to
  // commit" guard. The button must therefore stay DISABLED for an exclusion-only
  // draft, and only become enabled once a committable change (an added strategy)
  // exists. This guards the WIRING: the composer must pass the committable count
  // (addedStrategies.length), NOT the raw diffCount, to the footer.
  // -------------------------------------------------------------------------
  it("111-05 exclusion-only draft (source toggled off, no strategy added) keeps Commit DISABLED; adding a strategy enables it — while the exclusion still shows as a dirty change", () => {
    renderPerKey(makePerKeyPayload());

    const commit = screen.getByTestId(
      "scenario-footer-commit",
    ) as HTMLButtonElement;
    // Clean draft → Commit disabled.
    expect(commit.disabled).toBe(true);

    // Toggle key-B OFF — an exclusion, the ONLY change in the draft.
    const switchB = screen.getByRole("switch", {
      name: "Include OKX — ••••ey-B in projection",
    });
    fireEvent.click(switchB);
    expect(switchB).toHaveAttribute("aria-checked", "false");

    // The exclusion IS a dirty change (CF-05): the footer's dirty chip reflects
    // it, so save / mode-switch-park still treat the draft as dirty…
    expect(screen.getByText(/1 change/i)).toBeInTheDocument();
    // …but it is NOT committable: `handleCommit` would emit zero diffs and hit
    // the F-01 guard, so the button MUST remain disabled (this is the bug —
    // pre-fix the footer gated on diffCount and enabled Commit here).
    expect(commit.disabled).toBe(true);

    // Adding a strategy introduces a committable (voluntary_add) diff → enabled.
    addStrategy({
      id: "strat-111-05",
      name: "Committable Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(commit.disabled).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Review WR-02 (survives CONSTIT-03) — a per-key exclusion must NOT leak
  // across a draft replacement. Under CONSTIT-03 the exclusion lives in
  // `draft.toggleByScopeRef`, so opening a saved scenario (which REPLACES the
  // draft via hydrateFromSaved) adopts that scenario's own per-source state: a
  // saved draft with no key-B exclusion shows key-B included again. The
  // no-cross-scenario-leak invariant now holds via draft replacement rather than
  // an ephemeral-map reset — a stale exclusion can never silently omit a source
  // the user never excluded for THIS scenario.
  // -------------------------------------------------------------------------
  it("review WR-02 opening a saved scenario adopts its own per-source state (a no-exclusion saved draft shows every source included)", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePerKeyPayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    // Exclude key-B.
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    );
    expect(
      screen.getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    ).toHaveAttribute("aria-checked", "false");

    // Open a saved scenario — a valid current-schema draft decodes "ok".
    const validDraft = defaultDraftFromHoldings([
      PK_HOLDING_A,
      PK_HOLDING_B,
    ] as Parameters<typeof defaultDraftFromHoldings>[0]);
    act(() => {
      openSaved?.({ id: "saved-1", name: "Saved scenario", draft: validDraft });
    });

    // The exclusion must NOT carry over — the opened scenario's own draft has no
    // key-B exclusion, and hydrateFromSaved replaces the working draft, so key-B
    // is included again. If a stale exclusion leaked across the replacement this
    // would stay aria-checked "false" and silently omit key-B.
    expect(
      screen.getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    ).toHaveAttribute("aria-checked", "true");
  });

  // -------------------------------------------------------------------------
  // DSRC-03 — all-excluded honest empty + re-include restores
  // -------------------------------------------------------------------------
  it("DSRC-03 excluding every source → EmptyStateCard + null KPIs (never stale); re-including restores the live projection", () => {
    openFigureGate();
    renderPerKey(makePerKeyPayload());

    const liveBefore = lastKpiScenarioMetrics();
    expect(liveBefore?.sharpe).not.toBeNull();

    // Exclude BOTH sources.
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include Binance — Main desk in projection",
      }),
    );
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    );

    // Honest empty card renders with the exact copy (re-homed onto the unified
    // constituent model).
    const emptyCard = screen.getByTestId("scenario-constituent-empty");
    expect(emptyCard).toBeInTheDocument();
    expect(
      screen.getByText("Select at least one source"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Every source is excluded — there's nothing to project\./i,
      ),
    ).toBeInTheDocument();
    // Honest absence — not an error.
    expect(emptyCard.querySelector('[role="alert"]')).toBeNull();

    // Engine returned the all-null / empty-curve degenerate result — KpiStrip
    // gets null KPIs (its degenerate "—" path), NEVER the stale prior number.
    const allOff = lastKpiScenarioMetrics();
    expect(allOff?.sharpe).toBeNull();
    expect(allOff?.twr).toBeNull();
    expect(allOff?.max_drawdown).toBeNull();
    expect(allOff?.equity_curve ?? []).toHaveLength(0);

    // Re-include key A → empty card gone, live projection restored to A-only.
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include Binance — Main desk in projection",
      }),
    );
    expect(
      screen.queryByTestId("scenario-constituent-empty"),
    ).not.toBeInTheDocument();
    const restored = lastKpiScenarioMetrics();
    const aOnly = independentRecompute(["key-A"]);
    expect(restored?.sharpe).toBeCloseTo(aOnly.sharpe as number, 10);
  });

  // -------------------------------------------------------------------------
  // RT1 (review) — an INELIGIBLE key (soft-disconnected: disconnected_at set,
  // is_active still true) keeps its holdings + csv_daily_returns residue, so the
  // allocator-scoped SSR read still carries its series. It is NOT in
  // eligibleApiKeyIds, so it gets no toggle row. The composer must NOT blend it
  // (perKeyAdapterOutput is filtered to eligibleApiKeyIds): otherwise excluding
  // every TOGGLEABLE source would leave an undisclosed, untoggleable key driving
  // the projection — falsely breaking the "exclude all → honest empty" contract.
  // -------------------------------------------------------------------------
  it("RT1 a soft-disconnected ineligible key with holdings + csv residue gets no toggle row and never rides the blend (exclude-all stays honestly empty)", () => {
    // key-C: disconnected_at set (soft-disconnected) → INELIGIBLE, but is_active
    // still true and it retains a $50k holding + a csv-residue series.
    const PK_KEY_C = {
      ...PK_KEY_A,
      id: "key-C",
      exchange: "bybit",
      label: "Disconnected desk",
      disconnected_at: "2026-02-10T00:00:00Z",
    };
    const PK_HOLDING_C = {
      ...PK_HOLDING_A,
      symbol: "SOL",
      venue: "bybit",
      value_usd: 50_000,
      api_key_id: "key-C",
    };
    renderPerKey(
      makePerKeyPayload({
        apiKeys: [PK_KEY_A, PK_KEY_B, PK_KEY_C],
        holdingsSummary: [PK_HOLDING_A, PK_HOLDING_B, PK_HOLDING_C],
        perKeyReturnsByApiKeyId: {
          "key-A": KEY_A_SERIES,
          "key-B": KEY_B_SERIES,
          // Residual series for the soft-disconnected key — present in the
          // allocator-scoped read, but key-C is NOT in eligibleApiKeyIds.
          "key-C": KEY_A_SERIES,
        },
        perKeyDailiesGateSatisfied: true,
        eligibleApiKeyIds: ["key-A", "key-B"],
      }),
    );

    // Only the two ELIGIBLE keys get a constituent row — no row for key-C
    // (Bybit). Rows now live in the unified list, not a separate group.
    const list = screen.getByTestId("scenario-constituent-list");
    expect(
      within(list).getAllByTestId("scenario-constituent-perkey"),
    ).toHaveLength(2);
    expect(
      within(list).queryByRole("switch", { name: /Bybit/i }),
    ).toBeNull();

    // Exclude BOTH toggleable (eligible) sources.
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include Binance — Main desk in projection",
      }),
    );
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    );

    // RT1: with key-C filtered out of the blend, excluding every toggleable
    // source yields the honest-empty card + null KPIs. WITHOUT the
    // eligibleApiKeyIds filter on perKeyAdapterOutput, key-C (weight $50k + csv
    // residue) would keep driving a non-empty projection here — a silent honesty
    // violation. This assertion fails loudly if that filter is ever removed.
    expect(
      screen.getByTestId("scenario-constituent-empty"),
    ).toBeInTheDocument();
    const allOff = lastKpiScenarioMetrics();
    expect(allOff?.sharpe).toBeNull();
    expect(allOff?.twr).toBeNull();
    expect(allOff?.equity_curve ?? []).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // CONSTIT-03 (supersedes Phase-66 CF-05) — a per-key exclusion is now a
  // DRAFT CHANGE. It rides the ONE `toggleByScopeRef` channel every other
  // constituent uses, so it persists with the draft AND counts toward diffCount
  // exactly like an added-strategy toggle. This is the intended supersession of
  // the old "transient / never in the diff" behavior. (Re-including deletes the
  // ref → back to the zero-diff baseline.)
  // -------------------------------------------------------------------------
  it("CONSTIT-03 toggling a per-key source off is a draft change: diffCount increments (persists via toggleByScopeRef); re-including returns to the zero-diff baseline", () => {
    renderPerKey(makePerKeyPayload());

    // Fresh draft seeded from the live book → no diff yet. The Commit button is
    // disabled (diffCount === 0) and the footer reads "No changes yet" (the
    // ScenarioFooter renders that copy in BOTH the count chip and the summary
    // slot at rest, hence getAllByText).
    const commit = screen.getByTestId(
      "scenario-footer-commit",
    ) as HTMLButtonElement;
    expect(screen.getAllByText("No changes yet").length).toBeGreaterThan(0);
    expect(commit.disabled).toBe(true);

    // Exclude a source — CONSTIT-03: this writes `toggleByScopeRef[key]=false`,
    // so it registers as a draft change (diffCount → 1) just like any other
    // constituent toggle. "No changes yet" is gone.
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    );
    expect(screen.queryAllByText("No changes yet")).toHaveLength(0);

    // Re-include (deletes the ref → absent === included) → back to the zero-diff
    // baseline: "No changes yet" returns and Commit disables again. This proves
    // the exclusion lived in the draft (not a cosmetic overlay) and is cleanly
    // reversible without perturbing the added/holding weight set.
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      }),
    );
    expect(screen.getAllByText("No changes yet").length).toBeGreaterThan(0);
    expect(commit.disabled).toBe(true);
  });

  // -------------------------------------------------------------------------
  // DSRC-03 / Pitfall 3 — two per-key units with the same underlying symbol are
  // NOT collapsed (per-key UUIDs are not symbol-keyed); the unit count holds.
  // -------------------------------------------------------------------------
  it("Pitfall 3 two per-key units sharing an underlying symbol are NOT collapsed (count preserved; avg-ρ honest)", () => {
    // Both keys' series are byte-identical AND both holdings are the same symbol
    // (BTC) — a symbol-keyed collapse WOULD merge them. Per-key UUID ids are not
    // in symbolByHoldingId, so they pass through: the engine sees 2 strategies.
    const sharedSeries = PK_DATES.map((date, i) => ({
      date,
      value: [0.01, -0.02, 0.015][i % 3],
    }));
    renderPerKey(
      makePerKeyPayload({
        holdingsSummary: [
          { ...PK_HOLDING_A, symbol: "BTC", venue: "binance" },
          { ...PK_HOLDING_B, symbol: "BTC", venue: "okx" },
        ],
        perKeyReturnsByApiKeyId: {
          "key-A": sharedSeries,
          "key-B": sharedSeries,
        },
      }),
    );
    const sm = lastKpiScenarioMetrics();
    // Two distinct per-key units survived the collapse → 2×2 correlation matrix.
    expect(Object.keys(sm?.correlation_matrix ?? {})).toHaveLength(2);
  });

  // -------------------------------------------------------------------------
  // DSRC-02 (a11y) — per-row aria-label + aria-checked state, now on unified-list
  // constituent rows (no separate group).
  // -------------------------------------------------------------------------
  it("DSRC-02 a11y each per-key toggle carries aria-label + aria-checked in the unified list, and excluded flips aria-checked", () => {
    renderPerKey(makePerKeyPayload());

    const list = screen.getByTestId("scenario-constituent-list");
    const switchA = within(list).getByRole("switch", {
      name: "Include Binance — Main desk in projection",
    });
    const switchB = within(list).getByRole("switch", {
      name: "Include OKX — ••••ey-B in projection",
    });
    // Default included.
    expect(switchA).toHaveAttribute("aria-checked", "true");
    expect(switchB).toHaveAttribute("aria-checked", "true");

    // Exclude A → its aria-checked flips, B stays included.
    fireEvent.click(switchA);
    expect(switchA).toHaveAttribute("aria-checked", "false");
    expect(switchB).toHaveAttribute("aria-checked", "true");
  });

  // =========================================================================
  // Phase 111 / CONSTIT-01/02/03 — the three named intent groups for the
  // composer reshape. These pin the unified-list model directly (rather than
  // via the pre-existing DSRC honesty tests), across all four badge variants
  // and the shared toggle channel.
  // =========================================================================

  /** A BOOK catalog strategy (so adding it needs no lazy fetch) carrying the
   *  given presentation provenance on `strategy.trust_tier` / `is_composite`. */
  function bookStratWithProvenance(
    id: string,
    name: string,
    prov: { trust_tier?: string | null; is_composite?: boolean },
  ) {
    const base = catalogStrategy(id, name, KEY_A_SERIES);
    return {
      ...base,
      strategy: { ...base.strategy, ...prov },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
  }

  describe("unified constituent list", () => {
    it("renders every source as ONE row in a single list — per-key + added interleaved, NO separate Data-Sources section", () => {
      renderPerKey(
        makePerKeyPayload({
          strategies: [bookStratWithProvenance("uni-added", "Uni Added", {})],
        }),
      );
      addStrategy({
        id: "uni-added",
        name: "Uni Added",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });

      // Exactly ONE unified constituent list.
      expect(screen.getAllByTestId("scenario-constituent-list")).toHaveLength(1);
      const list = screen.getByTestId("scenario-constituent-list");
      // Per-key sources AND the added strategy are rows in the SAME list.
      expect(
        within(list).getAllByTestId("scenario-constituent-perkey"),
      ).toHaveLength(2);
      expect(
        within(list).getAllByTestId("scenario-constituent-added"),
      ).toHaveLength(1);
      // The separate "Data sources" section/group is DELETED.
      expect(
        screen.queryByRole("group", { name: "Data sources" }),
      ).not.toBeInTheDocument();
    });

    // Phase 170 (2026-09-27, N-SCN item (d)): the fixed-anatomy member rows
    // scroll inside one labelled focusable region instead of widening the page.
    // RED at HEAD — the ul has no ResponsiveTable ancestor.
    it("wraps the constituent list in a focusable region named Strategies and weights", () => {
      renderPerKey(makePerKeyPayload());
      const list = screen.getByTestId("scenario-constituent-list");
      const region = screen.getByRole("region", {
        name: /^Strategies and weights/,
      });
      expect(region).toContainElement(list);
      expect(region.tabIndex).toBe(0);
      // Phase 315: one fixed line only where the card has room for it. Below that
      // the fields wrap under the name, because the weight field lay out of view.
      expect(region.className).toContain("@container");
      expect(list.className).toMatch(/(^| )@3xl:min-w-max( |$)/);
      expect(list.className).not.toMatch(/(^| )min-w-max( |$)/);
      const weight = within(list).getAllByLabelText(/ weight$/)[0];
      expect(weight.parentElement).toHaveTextContent(/^Weight/);
      expect(list.className).toContain("grid");
      expect(list.className).toContain("gap-2");
    });

    it("keeps both column-header strips inside the same list as the rows", () => {
      renderPerKey(
        makePerKeyPayload({
          strategies: [bookStratWithProvenance("hdr-added", "Hdr Added", {})],
        }),
      );
      addStrategy({
        id: "hdr-added",
        name: "Hdr Added",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });
      const list = screen.getByTestId("scenario-constituent-list");
      expect(list).toContainElement(
        screen.getByTestId("scenario-perkey-header"),
      );
      expect(list).toContainElement(
        screen.getByTestId("scenario-added-header"),
      );
    });
  });

  describe("provenance badge", () => {
    it("per-key rows badge api_verified by construction", () => {
      renderPerKey(makePerKeyPayload());
      const list = screen.getByTestId("scenario-constituent-list");
      const rows = within(list).getAllByTestId("scenario-constituent-perkey");
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(within(row).getByTestId("trust-tier-label")).toHaveAttribute(
          "data-trust-tier",
          "api_verified",
        );
      }
    });

    it("added rows badge the derived variant (csv / composite) and show NO badge when provenance is null", () => {
      renderPerKey(
        makePerKeyPayload({
          strategies: [
            bookStratWithProvenance("added-csv", "Added CSV", {
              trust_tier: "csv_uploaded",
            }),
            bookStratWithProvenance("added-comp", "Added Comp", {
              is_composite: true,
            }),
            bookStratWithProvenance("added-none", "Added None", {}),
          ],
        }),
      );
      for (const id of ["added-csv", "added-comp", "added-none"]) {
        addStrategy({
          id,
          name: id,
          markets: ["binance"],
          strategy_types: ["momentum"],
        });
      }
      const list = screen.getByTestId("scenario-constituent-list");
      const rowOf = (id: string) =>
        list.querySelector(`[data-scope-ref="${id}"]`) as HTMLElement;

      // csv_uploaded tier → its badge variant.
      expect(
        within(rowOf("added-csv")).getByTestId("trust-tier-label"),
      ).toHaveAttribute("data-trust-tier", "csv_uploaded");
      // is_composite === true → the 4th composite variant (composite > tier).
      expect(
        within(rowOf("added-comp")).getByTestId("trust-tier-label"),
      ).toHaveAttribute("data-trust-tier", "composite");
      // No tier, not composite → honest absence: NO badge.
      expect(
        within(rowOf("added-none")).queryByTestId("trust-tier-label"),
      ).toBeNull();
    });
  });

  describe("shared toggle", () => {
    it("per-key + added rows toggle through the SAME switch mechanism; a per-key toggle leaves added weights byte-identical (Phase 112 fence)", () => {
      renderPerKey(
        makePerKeyPayload({
          strategies: [
            bookStratWithProvenance("shared-add", "Shared Add", {}),
          ],
        }),
      );
      addStrategy({
        id: "shared-add",
        name: "Shared Add",
        markets: ["binance"],
        strategy_types: ["momentum"],
      });

      const list = screen.getByTestId("scenario-constituent-list");
      // Both row kinds expose a role="switch" toggle inside the one list.
      const perKeySwitch = within(list).getByRole("switch", {
        name: "Include OKX — ••••ey-B in projection",
      });
      const addedSwitch = within(list).getByRole("switch", {
        name: /Toggle Shared Add on\/off/i,
      });
      expect(perKeySwitch).toBeInTheDocument();
      expect(addedSwitch).toBeInTheDocument();

      // The added weight BEFORE a per-key toggle. With CR-01 (Phase 112 review)
      // the added row now displays its NORMALIZED blend share (same basis as the
      // per-key rows), not the raw stored weightOverride. Book key-A $70k / key-B
      // $30k + shared-add stored weight 1/3 → engine masses 0.7 / 0.3 / 0.3333,
      // Σ 1.3333 → shared-add blend share 0.250.
      const shareBefore = (
        screen.getByLabelText("Shared Add weight") as HTMLInputElement
      ).value;
      expect(shareBefore).toBe("0.250");

      // Toggling a per-key source flips the shared toggleByScopeRef channel…
      fireEvent.click(perKeySwitch);
      expect(perKeySwitch).toHaveAttribute("aria-checked", "false");

      // …and the added row's DISPLAYED share honestly re-normalizes: excluding
      // key-B shrinks the denominator to 0.7 + 0.3333 = 1.0333, so shared-add's
      // share rises to 0.3333 / 1.0333 = 0.323. This is honest (an exclusion
      // shrinks the blend basis), NOT a rescale of the stored weightOverride.
      const shareExcluded = (
        screen.getByLabelText("Shared Add weight") as HTMLInputElement
      ).value;
      expect(shareExcluded).toBe("0.323");

      // The TRUE fence — togglePerKeySource never rescales the STORED added
      // weightOverride (weight editing is Phase 112): re-including key-B restores
      // the exact pre-toggle blend share. A stored-weight rescale would not
      // round-trip.
      fireEvent.click(perKeySwitch);
      expect(perKeySwitch).toHaveAttribute("aria-checked", "true");
      const shareRestored = (
        screen.getByLabelText("Shared Add weight") as HTMLInputElement
      ).value;
      expect(shareRestored).toBe(shareBefore);
    });
  });
});

// ===========================================================================
// Phase 112 · Plan 00 (Wave 0 RED scaffold) — WEIGHTS-01/02 per-key row inputs.
//
// The per-key constituent rows carry NO weight/leverage inputs today (the
// "Phase 112 fence" at ScenarioComposer.tsx:4847-4850). Phase 112 extends the
// SAME weight + leverage inputs the added rows already render onto the per-key
// rows, keyed by api_key_id (the engine unit id). Every test below FAILS on the
// current tree because those inputs do not exist yet — the failure is a
// missing-element query, never a harness/import crash.
//
// Fixture: two eligible per-key sources (equity 60k / 40k → merged equity shares
// 0.6 / 0.4) and one added strategy A carrying weightOverride 0.5. Mixed engine
// mass = 0.6 + 0.4 + 0.5 = 1.5 → effective shares K1 0.4, K2 0.2667, A 0.3333.
// ===========================================================================
describe("ScenarioComposer — Phase 112 per-key weights + leverage (RED scaffold)", () => {
  const K1 = "pk-112-k1"; // per-key unit id (api_key_id)
  const K2 = "pk-112-k2"; // per-key unit id (api_key_id)
  const A_ID = "strat-112-a"; // added strategy id

  // ≥10 points so the engine clears its n<10 floor; two materially different
  // series so a leverage edit on one moves the blend volatility.
  const P112_DATES = Array.from({ length: 14 }, (_, i) =>
    `2026-03-${String(i + 1).padStart(2, "0")}`,
  );
  const K1_SERIES = P112_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const K2_SERIES = P112_DATES.map((date, i) => ({
    date,
    value: [-0.02, 0.03, -0.04, 0.02, -0.01][i % 5],
  }));
  const A_SERIES = P112_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.008, 0.012][i % 3],
  }));

  const SWITCH_K1 = `Include Binance — ${K1} in projection`;

  function make112Payload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([
        { id: K1, returns: K1_SERIES, valueUsd: 60_000 },
        { id: K2, returns: K2_SERIES, valueUsd: 40_000 },
      ]),
      apiKeys: [winApiKey(K1), winApiKey(K2)],
      strategies: [catalogStrategy(A_ID, "Strat A 112", A_SERIES)],
    });
  }

  function render112() {
    render(
      <ScenarioComposer
        payload={make112Payload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  /** Add A and pin its weight to 0.5 so the mixed engine mass is 1.5 (the
   *  effective-share fixture). The added-row weight input EXISTS today. */
  function addAWithWeightHalf() {
    addStrategy({
      id: A_ID,
      name: "Strat A 112",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const wA = document.getElementById(`weight-${A_ID}`) as HTMLInputElement;
    act(() => {
      fireEvent.change(wA, { target: { value: "0.5" } });
    });
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // (a-weight) [112-01 — GREEN] — each per-key row renders a weight input (min 0),
  // disabled when the row is excluded. Split from the original combined (a) so
  // Plan 01 (weights) exits with zero unexpected reds; the leverage half below
  // stays RED for Plan 02. Weight input keyed by api_key_id (the engine unit id).
  it("(a-weight) — each per-key row renders a weight input (min 0), disabled when excluded", () => {
    render112();
    const list = screen.getByTestId("scenario-constituent-list");
    expect(
      within(list).getAllByTestId("scenario-constituent-perkey"),
    ).toHaveLength(2);

    const w1 = document.getElementById(`weight-${K1}`) as HTMLInputElement | null;
    expect(w1).not.toBeNull();
    expect(w1!.getAttribute("min")).toBe("0");

    // Excluding the row disables the weight input (the added-row disabled
    // contract, mirrored onto per-key rows).
    fireEvent.click(screen.getByRole("switch", { name: SWITCH_K1 }));
    expect(
      (document.getElementById(`weight-${K1}`) as HTMLInputElement).disabled,
    ).toBe(true);
  });

  // (a-leverage) [112-02 — RED] — each per-key row renders a leverage input
  // bounded [0, MAX_LEVERAGE], disabled when excluded. Stays RED until Plan 02
  // adds the per-key leverage input; Plan 01 renders only the weight input.
  it("(a-leverage) RED — each per-key row renders a leverage input bounded [0, MAX_LEVERAGE], disabled when excluded", () => {
    render112();
    const l1 = document.getElementById(
      `leverage-${K1}`,
    ) as HTMLInputElement | null;
    // The RED assertions — the per-key leverage input does not exist yet (Plan 02).
    expect(l1).not.toBeNull();
    expect(l1!.getAttribute("min")).toBe("0");
    expect(l1!.getAttribute("max")).toBe(String(MAX_LEVERAGE));

    fireEvent.click(screen.getByRole("switch", { name: SWITCH_K1 }));
    expect(
      (document.getElementById(`leverage-${K1}`) as HTMLInputElement).disabled,
    ).toBe(true);
  });

  // (b) — typing a per-key weight renormalizes over the ENGINE-unit basis
  // {K1,K2,A}, sum 1. The typed value is honored and the OTHER two engine units
  // scale proportionally by their blend share.
  //
  // Numbers re-derived for CR-01 (Phase 112 review). Pre-fix, addAWithWeightHalf's
  // A edit routed through the legacy `setWeightOverride` (whose `enabledIdsOf`
  // basis excludes the per-key units), leaving projectionState = {K1:0.6, K2:0.4,
  // A:0.5} (raw equity vs a fraction) → blend shares 0.4 / 0.2667 / 0.3333; typing
  // 0.3 into K1 then scaled the other two over the remaining 0.7 → 0.3111 / 0.3889.
  // That state was the BUG: the added row's typed 0.5 was NOT the honest blend
  // share (0.3333). Post-fix BOTH edits route through the engine basis:
  //   1. addAWithWeightHalf (A → 0.5): pre-edit projectionState = {K1:0.6, K2:0.4,
  //      A:0.3333 (the 1/3 default a 3rd add seeds)} → blend {K1:0.45, K2:0.30,
  //      A:0.25}. otherSum(K1,K2)=0.75, remaining 0.5, scale 0.6667 →
  //      vector {A:0.5, K1:0.3, K2:0.2}, sum 1. weightOverrides now K1 0.3 / K2 0.2
  //      / A 0.5, so blend {K1:0.3, K2:0.2, A:0.5}.
  //   2. typing 0.3 into K1: otherSum(K2,A)=0.7, remaining 0.7, scale 1.0 →
  //      vector {K1:0.3, K2:0.2, A:0.5} (identity — K1 was already 0.3).
  // Honest result: K1 0.300 / K2 0.200 / A 0.500, sum 1. The A=0.500 assertion is
  // exactly CR-01's contract — the added row's typed 0.5 IS its honest blend
  // share. RED-proof: pre-fix this yields K2 0.3111 / A 0.3889 (added edit not
  // honored), so the new numbers fail against the `isPerKeyEdit`-gated code.
  it("(b) — typing 0.3 into K1's weight renormalizes the mixed basis: K1 0.300 / K2 0.200 / A 0.500, sum 1", () => {
    render112();
    addAWithWeightHalf();

    const w1 = document.getElementById(`weight-${K1}`) as HTMLInputElement | null;
    expect(w1).not.toBeNull();
    act(() => {
      fireEvent.change(w1!, { target: { value: "0.3" } });
    });

    const wv1 = document.getElementById(`weight-${K1}`) as HTMLInputElement;
    const wv2 = document.getElementById(`weight-${K2}`) as HTMLInputElement;
    const wvA = document.getElementById(`weight-${A_ID}`) as HTMLInputElement;
    expect(Number(wv1.value)).toBeCloseTo(0.3, 3);
    expect(Number(wv2.value)).toBeCloseTo(0.2, 3);
    expect(Number(wvA.value)).toBeCloseTo(0.5, 3);
    expect(
      Number(wv1.value) + Number(wv2.value) + Number(wvA.value),
    ).toBeCloseTo(1, 3);
  });

  // (b2) CR-01 (Phase 112 review) — editing an ADDED weight in a mixed per-key +
  // added book honors the typed value: it renders as its blend share and the
  // mixed {per-key + added} set sums to 1. Pre-fix, an added edit fell to the
  // legacy `setWeightOverride`, whose `enabledIdsOf` basis excludes the per-key
  // units, so the typed 0.5 competed against raw per-key equity dollars and
  // rendered ~0% while the set sum drifted off 1 (CR-01 failures A/B). RED-proof:
  // against the pre-fix `isPerKeyEdit = usePerKeySources && !addedIdSet.has(ref)`
  // gate this fails — A's input shows ~0.001, not 0.5.
  it("(b2) CR-01 — editing an added weight in a mixed book renders the typed value as its blend share; the mixed set sums to 1", () => {
    render112();
    addStrategy({
      id: A_ID,
      name: "Strat A 112",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    const wA = document.getElementById(`weight-${A_ID}`) as HTMLInputElement | null;
    expect(wA).not.toBeNull();
    act(() => {
      fireEvent.change(wA!, { target: { value: "0.5" } });
    });

    const wv1 = document.getElementById(`weight-${K1}`) as HTMLInputElement;
    const wv2 = document.getElementById(`weight-${K2}`) as HTMLInputElement;
    const wvA = document.getElementById(`weight-${A_ID}`) as HTMLInputElement;
    // A's typed 0.5 IS its honest blend share (not swamped by raw equity dollars).
    expect(Number(wvA.value)).toBeCloseTo(0.5, 3);
    // The two untouched per-key rows keep the remaining 0.5, split by their
    // pre-edit blend shares (0.45 / 0.30 over 0.75 → 0.3 / 0.2), sum to 1.
    expect(Number(wv1.value)).toBeCloseTo(0.3, 3);
    expect(Number(wv2.value)).toBeCloseTo(0.2, 3);
    expect(
      Number(wv1.value) + Number(wv2.value) + Number(wvA.value),
    ).toBeCloseTo(1, 3);
  });

  // (RT-01) [Phase 112 red team] — a SOLE selected per-key unit is trivially 100%.
  // Typing any 0 ≤ w < 1 into it must be REFUSED with a visible message and stamp
  // NO weight override, so re-including the excluded key restores the DEFAULT
  // raw-equity blend. Pre-fix the vector {K1:0} renormalized over the single-unit
  // basis lifted K1 to 1.0 and applyWeightOverrides persisted
  // userWeightOverrides[K1]=1.0 — a poisoned override that silently drifted the
  // re-included blend to 0.714 / 0.286. RED-proof: pre-fix the re-include assertion
  // reads 0.714 / 0.286, not 0.600 / 0.400 (and no commit-error is shown).
  it("(RT-01) — typing 0 into the SOLE selected per-key unit is refused (no poisoned 1.0 override); re-including the other key restores the 0.6/0.4 default", () => {
    render112();
    // Exclude K2 → K1 is the sole selected engine unit (no added strategy present).
    act(() => {
      fireEvent.click(
        screen.getByRole("switch", {
          name: `Include Binance — ${K2} in projection`,
        }),
      );
    });
    const w1 = document.getElementById(`weight-${K1}`) as HTMLInputElement;
    // A sole unit's honest display IS 1.000 (100% of the selected mass).
    expect(Number(w1.value)).toBeCloseTo(1, 3);
    // Type 0 — must be refused (visible message, nothing written).
    act(() => {
      fireEvent.change(w1, { target: { value: "0" } });
    });
    expect(
      screen.getByTestId("scenario-commit-error").textContent,
    ).toMatch(/single constituent is always 100%/i);
    // Unchanged (the refused edit wrote nothing).
    expect(
      Number(
        (document.getElementById(`weight-${K1}`) as HTMLInputElement).value,
      ),
    ).toBeCloseTo(1, 3);
    // Re-include K2. With NO override stamped on K1 both ride raw equity → the
    // default 0.6 / 0.4 blend. (Pre-fix K1's poisoned 1.0 override → 0.714 / 0.286.)
    act(() => {
      fireEvent.click(
        screen.getByRole("switch", {
          name: `Include Binance — ${K2} in projection`,
        }),
      );
    });
    expect(
      Number(
        (document.getElementById(`weight-${K1}`) as HTMLInputElement).value,
      ),
    ).toBeCloseTo(0.6, 3);
    expect(
      Number(
        (document.getElementById(`weight-${K2}`) as HTMLInputElement).value,
      ),
    ).toBeCloseTo(0.4, 3);
  });

  // (RT-02) [Phase 112 red team] — with EVERY per-key source excluded, the added
  // row's DISPLAY basis must equal the EDIT basis. No selected per-key engine unit
  // remains → the edit path (legacy setWeightOverride) stores the RAW typed 0.5, so
  // the input must DISPLAY 0.5 — never the normalized 1.000 the old
  // `perKeySources.length > 0` display switch showed (a controlled-input desync
  // where re-typing the displayed 1.000 silently overwrote the 0.5). RED-proof:
  // pre-fix the added input reads 1.000, not 0.500.
  it("(RT-02) — all per-key excluded + one added: the added input DISPLAYS the raw typed 0.5, not a normalized 1.000", () => {
    render112();
    addStrategy({
      id: A_ID,
      name: "Strat A 112",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    // Exclude BOTH per-key sources → no selected per-key engine unit remains.
    act(() => {
      fireEvent.click(
        screen.getByRole("switch", {
          name: `Include Binance — ${K1} in projection`,
        }),
      );
      fireEvent.click(
        screen.getByRole("switch", {
          name: `Include Binance — ${K2} in projection`,
        }),
      );
    });
    const wA = document.getElementById(`weight-${A_ID}`) as HTMLInputElement;
    act(() => {
      fireEvent.change(wA, { target: { value: "0.5" } });
    });
    // Display basis == edit basis: raw 0.5, NOT the normalized 1.000.
    const shownA = document.getElementById(`weight-${A_ID}`) as HTMLInputElement;
    expect(Number(shownA.value)).toBeCloseTo(0.5, 3);
    // Re-typing the displayed value reproduces the stored value (no snap-drift).
    act(() => {
      fireEvent.change(shownA, { target: { value: shownA.value } });
    });
    expect(
      Number(
        (document.getElementById(`weight-${A_ID}`) as HTMLInputElement).value,
      ),
    ).toBeCloseTo(0.5, 3);
  });

  // (c) RED — setting K1's leverage to 2 re-derives the blend (wᵢ·Lᵢ·rᵢ), moving a
  // projection-derived KPI vs the 1× baseline. Fails today: the per-key leverage
  // input does not exist.
  it("(c) RED — setting K1's leverage to 2 moves the projection volatility vs the 1× baseline", () => {
    openFigureGate();
    render112();
    const beforeVol = lastKpiScenarioMetrics()?.volatility;
    expect(beforeVol).toBeTypeOf("number");

    const l1 = document.getElementById(
      `leverage-${K1}`,
    ) as HTMLInputElement | null;
    // RED — no per-key leverage input yet.
    expect(l1).not.toBeNull();
    act(() => {
      fireEvent.change(l1!, { target: { value: "2" } });
    });
    expect(lastKpiScenarioMetrics()?.volatility).not.toBe(beforeVol);
  });

  // (d) RED — a typed per-key weight survives an exclude → re-include cycle
  // (preserve-and-restore, Open Question 2; togglePerKeySource never touches
  // weightOverrides). Fails today: the per-key weight input does not exist.
  it("(d) RED — a typed per-key weight is preserved across exclude → re-include", () => {
    render112();
    const w1 = document.getElementById(`weight-${K1}`) as HTMLInputElement | null;
    // RED — no per-key weight input yet.
    expect(w1).not.toBeNull();
    act(() => {
      fireEvent.change(w1!, { target: { value: "0.3" } });
    });

    // Exclude K1, then re-include it.
    fireEvent.click(screen.getByRole("switch", { name: SWITCH_K1 }));
    fireEvent.click(screen.getByRole("switch", { name: SWITCH_K1 }));

    const restored = document.getElementById(
      `weight-${K1}`,
    ) as HTMLInputElement;
    expect(Number(restored.value)).toBeCloseTo(0.3, 3);
  });

  // (WR-01) Phase 112 review — a per-key-only weight edit must dirty the draft so
  // the book→blank entry-mode switch routes through the unsaved-changes
  // confirmation instead of silently wiping the in-progress edit. Pre-fix,
  // diffCount ignored per-key weight edits (the `!== true` + `defaultWeight ==
  // null` guards both skipped an included-by-absence per-key ref), so diffCount
  // stayed 0 and `handleEntryModeSelect` flipped the mode with no modal (the
  // silent wipe). RED-proof: against the pre-fix diffCount this fails — no
  // confirmation modal opens, so the `getByText` throws.
  it("(WR-01) a per-key-only weight edit opens the reset confirmation on a book→blank switch (no silent wipe)", () => {
    render112();
    // Edit ONE per-key weight — no add, no toggle. This is the exact gesture
    // that pre-fix left invisible to diffCount.
    act(() => {
      fireEvent.change(
        document.getElementById(`weight-${K1}`) as HTMLInputElement,
        { target: { value: "0.3" } },
      );
    });

    // Switch book → blank with the (now-dirty) draft.
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));

    // The reset confirmation opens (the SAME modal the footer Reset uses) and the
    // mode does NOT flip until the user confirms — the per-key edit is protected.
    expect(
      screen.getByText(/Discard your scenario draft\?/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: /From my allocation/i }),
    ).toHaveAttribute("aria-checked", "true");
  });

  // --- Plan 02 Task 3: derived read-only notional column + honesty caveat ---

  /** The notional cell (read-only text) for a given constituent row, scoped by
   *  data-scope-ref so the assertion targets the intended row. */
  function notionalCellFor(ref: string): HTMLElement | null {
    return document.querySelector(
      `[data-scope-ref="${ref}"] [data-testid="scenario-constituent-notional"]`,
    );
  }

  /** An ADDED-only render (no live book → usePerKeySources false → no book
   *  equity), used to prove the notional falls to an em-dash, never $0. */
  function renderAddedOnly() {
    render(
      <ScenarioComposer
        payload={makePayload({
          holdingsSummary: [],
          apiKeys: [],
          eligibleApiKeyIds: [],
          perKeyReturnsByApiKeyId: {},
          strategies: [catalogStrategy(A_ID, "Strat A 112", A_SERIES)],
        })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  // (e) — the derived notional column reads equity × blend-share × leverage as
  // read-only TEXT (locked decision 1: notional is NEVER a weight input). With
  // book equity 100000 (K1 60000 / K2 40000), K1 weight 0.3 and K1 leverage 2 →
  // K1 notional = 0.3 × 100000 × 2; the unlevered K2 = 0.7 × 100000 × 1.
  it("(e) — the per-key notional cell renders equity × share × leverage as read-only text", () => {
    render112();
    act(() => {
      fireEvent.change(
        document.getElementById(`weight-${K1}`) as HTMLInputElement,
        { target: { value: "0.3" } },
      );
    });
    act(() => {
      fireEvent.change(
        document.getElementById(`leverage-${K1}`) as HTMLInputElement,
        { target: { value: "2" } },
      );
    });

    const k1Cell = notionalCellFor(K1);
    const k2Cell = notionalCellFor(K2);
    expect(k1Cell).not.toBeNull();
    // Structural lock: notional is TEXT, never an <input> (never a weight input).
    expect(k1Cell!.tagName).not.toBe("INPUT");
    expect(k1Cell!.querySelector("input")).toBeNull();

    // Review round 2 F5 — the VISIBLE text is unchanged (`toBe` → `toContain`
    // is not a weakening here): the cell now also carries an `sr-only` column
    // name, because both column-label strips are `aria-hidden` and a screen
    // reader was announcing a bare "$60K" with no idea which of five numeric
    // columns it came from. `textContent` includes sr-only text by design.
    // The visible figure is still pinned exactly, and the name is asserted
    // alongside it so this test cannot pass on a cell that lost either.
    expect(k1Cell!.textContent).toContain(formatCurrency(0.3 * 100_000 * 2));
    expect(k2Cell!.textContent).toContain(formatCurrency(0.7 * 100_000 * 1));
    expect(within(k1Cell!).getByText(`${K1} notional.`)).toBeInTheDocument();
    expect(within(k2Cell!).getByText(`${K2} notional.`)).toBeInTheDocument();
  });

  // (f) — with NO book equity (added-only mode) the notional is non-derivable, so
  // every notional cell shows the em-dash `—` (DESIGN.md Numbers Contract), never
  // a fabricated $0.
  //
  // Phase 152 SCEN-04 relaxed the equality to `toContain`: the added row's
  // em-dash now carries an sr-only sentence explaining WHY it is non-derivable,
  // so the cell's textContent is "—" plus that sentence. The assertion's INTENT
  // is unchanged and still falsifiable — a fabricated $0 or a real dollar figure
  // fails both lines below. The sentence itself is pinned by the
  // "SCEN-04 honest notional" block.
  it("(f) — added-only mode (no book equity) renders the notional as an em-dash, never $0", () => {
    renderAddedOnly();
    addStrategy({
      id: A_ID,
      name: "Strat A 112",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    const cell = notionalCellFor(A_ID);
    expect(cell).not.toBeNull();
    expect(cell!.textContent).toContain("—");
    expect(cell!.textContent).not.toMatch(/\$/);
  });

  // (g) — the leverage-invariance honesty caveat renders exactly when a selected
  // row is levered (L ≠ 1), and is absent when every row is at 1×.
  it("(g) — the leverage-invariance caveat renders only when a selected row is levered", () => {
    render112();
    expect(
      screen.queryByTestId("scenario-leverage-invariance-note"),
    ).toBeNull();

    act(() => {
      fireEvent.change(
        document.getElementById(`leverage-${K1}`) as HTMLInputElement,
        { target: { value: "2" } },
      );
    });
    expect(
      screen.queryByTestId("scenario-leverage-invariance-note"),
    ).not.toBeNull();
  });
});

// ===========================================================================
// Phase 113 · Plan 00 (Wave 0 RED scaffold) — WEIGHTS-03 Target-max-DD mode.
//
// Phase 113 adds a per-row MODE TOGGLE (Leverage | Target max-DD, default
// Leverage). In Target mode the allocator types a max-drawdown target and the
// client-side solver back-solves the SLEEVE's own leverage (founder lock), keeps
// the derived L visible read-only, shows the resulting PORTFOLIO max-DD, and
// renders honest infeasible states. Every test below FAILS on the current tree
// because the pinned identifiers (`scenario-leverage-mode-toggle`, `target-dd-*`,
// `scenario-target-dd-state`, `scenario-target-dd-portfolio-note`) do NOT exist
// yet — the failure is a missing-element query (assertion), never a crash. Each
// test LEADS with `expect(<queryByTestId>).not.toBeNull()` so the RED is a clean
// assertion; the happy-path continuation flips green when Plan 113-03 lands.
//
// Fixture: two eligible per-key sources. K1 carries a founder-style series (one
// −5% day among zeros → sleeve base max-DD 5% → target 20% solves to L≈4×,
// confirmed against the frozen engine). K2 is a mild all-positive series.
// ===========================================================================
describe("ScenarioComposer — Phase 113 Target max-DD mode (RED scaffold)", () => {
  const K1 = "pk-113-k1"; // per-key unit id (api_key_id) — has a real drawdown
  const K2 = "pk-113-k2"; // per-key unit id (api_key_id) — mild, no drawdown

  const P113_DATES = Array.from({ length: 14 }, (_, i) =>
    `2026-05-${String(i + 1).padStart(2, "0")}`,
  );
  // One −5% day among zeros → sleeve |dd(L)| = 0.05·L → base 5%, target 20% → 4×.
  const K1_SERIES = P113_DATES.map((date, i) => ({
    date,
    value: i === 6 ? -0.05 : 0,
  }));
  const K2_SERIES = P113_DATES.map((date, i) => ({
    date,
    value: [0.001, 0.002, 0.0015][i % 3],
  }));

  function make113Payload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([
        { id: K1, returns: K1_SERIES, valueUsd: 60_000 },
        { id: K2, returns: K2_SERIES, valueUsd: 40_000 },
      ]),
      apiKeys: [winApiKey(K1), winApiKey(K2)],
    });
  }

  function render113() {
    render(
      <ScenarioComposer
        payload={make113Payload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  // -------------------------------------------------------------------------
  // 151 UAT — the INFEASIBILITY fixture, forced by the leverage cap moving
  // 10 → 200.
  //
  // K1's series (one −5% day among zeros) gives |dd(L)| = 0.05·L, so under the
  // OLD 10× ceiling a 99% target was genuinely unreachable (dd caps at 50%).
  // Under a 200× ceiling that same series RUINS at L=20 (wealth 1 − 0.05·20 =
  // 0), the solver ruin-clamps its domain just below it, and |dd| there is
  // ~99.95% — so every target in (0,1) is now reachable and the old fixture can
  // no longer express infeasibility at all. That is the intended consequence of
  // the founder's decision, not a regression.
  //
  // K1_SHALLOW keeps the SHAPE (one down day among zeros) and only scales the
  // magnitude: a single −0.05% day → |dd(L)| = 0.0005·L → 10% at the 200×
  // ceiling, with no ruin anywhere in the domain (wealth stays 0.9). A 99%
  // target is therefore honestly unreachable, and the tests keep testing the
  // thing they were written to test.
  // -------------------------------------------------------------------------
  const K1_SHALLOW = P113_DATES.map((date, i) => ({
    date,
    value: i === 6 ? -0.0005 : 0,
  }));

  function render113Shallow() {
    render(
      <ScenarioComposer
        payload={makePayload({
          ...perKeyBook([
            { id: K1, returns: K1_SHALLOW, valueUsd: 60_000 },
            { id: K2, returns: K2_SERIES, valueUsd: 40_000 },
          ]),
          apiKeys: [winApiKey(K1), winApiKey(K2)],
        })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  /** The constituent row element for a per-key ref (carries data-scope-ref). */
  function rowByRef(ref: string): HTMLElement {
    const el = document.querySelector(
      `[data-scope-ref="${ref}"]`,
    ) as HTMLElement | null;
    expect(el).not.toBeNull();
    return el!;
  }

  /** Every weight input's value across ALL rows (the landmine non-regression
   *  snapshot — the solve must write LEVERAGE only, never a weight). */
  function allWeightValues(): Record<string, string> {
    const out: Record<string, string> = {};
    document
      .querySelectorAll<HTMLInputElement>('input[id^="weight-"]')
      .forEach((el) => {
        out[el.id] = el.value;
      });
    return out;
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // (h) DEFAULT-LEVERAGE — every per-key row renders the mode toggle at
  // data-mode="leverage"; the target input is ABSENT in Leverage mode; the
  // existing leverage input is editable (no readOnly). RED: the toggle testid does
  // not exist yet.
  it("(h) RED — each row renders the mode toggle at data-mode='leverage'; no target input; leverage editable", () => {
    render113();
    const toggle = within(rowByRef(K1)).queryByTestId(
      "scenario-leverage-mode-toggle",
    );
    expect(toggle).not.toBeNull(); // RED — the toggle does not exist yet.
    expect(toggle!.getAttribute("data-mode")).toBe("leverage");

    // The target input is absent while in Leverage mode.
    expect(document.getElementById(`target-dd-${K1}`)).toBeNull();

    // The Phase-112 leverage input still renders and is editable (not readOnly).
    const lev = document.getElementById(
      `leverage-${K1}`,
    ) as HTMLInputElement | null;
    expect(lev).not.toBeNull();
    expect(lev!.readOnly).toBe(false);
  });

  // (i) TARGET MODE — clicking the toggle flips data-mode to "target", reveals the
  // target input, and makes the derived leverage input readOnly while keeping it
  // VISIBLE with a value (founder lock: derived L stays visible read-only). RED:
  // the toggle does not exist.
  it("(i) RED — clicking the toggle flips to Target mode: target input revealed, leverage input read-only + still visible", () => {
    render113();
    const toggle = within(rowByRef(K1)).queryByTestId(
      "scenario-leverage-mode-toggle",
    );
    expect(toggle).not.toBeNull(); // RED
    act(() => {
      fireEvent.click(toggle!);
    });

    expect(
      within(rowByRef(K1))
        .getByTestId("scenario-leverage-mode-toggle")
        .getAttribute("data-mode"),
    ).toBe("target");

    // The target input appears (percent units).
    expect(document.getElementById(`target-dd-${K1}`)).not.toBeNull();

    // The derived leverage stays VISIBLE, now read-only (never hidden).
    const lev = document.getElementById(
      `leverage-${K1}`,
    ) as HTMLInputElement | null;
    expect(lev).not.toBeNull();
    expect(lev!.value).not.toBe("");
    expect(lev!).toHaveAttribute("readonly");
  });

  // (j) SOLVE COMMIT — in Target mode, typing a reachable target and committing
  // (blur) writes the SOLVED leverage into the read-only leverage input and shows
  // the resulting PORTFOLIO max-DD note as a 2dp signed percentage (computed, not
  // "solved"). RED: the toggle does not exist.
  it("(j) RED — committing a reachable target writes the solved L and shows the resulting portfolio max-DD note", () => {
    render113();
    const toggle = within(rowByRef(K1)).queryByTestId(
      "scenario-leverage-mode-toggle",
    );
    expect(toggle).not.toBeNull(); // RED
    act(() => {
      fireEvent.click(toggle!);
    });

    const levBefore = (
      document.getElementById(`leverage-${K1}`) as HTMLInputElement
    ).value;
    const target = document.getElementById(
      `target-dd-${K1}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "20" } });
      fireEvent.blur(target);
    });

    // The derived leverage becomes the solved value (K1's 5% base → 20% ≈ 4×).
    const levAfter = document.getElementById(
      `leverage-${K1}`,
    ) as HTMLInputElement;
    expect(parseFloat(levAfter.value)).toBeGreaterThan(1);
    expect(levAfter.value).not.toBe(levBefore);

    // The resulting PORTFOLIO max-DD note renders as a 2dp signed percentage
    // (full-book computed value, labelled computed — never "solved").
    const note = within(rowByRef(K1)).getByTestId(
      "scenario-target-dd-portfolio-note",
    );
    expect(note.textContent).toMatch(/[−-]?\d+\.\d{2}%/);
    // 201 D-18: the blend is a scenario, so the note names the scenario.
    expect(note.textContent).toMatch(
      /^Scenario max-DD at \d+\.\d{2}× \(computed for the whole scenario\):/,
    );
  });

  // (k) INFEASIBLE HONESTY — an unreachable target (99% on the SHALLOW series
  // capped by MAX_LEVERAGE) renders honest "unreachable at {L}×" copy + an em-dash where
  // a derived value would sit, and leaves the leverage input UNCHANGED (no
  // fabricated L — the clamp-and-lie failure mode is RED-proofed). RED: the toggle
  // does not exist.
  it("(k) RED — an unreachable target renders honest 'unreachable at …×' + em-dash and does NOT fabricate a leverage", () => {
    // 151 UAT — the SHALLOW fixture: infeasibility must be expressed against the
    // 200× ceiling (see K1_SHALLOW).
    render113Shallow();
    const toggle = within(rowByRef(K1)).queryByTestId(
      "scenario-leverage-mode-toggle",
    );
    expect(toggle).not.toBeNull(); // RED
    act(() => {
      fireEvent.click(toggle!);
    });

    const levBefore = (
      document.getElementById(`leverage-${K1}`) as HTMLInputElement
    ).value;
    const target = document.getElementById(
      `target-dd-${K1}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "99" } });
      fireEvent.blur(target);
    });

    const state = within(rowByRef(K1)).getByTestId(
      "scenario-target-dd-state",
    );
    expect(state.textContent).toMatch(/unreachable at .*×/i);
    expect(state.textContent).toContain("—");

    // No fabricated leverage — the input is byte-unchanged from before the commit.
    expect(
      (document.getElementById(`leverage-${K1}`) as HTMLInputElement).value,
    ).toBe(levBefore);
  });

  // (l) LANDMINE NON-REGRESSION — after a successful solve on one row, every
  // weight input across ALL rows is byte-unchanged (the solve writes LEVERAGE
  // only; the Phase-112 weight-basis landmines — mixed-book renorm, sole-unit
  // refuse, per-key diffCount — must stay structurally untouched). RED: the toggle
  // does not exist.
  it("(l) RED — a solve writes leverage only: every weight input across all rows is byte-unchanged", () => {
    render113();
    const toggle = within(rowByRef(K1)).queryByTestId(
      "scenario-leverage-mode-toggle",
    );
    expect(toggle).not.toBeNull(); // RED
    const weightsBefore = allWeightValues();

    act(() => {
      fireEvent.click(toggle!);
    });
    const target = document.getElementById(
      `target-dd-${K1}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "20" } });
      fireEvent.blur(target);
    });

    expect(allWeightValues()).toEqual(weightsBefore);
  });

  // -------------------------------------------------------------------------
  // F1 (WEIGHTS-04, code-review 2026-07-17) — remove→re-add of the SAME catalog
  // id must NOT reopen the row in stale Target mode / with a stale solve note.
  // The fix routes handleRemoveAdded through the unified clearRowTransientState
  // helper so a leg's per-ref leverage AND both mode/solve twins drop together.
  // RED before the fix: handleRemoveAdded purged ONLY leverageByRef, so the
  // re-added row reopened in data-mode="target" with the stale
  // "Portfolio max-DD at N×" note beside a leverage that was actually purged to
  // 1× — the value-shaped dishonesty WEIGHTS-04 forbids. Intent (Rule 9): the
  // transient trio is ONE unit at every teardown seam; no seam may drop a twin.
  // -------------------------------------------------------------------------
  it("F1 remove + re-add of a Target-mode leg reopens in Leverage mode with NO stale mode/solve twin", async () => {
    const DRAWER_ID = "cccccccc-9999-8888-7777-666666666666";
    // A single −5% day → sleeve base max-DD 5% → target 20% back-solves to ~4×
    // (the finding's exact "4.00×" note scenario).
    const DRAWER_SERIES = P113_DATES.map((date, i) => ({
      date,
      value: i === 6 ? -0.05 : 0,
    }));
    const fetchMock = vi.fn((url: string) => {
      if (String(url).includes(`/api/strategies/${DRAWER_ID}/returns`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            daily_returns: DRAWER_SERIES,
            asset_class: "crypto",
          }),
        });
      }
      // benchmark + anything else → benign empty body.
      return Promise.resolve({ ok: true, status: 200, json: async () => [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    render113();

    // Add the catalog strategy via the drawer and flush its lazy returns into the
    // engine set so it is a real, solvable leg.
    addStrategy({
      id: DRAWER_ID,
      name: "Drawer Solved Leg",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(
        document.querySelector(`[data-scope-ref="${DRAWER_ID}"]`),
      ).not.toBeNull();
    });

    // Flip the row to Target mode and commit a target → a solve line renders and
    // sets BOTH twins (targetModeByRef + solveResultByRef).
    act(() => {
      fireEvent.click(
        within(rowByRef(DRAWER_ID)).getByTestId(
          "scenario-leverage-mode-toggle",
        ),
      );
    });
    const target = document.getElementById(
      `target-dd-${DRAWER_ID}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "20" } });
      fireEvent.blur(target);
    });

    // Precondition: the row IS in Target mode with a solve line present (the ok
    // portfolio-note OR the honest-infeasible state — either sets the solve twin
    // under test). Both twins are now populated for DRAWER_ID.
    const preRow = rowByRef(DRAWER_ID);
    expect(
      within(preRow)
        .getByTestId("scenario-leverage-mode-toggle")
        .getAttribute("data-mode"),
    ).toBe("target");
    expect(
      within(preRow).queryByTestId("scenario-target-dd-portfolio-note") ??
        within(preRow).queryByTestId("scenario-target-dd-state"),
    ).not.toBeNull();

    // Remove the leg (the real CompositionList Remove button), then re-add the
    // SAME catalog id.
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Remove from scenario/i }),
      );
    });
    addStrategy({
      id: DRAWER_ID,
      name: "Drawer Solved Leg",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await waitFor(() => {
      expect(
        document.querySelector(`[data-scope-ref="${DRAWER_ID}"]`),
      ).not.toBeNull();
    });

    // FIX — the re-added row opens in the DEFAULT Leverage mode (mode twin
    // cleared) with NO stale solve note, and leverage back at the 1× default (no
    // stranded solved L). RED before the fix: data-mode="target" + stale note.
    const reRow = rowByRef(DRAWER_ID);
    expect(
      within(reRow)
        .getByTestId("scenario-leverage-mode-toggle")
        .getAttribute("data-mode"),
    ).toBe("leverage");
    expect(
      within(reRow).queryByTestId("scenario-target-dd-portfolio-note"),
    ).toBeNull();
    expect(
      within(reRow).queryByTestId("scenario-target-dd-state"),
    ).toBeNull();
    expect(
      (document.getElementById(`leverage-${DRAWER_ID}`) as HTMLInputElement)
        .value,
    ).toBe("1");

    // STRONGER — re-flipping to Target mode shows NO stale solve line: the
    // solveResultByRef twin was truly CLEARED, not merely hidden by the mode
    // reset (a fresh Target-mode entry with no committed target shows no line).
    act(() => {
      fireEvent.click(
        within(rowByRef(DRAWER_ID)).getByTestId(
          "scenario-leverage-mode-toggle",
        ),
      );
    });
    const reRow2 = rowByRef(DRAWER_ID);
    expect(
      within(reRow2).queryByTestId("scenario-target-dd-portfolio-note"),
    ).toBeNull();
    expect(
      within(reRow2).queryByTestId("scenario-target-dd-state"),
    ).toBeNull();
  });

  // -------------------------------------------------------------------------
  // F2 (code-review 2026-07-17) — a benign focus→blur of an EMPTY target input
  // must be a no-op: Number("") === 0 previously tripped the out-of-range commit
  // banner ("above 0% and below 100%"). An empty field is "no target entered",
  // not a 0% target. RED before the fix: the empty blur surfaces the banner.
  // Non-vacuous: a genuinely out-of-range value still errors.
  // -------------------------------------------------------------------------
  it("F2 focus→blur of an EMPTY target input is a no-op (no commit-error banner); a real out-of-range value still errors", () => {
    render113();
    act(() => {
      fireEvent.click(
        within(rowByRef(K1)).getByTestId("scenario-leverage-mode-toggle"),
      );
    });
    const target = document.getElementById(
      `target-dd-${K1}`,
    ) as HTMLInputElement;

    // Focus then blur while EMPTY — no commit, no banner.
    act(() => {
      fireEvent.focus(target);
      fireEvent.blur(target);
    });
    expect(screen.queryByTestId("scenario-commit-error")).toBeNull();

    // Non-vacuous — a genuinely out-of-range value (≥100) still surfaces the
    // honest range error (the empty-string guard must not suppress it).
    act(() => {
      fireEvent.change(target, { target: { value: "150" } });
      fireEvent.blur(target);
    });
    expect(screen.getByTestId("scenario-commit-error").textContent).toMatch(
      /above 0% and below 100%/i,
    );
  });

  // -------------------------------------------------------------------------
  // F3 (code-review 2026-07-17) — committing a VALID (in-range) target that
  // solves to an INFEASIBLE result must clear any PRIOR range-error banner, so
  // the row never shows a stale range error contradicting the honest infeasible
  // state. RED before the fix: the range banner lingered because commitError was
  // cleared only on `result.ok`. The range error stays only for out-of-range input.
  // -------------------------------------------------------------------------
  it("F3 a valid-but-infeasible commit clears a prior range-error banner and shows only the honest infeasible state", () => {
    render113Shallow();
    act(() => {
      fireEvent.click(
        within(rowByRef(K1)).getByTestId("scenario-leverage-mode-toggle"),
      );
    });
    const target = document.getElementById(
      `target-dd-${K1}`,
    ) as HTMLInputElement;

    // 1) Trigger a range error with an out-of-range target (≥100).
    act(() => {
      fireEvent.change(target, { target: { value: "150" } });
      fireEvent.blur(target);
    });
    expect(screen.getByTestId("scenario-commit-error")).not.toBeNull();

    // 2) Commit a VALID but INFEASIBLE target (99% against K1_SHALLOW's 0.05%
    //    base needs ~1980×, far past MAX_LEVERAGE). The prior range banner MUST
    //    clear; the honest infeasible state renders in its place.
    act(() => {
      fireEvent.change(target, { target: { value: "99" } });
      fireEvent.blur(target);
    });
    expect(screen.queryByTestId("scenario-commit-error")).toBeNull();
    const state = within(rowByRef(K1)).getByTestId("scenario-target-dd-state");
    expect(state.textContent).toMatch(/unreachable at .*×/i);
  });

  // -------------------------------------------------------------------------
  // RT113-01 (Fable red team, 2026-07-17) — SAME class as F1 at a DIFFERENT
  // seam: excluding (toggle-off) a solved Target-mode row left its
  // "Portfolio max-DD at N×" note rendering UNCONDITIONALLY while the mode
  // toggle + target input were DISABLED, so the note stranded a portfolio-DD
  // computed for a book the excluded leg is no longer in (e.g. +0.00% after a
  // drawdown leg is toggled out) that the user could not clear without
  // re-including. Fix: gate renderSolveState on inclusion. Exclusion is
  // REVERSIBLE (unlike removal) — the twins are NOT cleared, so re-include
  // restores the note recomputed against the live full-book DD. Covers BOTH a
  // per-key row (:5470) and an added row (:5604).
  // -------------------------------------------------------------------------
  it("RT113-01 excluding a solved Target-mode PER-KEY row hides its solve note; re-include restores it", () => {
    render113();
    // Flip K1 to Target mode and commit a target → the solve line renders.
    act(() => {
      fireEvent.click(
        within(rowByRef(K1)).getByTestId("scenario-leverage-mode-toggle"),
      );
    });
    const target = document.getElementById(
      `target-dd-${K1}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "20" } });
      fireEvent.blur(target);
    });
    expect(
      within(rowByRef(K1)).queryByTestId("scenario-target-dd-portfolio-note") ??
        within(rowByRef(K1)).queryByTestId("scenario-target-dd-state"),
    ).not.toBeNull();

    // Exclude K1 (its include switch) → the solve note is GONE (RED before the
    // fix: it lingered, claiming a portfolio-DD "at N×" without K1 in the book).
    act(() => {
      fireEvent.click(within(rowByRef(K1)).getByRole("switch"));
    });
    expect(
      within(rowByRef(K1)).queryByTestId("scenario-target-dd-portfolio-note"),
    ).toBeNull();
    expect(
      within(rowByRef(K1)).queryByTestId("scenario-target-dd-state"),
    ).toBeNull();

    // Re-include → the note reappears (recomputed against the live full-book DD;
    // the solved L persisted via leverageByRef — exclusion is reversible).
    act(() => {
      fireEvent.click(within(rowByRef(K1)).getByRole("switch"));
    });
    expect(
      within(rowByRef(K1)).queryByTestId("scenario-target-dd-portfolio-note") ??
        within(rowByRef(K1)).queryByTestId("scenario-target-dd-state"),
    ).not.toBeNull();
  });

  it("RT113-01 excluding a solved Target-mode ADDED row hides its solve note; re-include restores it", async () => {
    const DRAWER_ID = "dddddddd-5555-4444-3333-222222222222";
    const DRAWER_SERIES = P113_DATES.map((date, i) => ({
      date,
      value: i === 6 ? -0.05 : 0,
    }));
    const fetchMock = vi.fn((url: string) => {
      if (String(url).includes(`/api/strategies/${DRAWER_ID}/returns`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            daily_returns: DRAWER_SERIES,
            asset_class: "crypto",
          }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    render113();
    addStrategy({
      id: DRAWER_ID,
      name: "Drawer Excl Leg",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(
        document.querySelector(`[data-scope-ref="${DRAWER_ID}"]`),
      ).not.toBeNull();
    });

    // Flip the added row to Target mode and commit a target → solve line renders.
    act(() => {
      fireEvent.click(
        within(rowByRef(DRAWER_ID)).getByTestId(
          "scenario-leverage-mode-toggle",
        ),
      );
    });
    const target = document.getElementById(
      `target-dd-${DRAWER_ID}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "20" } });
      fireEvent.blur(target);
    });
    expect(
      within(rowByRef(DRAWER_ID)).queryByTestId(
        "scenario-target-dd-portfolio-note",
      ) ??
        within(rowByRef(DRAWER_ID)).queryByTestId("scenario-target-dd-state"),
    ).not.toBeNull();

    // Toggle the added row OFF → its solve note is GONE (RED before the fix).
    act(() => {
      fireEvent.click(within(rowByRef(DRAWER_ID)).getByRole("switch"));
    });
    expect(
      within(rowByRef(DRAWER_ID)).queryByTestId(
        "scenario-target-dd-portfolio-note",
      ),
    ).toBeNull();
    expect(
      within(rowByRef(DRAWER_ID)).queryByTestId("scenario-target-dd-state"),
    ).toBeNull();

    // Toggle back ON → the note reappears.
    act(() => {
      fireEvent.click(within(rowByRef(DRAWER_ID)).getByRole("switch"));
    });
    expect(
      within(rowByRef(DRAWER_ID)).queryByTestId(
        "scenario-target-dd-portfolio-note",
      ) ??
        within(rowByRef(DRAWER_ID)).queryByTestId("scenario-target-dd-state"),
    ).not.toBeNull();
  });

  // -------------------------------------------------------------------------
  // RT113-02 (Fable red team, 2026-07-17) — F3's setCommitError(null) fired on
  // EVERY in-range target commit including an INFEASIBLE no-op, wiping unrelated
  // shared-banner tenants (the leverage-clamp message, handleCommit's AUM/size/
  // empty errors). Scoped fix (option a): a valid target commit clears ONLY a
  // prior TARGET-RANGE error, never an unrelated banner. F3 intent survives (a
  // stale range error is still cleared beside the honest infeasible state).
  // -------------------------------------------------------------------------
  it("RT113-02 an infeasible target commit preserves an unrelated leverage-clamp banner (clears only a stale target-range error)", () => {
    render113Shallow();
    // Over-max leverage on K2 (Leverage mode) → the shared clamp banner.
    // 151 UAT — derived from MAX_LEVERAGE, not a literal: the cap was raised to
    // 200 and the old hardcoded `50` is now comfortably IN-BAND, so it would
    // silently stop producing the banner this test needs as its precondition.
    const k2Lev = document.getElementById(
      `leverage-${K2}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(k2Lev, { target: { value: String(MAX_LEVERAGE + 1) } });
    });
    expect(screen.getByTestId("scenario-commit-error").textContent).toMatch(
      /Leverage clamped/i,
    );

    // Flip K1 to Target and commit an INFEASIBLE 99% (writes nothing to the book).
    act(() => {
      fireEvent.click(
        within(rowByRef(K1)).getByTestId("scenario-leverage-mode-toggle"),
      );
    });
    const target = document.getElementById(
      `target-dd-${K1}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "99" } });
      fireEvent.blur(target);
    });

    // The UNRELATED clamp banner MUST survive (RED before the scoping fix: F3's
    // unconditional clear wiped it although the K1 gesture changed nothing).
    expect(screen.getByTestId("scenario-commit-error").textContent).toMatch(
      /Leverage clamped/i,
    );
    // The honest infeasible reason still renders in the row's OWN solve-state
    // line (never needs the shared commit-error banner).
    expect(
      within(rowByRef(K1)).getByTestId("scenario-target-dd-state").textContent,
    ).toMatch(/unreachable at .*×/i);
  });

  // -------------------------------------------------------------------------
  // 151 UAT (founder, 2026-08-07) — the strategy-row leverage cap is 200×.
  //
  // The old 10× bound was not just an input limit: `sanitizeLeverage` clamps on
  // READ, so a saved 50× came back as 10× on every reopen, share-resolve and
  // compare, with only a Sentry breadcrumb. These pin BOTH ends — an in-band
  // high multiplier is accepted and stored verbatim, and the clamp still fires
  // (at the new bound) so the ceiling is not simply gone.
  // -------------------------------------------------------------------------
  it("151 UAT: a strategy row accepts a 50× leverage — the value is stored, not clamped", () => {
    render113();
    const k2Lev = document.getElementById(
      `leverage-${K2}`,
    ) as HTMLInputElement;
    // The input's declared bound moved with the contract.
    expect(k2Lev.getAttribute("max")).toBe(String(MAX_LEVERAGE));
    expect(Number(k2Lev.getAttribute("max"))).toBe(200);

    act(() => {
      fireEvent.change(k2Lev, { target: { value: "50" } });
    });

    // Stored verbatim — under the old cap this displayed 10 and banner'd.
    expect(
      (document.getElementById(`leverage-${K2}`) as HTMLInputElement).value,
    ).toBe("50");
    expect(screen.queryByTestId("scenario-commit-error")).toBeNull();
  });

  it("151 UAT: the ceiling still exists — above 200× clamps, visibly, at the new bound", () => {
    render113();
    const k2Lev = document.getElementById(
      `leverage-${K2}`,
    ) as HTMLInputElement;

    act(() => {
      fireEvent.change(k2Lev, { target: { value: "250" } });
    });

    expect(
      (document.getElementById(`leverage-${K2}`) as HTMLInputElement).value,
    ).toBe(String(MAX_LEVERAGE));
    // The clamp is never silent, and the copy names the bound it enforced.
    expect(screen.getByTestId("scenario-commit-error").textContent).toContain(
      `Leverage clamped to ${MAX_LEVERAGE}×`,
    );
  });
});

// ===========================================================================
// Phase 43 / GUARD-01 (milestone v1.2.2 close) — PERMANENT static guard +
// assembled-surface degenerate-matrix cross-check.
// ===========================================================================
//
// Two closing gates. (1) A PERMANENT static-source guard that the composer
// source contains the literal "FactsheetBody" ZERO times — the body mount must
// stay EXCLUSIVELY in ScenarioFactsheetChart.tsx (the only file allowed the
// literal). This mirrors the composer-width.test.tsx static-source-scan pattern
// (readFileSync + literal-count; render-engine-independent and permanent). It
// is intentionally distinct from the broader Phase-30 T-30-05 "no factsheet
// import" guard above: this one is the explicit milestone-closing GUARD-01
// separation gate (do NOT delete at milestone close) and pins the EXACT count.
//
// (2) An assembled-surface degenerate-matrix cross-check. The per-phase panel
// tests already prove each panel HONEST in isolation (Diversification 0/1
// constituent, blend-panel n<10/n<252 banners, MandatePanels no-metadata,
// OwnBookDelta no-book). The one genuine GUARD-01 gap research identified is
// proving they ALL render their honest empty/safe states SIMULTANEOUSLY on the
// ONE folded surface — that no degenerate axis fabricates a value, leaks a
// NaN/Inf, or shows a stale/dishonest body while a sibling section is empty.
// ScenarioFactsheetChart is mocked here, so the Peer / Mandate / OwnBookDelta
// payloads are asserted via the props the composer threads INTO that mount
// (the honest null/undefined degradation), while the Diversification +
// blend-panel honest-empty bodies are asserted directly in the composed DOM.
describe("ScenarioComposer — Phase 43 GUARD-01 static guard + assembled degenerate matrix", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    // Default adapter mock → ZERO strategies → 0-constituent degenerate blend
    // (computeScenario short-circuits to its n=0 branch: empty equity_curve,
    // null scalars). This IS the most degenerate axis of the matrix.
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // The props the composer threads into the (mocked) ScenarioFactsheetChart on
  // the FIRST render — the seam where Peer / Mandate / OwnBookDelta honesty
  // degrades. A non-degenerate matrix would carry a fabricated peer rank, a
  // phantom mandate panel, or a NaN-laden own-book delta here.
  type ChartProps = {
    portfolioDaily?: Array<{ date: string; value: number }>;
    scenarioSeries?: Array<{ date: string; value: number }>;
    scenarioPeer?: unknown;
    scenarioMandate?: unknown;
    scenarioOwnBookDelta?: unknown;
  };
  const lastChartProps = (): ChartProps =>
    vi.mocked(ScenarioFactsheetChart).mock.calls.at(-1)![0] as ChartProps;

  // The scenarioMetrics the composer fed the (mocked) KpiStrip on the latest
  // render — the single source of truth for the blend's KPIs. Local to this
  // block (the first describe's same-named helper is out of scope here).
  const lastScenarioMetrics = () => {
    const calls = vi.mocked(KpiStrip).mock.calls;
    return calls.at(-1)?.[0].scenarioMetrics;
  };

  it("GUARD-01 static guard — ScenarioComposer.tsx contains the literal 'FactsheetBody' EXACTLY zero times (the body mount stays in ScenarioFactsheetChart.tsx) [PERMANENT]", () => {
    // PERMANENT milestone-closing separation gate — do NOT delete at close.
    // Reads the REAL .tsx source off disk (not the bundled/mocked module) so a
    // re-introduced `FactsheetBody` import OR even a code-comment literal fails
    // LOUD. The mount must live EXCLUSIVELY in ScenarioFactsheetChart.tsx; the
    // composer threads scenario state to that island, never imports the body.
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, "ScenarioComposer.tsx"), "utf8");
    // Positive control — prove the read is real (this IS the composer source).
    expect(source).toMatch(/ScenarioFactsheetChart/);
    // The load-bearing assertion: the count is EXACTLY zero (a literal anywhere
    // — import, JSX, or comment — flips this RED).
    expect(source.match(/FactsheetBody/g)?.length ?? 0).toBe(0);
  });

  it("assembled folded surface — own-book degenerate blend (one constituent too short to blend; the zero-constituent Scenario is the COPY-01 empty card): Diversification honest-empty, blend panels honest banners, Data-sources fold absent, and the chart-bound Peer/Mandate/OwnBookDelta props degrade honestly — ALL co-exist, no NaN/Inf, no fabricated values", () => {
    // A connected book allocator (hasLiveBook → composed branch, NOT the
    // empty-state) but ZERO blend constituents. ENGINE-01: gate=false +
    // eligibleApiKeyIds=[] → blank/added-only with NO engine units and the
    // Data-sources fold honestly DISAPPEARS. This single render exercises the
    // degenerate axes 0-constituent / n<10 / n<252 / no-mandate simultaneously on
    // the assembled folded surface.
    //
    // Phase 282 (COPY-01): a Scenario with NO constituent no longer mounts the
    // factsheet chart at all (it shows the empty card; pinned by the COPY-01 arms),
    // so the chart-bound props below can only be read once one constituent exists.
    // The constituent is one added strategy whose catalogue series is three days
    // long: still a degenerate blend (below the n<10 and n<252 floors, no peer rank).
    const payload = makePayload({
      perKeyDailiesGateSatisfied: false,
      strategies: [
        catalogStrategy("strat-degenerate", "strat-degenerate", [
          { date: "2026-01-01", value: 0.01 },
          { date: "2026-01-02", value: -0.005 },
          { date: "2026-01-03", value: 0.004 },
        ]),
      ],
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: "strat-degenerate",
      name: "strat-degenerate",
      markets: [],
      strategy_types: [],
    });

    // (A) Diversification section: the honest 0/1-constituent empty state, never
    // a 1×1 grid (CORR-03). This is the visible proof the folded surface
    // rendered its degenerate state, not a blank gap.
    expect(
      screen.getByText("Add a second strategy to see diversification"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("figure", { name: /Pairwise correlation heatmap/i }),
    ).toBeNull();

    // (B) Blend panels: BOTH render their honest role=status banner (below the
    // sample floor) and NEVER a role=alert (a derived-client panel has no fetch
    // to fail) — and NEVER a populated-but-empty body.
    const distCard = document.querySelector(
      '[data-panel="blend-returns-distribution"]',
    );
    const rollCard = document.querySelector('[data-panel="blend-rolling"]');
    expect(distCard).not.toBeNull();
    expect(rollCard).not.toBeNull();
    expect(distCard!.querySelector('[role="status"]')).not.toBeNull();
    expect(rollCard!.querySelector('[role="status"]')).not.toBeNull();
    expect(distCard!.querySelector('[role="alert"]')).toBeNull();
    expect(rollCard!.querySelector('[role="alert"]')).toBeNull();
    // No fabricated leaf charts on the degenerate blend.
    expect(distCard!.querySelector('[data-testid="return-histogram-mock"]')).toBeNull();
    expect(rollCard!.querySelector('[data-testid="rolling-metrics-mock"]')).toBeNull();

    // (C) Data-sources fold honestly DISAPPEARS (showDataSources false: book
    // mode but the D3 per-key gate is unsatisfied AND there are zero eligible
    // keys, so neither the control nor the fallback InfoBanner renders).
    expect(
      screen.queryByRole("group", { name: "Data sources" }),
    ).toBeNull();

    // (D) The chart-bound Peer / Mandate / OwnBookDelta props degrade HONESTLY:
    // a 0-constituent degenerate blend yields no peer rank (below floor → null),
    // no mandate panel (no constituents → undefined), and the own-book delta is
    // undefined because gate=false forces BLANK mode, which empties the own-book
    // series before the delta is built (measured 2026-09-25: the chart receives
    // `equityDailyPoints: []` here). The `bookReturns.length < 2` guard is pinned
    // by its own case in the 167.1.2 D-02 describe block, not by this render.
    // None is a fabricated zero/NaN — they are the honest absence.
    const props = lastChartProps();
    expect(props.scenarioPeer ?? null).toBeNull();
    // The one assertion that could not stay verbatim: "no constituents -> no mandate
    // panel" has no observable left (the chart is not mounted at zero constituents;
    // pinned by the COPY-01 arms). With one constituent the panel's input is its
    // honest metadata, with no fabricated aggregate: its own name, no types, no
    // markets, unit leverage.
    expect(props.scenarioMandate).toEqual({
      constituents: [
        { name: "strat-degenerate", strategy_types: [], markets: [], leverage: 1 },
      ],
    });
    expect(props.scenarioOwnBookDelta ?? null).toBeNull();

    // (E) HONESTY across the whole surface: every numeric the composer threaded
    // to the chart is finite — no NaN/Inf leaked onto the degenerate blend. The
    // portfolioDaily/scenarioSeries are honest-empty (length 0), never a
    // fabricated curve.
    for (const p of props.portfolioDaily ?? []) {
      expect(Number.isFinite(p.value)).toBe(true);
    }
    for (const p of props.scenarioSeries ?? []) {
      expect(Number.isFinite(p.value)).toBe(true);
    }
    // The degenerate blend's KPIs are honest null (engine n=0 path), never a
    // fabricated zero presented as a real metric.
    const sm = lastScenarioMetrics();
    expect(sm?.avg_pairwise_correlation ?? null).toBeNull();
  });

  it("assembled folded surface — NO own-book (blank mode) + single added constituent: own-book delta degrades to undefined, Diversification still honest-empty (n<2), no NaN/Inf — the no-own-book and single-constituent honest states co-exist", () => {
    // Blank mode (zero holdings → baselineEquityDailyPoints=[] → no own book) +
    // ONE added strategy. This drives the composed branch WITHOUT a live book,
    // so the OwnBookDelta axis degrades (undefined) on the SAME render where the
    // single-constituent Diversification axis is honest-empty (n<2). The
    // assembled surface must present BOTH honest states at once.
    const single = Array.from({ length: 12 }, (_, i) => ({
      date: `2026-01-${String(i + 1).padStart(2, "0")}`,
      value: [-0.01, 0.005, -0.02][i % 3],
    }));
    // ENGINE-01 repoint: the single added strategy is the only constituent; its
    // series is supplied via the catalog (book wins, no lazy fetch).
    const payload = makePayload({
      strategies: [catalogStrategy("strat-solo", "strat-solo", single)],
      // No live book: zero holdings + empty baseline equity. The own-book delta
      // keys off `equityDailyPoints` (→ baselineEquityDailyPoints) being empty;
      // liveBaselineMetrics is a separate field, set to its honest empty form
      // (zero AUM, no equity) rather than removed (the field is required).
      holdingsSummary: [],
      equityDailyPoints: [],
      liveBaselineMetrics: {
        aum: 0,
        ytdTwr: null,
        sharpe: null,
        maxDd: null,
        avgRho: null,
        equity: [],
        drawdown: [],
      },
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Reach the composed branch (no live book → must add a strategy).
    addStrategy({
      id: "strat-solo",
      name: "strat-solo",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // (A) Single-constituent Diversification: still the honest "add a second
    // strategy" empty state (n<2), never a 1×1 grid.
    expect(
      screen.getByText("Add a second strategy to see diversification"),
    ).toBeInTheDocument();

    // (B) NO own-book → the own-book delta prop degrades to undefined (honest
    // silent absence, NOT a zero/NaN delta). This is the co-existing axis.
    const props = lastChartProps();
    expect(props.scenarioOwnBookDelta ?? null).toBeNull();

    // (C) HONESTY: any threaded numeric is finite — no NaN/Inf on the no-book +
    // single-constituent assembled surface.
    for (const p of props.portfolioDaily ?? []) {
      expect(Number.isFinite(p.value)).toBe(true);
    }
    for (const p of props.scenarioSeries ?? []) {
      expect(Number.isFinite(p.value)).toBe(true);
    }
    // No role=alert anywhere on the folded surface (derived-client honesty).
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});

// ===========================================================================
// Phase 57 Plan 02 — Coverage-window control (WINDOW-01/04/05, POLISH-01)
//
// The adapter + `@/lib/scenario` (computeScenario) are REAL (series-space engine,
// ENGINE-01 — no collapse), so `member_count` on the scenarioMetrics the composer
// feeds KpiStrip is the genuine engine membership. That is the load-bearing oracle
// here: the window is proven to reach the engine ONLY if member_count moves when
// the window moves.
// ===========================================================================

// Two strategies with UNEQUAL spans, both added as toggle-able rows so they ride
// the passthrough (non-collapsed) path and align 1:1 with the engine members.
//   A: 2026-01-01 … 2026-01-12  (full span)
//   B: 2026-01-01 … 2026-01-06  (ends early — dropped when the window widens past d6)
const WIN_DATES = Array.from({ length: 12 }, (_, i) =>
  `2026-01-${String(i + 1).padStart(2, "0")}`,
);
const REF_WIN_A = "strat-window-A";
const REF_WIN_B = "strat-window-B";

function mkWinStrat(
  id: string,
  dates: string[],
): {
  id: string;
  name: string;
  codename: null;
  disclosure_tier: string;
  strategy_types: string[];
  markets: string[];
  start_date: string;
  daily_returns: { date: string; value: number }[];
  cagr: null;
  sharpe: null;
  volatility: null;
  max_drawdown: null;
} {
  return {
    id,
    name: id,
    codename: null,
    disclosure_tier: "public",
    strategy_types: [],
    markets: [],
    start_date: dates[0],
    daily_returns: dates.map((date, i) => ({
      date,
      value: [0.01, -0.008, 0.012, -0.005, 0.006][i % 5],
    })),
    cagr: null,
    sharpe: null,
    volatility: null,
    max_drawdown: null,
  };
}

/** ENGINE-01 repoint (Phase 63): the WINDOW/POLISH/PERSIST oracles previously
 *  received their engine set through the deleted holdings-snapshot mock. The
 *  composer now builds its engine set from the REAL per-key path, so a set of
 *  units is delivered as book+gate per-key sources — unit id === api_key_id,
 *  series verbatim from `mkWinStrat` over the given dates, all selected by
 *  default with equal equity-share weights. Ids / series / spans are preserved,
 *  so every window/member_count oracle body downstream is byte-unchanged. */
function perKeyBook(
  units: {
    id: string;
    returns: { date: string; value: number }[];
    valueUsd?: number;
  }[],
): Partial<MyAllocationDashboardPayload> {
  const SYMS = ["BTC", "ETH", "SOL", "XRP", "ADA", "DOT"];
  return {
    holdingsSummary: units.map((u, idx) => ({
      ...HOLDING_BTC,
      // Distinct symbol per unit so the holdings composition list keeps unique
      // scopeRefs (no duplicate-key collision); the engine keys on api_key_id.
      symbol: SYMS[idx % SYMS.length],
      api_key_id: u.id,
      // Equity share (D2) → per-key engine weight after renormalization, so a
      // test needing asymmetric weights sets valueUsd (default 50k = equal).
      value_usd: u.valueUsd ?? 50_000,
    })),
    perKeyReturnsByApiKeyId: Object.fromEntries(
      units.map((u) => [u.id, u.returns]),
    ),
    perKeyDailiesGateSatisfied: true,
    eligibleApiKeyIds: units.map((u) => u.id),
    // Phase 151 / AUM-04 — every unit here is a real allocator key WITH a
    // series, so all three fields follow unambiguously (no manager keys in
    // this helper's world).
    allocatorEligibleApiKeyIds: units.map((u) => u.id),
    contributingApiKeyIds: units.map((u) => u.id),
    bookEntryGateSatisfied: units.length > 0,
  };
}

/** A payload.strategies catalog row carrying a real daily_returns series so an
 *  added strategy's engine leg resolves from the book (no lazy fetch) — the
 *  `addedStrategyReturnsLookup` reads strategy_analytics.daily_returns. */
function catalogStrategy(
  id: string,
  name: string,
  returns: { date: string; value: number }[],
) {
  return {
    strategy_id: id,
    current_weight: null,
    allocated_amount: null,
    alias: name,
    added_at: "2025-06-01T00:00:00Z",
    eligible_for_outcome: false,
    existing_outcome: null,
    strategy: {
      id,
      name,
      codename: null,
      disclosure_tier: "public",
      strategy_types: [],
      markets: [],
      start_date: returns[0]?.date ?? null,
      organization_name: null,
      strategy_analytics: {
        daily_returns: returns as unknown as Record<
          string,
          Record<string, number>
        >,
        cagr: null,
        sharpe: null,
        volatility: null,
        max_drawdown: null,
      },
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function winUnits(
  units: { id: string; dates: string[] }[],
): Partial<MyAllocationDashboardPayload> {
  return perKeyBook(
    units.map((u) => ({
      id: u.id,
      returns: mkWinStrat(u.id, u.dates).daily_returns,
    })),
  );
}

/** Phase 282 (COPY-01): the factsheet slot is withheld while a Scenario holds no
 *  strategy, so a test that reads the factsheet chart's props needs a Scenario with
 *  at least one constituent. `makePayload`'s own default (book mode, gate on, zero
 *  per-key units) is a state production cannot reach; this is the smallest real
 *  book: one per-key unit with a full-window series. */
function oneKeyBook(): Partial<MyAllocationDashboardPayload> {
  return winUnits([{ id: "repair-key-a", dates: WIN_DATES }]);
}

/** A minimal connected-key record so a per-key unit renders its data-source
 *  toggle row (needed only where a test must manually exclude a source). */
function winApiKey(id: string) {
  return {
    id,
    exchange: "binance",
    label: id,
    is_active: true,
    sync_status: null,
    last_sync_at: null,
    account_balance_usdt: null,
    created_at: "2026-01-01T00:00:00Z",
    sync_error: null,
    last_429_at: null,
    disconnected_at: null,
  };
}

/** The canonical A (full 12-day) + B (short 6-day) unequal-span pair. */
function unequalSpanBook(): Partial<MyAllocationDashboardPayload> {
  return winUnits([
    { id: REF_WIN_A, dates: WIN_DATES },
    { id: REF_WIN_B, dates: WIN_DATES.slice(0, 6) },
  ]);
}

/** The latest scenarioMetrics the composer passed to KpiStrip this render. */
/** An untouched scenario IS the current allocation, so both sides of the strip agree, on
 *  figures that are not the payload's whole-record ones. */
function expectCurrentAllocationOnStrip(payload: MyAllocationDashboardPayload) {
  const { liveMetrics, scenarioMetrics } = vi.mocked(KpiStrip).mock.calls.at(-1)![0];
  for (const k of ["twr", "max_drawdown"] as const) {
    expect(liveMetrics?.[k]).toEqual(expect.any(Number));
    expect(liveMetrics?.[k]).toBe(scenarioMetrics?.[k]);
  }
  expect(liveMetrics?.twr).not.toBe(payload.liveBaselineMetrics.ytdTwr);
}

function lastScenarioMetrics(): {
  member_count?: number;
  member_ids?: string[];
} | null {
  const calls = vi.mocked(KpiStrip).mock.calls;
  if (calls.length === 0) return null;
  return calls[calls.length - 1][0].scenarioMetrics ?? null;
}

describe("ScenarioComposer — Phase 57 coverage window (WINDOW-01, hazard fix)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // Phase 60 (VERIFY-01) — the NEGATIVE path the composer-axe e2e stopped
  // exercising when its anchors went unconditional: a SELECTED set whose
  // series yield no coverage spans (empty daily_returns → coverageSpanOf
  // null for every row) must leave `windowBounds` null, so the ENTIRE
  // Phase-58 surface (window control, blend header, timeline) honestly does
  // not mount. Pinned here at the unit layer because an e2e negative over
  // the shared leave-around test DB could non-deterministically pick a
  // WITH-returns strategy and false-red.
  it("window: no derivable coverage spans → the whole window surface honestly does not mount", () => {
    // ENGINE-01 repoint: two SELECTED added legs whose series are EMPTY (no
    // coverage spans) — buildAddedOnlySet keeps them as units, so they are
    // present-but-span-less, exactly the "selected set yields no spans" premise.
    render(
      <ScenarioComposer
        payload={makePayload({
          strategies: [
            catalogStrategy(REF_WIN_A, REF_WIN_A, []),
            catalogStrategy(REF_WIN_B, REF_WIN_B, []),
          ],
        })}
        allocatorId={`${ALLOCATOR_A}-p60-no-spans`}
        allocatorMandate={null}
      />,
    );
    addStrategy({ id: REF_WIN_A, name: REF_WIN_A, markets: [], strategy_types: [] });
    addStrategy({ id: REF_WIN_B, name: REF_WIN_B, markets: [], strategy_types: [] });
    expect(
      screen.queryByTestId("scenario-coverage-window"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("scenario-blend-header"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("scenario-coverage-timeline-body"),
    ).not.toBeInTheDocument();
  });

  it("window: default seeds the intersection so both unequal-span strategies are members", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Default window = defaultWindowFor(spans) = [2026-01-01, 2026-01-06]
    // (max firsts / min lasts). BOTH A and B cover it → member_count === 2.
    const sm = lastScenarioMetrics();
    expect(sm?.member_count).toBe(2);
    expect(sm?.member_ids).toEqual(
      expect.arrayContaining([REF_WIN_A, REF_WIN_B]),
    );
  });

  // CF-05 — a per-key (book-member) gantt row must render the friendly
  // exchange/account label the composer already shows on the per-key constituent
  // rows (dataSourceLabel), NOT the raw api_key_id that
  // buildPerKeyStrategyForBuilderSet stamps as the unit `name` (`key <uuid>`).
  // Fails against the pre-fix code, which carried the raw id into the gantt.
  it("gantt: a per-key book-member row renders the friendly dataSourceLabel, never the raw api_key_id (CF-05)", () => {
    const KEY_ID = "11111111-2222-3333-4444-555555555555";
    render(
      <ScenarioComposer
        payload={makePayload({
          ...winUnits([{ id: KEY_ID, dates: WIN_DATES }]),
          apiKeys: [{ ...winApiKey(KEY_ID), exchange: "bybit", label: "Main" }],
        })}
        allocatorId={`${ALLOCATOR_A}-cf05-gantt-label`}
        allocatorMandate={null}
      />,
    );
    // The per-key unit is the sole book member this render (sanity: the row we
    // assert on IS the real member, not a stray label).
    expect(lastScenarioMetrics()?.member_ids).toContain(KEY_ID);
    // The timeline row name cell (title === the rendered name). dataSourceLabel
    // for {bybit, "Main"} → "Bybit — Main"; scoped to the gantt body so the
    // assertion cannot accidentally match a Data-sources toggle row.
    const body = screen.getByTestId("scenario-coverage-timeline-body");
    const nameCell = within(body).getByTitle("Bybit — Main");
    expect(nameCell).toHaveTextContent("Bybit — Main");
    // The raw api_key_id never appears in the gantt row's user-facing text.
    expect(nameCell.textContent ?? "").not.toContain(KEY_ID);
  });

  // WINDOW-06 flake class (H-0125 / 72dc23a4): applyWindow now WRITE-THROUGHS
  // setWindow into the draft, whose autosave is a 150ms debounce that is not
  // cancelled on unmount — a leaked write from any window-mutating test can
  // pollute a later test sharing the allocator key on slower CI. Every test in
  // this file that applies a window (pickerOnApply / preset click / Include)
  // therefore renders with its OWN `${ALLOCATOR_A}-<test>` key (the
  // ScenarioComposer.save.test.tsx CR-01 idiom).
  it("window: MANDATORY member_count changes when the window moves — widening past B's last day drops it (2 → 1), narrowing restores it (1 → 2)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-w01-move`}
        allocatorMandate={null}
      />,
    );
    // Baseline: intersection default → both members.
    expect(lastScenarioMetrics()?.member_count).toBe(2);

    // Open the window control so the (mocked) picker mounts and captures onApply.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));

    // The picker receives the union span as bounds (min = earliest first) and
    // the current window as initialRange — the mount contract for the control.
    expect(lastPickerProps).not.toBeNull();
    expect(lastPickerProps!.initialRange).toEqual({
      start: "2026-01-01",
      end: "2026-01-06",
    });

    // Widen winEnd PAST B's last data day (2026-01-06 → 2026-01-12). The picker
    // bubbles the applied window; the composer injects it POST-collapse onto
    // deAliased.state, so the engine drops B (its span no longer covers the
    // window) → member_count === 1. This is the hazard-fix proof: if the window
    // never reached the engine, member_count would stay 2.
    expect(pickerOnApply).not.toBeNull();
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    const widened = lastScenarioMetrics();
    expect(widened?.member_count).toBe(1);
    expect(widened?.member_ids).toEqual([REF_WIN_A]);

    // Narrow winEnd back within B's coverage (→ 2026-01-06). B is a member again
    // → member_count === 2. Proves the toggle is driven by the live window, not a
    // one-way latch.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-06" });
    });
    expect(lastScenarioMetrics()?.member_count).toBe(2);
  });

  // Phase 58 (COVERAGE-03) — the BlendHeader N is not an independent count; it
  // IS the engine's member_count. Prove the header text and the divisor move
  // together as the window drops a member. The header reads the SAME axis the
  // coverageEligible↔member_ids dev cross-check in ScenarioComposer
  // reconciles, so this is the single-source guarantee under
  // test — if BlendHeader ever recomputed membership, N would diverge here.
  it("COVERAGE-03: BlendHeader N === engine member_count, and the header degrades in lockstep when the window drops a member", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-cov03-lockstep`}
        allocatorMandate={null}
      />,
    );

    // Baseline: intersection default → both A and B are members (member_count 2).
    // The header must read the REAL engine divisor, not a local recount.
    const baseN = lastScenarioMetrics()?.member_count;
    expect(baseN).toBe(2);
    const header = screen.getByTestId("scenario-blend-header");
    expect(header).toHaveTextContent(`Mean of ${baseN} strategies ·`);
    // Non-blocking live region — announced politely, never assertively.
    expect(header).toHaveAttribute("role", "status");

    // Widen the window PAST B's last day → the engine drops B (member_count 1) and
    // the header must degrade IN LOCKSTEP to the "not a blend" copy. Same axis.
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    expect(lastScenarioMetrics()?.member_count).toBe(1);
    expect(screen.getByTestId("scenario-blend-header")).toHaveTextContent(
      "1 strategy — not a blend",
    );
  });

  // Phase 58 (COVERAGE-04) — the include-cost affordance. Widening past B's last
  // day auto-excludes B; its row must carry the amber "Outside window" chip AND a
  // cost-disclosing include button. The load-bearing oracle is the REAL engine
  // member_count: clicking Include must RAISE it (B becomes a member again) and B
  // must leave the auto-excluded group. The button reuses the same applyWindow
  // path as the presets, so this proves the disclosed cost reaches the engine.
  it("COVERAGE-04: an auto-excluded row shows the amber chip + a cost-disclosing include button, and clicking it raises the engine member_count (B re-admitted)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-cov04-include`}
        allocatorMandate={null}
      />,
    );

    // Widen the window PAST B's last day → the engine drops B (member_count 2→1)
    // and B relocates to the auto-excluded group.
    expect(lastScenarioMetrics()?.member_count).toBe(2);
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    expect(lastScenarioMetrics()?.member_count).toBe(1);

    // B's auto-excluded row carries BOTH the amber chip ("Outside window") and the
    // cost-disclosing include button. The button label discloses the moved bound
    // date (the intersection end = B's last day, 2026-01-06) + a whole-month cost
    // ("−…mo") BEFORE applying — no modal.
    const bRow = screen.getByTestId(`auto-excluded-row-${REF_WIN_B}`);
    expect(within(bRow).getByText("Outside window")).toBeInTheDocument();
    const includeBtn = within(bRow).getByTestId(
      `auto-excluded-include-${REF_WIN_B}`,
    );
    expect(includeBtn).toHaveTextContent("Include → shortens window to");
    // The disclosed bound (2026-01-06) + a "−N mo" delta are both in the label.
    expect(includeBtn).toHaveTextContent("Jan 6, 2026");
    expect(includeBtn.textContent).toMatch(/−\d+ mo/);

    // Click Include → narrows the window to the intersection that re-admits B.
    // The REAL engine member_count RISES back to 2 (B is a member again) — the
    // load-bearing oracle that the disclosed cost genuinely reached the engine.
    act(() => {
      fireEvent.click(includeBtn);
    });
    expect(lastScenarioMetrics()?.member_count).toBe(2);
    expect(lastScenarioMetrics()?.member_ids).toEqual(
      expect.arrayContaining([REF_WIN_A, REF_WIN_B]),
    );
    // B has left the auto-excluded group (it is a member again).
    expect(
      screen.queryByTestId(`auto-excluded-row-${REF_WIN_B}`),
    ).not.toBeInTheDocument();
    // The applied window is exactly the intersection [2026-01-01, 2026-01-06].
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");
    // Phase 201.1 D-03 / U-08 pin: the value is exactly one range in the house
    // form (U+00A0 inside each date, U+0020 U+2013 U+0020 between them) and
    // carries no U+2192 arrow.
    const windowValue = screen.getByTestId("scenario-coverage-window-value").textContent;
    expect(windowValue).toBe("Jan\u00a01,\u00a02026 \u2013 Jan\u00a06,\u00a02026");
    expect(windowValue).not.toContain("\u2192");
  });

  // WR-01 — the HEAD-ragged branch. The tail case above only moves the END
  // bound, so `movedBound === "end"` and the label reads "shortens window to
  // {end}". A strategy that STARTS after the window start (span.first >
  // window.start) moves only the START bound instead; disclosing that start
  // date with end-bound phrasing ("shortens window to {start}") would tell the
  // allocator they are trading away RECENT history when they are actually
  // trading away EARLY history. The label must read "moves window start to
  // {start}" and the disclosed date must be the moved START (the intersection
  // start = LATE's first day), with a reconcilable month cost.
  it("COVERAGE-04: a ragged-HEAD auto-excluded row discloses the moved START bound ('moves window start to {start}'), not end-bound phrasing (WR-01)", () => {
    const REF_WIN_LATE = "strat-window-late";
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: WIN_DATES }, // 2026-01-01 … 2026-01-12
            { id: REF_WIN_LATE, dates: WIN_DATES.slice(3) }, // 2026-01-04 … 2026-01-12 (ragged HEAD)
          ]),
        )}
        allocatorId={`${ALLOCATOR_A}-wr01-head`}
        allocatorMandate={null}
      />,
    );

    // Default window = defaultWindowFor(spans) = [2026-01-04, 2026-01-12]
    // (max firsts / min lasts) → both A and LATE are members.
    expect(lastScenarioMetrics()?.member_count).toBe(2);

    // Widen the window START back to 2026-01-01 (BEFORE LATE's first day). LATE's
    // span [01-04, 01-12] no longer covers [01-01, 01-12] → LATE is dropped for a
    // HEAD reason (starts too late). A is the sole member.
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    expect(lastScenarioMetrics()?.member_count).toBe(1);
    expect(lastScenarioMetrics()?.member_ids).toEqual([REF_WIN_A]);

    // The include button discloses the moved START bound with start-bound
    // phrasing — NOT "shortens window to" (which reads as an end move). The
    // disclosed date is the intersection start (LATE's first day, 2026-01-04).
    const lateRow = screen.getByTestId(`auto-excluded-row-${REF_WIN_LATE}`);
    const includeBtn = within(lateRow).getByTestId(
      `auto-excluded-include-${REF_WIN_LATE}`,
    );
    expect(includeBtn).toHaveTextContent("Include → moves window start to");
    expect(includeBtn).not.toHaveTextContent("shortens window");
    expect(includeBtn).toHaveTextContent("Jan 4, 2026");
    // The month cost is reconcilable with the shown (start) bound: the head
    // pulls forward 3 days (01-01 → 01-04), which floors to a "−1 mo" delta.
    expect(includeBtn.textContent).toMatch(/−1 mo/);

    // Clicking Include narrows the window to the intersection that re-admits LATE
    // (the START moves to 2026-01-04); the REAL engine member_count rises to 2.
    act(() => {
      fireEvent.click(includeBtn);
    });
    expect(lastScenarioMetrics()?.member_count).toBe(2);
    expect(lastScenarioMetrics()?.member_ids).toEqual(
      expect.arrayContaining([REF_WIN_A, REF_WIN_LATE]),
    );
    expect(
      screen.queryByTestId(`auto-excluded-row-${REF_WIN_LATE}`),
    ).not.toBeInTheDocument();
    // The applied window is exactly the intersection [2026-01-04, 2026-01-12] —
    // the disclosed start bound is the one that actually moved.
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a04,\u00a02026 – Jan\u00a012,\u00a02026");
  });

  // WR-02 — the BOTH-ends-ragged branch. When a strategy begins after the window
  // start AND ends before the window end, both bounds move; a single-date label
  // ("shortens window to {end}") with a two-ended month cost cannot be
  // reconciled (the head shift is silent). The label must name BOTH moved dates
  // so the shown span and the "−{N} mo" cost agree.
  it("COVERAGE-04: a BOTH-ends-ragged auto-excluded row discloses both moved bounds ('shortens window to {start}–{end}') so the month cost reconciles (WR-02)", () => {
    const REF_WIN_MID = "strat-window-mid";
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: WIN_DATES }, // 2026-01-01 … 2026-01-12
            { id: REF_WIN_MID, dates: WIN_DATES.slice(3, 9) }, // 2026-01-04 … 2026-01-09 (ragged BOTH ends)
          ]),
        )}
        allocatorId={`${ALLOCATOR_A}-wr02-both`}
        allocatorMandate={null}
      />,
    );

    // Default window = [2026-01-04, 2026-01-09] (max firsts / min lasts) → both
    // A and MID are members.
    expect(lastScenarioMetrics()?.member_count).toBe(2);

    // Widen the window to the full range [2026-01-01, 2026-01-12]. MID's span
    // [01-04, 01-09] falls INSIDE on both ends → MID is dropped (ragged both
    // ends). A is the sole member.
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    expect(lastScenarioMetrics()?.member_count).toBe(1);
    expect(lastScenarioMetrics()?.member_ids).toEqual([REF_WIN_A]);

    // The include button names BOTH moved bounds (start–end) — not a single date
    // — so the "−{N} mo" cost (head + tail shift) reconciles against what is
    // shown. The intersection that re-admits MID is [2026-01-04, 2026-01-09].
    const midRow = screen.getByTestId(`auto-excluded-row-${REF_WIN_MID}`);
    const includeBtn = within(midRow).getByTestId(
      `auto-excluded-include-${REF_WIN_MID}`,
    );
    expect(includeBtn).toHaveTextContent("Include → shortens window to");
    // Phase 201 plan 201-37 (gap SC-3, F-11, UI-SPEC Interaction contract 5,
    // R3-01 item 8): a day range is two formatDay calls joined by space, en
    // dash (U+2013), space, and no raw YYYY-MM-DD day reaches the label.
    expect(includeBtn).toHaveTextContent("Jan 4, 2026 – Jan 9, 2026");
    expect(includeBtn.textContent).not.toContain("Jan 4, 2026–Jan 9, 2026");
    expect(includeBtn.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // Head +3 days (01-01 → 01-04) and tail −3 days (01-12 → 01-09) = 6 days →
    // floors to "−1 mo". The single number now names a span, not one bound.
    expect(includeBtn.textContent).toMatch(/−1 mo/);

    // Clicking Include narrows to the both-ends intersection; member_count rises.
    act(() => {
      fireEvent.click(includeBtn);
    });
    expect(lastScenarioMetrics()?.member_count).toBe(2);
    expect(lastScenarioMetrics()?.member_ids).toEqual(
      expect.arrayContaining([REF_WIN_A, REF_WIN_MID]),
    );
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a04,\u00a02026 – Jan\u00a09,\u00a02026");
  });

  it("COVERAGE-04: applying a window (the include path) NEVER reselects a manually-off strategy — manual-off stays sticky (T-58-05)", () => {
    // ENGINE-01 repoint: A + B arrive as REAL per-key sources; B is made
    // MANUALLY-OFF by toggling its data-source switch off (the per-key
    // equivalent of the old selected:false injection). A stays selected. Because
    // B is not selected it never appears in the auto-excluded group (that group
    // is coverage-drops of SELECTED strategies only) — so it carries no include
    // button. The invariant under test: the applyWindow path the include button
    // uses NEVER flips `selected`, so no window move can silently re-admit B.
    render(
      <ScenarioComposer
        payload={makePayload({
          ...unequalSpanBook(),
          apiKeys: [winApiKey(REF_WIN_A), winApiKey(REF_WIN_B)],
        })}
        allocatorId={`${ALLOCATOR_A}-t5805-sticky`}
        allocatorMandate={null}
      />,
    );
    // Toggle B's data source OFF → B is manually excluded (selected:false).
    act(() => {
      fireEvent.click(
        document.querySelector(
          `[data-scope-ref="${REF_WIN_B}"] button[role="switch"]`,
        ) as HTMLElement,
      );
    });

    // Only A is a member (B is manually off — never in the blend, never
    // auto-excluded). B has no include button.
    expect(lastScenarioMetrics()?.member_count).toBe(1);
    expect(lastScenarioMetrics()?.member_ids).toEqual([REF_WIN_A]);
    expect(
      screen.queryByTestId(`auto-excluded-row-${REF_WIN_B}`),
    ).not.toBeInTheDocument();

    // Apply a window (the same setter the include button uses) whose bounds B
    // WOULD cover if it were selected ([2026-01-01, 2026-01-06] = B's own span).
    // The window-move MUST NOT flip B back on — applyWindow only moves the window,
    // it never touches `selected` (WINDOW-03 subset-only / T-58-05). B stays off.
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-06" });
    });
    // Divisor stays 1 (A only) — B was NOT silently re-admitted by the window
    // move; the manually-off strategy is sticky.
    expect(lastScenarioMetrics()?.member_count).toBe(1);
    expect(lastScenarioMetrics()?.member_ids).toEqual([REF_WIN_A]);
  });

  // Pre-landing review I3/I7 — composer-level DefaultChangeNote wiring. The
  // locked "Now showing the common period…" copy may render ONLY while the
  // ACTIVE window IS the common period AND that period truncates the union
  // (the honest showingCommonPeriodTruncated gate). A custom window narrower
  // than the union also truncates it — the old truncation-only gate rendered
  // the common-period copy over it (a lie); this pins the fix falsifiably.
  it("DefaultChangeNote: renders at the intersection default, is SUPPRESSED over a custom window (even one that truncates the union), and disappears on Full range", async () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-i7-note`}
        allocatorMandate={null}
      />,
    );
    // Default window = the intersection [01-01, 01-06], truncating the union
    // ([01-01, 01-12]) → the note renders once storage hydration settles.
    expect(
      await screen.findByTestId("scenario-default-change-note"),
    ).toBeInTheDocument();

    // Apply a CUSTOM window [01-02, 01-12]: it truncates the union but is NOT
    // the common period — the honest gate suppresses the note (the truncation-
    // only gate would have kept showing the common-period copy here).
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-02", end: "2026-01-12" });
    });
    expect(
      screen.queryByTestId("scenario-default-change-note"),
    ).not.toBeInTheDocument();

    // Snap back to the common period → the note is meaningful again.
    fireEvent.click(
      screen.getByRole("button", { name: /Common period \(all in\)/i }),
    );
    expect(
      await screen.findByTestId("scenario-default-change-note"),
    ).toBeInTheDocument();

    // Full-range preset → the union window truncates nothing → note gone.
    fireEvent.click(
      screen.getByRole("button", { name: /Full range \(some drop out\)/i }),
    );
    await waitFor(() =>
      expect(
        screen.queryByTestId("scenario-default-change-note"),
      ).not.toBeInTheDocument(),
    );
  });

  it("window: when the intersection is empty, the engine receives a state WITHOUT a window key (union path preserved)", () => {
    // Two DISJOINT spans → defaultWindowFor(spans) === null → nothing to seed →
    // engineState === engineSet.state (no `window` key added; union-when-absent).
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: WIN_DATES.slice(0, 4) }, // 01-01 … 01-04
            { id: REF_WIN_B, dates: WIN_DATES.slice(8, 12) }, // 01-09 … 01-12
          ]),
        )}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The composed-branch computeScenario call (its strategies carry the window
    // fixtures) receives a state with NO window key.
    const composedArgs = computeScenarioStateArgs.filter(
      (a) =>
        a.strategyIds.includes(REF_WIN_A) && a.strategyIds.includes(REF_WIN_B),
    );
    expect(composedArgs.length).toBeGreaterThan(0);
    for (const a of composedArgs) {
      expect("window" in a.state).toBe(false);
    }
  });
});

// ===========================================================================
// Phase 57 Plan 02 Task 2 — the two coverage presets (WINDOW-04, WINDOW-05)
// ===========================================================================
describe("ScenarioComposer — Phase 57 coverage-window presets (WINDOW-04/05)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  it("preset: both preset buttons and the picker trigger have accessible names", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Common period \(all in\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Full range \(some drop out\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /set coverage window/i }),
    ).toBeInTheDocument();
  });

  it("preset: 'Common period (all in)' snaps the window to the intersection — all selected strategies are members", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-w04-common`}
        allocatorMandate={null}
      />,
    );
    // First widen so the state is off the default, then snap back via the preset.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    expect(lastScenarioMetrics()?.member_count).toBe(1);

    fireEvent.click(
      screen.getByRole("button", { name: /Common period \(all in\)/i }),
    );
    // Intersection = [2026-01-01, 2026-01-06] → BOTH A and B cover it.
    const sm = lastScenarioMetrics();
    expect(sm?.member_count).toBe(2);
    // The applied window is exactly the intersection.
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");
  });

  it("preset: 'Full range (some drop out)' widens to the union — the short-span strategy drops (member_count < selected count)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-w05-full`}
        allocatorMandate={null}
      />,
    );
    // Default = intersection → both in.
    expect(lastScenarioMetrics()?.member_count).toBe(2);

    fireEvent.click(
      screen.getByRole("button", { name: /Full range \(some drop out\)/i }),
    );
    // Union = [2026-01-01, 2026-01-12] → only A (full span) covers it; B drops.
    const sm = lastScenarioMetrics();
    expect(sm?.member_count).toBe(1);
    expect(sm?.member_ids).toEqual([REF_WIN_A]);
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a012,\u00a02026");
  });

  it("preset: 'Common period' is disabled on an empty intersection; 'Full range' stays enabled", () => {
    // Two DISJOINT spans → defaultWindowFor === null (empty intersection).
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: WIN_DATES.slice(0, 4) }, // 01-01 … 01-04
            { id: REF_WIN_B, dates: WIN_DATES.slice(8, 12) }, // 01-09 … 01-12
          ]),
        )}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const common = screen.getByRole("button", {
      name: /Common period \(all in\)/i,
    });
    const full = screen.getByRole("button", {
      name: /Full range \(some drop out\)/i,
    });
    expect(common).toBeDisabled();
    expect(common).toHaveAttribute("aria-disabled", "true");
    expect(full).toBeEnabled();
  });

  it("preset: no separate picker component is forked — the reused CustomRangePicker carries min = union earliest first", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    expect(lastPickerProps).not.toBeNull();
    // min = union earliest first = 2026-01-01 (local midnight).
    expect(isoDayFromDate(lastPickerProps!.min)).toBe("2026-01-01");
    // max = union latest last or today (whichever is later); today > Jan 2026 in
    // this fixture era only if the machine clock is future — assert it is at
    // least the union end.
    expect(isoDayFromDate(lastPickerProps!.max) >= "2026-01-12").toBe(true);
  });
});

// ===========================================================================
// Phase 57 Plan 02 Task 3 — POLISH-01 separation guard (LOCKED)
//
// The coverage window [winStart,winEnd] (analytical membership) is a DISTINCT
// axis from every VIEW axis. This guard proves none of them can leak into
// another:
//   (a) rollingWindow (63/126/252) — the rolling-metrics view of the blend series
//   (b) the ScenarioFactsheetChart MasterBrush brush-zoom (persist=false view pan)
//   (c) per-strategy startDates — the legacy include-from axis
// ===========================================================================
describe("ScenarioComposer — Phase 57 POLISH-01 separation guard", () => {
  // A 130-trading-day fixture so BOTH the 63-day ("3M") AND 126-day ("6M")
  // rolling windows are enabled and clickable (the 12-day fixtures above leave
  // every rolling option disabled; the default active window is 6M=126). Dates
  // are consecutive calendar days from 2026-01-01, sufficient for the rolling
  // usableN gate (which counts overlapping daily-return rows, not trading days).
  const LONG_DATES = Array.from({ length: 130 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 0, 1));
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  it("POLISH-01: changing the rolling window (3M/6M/12M) does NOT change the state.window passed to computeScenario", () => {
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: LONG_DATES },
            { id: REF_WIN_B, dates: LONG_DATES },
          ]),
        )}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // The window value the engine currently sees (both spans equal → full
    // intersection window covering everything).
    const windowBefore = computeScenarioStateArgs
      .filter(
        (a) =>
          a.strategyIds.includes(REF_WIN_A) &&
          a.strategyIds.includes(REF_WIN_B),
      )
      .at(-1)?.state.window;
    expect(windowBefore).toBeDefined();

    computeScenarioStateArgs.length = 0;

    // Change the ROLLING window (a separate VIEW axis). Click "3M" (63) in the
    // "Rolling window" group.
    const rollingGroup = screen.getByRole("group", { name: /rolling window/i });
    fireEvent.click(within(rollingGroup).getByRole("button", { name: "3M" }));

    // The coverage window the engine sees is UNCHANGED — rolling is a view of the
    // blend series, never the analytical membership window.
    const windowAfter = computeScenarioStateArgs
      .filter(
        (a) =>
          a.strategyIds.includes(REF_WIN_A) &&
          a.strategyIds.includes(REF_WIN_B),
      )
      .at(-1)?.state.window;
    // If the rolling click triggered no recompute (window is state-only), the
    // last-known window is still the pre-click one; either way it must equal it.
    expect(windowAfter ?? windowBefore).toEqual(windowBefore);
    // The coverage-window READOUT is unchanged by a rolling-window click.
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – May\u00a010,\u00a02026");
  });

  it("POLISH-01: ScenarioFactsheetChart's brush stays a VIEW axis — the mount receives NO coverage-window prop and no persist prop", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p01-brush`}
        allocatorMandate={null}
      />,
    );
    // Move the coverage window (widen to union) so a leak, if any, would surface.
    fireEvent.click(
      screen.getByRole("button", { name: /Full range \(some drop out\)/i }),
    );

    const props = vi.mocked(ScenarioFactsheetChart).mock.calls.at(-1)?.[0] as
      | Record<string, unknown>
      | undefined;
    expect(props).toBeDefined();
    // The coverage window is NEVER threaded to the factsheet chart — the brush is
    // a self-contained persist=false view control (POLISH-01). None of these
    // coverage-window prop names appear on the mount.
    for (const forbidden of [
      "window",
      "coverageWindow",
      "winStart",
      "winEnd",
      "winRange",
      "persist",
    ]) {
      expect(forbidden in props!).toBe(false);
    }
  });

  it("POLISH-01: source guard — the composer never passes persist / a coverage-window prop to ScenarioFactsheetChart, and the brush stays persist=false", () => {
    const src = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        "ScenarioComposer.tsx",
      ),
      "utf8",
    );
    // The composer mount block for ScenarioFactsheetChart must not pass persist
    // nor thread the coverage window into it.
    // 164.8.2: the `expect(mountIdx).toBeGreaterThan(-1)` that stood here is now
    // `requireIndex`'s job (same condition, named message). The CLOSING anchor
    // was never checked at all: `src.indexOf("/>", mountIdx)` misses to -1 and
    // `slice(mountIdx, -1)` is the rest of the file, so the two NEGATIVE matches
    // below would have been aimed at unrelated source — passing or failing for
    // reasons having nothing to do with the mount block.
    const mountIdx = requireIndex(
      src.indexOf("<ScenarioFactsheetChart"),
      "<ScenarioFactsheetChart",
    );
    const mountEnd = requireIndex(
      src.indexOf("/>", mountIdx),
      "/> closing <ScenarioFactsheetChart",
    );
    const mountBlock = src.slice(mountIdx, mountEnd);
    expect(mountBlock).not.toMatch(/persist=/);
    expect(mountBlock).not.toMatch(/winStart|winEnd|coverageWindow/);
    // The brush-zoom stays persist=false inside ScenarioFactsheetChart itself.
    const chartSrc = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        "..",
        "widgets",
        "performance",
        "ScenarioFactsheetChart.tsx",
      ),
      "utf8",
    );
    expect(chartSrc).toMatch(/persist=\{false\}/);
  });

  it("CALIBRATION (164.8.2) — requireIndex bites on BOTH shapes the -1 used to feed", () => {
    const src = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "ScenarioComposer.tsx"),
      "utf8",
    );

    // --- shape 1: the missing CLOSING anchor of the mount block --------------
    const noSelfClose = src.replaceAll("/>", "/ >");
    expect(noSelfClose, "mutation 1 did not apply").not.toBe(src);
    expect(
      noSelfClose.includes("/>"),
      "mutation 1 left the anchor present",
    ).toBe(false);
    const mutantMountIdx = noSelfClose.indexOf("<ScenarioFactsheetChart");
    expect(mutantMountIdx).toBeGreaterThan(-1);
    // MEASURED: the old form kept going, slicing to the end of the FILE.
    const oldBlock = noSelfClose.slice(
      mutantMountIdx,
      noSelfClose.indexOf("/>", mutantMountIdx),
    );
    // Exactly "from the mount to the end of the file, minus one character" —
    // the signature of `slice(start, -1)`.
    expect(oldBlock.length).toBe(noSelfClose.length - mutantMountIdx - 1);
    // The real narrowing is a named finding instead.
    expect(() =>
      requireIndex(
        noSelfClose.indexOf("/>", mutantMountIdx),
        "/> closing <ScenarioFactsheetChart",
      ),
    ).toThrow(/is ABSENT from the subject/);
    // CONTROL — the real source still yields a bounded mount block.
    const realIdx = requireIndex(
      src.indexOf("<ScenarioFactsheetChart"),
      "<ScenarioFactsheetChart",
    );
    const realBlock = src.slice(
      realIdx,
      requireIndex(src.indexOf("/>", realIdx), "/> closing"),
    );
    expect(realBlock).toContain("<ScenarioFactsheetChart");
    // …and it is a BOUNDED block, orders of magnitude short of the file tail
    // the degenerate form produced.
    expect(realBlock.length * 10).toBeLessThan(src.length - realIdx);

    // --- shape 2: the missing ARRAY label the adjacency check is about -------
    // CORR-02's oracle. A three-entry axis that repeated one leg and dropped
    // another satisfied `order.length === 3`, and `Math.abs(-1 - 0)` is 1, so
    // the adjacency assertion was GREEN over a subject missing the very leg it
    // names. That is the vacuity this fix removes.
    const dropped = ["key ETH", "key ETH", "key SOL"];
    expect(dropped.includes("key BTC"), "the anchor is still present").toBe(
      false,
    );
    expect(Math.abs(dropped.indexOf("key BTC") - dropped.indexOf("key ETH"))).toBe(
      1,
    ); // ⛔ the old form's GREEN
    expect(() => requireIndex(dropped.indexOf("key BTC"), "key BTC")).toThrow(
      /is ABSENT from the subject/,
    );
    // CONTROL — a real, complete axis passes through untouched.
    const intact = ["key BTC", "key ETH", "key SOL"];
    expect(
      Math.abs(
        requireIndex(intact.indexOf("key BTC"), "key BTC") -
          requireIndex(intact.indexOf("key ETH"), "key ETH"),
      ),
    ).toBe(1);
  });

  it("POLISH-01: changing the coverage window leaves rollingWindow and per-strategy startDates untouched", () => {
    // Both strategies full 130-day spans so the default 6M (126) rolling window
    // is ENABLED (usableN = 130 >= 126). ENGINE-01 repoint: A + B arrive as REAL
    // per-key sources, so the per-strategy startDates are the series starts
    // (LONG_DATES[0]) — the third distinct axis the coverage-window edit must
    // leave untouched (the old holdings-path custom startDate injection has no
    // per-key vehicle; the invariant it guarded is preserved on the real axis).
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: LONG_DATES },
            { id: REF_WIN_B, dates: LONG_DATES },
          ]),
        )}
        allocatorId={`${ALLOCATOR_A}-p01-axes`}
        allocatorMandate={null}
      />,
    );

    // Record the active rolling-window button before touching the coverage window.
    const rollingGroup = screen.getByRole("group", { name: /rolling window/i });
    const activeBefore = within(rollingGroup)
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-pressed") === "true")?.textContent;
    expect(activeBefore).toBe("6M"); // default 126

    // Record startDates flowing into the engine before the coverage change.
    const startDatesBefore = computeScenarioStateArgs
      .filter((a) => a.strategyIds.includes(REF_WIN_A))
      .at(-1)?.state.startDates;
    expect(startDatesBefore).toEqual({
      [REF_WIN_A]: LONG_DATES[0],
      [REF_WIN_B]: LONG_DATES[0],
    });

    // Change the COVERAGE window via the picker (narrow it slightly, keeping
    // >=126 overlapping days so the 6M rolling option's ENABLED state is not a
    // confound). This must NOT touch the rolling window nor per-strategy
    // startDates — the coverage window is a distinct axis.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: LONG_DATES[1], end: LONG_DATES[129] });
    });

    const activeAfter = within(rollingGroup)
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-pressed") === "true")?.textContent;
    expect(activeAfter).toBe("6M"); // rolling window unchanged

    const startDatesAfter = computeScenarioStateArgs
      .filter((a) => a.strategyIds.includes(REF_WIN_A))
      .at(-1)?.state.startDates;
    // The legacy include-from axis is byte-identical across a coverage-window edit.
    expect(startDatesAfter).toEqual(startDatesBefore);
  });
});

// ===========================================================================
// Phase 57 Plan 03 Task 1 — coverageEligible auto-toggle state machine
// (WINDOW-02 widen→auto-off, WINDOW-03 narrow→auto-on, subset-only guard)
//
// The auto-excluded GROUP (Task 2) is the UI proof of coverage-off; here the
// oracle is the ENGINE membership (`member_count`/`member_ids` on the real
// computeScenario — @/lib/scenario is un-mocked; series-space engine, ENGINE-01).
// The composer's coverageEligible memo uses the SAME `covers(coverageSpanOf(...))`
// predicate the engine applies, so the UI group and the engine divisor can
// never disagree — and `selected` (the manual subset axis) is never mutated by
// a coverage change.
// ===========================================================================
describe("ScenarioComposer — Phase 57 Plan 03 auto-toggle (WINDOW-02/03)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  it("WINDOW-02: widening the window past B's last day auto-excludes B (member_count 2 → 1)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-w02-widen`}
        allocatorMandate={null}
      />,
    );
    // Default intersection window → both members.
    expect(lastScenarioMetrics()?.member_count).toBe(2);

    // Widen winEnd past B's last data day (01-06 → 01-12): coverageEligible[B]
    // flips false (its span no longer covers the window) → B drops from the blend
    // AND the divisor. member_count === 1, member_ids === [A].
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    const sm = lastScenarioMetrics();
    expect(sm?.member_count).toBe(1);
    expect(sm?.member_ids).toEqual([REF_WIN_A]);
  });

  it("WINDOW-03: narrowing back within B's coverage auto-restores it (member_count 1 → 2)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-w03-narrow`}
        allocatorMandate={null}
      />,
    );
    // Widen → B auto-excluded.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    expect(lastScenarioMetrics()?.member_count).toBe(1);

    // Narrow winEnd back within B's coverage (→ 01-06): coverageEligible[B] flips
    // true → B returns to the blend. Not a one-way latch.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-06" });
    });
    const sm = lastScenarioMetrics();
    expect(sm?.member_count).toBe(2);
    expect(sm?.member_ids).toEqual(
      expect.arrayContaining([REF_WIN_A, REF_WIN_B]),
    );
  });

  it("WINDOW-03 subset-only: an UNSELECTED strategy is NEVER auto-added even when the window covers it", () => {
    // B is FULL-span (01-01…01-12) but manually OFF (selected=false). A is short
    // (01-01…01-06). The default window is A's span; a narrow to A's span "covers"
    // B (B's span ⊇ [01-01,01-06]) — but B must stay OUT because it is not in the
    // selected subset. coverageEligible is consulted for SELECTED strategies only;
    // in-blend = selected && coverageEligible. ENGINE-01 repoint: A + B arrive as
    // REAL per-key sources; B is made UNSELECTED by toggling its data source off.
    render(
      <ScenarioComposer
        payload={makePayload({
          ...winUnits([
            { id: REF_WIN_A, dates: WIN_DATES.slice(0, 6) }, // 01-01 … 01-06 (selected)
            { id: REF_WIN_B, dates: WIN_DATES }, // 01-01 … 01-12 (toggled OFF below)
          ]),
          apiKeys: [winApiKey(REF_WIN_A), winApiKey(REF_WIN_B)],
        })}
        allocatorId={`${ALLOCATOR_A}-w03-subset`}
        allocatorMandate={null}
      />,
    );
    act(() => {
      fireEvent.click(
        document.querySelector(
          `[data-scope-ref="${REF_WIN_B}"] button[role="switch"]`,
        ) as HTMLElement,
      );
    });
    // Only A is selected → only A is a member, even though B's span covers the
    // window. The engine's activeStrategies filter (selected truthy) already
    // excludes B; the UI never fabricates its inclusion.
    const sm = lastScenarioMetrics();
    expect(sm?.member_count).toBe(1);
    expect(sm?.member_ids).toEqual([REF_WIN_A]);

    // Snap to A's intersection window (which fully covers B's span too) and
    // re-assert: B is STILL excluded (subset-only, not coverage).
    fireEvent.click(
      screen.getByRole("button", { name: /Common period \(all in\)/i }),
    );
    const after = lastScenarioMetrics();
    expect(after?.member_count).toBe(1);
    expect(after?.member_ids).toEqual([REF_WIN_A]);
  });

  it("dev-invariant: { selected && coverageEligible } === member_ids on a passthrough set (UI group never desyncs from the divisor)", () => {
    // Both selected, unequal spans, widen so exactly one drops for coverage. The
    // engine's member_ids is the ground truth; the composer derives the same set
    // from selected && coverageEligible on the SAME deAliased strategies. On a
    // passthrough (non-aliased) book they align 1:1 — assert it directly.
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-w03-devinv`}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    // member_ids = the coverage-eligible selected set. A covers [01-01,01-12], B
    // does not → member_ids === [A]. This is exactly { selected && eligible }.
    expect(lastScenarioMetrics()?.member_ids).toEqual([REF_WIN_A]);
  });

  it("selected is NOT mutated by a window change — the toggle map is coverage-independent", () => {
    // Widening past B for coverage must not flip B's `selected` (manual axis). The
    // engine state arg carries `selected`; assert B stays selected=true across the
    // widen (only coverageEligible, an ephemeral derivation, changes).
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-w03-selected`}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    const composedArg = computeScenarioStateArgs
      .filter(
        (a) =>
          a.strategyIds.includes(REF_WIN_A) &&
          a.strategyIds.includes(REF_WIN_B),
      )
      .at(-1);
    expect(composedArg).toBeDefined();
    // B is coverage-excluded from the blend but STILL selected (its span is not a
    // member of the widened window, yet `selected[B]` is untouched).
    expect(
      (composedArg!.state.selected as Record<string, boolean>)[REF_WIN_B],
    ).toBe(true);
  });
});

// ===========================================================================
// Phase 57 Plan 03 Task 2 — auto-excluded group + inline reason + animation
// (POLISH-02)
//
// A coverage-dropped row (selected && !coverageEligible) renders in a distinct
// "Auto-excluded (outside window)" group with a minimal honest inline reason,
// animates (fade+slide) into place respecting prefers-reduced-motion, and stays
// separate from manual-off. The group is absent when nothing is dropped.
// ===========================================================================
describe("ScenarioComposer — Phase 57 Plan 03 auto-excluded group (POLISH-02)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  it("auto-excluded: a coverage-dropped strategy renders in the group with an inline reason", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p02-reason`}
        allocatorMandate={null}
      />,
    );
    // Widen past B's last day → B is coverage-auto-excluded.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });

    // The group renders with an accessible label naming it.
    const group = screen.getByTestId("scenario-auto-excluded-group");
    expect(group).toBeInTheDocument();
    expect(
      within(group).getByText(/Auto-excluded \(outside window\)/i),
    ).toBeInTheDocument();

    // B's row is inside it, with a minimal honest reason (real text).
    const row = within(group).getByTestId(`auto-excluded-row-${REF_WIN_B}`);
    expect(row).toBeInTheDocument();
    // On a phone the reason goes below the name. It ran past the right edge of the screen.
    expect(row).toHaveClass("flex-wrap");
    expect(row.querySelector(".shrink-0")).toBeNull();
    const reason = within(row).getByTestId("auto-excluded-reason");
    // B ends 2026-01-06 (< window end 2026-01-12) → "ends Jan 2026 — outside window".
    // 201 D-11: the month goes through formatMonth ("Mon YYYY"), the one date format.
    expect(reason).toHaveTextContent("ends Jan 2026 — outside window");
    // Real text, not color-only.
    expect(reason.textContent?.trim().length ?? 0).toBeGreaterThan(0);
  });

  it("auto-excluded: a ragged-head strategy (starts after the window start) reads 'starts {Mon}'", () => {
    // Distinct from the "ends {Mon}" tail branch above: this exercises the OTHER
    // coverageDropReason branch (span.first > window.start). A: full 01-01…01-12.
    // LATE: starts 01-03. A window opening on 01-01 covers A but NOT LATE (its
    // first day 01-03 falls after winStart) → LATE is coverage-excluded and its
    // row must read "starts Jan 2026 — outside window", not the tail phrasing.
    const REF_WIN_LATE = "strat-window-late";
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: WIN_DATES }, // 01-01 … 01-12
            { id: REF_WIN_LATE, dates: WIN_DATES.slice(2) }, // 01-03 … 01-12 (ragged head)
          ]),
        )}
        allocatorId={`${ALLOCATOR_A}-p02-head`}
        allocatorMandate={null}
      />,
    );
    // Open the window on 01-01 (before LATE's first day) through 01-12.
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    // A is the sole member; LATE is auto-excluded for STARTING after winStart.
    expect(lastScenarioMetrics()?.member_ids).toEqual([REF_WIN_A]);
    const row = screen.getByTestId(`auto-excluded-row-${REF_WIN_LATE}`);
    const reason = within(row).getByTestId("auto-excluded-reason");
    expect(reason).toHaveTextContent(/starts Jan 2026/i);
    expect(reason).toHaveTextContent(/outside window/i);
  });

  it("auto-excluded: the animated row uses duration-300 + ease-out + motion-reduce:transition-none on every transition-carrying element", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p02-motion`}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    const row = screen.getByTestId(`auto-excluded-row-${REF_WIN_B}`);
    const cls = row.className;
    // DESIGN.md Motion: medium 250ms → Tailwind duration-300 (duration-250 is not
    // a valid v4 token and silently drops).
    expect(cls).toContain("duration-300");
    expect(cls).not.toContain("duration-250");
    expect(cls).toContain("ease-out");
    // Pitfall 5 — reduced-motion honoured on EVERY element carrying a transition.
    expect(cls).toContain("motion-reduce:transition-none");
    // No transition-* utility may exist without the reduced-motion guard.
    const transitionCarriers = Array.from(
      row.querySelectorAll<HTMLElement>('[class*="transition"]'),
    ).concat(cls.includes("transition") ? [row] : []);
    for (const el of transitionCarriers) {
      expect(el.className).toContain("motion-reduce:transition-none");
    }
  });

  it("auto-excluded: the group is ABSENT when no strategy is coverage-dropped", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    // Default intersection window → both members, nothing dropped.
    expect(lastScenarioMetrics()?.member_count).toBe(2);
    expect(
      screen.queryByTestId("scenario-auto-excluded-group"),
    ).not.toBeInTheDocument();
  });

  it("auto-excluded: manual-off rows are NOT in the auto-excluded group (the two states stay distinct)", () => {
    // A selected + short-span; B UNSELECTED (manual-off) + full-span. Narrow to
    // A's span so B WOULD be coverage-eligible — but B is manual-off, so it must
    // NOT appear in the coverage-auto-excluded group (and there is nothing
    // coverage-dropped, so the group is absent entirely). ENGINE-01 repoint: A +
    // B arrive as REAL per-key sources; B is made manual-off by toggling it off.
    render(
      <ScenarioComposer
        payload={makePayload({
          ...winUnits([
            { id: REF_WIN_A, dates: WIN_DATES.slice(0, 6) }, // selected, 01-01…01-06
            { id: REF_WIN_B, dates: WIN_DATES }, // toggled OFF below, 01-01…01-12
          ]),
          apiKeys: [winApiKey(REF_WIN_A), winApiKey(REF_WIN_B)],
        })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    act(() => {
      fireEvent.click(
        document.querySelector(
          `[data-scope-ref="${REF_WIN_B}"] button[role="switch"]`,
        ) as HTMLElement,
      );
    });
    // The manual-off B is never in the auto-excluded group.
    expect(
      screen.queryByTestId(`auto-excluded-row-${REF_WIN_B}`),
    ).not.toBeInTheDocument();
    // Nothing is coverage-dropped → group absent.
    expect(
      screen.queryByTestId("scenario-auto-excluded-group"),
    ).not.toBeInTheDocument();
  });

  it("auto-excluded: the group uses DESIGN.md warning tokens (no raw hex / px)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p02-tokens`}
        allocatorMandate={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    const group = screen.getByTestId("scenario-auto-excluded-group");
    const cls = group.className;
    // DESIGN.md warning-token utility classes (bg / border / text), no raw hex.
    expect(cls).toMatch(/warning/);
    expect(cls).not.toMatch(/#[0-9a-fA-F]{6}/);
    expect(cls).not.toMatch(/\[\d+px\]/);
  });

  // Pre-landing review I8a — the includeCost===null branch: a SELECTED strategy
  // whose span has NO intersection with the current window is auto-excluded
  // with chip + honest reason, but there is NO window that could re-admit it,
  // so the cost-disclosing include button must NOT render (a dead-end button
  // would disclose a window the apply path cannot produce).
  it("auto-excluded: a row with NO intersection with the current window shows chip + reason but NO include button (includeCost === null)", () => {
    const REF_WIN_SHORT = "strat-window-short-head";
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: WIN_DATES }, // 2026-01-01 … 2026-01-12
            { id: REF_WIN_SHORT, dates: WIN_DATES.slice(0, 3) }, // 01-01 … 01-03
          ]),
        )}
        allocatorId={`${ALLOCATOR_A}-i8a-nocost`}
        allocatorMandate={null}
      />,
    );
    // Apply a window DISJOINT from SHORT's span ([01-05, 01-12] vs 01-01…01-03):
    // SHORT is coverage-dropped and no intersection can re-admit it.
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-05", end: "2026-01-12" });
    });
    const row = screen.getByTestId(`auto-excluded-row-${REF_WIN_SHORT}`);
    // Chip + honest reason still render (never color-only, never a dead end
    // without explanation) …
    expect(within(row).getByText("Outside window")).toBeInTheDocument();
    expect(
      within(row).getByTestId("auto-excluded-reason").textContent,
    ).toMatch(/outside window/);
    // … but the include affordance is honestly absent.
    expect(
      within(row).queryByTestId(`auto-excluded-include-${REF_WIN_SHORT}`),
    ).not.toBeInTheDocument();
  });

  // Pre-landing review I8b — composition-list chip derivation: the chip is a
  // projection of the row's `enabled` (selected axis) + the threaded
  // coverageEligible map. An enabled+eligible added row reads "In blend"; a
  // manually-toggled-off row reads "Excluded" (the sticky manual state, never
  // the amber auto-excluded chip).
  it("composition list: an enabled+eligible added row shows the 'In blend' chip; toggling it off flips the chip to 'Excluded'", () => {
    render(
      <ScenarioComposer
        payload={makePayload({
          // ENGINE-01 repoint: a catalog-backed added strategy (real series) so
          // its coverageEligible entry is genuine once added.
          strategies: [
            catalogStrategy(
              REF_WIN_A,
              REF_WIN_A,
              mkWinStrat(REF_WIN_A, WIN_DATES).daily_returns,
            ),
          ],
        })}
        allocatorId={`${ALLOCATOR_A}-i8b-chips`}
        allocatorMandate={null}
      />,
    );
    // Add the strategy so its composition row renders. Enabled by default → "In
    // blend" (its own span covers the auto-default window).
    addStrategy({
      id: REF_WIN_A,
      name: REF_WIN_A,
      markets: [],
      strategy_types: [],
    });
    const row = document.querySelector(
      `[data-scope-ref="${REF_WIN_A}"]`,
    ) as HTMLElement;
    expect(row).not.toBeNull();
    expect(within(row).getByText("In blend")).toBeInTheDocument();
    expect(within(row).queryByText("Excluded")).not.toBeInTheDocument();

    // Toggle the row off (a MUTATING gesture — per-test allocator key above):
    // the chip flips to the sticky manual "Excluded" state.
    fireEvent.click(
      within(row).getByRole("switch", {
        name: `Toggle ${REF_WIN_A} on/off in scenario`,
      }),
    );
    expect(within(row).getByText("Excluded")).toBeInTheDocument();
    expect(within(row).queryByText("In blend")).not.toBeInTheDocument();
  });
});

// ===========================================================================
// Phase 57 Plan 03 Task 3 — empty-intersection warning banner + deselect
// (WINDOW-06)
//
// When the SELECTED set shares no common window (defaultWindowFor === null), an
// inline warning banner names the outlier(s) via outlierIdsFor and offers a
// one-click "Deselect {name}" that removes the outlier from the subset —
// restoring a non-null intersection (guided fix, not a dead-end). Absent when
// the set has a common window.
// ===========================================================================
describe("ScenarioComposer — Phase 57 Plan 03 empty-intersection banner (WINDOW-06)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // ENGINE-01 repoint: two DISJOINT-span legs delivered as ADDED strategies
  // (REF_BTC / REF_ETH as the added ids). The deselect handler routes an added
  // outlier through `handleRemoveAdded` (per-key units have no toggle-off vehicle
  // for the banner), so the guided-fix Deselect is exercised faithfully on the
  // series-space engine. ETH is the outlier (latest start 01-09…01-12 pushes the
  // overlap empty). The added-strategy NAME is the ref itself (no `key ` prefix),
  // so the "Deselect {name}" oracle is byte-unchanged.
  const BTC_EARLY = WIN_DATES.slice(0, 4); // 01-01 … 01-04
  const ETH_LATE = WIN_DATES.slice(8, 12); // 01-09 … 01-12
  /** A payload whose catalog carries the two disjoint-span legs so `addStrategy`
   *  resolves their series from the book (no lazy fetch). */
  function disjointCatalog(): Partial<MyAllocationDashboardPayload> {
    return {
      strategies: [
        catalogStrategy(REF_BTC, REF_BTC, mkWinStrat(REF_BTC, BTC_EARLY).daily_returns),
        catalogStrategy(REF_ETH, REF_ETH, mkWinStrat(REF_ETH, ETH_LATE).daily_returns),
      ],
    };
  }
  /** Add both disjoint legs so the SELECTED set has an empty intersection. */
  function addDisjointPair(): void {
    addStrategy({ id: REF_BTC, name: REF_BTC, markets: [], strategy_types: [] });
    addStrategy({ id: REF_ETH, name: REF_ETH, markets: [], strategy_types: [] });
  }

  it("WINDOW-06: an empty-intersection selected set renders a warning banner naming the outlier + a Deselect button", () => {
    render(
      <ScenarioComposer
        payload={makePayload(disjointCatalog())}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addDisjointPair();
    const banner = screen.getByTestId("scenario-empty-intersection-banner");
    expect(banner).toBeInTheDocument();
    // role/aria for a NON-blocking guided fix: role=status + aria-live=polite per
    // DESIGN-05 (role=alert is reserved for blocking errors; this banner is an
    // explicitly non-blocking, recoverable guided fix, so it announces politely).
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).toHaveAttribute("aria-live", "polite");
    // The outlier is named (ETH is the latest-start holding breaking the overlap).
    expect(
      within(banner).getAllByText(new RegExp(REF_ETH)).length,
    ).toBeGreaterThan(0);
    // A "Deselect {name}" button with an accessible name naming the strategy.
    expect(
      within(banner).getByRole("button", {
        name: new RegExp(`Deselect ${REF_ETH}`, "i"),
      }),
    ).toBeInTheDocument();
  });

  it("WINDOW-06: clicking Deselect removes the outlier, the banner disappears, and a valid intersection is restored", () => {
    render(
      <ScenarioComposer
        payload={makePayload(disjointCatalog())}
        // Own allocatorId: this test MUTATES (Deselect → handleRemoveAdded) and
        // the draft hook persists on a 150ms debounce (H-0125) that is not
        // cancelled on unmount. Under slower CI the leaked write lands after
        // teardown and pollutes a later test that shares the key. A per-test key
        // isolates the write. (Deterministic in CI, green locally — this branch's
        // first CI run surfaced it.)
        allocatorId={`${ALLOCATOR_A}-w06-deselect`}
        allocatorMandate={null}
      />,
    );
    addDisjointPair();
    const banner = screen.getByTestId("scenario-empty-intersection-banner");
    fireEvent.click(
      within(banner).getByRole("button", {
        name: new RegExp(`Deselect ${REF_ETH}`, "i"),
      }),
    );
    // Banner gone (only BTC remains selected → single-span intersection non-null).
    expect(
      screen.queryByTestId("scenario-empty-intersection-banner"),
    ).not.toBeInTheDocument();
    // A common window exists again → the window control is present and the engine
    // blends the remaining member (BTC) over a valid window.
    expect(
      screen.getByTestId("scenario-coverage-window"),
    ).toBeInTheDocument();
    expect(lastScenarioMetrics()?.member_ids).toEqual([REF_BTC]);
  });

  it("WINDOW-06: the banner is ABSENT when the selected set has a common window", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(
      screen.queryByTestId("scenario-empty-intersection-banner"),
    ).not.toBeInTheDocument();
  });

  it("WINDOW-06: the banner uses DESIGN.md warning tokens (no raw hex / px)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(disjointCatalog())}
        // Own allocatorId so a debounced draft write leaked from the mutating
        // Deselect test above (150ms, not cancelled on unmount) can never
        // hydrate here on slower CI and turn this disjoint book BTC-only.
        allocatorId={`${ALLOCATOR_A}-w06-tokens`}
        allocatorMandate={null}
      />,
    );
    addDisjointPair();
    const cls = screen.getByTestId("scenario-empty-intersection-banner")
      .className;
    expect(cls).toMatch(/warning/);
    expect(cls).not.toMatch(/#[0-9a-fA-F]{6}/);
    expect(cls).not.toMatch(/\[\d+px\]/);
  });
});

// ===========================================================================
// Phase 59 Plan 02 (PERSIST-01) — reopen seeds the coverage window from the
// saved draft, and the provenance note is shown ONLY for an upgraded-v2 draft.
//
// The window is Phase-57 composer-LOCAL state (winStart/winEnd → coverageWindow),
// seeded on mount from the intersection of the selected spans. On reopen:
//   • a v3 draft WITH a window applies it VERBATIM (windowTouchedRef stays true →
//     the auto-default effect never overrides it) — recompute at the saved
//     window, no stored series replayed;
//   • an upgraded-v2 (windowless) draft releases the window gate so the effect
//     re-seeds the intersection ("common period") AND raises the provenance note
//     (decode reason "upgraded_v2_windowless");
//   • a fresh v3 draft with no window defaults to the intersection but NEVER
//     shows the note.
// The unequal-span book (A: 01-01…01-12, B: 01-01…01-06) gives a non-null
// windowBounds (so the control + note slot mount) and a known intersection
// [2026-01-01, 2026-01-06].
// ===========================================================================
describe("ScenarioComposer — Phase 59 reopen window + provenance (PERSIST-01)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    pickerOnApply = null;
    lastPickerProps = null;
    cleanup();
  });

  /** A v3 draft carrying an explicit coverage window (owner's saved window). */
  function v3DraftWithWindow(window: { start: string; end: string }) {
    return {
      ...defaultDraftFromHoldings(
        unequalSpanBook().holdingsSummary as Parameters<typeof defaultDraftFromHoldings>[0],
      ),
      window,
    };
  }

  /** A pre-v1.5 v2 draft (no window). The codec upgrades it on read to outcome
   *  "ok" + reason "upgraded_v2_windowless". Built by taking a valid current
   *  draft and stamping schema_version back to the prior version. */
  function upgradedV2Draft() {
    return {
      ...defaultDraftFromHoldings(
        unequalSpanBook().holdingsSummary as Parameters<typeof defaultDraftFromHoldings>[0],
      ),
      schema_version: 2,
    };
  }

  /** A fresh v3 draft with no window (a v3 saved before a window was chosen). */
  function freshV3Windowless() {
    return defaultDraftFromHoldings(
      unequalSpanBook().holdingsSummary as Parameters<typeof defaultDraftFromHoldings>[0],
    );
  }

  it("PERSIST-01: reopening a v3 draft WITH a window seeds the composer window VERBATIM (readout shows the saved window, not the intersection default), no provenance note", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-v3win`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    // Baseline: the mount auto-default seeded the intersection [01-01, 01-06].
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");

    // Reopen a v3 draft whose SAVED window is a NARROWER [01-02, 01-05] — a value
    // the intersection default would never produce, so it can only be the applied
    // saved window (proving reopen seeds from draft.window, not a re-derivation).
    act(() => {
      openSaved?.({
        id: "saved-v3-win",
        name: "V3 with window",
        draft: v3DraftWithWindow({ start: "2026-01-02", end: "2026-01-05" }),
      });
    });

    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a02,\u00a02026 – Jan\u00a05,\u00a02026");
    // No provenance note for a fresh v3-with-window open.
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();
  });

  it("PERSIST-01: reopening an upgraded-v2 (windowless) draft defaults the window to the intersection AND shows the provenance note", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-v2up`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    // First narrow the window to prove the reopen RESETS it to the intersection
    // default (not merely inherits the mount seed).
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply?.({ start: "2026-01-03", end: "2026-01-04" });
    });
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a03,\u00a02026 – Jan\u00a04,\u00a02026");
    // No note yet — this is a live edit, not an upgraded-v2 reopen.
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();

    // Reopen a pre-v1.5 v2 draft — the codec upgrades it (ok + provenance) and
    // the composer defaults the window to the intersection [01-01, 01-06].
    act(() => {
      openSaved?.({
        id: "saved-v2",
        name: "Pre-window scenario",
        draft: upgradedV2Draft(),
      });
    });

    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");
    // The provenance note appears with the locked copy + the escape hatch.
    const note = screen.getByTestId("scenario-provenance-note");
    expect(note.textContent).toMatch(/predates coverage windows/);
    expect(
      within(note).getByRole("button", { name: /Show full range/i }),
    ).toBeInTheDocument();
  });

  it("PERSIST-01: reopening a fresh v3 draft with no window defaults to the intersection but NEVER shows the provenance note", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-v3fresh`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    act(() => {
      openSaved?.({
        id: "saved-v3-fresh",
        name: "Fresh v3 windowless",
        draft: freshV3Windowless(),
      });
    });

    // Intersection default applies (windowless v3 → same rule) …
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");
    // … but a fresh v3 is NOT a pre-window upgrade, so no provenance note.
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();
  });

  it("PERSIST-01: the provenance note is EPHEMERAL — opening a fresh v3 after an upgraded-v2 open clears it", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-ephemeral`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    // Upgraded-v2 open → note shows.
    act(() => {
      openSaved?.({
        id: "saved-v2-a",
        name: "Old A",
        draft: upgradedV2Draft(),
      });
    });
    expect(
      screen.getByTestId("scenario-provenance-note"),
    ).toBeInTheDocument();

    // Now open a fresh v3-with-window scenario → the note must clear (it does not
    // persist across opens — a per-scenario provenance signal, Pitfall 3).
    act(() => {
      openSaved?.({
        id: "saved-v3-b",
        name: "Fresh B",
        draft: v3DraftWithWindow({ start: "2026-01-02", end: "2026-01-05" }),
      });
    });
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();
  });

  it("review WR-01: Reset clears the reopened scenario's window — the fresh live-book draft re-seeds the intersection default, not the prior open's window", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-reset-window`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    // Open a saved scenario whose window is NARROWER than the intersection
    // default — a value only the saved draft can produce.
    act(() => {
      openSaved?.({
        id: "saved-v3-win-reset",
        name: "V3 with window",
        draft: v3DraftWithWindow({ start: "2026-01-02", end: "2026-01-05" }),
      });
    });
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a02,\u00a02026 – Jan\u00a05,\u00a02026");

    // Reset (footer Reset → confirm). The fresh draft is a v3 live book — the
    // prior open's FOREIGN window must not linger (the Phase-57 "sticky by
    // design" rationale covers deselect, NOT reset): the auto-default re-seeds
    // the intersection [2026-01-01, 2026-01-06] like any other fresh open.
    fireEvent.click(screen.getByTestId("scenario-footer-reset"));
    fireEvent.click(screen.getByRole("button", { name: /Discard draft/i }));
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");
  });

  it("review WR-02: dismissing the note then reopening the SAME upgraded-v2 scenario re-shows it (dismissal is per-OPEN, not per-scenario-id)", async () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-reopen-same`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    const sameRow = {
      id: "saved-v2-same",
      name: "Old same",
      draft: upgradedV2Draft(),
    };

    // Open the upgraded-v2 scenario → note shows; dismiss it.
    act(() => {
      openSaved?.(sameRow);
    });
    const note = screen.getByTestId("scenario-provenance-note");
    fireEvent.click(within(note).getByRole("button", { name: /Dismiss/i }));
    await waitFor(() => {
      expect(
        screen.queryByTestId("scenario-provenance-note"),
      ).not.toBeInTheDocument();
    });

    // Reopen the SAME scenario (same id, same draft). The loadedScenarioId key
    // alone would not remount the (still-mounted, null-rendering) note — the
    // per-open nonce must, so the note re-shows fresh (Pitfall-3 contract:
    // "remounting the component (a fresh reopen) re-shows it").
    act(() => {
      openSaved?.({ ...sameRow, draft: upgradedV2Draft() });
    });
    expect(
      screen.getByTestId("scenario-provenance-note"),
    ).toBeInTheDocument();
  });

  it("review WR-03: an upgraded-v2 reopen whose selected set has NO common period suppresses the note — the engine runs the union path and the 'common period' copy would be false", () => {
    // Two DISJOINT spans → defaultWindowFor === null → the auto-default seeds
    // nothing → the engine stays on the union-when-absent path. ENGINE-01
    // repoint: disjoint legs as REAL per-key sources (holdings identical to the
    // standard book, so the upgraded-v2 draft's fingerprint still matches and the
    // reopen is applied, not drifted).
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(
          winUnits([
            { id: REF_WIN_A, dates: WIN_DATES.slice(0, 4) }, // 01-01 … 01-04
            { id: REF_WIN_B, dates: WIN_DATES.slice(8, 12) }, // 01-09 … 01-12
          ]),
        )}
        allocatorId={`${ALLOCATOR_A}-p59-disjoint-v2`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    act(() => {
      openSaved?.({
        id: "saved-v2-disjoint",
        name: "Old disjoint",
        draft: upgradedV2Draft(),
      });
    });

    // The engine is on the union path (no window seeded) — the readout says so.
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("All history");
    // The note would claim "showing the common period" — a false statement with
    // no common period — so it is honestly suppressed …
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();
    // … while the Phase-57 empty-intersection banner still guides the user.
    expect(
      screen.getByTestId("scenario-empty-intersection-banner"),
    ).toBeInTheDocument();
  });

  it("ship-review RT-2: clicking the note's 'Show full range' applies the union AND removes the note — no stale 'showing the common period' banner over a full-range window", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-rt2-fullrange`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    // Upgraded-v2 open → the note shows over the intersection default.
    act(() => {
      openSaved?.({
        id: "saved-v2-rt2a",
        name: "Old RT2a",
        draft: upgradedV2Draft(),
      });
    });
    const note = screen.getByTestId("scenario-provenance-note");

    // Take the escape hatch. The window becomes the UNION [01-01, 01-12] — the
    // note's locked "showing the common period" copy is now false, so BOTH the
    // component's dismiss-on-action and the composer's
    // activeWindowIsCommonPeriod gate must drop it.
    act(() => {
      fireEvent.click(
        within(note).getByRole("button", { name: /Show full range/i }),
      );
    });
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a012,\u00a02026");
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();
  });

  it("ship-review RT-2: a custom-window apply while the note is up removes it (the active window is no longer the common period)", () => {
    let openSaved:
      | ((row: { id: string; name: string; draft: unknown }) => void)
      | null = null;
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-rt2-custom`}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          openSaved = open;
        }}
      />,
    );

    act(() => {
      openSaved?.({
        id: "saved-v2-rt2b",
        name: "Old RT2b",
        draft: upgradedV2Draft(),
      });
    });
    expect(
      screen.getByTestId("scenario-provenance-note"),
    ).toBeInTheDocument();

    // Apply a CUSTOM window (narrower than the common period). The component's
    // own dismissal never fired — ONLY the composer's honest render gate
    // (activeWindowIsCommonPeriod, the same equality the DefaultChangeNote
    // gate uses) can remove the note here.
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply?.({ start: "2026-01-02", end: "2026-01-05" });
    });
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a02,\u00a02026 – Jan\u00a05,\u00a02026");
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();
  });

  it("ship-review RT-5: after an Include click the focus lands on the coverage-window control (never dropped to <body> with the unmounted row)", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p59-rt5-focus`}
        allocatorMandate={null}
      />,
    );

    // Widen past B's last day → B is auto-excluded and its row carries the
    // cost-disclosing Include button (the COVERAGE-04 flow).
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });
    const includeBtn = screen.getByTestId(
      `auto-excluded-include-${REF_WIN_B}`,
    );
    includeBtn.focus();
    expect(document.activeElement).toBe(includeBtn);

    // Include narrows the window → B re-admitted → the focused button (and its
    // row) unmounts. Without explicit focus management, focus falls to <body>;
    // the RT-5 handler moves it deterministically to the coverage-window
    // control — the element whose value the click just changed.
    act(() => {
      fireEvent.click(includeBtn);
    });
    expect(
      screen.queryByTestId(`auto-excluded-row-${REF_WIN_B}`),
    ).not.toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByTestId("scenario-coverage-window"),
    );
  });
});

// ---------------------------------------------------------------------------
// P61-BUG-1 (prod canary 2026-07-02) — added strategies must JOIN the per-key
// book projection. Phase 37's per-key path swapped `activeAdapterOutput` to
// `perKeyAdapterOutput`, whose builder has no addedStrategies input, so every
// drawer-add in book mode (per-key gate satisfied — i.e. every real book) was
// built on the holdings path and then discarded wholesale: checked toggle,
// live-looking weight input, ZERO effect on member_count / timeline / KPIs.
// This is the CSV-strategies-plus-API-keys mixed blend path. These tests
// render with the gate TRUE and drive the real per-key builder + merge +
// frozen engine (only the holdings-path builder is mocked, per this file's
// mock philosophy) — they FAIL on the pre-fix composer.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — P61-BUG-1: added strategies join the per-key book projection", () => {
  const P61_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-02-${String(i + 1).padStart(2, "0")}`,
  );
  const P61_KEY_SERIES_A = P61_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const P61_KEY_SERIES_B = P61_DATES.map((date, i) => ({
    date,
    value: [-0.03, 0.04, -0.05, 0.02, -0.01][i % 5],
  }));
  /** Covers the keys' whole span → a member under the intersection default. */
  const P61_ADDED_SERIES = P61_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.006][i % 2],
  }));
  /** Ends 4 days early → does NOT cover the keys-only sticky window. */
  const P61_SHORT_SERIES = P61_ADDED_SERIES.slice(0, 10);

  const P61_ADDED_ID = "p61-added-csv-strat";

  const mkKey = (id: string, exchange: string) => ({
    id,
    exchange,
    label: `${id} desk`,
    is_active: true,
    sync_status: null,
    last_sync_at: null,
    account_balance_usdt: null,
    created_at: "2026-01-01T00:00:00Z",
    sync_error: null,
    last_429_at: null,
    disconnected_at: null,
  });
  const mkKeyHolding = (apiKeyId: string, venue: string, usd: number) => ({
    symbol: "BTC",
    venue,
    holding_type: "spot" as const,
    value_usd: usd,
    quantity: 1,
    mark_price_usd: usd,
    api_key_id: apiKeyId,
    side: null as "long" | "short" | "flat" | null,
    entry_price: null as number | null,
    unrealized_pnl_usd: null as number | null,
  });

  function p61Payload(): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [mkKey("p61-key-A", "binance"), mkKey("p61-key-B", "okx")],
      holdingsSummary: [
        mkKeyHolding("p61-key-A", "binance", 70_000),
        mkKeyHolding("p61-key-B", "okx", 30_000),
      ],
      perKeyReturnsByApiKeyId: {
        "p61-key-A": P61_KEY_SERIES_A,
        "p61-key-B": P61_KEY_SERIES_B,
      },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: ["p61-key-A", "p61-key-B"],
    });
  }

  /** Stub fetch so the added id's lazy returns resolve immediately with the
   *  given series (the added id is NOT in payload.strategies, so the composer
   *  must lazy-fetch — the same seam the prod bug rode). */
  function stubLazyReturns(series: Array<{ date: string; value: number }>) {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (String(url).includes(`/api/strategies/${P61_ADDED_ID}/returns`)) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ daily_returns: series }),
          });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => [] });
      }),
    );
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    // The holdings-path builder stays mocked-empty (this file's philosophy):
    // the fix must NOT depend on it — added units are built by the REAL
    // merge helper on the per-key path.
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a covering added strategy becomes a blend MEMBER: member_count 2 → 3, member_ids includes it", async () => {
    stubLazyReturns(P61_ADDED_SERIES);
    render(
      <ScenarioComposer
        payload={p61Payload()}
        allocatorId={`${ALLOCATOR_A}-p61-member`}
        allocatorMandate={null}
      />,
    );
    // Baseline: the two per-key units blend.
    expect(lastScenarioMetrics()?.member_count).toBe(2);

    addStrategy({
      id: P61_ADDED_ID,
      name: "P61 Added CSV Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // Once the lazy series resolves, the added strategy is an ENGINE MEMBER —
    // the exact signal that was dead on prod (header stuck at "Mean of 2").
    await waitFor(() => {
      const sm = lastScenarioMetrics();
      expect(sm?.member_count).toBe(3);
      expect(sm?.member_ids).toEqual(expect.arrayContaining([P61_ADDED_ID]));
    });
  });

  it("a NON-covering added strategy narrows the default window to include it; on the user's own window it surfaces in the auto-excluded accounting (never silently dropped)", async () => {
    stubLazyReturns(P61_SHORT_SERIES);
    render(
      <ScenarioComposer
        payload={p61Payload()}
        allocatorId={`${ALLOCATOR_A}-p61-autoexcl`}
        allocatorMandate={null}
      />,
    );
    expect(lastScenarioMetrics()?.member_count).toBe(2);

    addStrategy({
      id: P61_ADDED_ID,
      name: "P61 Short CSV Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // The default window is the common period of all three, so the short one is in.
    await waitFor(() => expect(lastScenarioMetrics()?.member_count).toBe(3));

    // Over the full range the short series ends early, so it must land in the
    // auto-excluded group WITH accounting — never vanish.
    fireEvent.click(screen.getByRole("button", { name: "Full range (some drop out)" }));
    await waitFor(() => {
      expect(lastScenarioMetrics()?.member_count).toBe(2);
      const group = screen.getByTestId("scenario-auto-excluded-group");
      expect(group).toBeInTheDocument();
      expect(group.textContent).toContain("P61 Short CSV Strat");
    });
  });

  // Red-team F1 — pre-fix, `allDataSourcesExcluded` only checked the key
  // toggles, which was truthful while added strategies were inert. Post-merge,
  // excluding every key with a weighted added strategy is a LEGITIMATE
  // added-only projection ("what if I dropped my whole book and ran this CSV
  // strategy"), and the "nothing to project" card contradicting the live chart
  // below it is a fabricated absence.
  it("excluding every key with a LIVE weighted added strategy projects added-only — never the 'nothing to project' card over a live blend", async () => {
    stubLazyReturns(P61_ADDED_SERIES);
    render(
      <ScenarioComposer
        payload={p61Payload()}
        allocatorId={`${ALLOCATOR_A}-p61-allexcl`}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: P61_ADDED_ID,
      name: "P61 Added CSV Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await waitFor(() => {
      expect(lastScenarioMetrics()?.member_count).toBe(3);
    });
    // Give the added leg real mass so the added-only blend is a live number.
    fireEvent.change(screen.getByLabelText("P61 Added CSV Strat weight"), {
      target: { value: "0.5" },
    });

    // Exclude EVERY per-key source (both keys) — scope to the per-key rows so we
    // don't also toggle the added strategy's switch, which shares the list.
    const list = screen.getByTestId("scenario-constituent-list");
    for (const row of within(list).getAllByTestId("scenario-constituent-perkey")) {
      fireEvent.click(within(row).getByRole("switch"));
    }

    // The engine keeps a live added-only projection…
    await waitFor(() => {
      const sm = lastScenarioMetrics();
      expect(sm?.member_count).toBe(1);
      expect(sm?.member_ids).toEqual([P61_ADDED_ID]);
      const kpi = vi.mocked(KpiStrip).mock.calls.at(-1)?.[0]?.scenarioMetrics;
      expect(kpi?.twr).not.toBeNull();
    });
    // …so the DSRC-03 honest-empty card must NOT render above it.
    expect(
      screen.queryByTestId("scenario-constituent-empty"),
    ).not.toBeInTheDocument();
  });

  it("the added member's weight MOVES the blend numbers (0 → 0.5 changes the equity curve)", async () => {
    stubLazyReturns(P61_ADDED_SERIES);
    render(
      <ScenarioComposer
        payload={p61Payload()}
        allocatorId={`${ALLOCATOR_A}-p61-weight`}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: P61_ADDED_ID,
      name: "P61 Added CSV Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await waitFor(() => {
      expect(lastScenarioMetrics()?.member_count).toBe(3);
    });
    const before = vi.mocked(KpiStrip).mock.calls.at(-1)?.[0]?.scenarioMetrics;

    // Drive the weight through the SAME channel the CompositionList input uses.
    const weightInput = screen.getByLabelText(
      "P61 Added CSV Strat weight",
    ) as HTMLInputElement;
    fireEvent.change(weightInput, { target: { value: "0.5" } });

    await waitFor(() => {
      const after = vi
        .mocked(KpiStrip)
        .mock.calls.at(-1)?.[0]?.scenarioMetrics;
      expect(after?.member_count).toBe(3);
      // Non-vacuous: a 50% sleeve of a distinct series must move the numbers.
      expect(after?.twr).not.toBe(before?.twr);
    });
  });

  // WR-01 WIRING regression (Phase 63 review / ship item 1) — the composer's
  // WeightOptimizerSection.onApply CALL SITE must renormalize the applied vector
  // over the ENGINE basis (the per-key api_key ids + added ids — the same set the
  // projection blends), NOT the draft's `holding:`-toggle basis. The PURE helper
  // `applyWeightOverrides(weights, basisIds)` is unit-tested in
  // scenario-state-apply-weights.test.ts, but NOTHING pinned that the composer
  // call site actually PASSES basisIds — the memory-class "helper tested ≠ wiring
  // tested" gap that shipped the #528 apply-back dilution. This drives the REAL
  // optimizer section's captured onApply in book+gate+1-added mode and proves the
  // engine sees the suggestion reproduced EXACTLY over the mixed basis.
  //
  // RED-VERIFIED: dropping `basisIds` at the call site
  // (ScenarioComposer.tsx:3723 → `scenario.applyWeightOverrides(weights)`)
  // renormalizes over the draft's holding-toggle basis instead — the added sleeve
  // then lands at ~0.231 (the stale holding-override mass sits in the denominator),
  // turning the `toBeCloseTo(0.2)` discriminator red.
  it("WR-01 wiring — the optimizer onApply renormalizes over the ENGINE basis (mixed per-key + added), reproducing the suggestion exactly", async () => {
    stubLazyReturns(P61_ADDED_SERIES);
    render(
      <ScenarioComposer
        payload={p61Payload()}
        allocatorId={`${ALLOCATOR_A}-p61-optwire`}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: P61_ADDED_ID,
      name: "P61 Added CSV Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    // The added leg is a live engine member: 3 units (2 per-key + 1 added).
    await waitFor(() => {
      expect(lastScenarioMetrics()?.member_count).toBe(3);
    });

    // The optimizer section received the ENGINE basis — the two per-key units +
    // the added leg (`engineSet.strategies.filter(selected)`), the exact universe
    // the projection blends. This is what makes the wiring meaningful: the
    // suggestion is keyed by engine ids, so the call site MUST renormalize over
    // those ids (per-key api_key UUIDs never enter the draft toggle map).
    expect(optimizerOnApply).not.toBeNull();
    expect(optimizerStrategies).not.toBeNull();
    const basis = optimizerStrategies!.map((s) => s.id);
    expect(basis).toEqual(
      expect.arrayContaining(["p61-key-A", "p61-key-B", P61_ADDED_ID]),
    );
    expect(basis).toHaveLength(3);

    // Phase 236 plan 04 (FIG-01, CONTEXT A5): the optimizer annualizes on the blend's clock, so
    // the composer must hand it each leg's asset_class. The per-key book legs are crypto
    // (84-01); an added leg may carry any class (or null), but the KEY must be passed through.
    const classOf = Object.fromEntries(optimizerStrategies!.map((s) => [s.id, s.asset_class]));
    expect(classOf["p61-key-A"]).toBe("crypto");
    expect(classOf["p61-key-B"]).toBe("crypto");
    for (const leg of optimizerStrategies!) {
      expect(Object.prototype.hasOwnProperty.call(leg, "asset_class")).toBe(true);
    }

    // A long-only suggestion summing to 1 over the engine basis: 0.4 / 0.4 to the
    // two per-key units, 0.2 to the added leg. The ADDED sleeve is the
    // discriminator — the correct engine-basis renormalization lands it at 0.2
    // exactly; renormalizing over the draft's holding-toggle basis (the
    // basisIds-dropped path) leaves the stale holding-override mass in the
    // denominator and shifts it off 0.2 (~0.231, observed RED).
    const suggestion: Record<string, number> = {
      "p61-key-A": 0.4,
      "p61-key-B": 0.4,
      [P61_ADDED_ID]: 0.2,
    };

    // Isolate the computeScenario calls the apply produces.
    computeScenarioStateArgs.length = 0;
    act(() => {
      optimizerOnApply!(suggestion);
    });

    // The engine's blended state.weights reproduce the suggestion over the mixed
    // basis. draft.weightOverrides[id] flows verbatim into projectionState.weights
    // (ScenarioComposer.tsx:1928) and thence into engineState — so the recorded
    // computeScenario `state.weights` is the faithful observable of the applied
    // overrides over the ENGINE basis.
    await waitFor(() => {
      const composed = computeScenarioStateArgs.filter((a) =>
        a.strategyIds.includes(P61_ADDED_ID),
      );
      expect(composed.length).toBeGreaterThan(0);
      const weights = composed.at(-1)!.state.weights as Record<string, number>;
      // DISCRIMINATOR — the added sleeve is 0.2, NOT the ~0.167 the holding-basis
      // renormalization (basisIds dropped) would produce.
      expect(weights[P61_ADDED_ID]).toBeCloseTo(0.2, 6);
      // The per-key legs reproduce their suggested share too (0.8 total across
      // the book, split 0.4 / 0.4).
      expect(weights["p61-key-A"]).toBeCloseTo(0.4, 6);
      expect(weights["p61-key-B"]).toBeCloseTo(0.4, 6);
    });
  });
});

// ---------------------------------------------------------------------------
// MEMBER-04 (Phase 62 Plan 04) — membership stamping + reopen derive + ineligible
// disclosure.
//
// Three contracts:
//  (1) STAMP (entryMode-aware) — a NEW save persists real membership: book mode +
//      per-key gate ⇒ the eligible ids; blank mode ⇒ [] EVEN when the gate is
//      true (the F5 STAMP closure — a blank draft never inherits book members);
//      book without the gate ⇒ [] (holdings-fallback has no per-key membership).
//  (2) DERIVE-AND-STAMP on reopen — an UPGRADED / underived draft (memberKeyIds
//      undefined) becomes self-describing: reopening derives membership from the
//      gate + eligible set and stamps it into the WORKING draft, so an immediate
//      save (no further edits) POSTs the derived ids (not undefined/empty).
//  (3) INELIGIBLE DISCLOSURE — reopening a genuine v4 draft whose persisted
//      membership includes an id no longer eligible raises a DISTINCT ephemeral
//      provenance note (`scenario-membership-note`); the drop is never silent.
//      Dismissal is ephemeral (component-local), re-shows per affected draft.
//
// These FAIL against the pre-plan-04 composer (save sends memberKeyIds straight
// from the working draft; reopen never derives/stamps; no membership note).
// ---------------------------------------------------------------------------
describe("ScenarioComposer — MEMBER-04 membership stamping + reopen derive + ineligible disclosure", () => {
  const M4_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-02-${String(i + 1).padStart(2, "0")}`,
  );
  const M4_SERIES_A = M4_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const M4_SERIES_B = M4_DATES.map((date, i) => ({
    date,
    value: [-0.03, 0.04, -0.05, 0.02, -0.01][i % 5],
  }));

  const M4_KEY_A = {
    id: "key-A",
    exchange: "binance",
    label: "Main desk",
    is_active: true,
    sync_status: null,
    last_sync_at: null,
    account_balance_usdt: null,
    created_at: "2026-01-01T00:00:00Z",
    sync_error: null,
    last_429_at: null,
    disconnected_at: null,
  };
  const M4_KEY_B = { ...M4_KEY_A, id: "key-B", exchange: "okx", label: "" };

  // Holdings grouped by api_key_id supply the per-key equity weights. Key A
  // $70k, key B $30k — a genuinely weighted per-key blend.
  const M4_HOLDING_A = {
    ...HOLDING_BTC,
    symbol: "BTC",
    venue: "binance",
    value_usd: 70_000,
    api_key_id: "key-A",
  };
  const M4_HOLDING_B = {
    ...HOLDING_ETH,
    symbol: "ETH",
    venue: "okx",
    value_usd: 30_000,
    api_key_id: "key-B",
  };
  const M4_HOLDINGS = [M4_HOLDING_A, M4_HOLDING_B];

  /** Book-mode payload, per-key gate satisfied, two eligible sources. */
  function m4Payload(
    overrides: Partial<MyAllocationDashboardPayload> = {},
  ): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [M4_KEY_A, M4_KEY_B],
      holdingsSummary: M4_HOLDINGS,
      perKeyReturnsByApiKeyId: {
        "key-A": M4_SERIES_A,
        "key-B": M4_SERIES_B,
      },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: ["key-A", "key-B"],
      ...overrides,
    });
  }

  const SAVE_URL_RE = /\/api\/allocator\/scenario\/saved/;
  function saveCalls(
    fetchMock: ReturnType<typeof vi.fn>,
  ): Array<[string, RequestInit | undefined]> {
    return fetchMock.mock.calls.filter((c) =>
      SAVE_URL_RE.test(String(c[0])),
    ) as Array<[string, RequestInit | undefined]>;
  }
  /** The parsed draft on the first captured save request body. */
  function savedDraft(fetchMock: ReturnType<typeof vi.fn>): ScenarioDraft {
    const init = saveCalls(fetchMock)[0][1] as RequestInit;
    return JSON.parse(init.body as string).draft as ScenarioDraft;
  }
  /** Benchmark GET degrades to []; every save URL answers `response()`. */
  function makeSaveFetchMock(
    response: () => {
      ok: boolean;
      status: number;
      json: () => Promise<unknown>;
    },
  ): ReturnType<typeof vi.fn> {
    return vi.fn(async (url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return { ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES };
      }
      return response();
    });
  }
  const okSave = () =>
    makeSaveFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "m4-new-id", name: "M4" }),
    }));

  let registeredOpen:
    | ((row: { id: string; name: string; draft: unknown }) => void)
    | null = null;

  function renderM4(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open as typeof registeredOpen;
        }}
      />,
    );
  }

  /** Save a brand-new scenario through the real toolbar → name → Save gesture. */
  async function saveNew(name: string, fetchMock: ReturnType<typeof vi.fn>) {
    fireEvent.click(
      screen.getByRole("button", { name: /^Save scenario$/i }),
    );
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: name },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    registeredOpen = null;
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  // --- (1) STAMP -----------------------------------------------------------

  it("STAMP: a new BOOK save with the gate satisfied persists memberKeyIds = the eligible per-key ids", async () => {
    const fetchMock = okSave();
    vi.stubGlobal("fetch", fetchMock);
    renderM4(m4Payload());
    await saveNew("Book blend", fetchMock);
    expect(savedDraft(fetchMock).memberKeyIds).toEqual(["key-A", "key-B"]);
  });

  it("STAMP (F5 closure): a new BLANK save persists memberKeyIds = [] EVEN when the gate is true", async () => {
    const fetchMock = okSave();
    vi.stubGlobal("fetch", fetchMock);
    renderM4(m4Payload());
    // Clean draft → switching to Blank slate is lossless/immediate.
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    await saveNew("Blank draft", fetchMock);
    // A blank draft must never inherit the book members, gate notwithstanding.
    expect(savedDraft(fetchMock).memberKeyIds).toEqual([]);
  });

  it("STAMP: a BOOK save WITHOUT the per-key gate persists memberKeyIds = [] (holdings fallback has no per-key membership)", async () => {
    const fetchMock = okSave();
    vi.stubGlobal("fetch", fetchMock);
    renderM4(m4Payload({ perKeyDailiesGateSatisfied: false }));
    await saveNew("Holdings book", fetchMock);
    expect(savedDraft(fetchMock).memberKeyIds).toEqual([]);
  });

  // --- (2) DERIVE-AND-STAMP on reopen -------------------------------------

  it("REOPEN derive-and-stamp: reopening an UPGRADED/underived draft makes the WORKING draft self-describing (persisted membership) — and an immediate save round-trips it", async () => {
    const fetchMock = okSave();
    vi.stubGlobal("fetch", fetchMock);
    renderM4(m4Payload());
    expect(registeredOpen).not.toBeNull();
    // A decoded draft whose memberKeyIds is UNDERIVED (undefined) — the shape a
    // v2/v3 upgrade or an underived-v4 round-trip decodes to. Fingerprint
    // matches the live book → decode "ok", not drifted.
    const underived = {
      ...defaultDraftFromHoldings(M4_HOLDINGS),
      memberKeyIds: undefined,
    };
    act(() => {
      registeredOpen!({ id: "upgraded-row", name: "Upgraded", draft: underived });
    });
    // F-2 (red-team) non-vacuity — the derive-and-stamp writes the derived
    // membership into the WORKING draft, so it round-trips to localStorage
    // BEFORE any save. Assert that persisted blob DIRECTLY. This is the reopen
    // stamp's REAL observable: deleting the derive-and-stamp in
    // openSavedScenario leaves the working draft's memberKeyIds UNDERIVED
    // (undefined) here → JSON.stringify drops it → this fails. (The prior
    // save-only assertion was vacuous: the entryMode-aware SAVE stamp produced
    // the same book membership regardless of whether the reopen stamped it.)
    await waitFor(() => {
      const raw = lsStore.get(`allocations.scenario_v0_15.${ALLOCATOR_A}`);
      expect(raw).toBeTruthy();
      expect(
        (JSON.parse(raw as string) as ScenarioDraft).memberKeyIds,
      ).toEqual(["key-A", "key-B"]);
    });
    // …and an immediate save (no further edits) round-trips it end-to-end.
    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    expect(savedDraft(fetchMock).memberKeyIds).toEqual(["key-A", "key-B"]);
  });

  // --- F-1 (red-team) reopen mode-sync + membership preservation -----------
  //
  // The session entryMode governs BOTH the engine basis (usePerKeySources) and
  // the save-time membership stamp. Pre-fix, openSavedScenario never synced the
  // session mode to the OPENED draft, so a book draft opened in a blank session
  // (a) computed added-only while compare computed per-key (divergent numbers on
  // one screen) and (b) an Update wiped the persisted membership to []. The
  // symmetric direction (book session opening a blank-authored draft) stamped
  // eligible ids into it. These pin the mode-sync fix.

  it("F-1 (a): a BLANK-mode session opening a saved v4 BOOK draft PRESERVES its members on Update (pre-fix wipes to [])", async () => {
    const fetchMock = okSave();
    vi.stubGlobal("fetch", fetchMock);
    renderM4(m4Payload()); // gate true, eligible [key-A, key-B]; starts in book
    // Switch the SESSION to blank (clean draft → immediate, lossless).
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");
    // Open the allocator's saved BOOK portfolio (real members, gate satisfied,
    // members all still eligible → membership round-trips 1:1).
    const savedBook = {
      ...defaultDraftFromHoldings(M4_HOLDINGS),
      memberKeyIds: ["key-A", "key-B"],
    };
    act(() => {
      registeredOpen!({ id: "book-row", name: "My book", draft: savedBook });
    });
    // Update with NO edits. The PUT must PRESERVE the book membership — pre-fix
    // the blank-session stamp overwrote it with [] (silent book→blank wipe).
    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    expect(savedDraft(fetchMock).memberKeyIds).toEqual(["key-A", "key-B"]);
  });

  it("F-1 (b): opening a saved BOOK draft in a BLANK session syncs the engine basis to per-key (per-key constituent rows + book segment)", () => {
    renderM4(m4Payload());
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    // Pre-fix: session stays blank → added-only engine → NO per-key rows.
    expect(
      screen.queryAllByTestId("scenario-constituent-perkey"),
    ).toHaveLength(0);
    const savedBook = {
      ...defaultDraftFromHoldings(M4_HOLDINGS),
      memberKeyIds: ["key-A", "key-B"],
    };
    act(() => {
      registeredOpen!({ id: "book-row", name: "My book", draft: savedBook });
    });
    // Post-fix: the open syncs the session to book → the per-key engine basis
    // (usePerKeySources), the SAME basis compare shows. The per-key constituent
    // rows now render in the unified list and the "From my allocation" segment selects.
    expect(
      screen.getAllByTestId("scenario-constituent-perkey"),
    ).toHaveLength(2);
    expect(
      screen.getByRole("radio", { name: /From my allocation/i }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("F-1 (c): a BOOK-mode session opening a saved BLANK-authored draft KEEPS [] on Update (pre-fix stamps eligible ids)", async () => {
    const fetchMock = okSave();
    vi.stubGlobal("fetch", fetchMock);
    renderM4(m4Payload()); // starts in book mode
    // A genuine blank-authored draft: empty-holdings fingerprint, no members.
    const savedBlank = {
      ...defaultDraftFromHoldings([]),
      memberKeyIds: [],
    };
    act(() => {
      registeredOpen!({ id: "blank-row", name: "Blank", draft: savedBlank });
    });
    // Sync flipped the session to blank (empty membership) → the added-only
    // engine, so the save stamp is [] — the draft stays blank-authored.
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    // Pre-fix the book-session stamp overwrote [] with the eligible ids (silent
    // blank→book conversion); post-fix the mode-sync keeps it blank.
    expect(savedDraft(fetchMock).memberKeyIds).toEqual([]);
  });

  // 293 (D2): the saved scenario is the allocation plus one strategy. With no key's capital
  // known only the strategy is left, and its own figures are not the scenario's.
  it.each([
    ["the capital is not known", null, false],
    ["the capital is known (the same scenario prints and saves)", undefined, true],
  ])("a saved scenario of the allocation with an added strategy: %s", (_name, keyTerminals, shown) => {
    const STRAT = "bbbbbbbb-1111-2222-3333-444444444444";
    renderM4(
      m4Payload({
        strategies: [
          { strategy: { id: STRAT, disclosure_tier: "verified", strategy_analytics: { daily_returns: M4_SERIES_A } } },
        ] as unknown as MyAllocationDashboardPayload["strategies"],
        ...(shown
          ? {}
          : {
              keyTerminals,
              contributingApiKeyIds: [],
              bookEntryGateSatisfied: false,
              equityHistoryState: "rebuilding",
              equityHistoryRebuildReason: "derivation_rejected",
            }),
      }),
    );
    act(() => {
      registeredOpen!({
        id: "book-plus-one",
        name: "Book plus one",
        draft: {
          ...defaultDraftFromHoldings(M4_HOLDINGS),
          memberKeyIds: ["key-A", "key-B"],
          addedStrategies: [
            { id: STRAT as never, name: "Added", markets: ["binance"], strategy_types: ["momentum"] },
          ],
          weightOverrides: { [STRAT]: 0.5 },
        },
      });
    });
    const twr = vi.mocked(KpiStrip).mock.calls.at(-1)?.[0]?.scenarioMetrics?.twr ?? null;
    expect(twr !== null).toBe(shown);
    for (const name of [/Update scenario/i, /Save as new scenario/i]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(!shown);
    }
    expect(screen.queryByTestId("scenario-capital-unknown") !== null).toBe(!shown);
    if (!shown) {
      expect(screen.getByTestId("scenario-capital-unknown").textContent).toContain("built on your allocation");
      expect(screen.getByTestId("scenario-footer-commit")).toBeDisabled();
    }
  });

  // 293 (D2): stored as key-A 0.3, key-B 0.4 and the strategy 0.3. The daily compose has no
  // capital for key-B, so the blend is key-A and the strategy: by hand 0.3 / 0.6 = half each.
  // The row says 0.5; the commit used to record the stored 0.3.
  it("the commit records the share the row shows when a key of the scenario has no known capital", () => {
    const STRAT = "bbbbbbbb-1111-2222-3333-444444444444";
    renderM4(
      m4Payload({
        strategies: [
          { strategy: { id: STRAT, disclosure_tier: "verified", strategy_analytics: { daily_returns: M4_SERIES_A } } },
        ] as unknown as MyAllocationDashboardPayload["strategies"],
        contributingApiKeyIds: ["key-A"],
      }),
    );
    act(() => {
      registeredOpen!({
        id: "book-plus-one",
        name: "Book plus one",
        draft: {
          ...defaultDraftFromHoldings(M4_HOLDINGS),
          memberKeyIds: ["key-A", "key-B"],
          addedStrategies: [
            { id: STRAT as never, name: "Added", markets: ["binance"], strategy_types: ["momentum"] },
          ],
          weightOverrides: { "key-A": 0.3, "key-B": 0.4, [STRAT]: 0.3 },
        },
      });
    });
    expect(Number((document.getElementById(`weight-${STRAT}`) as HTMLInputElement).value)).toBeCloseTo(0.5, 3);
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    const drawer = vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)![0];
    const [diff] = drawer.diffs as Array<{ size_at_decision_usd: number }>;
    expect(diff.size_at_decision_usd / drawer.scenarioAum!).toBeCloseTo(0.5, 6);
  });

  const NO_CAPITAL: Partial<MyAllocationDashboardPayload> = {
    keyTerminals: null,
    contributingApiKeyIds: [],
    bookEntryGateSatisfied: false,
    equityHistoryState: "rebuilding",
    equityHistoryRebuildReason: "derivation_rejected",
  };
  const savedRow = (memberKeyIds: string[] | undefined) => ({
    id: "row",
    name: "Row",
    draft: { ...defaultDraftFromHoldings(M4_HOLDINGS), memberKeyIds },
  });

  it.each([
    ["a stored membership", ["key-A", "key-B"]],
    ["no stored membership (an older row)", undefined],
  ])("when the capital comes back without a reload, an Update keeps the keys: %s", async (_name, members) => {
    const fetchMock = okSave();
    vi.stubGlobal("fetch", fetchMock);
    const at = (overrides: object) => (
      <ScenarioComposer
        payload={m4Payload(overrides)}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open as typeof registeredOpen;
        }}
      />
    );
    const { rerender } = render(at(NO_CAPITAL));
    act(() => registeredOpen!(savedRow(members)));
    expect(screen.getByRole("button", { name: /Update scenario/i })).toBeDisabled();
    rerender(at({}));
    expect(screen.getAllByTestId("scenario-constituent-perkey")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => expect(saveCalls(fetchMock)).toHaveLength(1));
    expect(savedDraft(fetchMock).memberKeyIds).toEqual(["key-A", "key-B"]);
  });

  it("holds a scenario saved in this session when the capital goes missing afterwards", async () => {
    // The save answers with an id, so the next save is an Update of the stored row.
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "new-row", name: "Mine" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const at = (overrides: Partial<MyAllocationDashboardPayload>) => (
      <ScenarioComposer payload={m4Payload(overrides)} allocatorId={ALLOCATOR_A} allocatorMandate={null} />
    );
    const { rerender } = render(at({}));
    await saveNew("Mine", fetchMock);
    expect(await screen.findByRole("button", { name: /Update scenario/i })).toBeEnabled();
    rerender(at(NO_CAPITAL));
    expect(screen.getByRole("button", { name: /Update scenario/i })).toBeDisabled();
  });

  it("holds a scenario of the allocation when levels are stored but none of its keys has one", () => {
    renderM4(
      m4Payload({
        keyTerminals: [
          { apiKeyId: "key-gone", levelUsd: 5_000, pricedThrough: "2026-03-01", readingDay: "2026-03-01", basis: "account_equity" },
        ],
        contributingApiKeyIds: [],
        bookEntryGateSatisfied: false,
      }),
    );
    act(() => registeredOpen!(savedRow(["key-A"])));
    expect(screen.getByRole("button", { name: /Save as new scenario/i })).toBeDisabled();
  });

  // "Blank slate" on a clean allocation draft keeps the allocation's fingerprint, so an empty
  // stored membership is what says the row is blank.
  it("does not hold a saved blank scenario", () => {
    renderM4(m4Payload(NO_CAPITAL));
    act(() => registeredOpen!(savedRow([])));
    expect(screen.getByRole("button", { name: /Update scenario/i })).toBeEnabled();
    expect(screen.queryByText(/built on your allocation/)).toBeNull();
  });

  it("says that the capital is missing when the keys have returns and the history is ready", () => {
    renderM4(
      m4Payload({
        keyTerminals: null,
        contributingApiKeyIds: [],
        bookEntryGateSatisfied: false,
        perKeyDailiesGateSatisfied: false,
        equityHistoryState: "ready",
      }),
    );
    expect(screen.queryByRole("radio", { name: "From my allocation" })).toBeNull();
    expect(screen.getByTestId("scenario-capital-unknown").textContent).toContain("known capital");
    expect(screen.queryByTestId("scenario-constituent-fallback")).toBeNull();
  });

  // --- (3) INELIGIBLE DISCLOSURE ------------------------------------------

  it("REOPEN ineligible: reopening a v4 draft with a persisted member no longer eligible SHOWS the membership provenance note (never silent)", () => {
    renderM4(m4Payload({ eligibleApiKeyIds: ["key-A"] }));
    const v4 = {
      ...defaultDraftFromHoldings(M4_HOLDINGS),
      memberKeyIds: ["key-A", "key-gone"],
    };
    act(() => {
      registeredOpen!({ id: "ineligible-row", name: "Ineligible", draft: v4 });
    });
    const note = screen.getByTestId("scenario-membership-note");
    expect(note).toBeInTheDocument();
    // Distinct from the window-provenance note.
    expect(
      screen.queryByTestId("scenario-provenance-note"),
    ).not.toBeInTheDocument();
  });

  it("REOPEN all-eligible: reopening a v4 draft whose members are all still eligible shows NO membership note", () => {
    renderM4(m4Payload({ eligibleApiKeyIds: ["key-A", "key-B"] }));
    const v4 = {
      ...defaultDraftFromHoldings(M4_HOLDINGS),
      memberKeyIds: ["key-A", "key-B"],
    };
    act(() => {
      registeredOpen!({ id: "eligible-row", name: "Eligible", draft: v4 });
    });
    expect(
      screen.queryByTestId("scenario-membership-note"),
    ).not.toBeInTheDocument();
  });

  it("REOPEN ephemeral: dismissing the membership note then reopening ANOTHER affected draft re-shows it (nonce-keyed remount)", async () => {
    renderM4(m4Payload({ eligibleApiKeyIds: ["key-A"] }));
    const affected = (id: string) => ({
      id,
      name: id,
      draft: {
        ...defaultDraftFromHoldings(M4_HOLDINGS),
        memberKeyIds: ["key-A", "key-gone"],
      },
    });

    act(() => {
      registeredOpen!(affected("affected-1"));
    });
    const first = screen.getByTestId("scenario-membership-note");
    fireEvent.click(within(first).getByRole("button", { name: /Dismiss/i }));
    await waitFor(() => {
      expect(
        screen.queryByTestId("scenario-membership-note"),
      ).not.toBeInTheDocument();
    });

    // Reopen a DIFFERENT affected draft — component-local dismissal must not
    // carry over (fresh id + bumped nonce remounts un-dismissed).
    act(() => {
      registeredOpen!(affected("affected-2"));
    });
    expect(
      screen.getByTestId("scenario-membership-note"),
    ).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Phase 84 Plan 05 (BLEND-01) — the blend-basis headline regression pins.
//
// The composer derives ONE blend basis (blendPeriodsPerYear over the SELECTED
// engine-set legs) and threads it to computeScenario as the 4th arg. These pins
// prove the two locked facts from 84-CONTEXT.md at the composer level, via the
// engine-call spy (the harness the plan says to reuse):
//   1. ≥1 crypto leg → periodsPerYear = 365 at the computeScenario call site,
//      and the engine's Sharpe reflects the √365 basis (non-vacuous vs √252).
//   2. an all-unknown-asset_class added-only blend ALSO derives 365 — RANK-06
//      (159-04) re-classified the unknown leg as a projection gap that must
//      fail toward the conservative clock, superseding the original 252 pin.
// CAGR is deliberately NOT asserted here — 84-06 converts scenario.ts's CAGR
// clock within this same phase, so pinning it would create a false conflict.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — Phase 84 BLEND-01 blend basis threading", () => {
  const BLEND_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-02-${String(i + 1).padStart(2, "0")}`,
  );
  // A materially non-trivial series (down days present) so Sharpe is finite and
  // the √365 vs √252 difference is observable.
  const BLEND_SERIES = BLEND_DATES.map((date, i) => ({
    date,
    value: [0.012, -0.008, 0.02, -0.006, 0.014][i % 5],
  }));

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: async () => [] }),
      ),
    );
    cleanup();
  });

  it("a book blend with a per-key (crypto) leg threads periodsPerYear=365 to computeScenario, and the engine Sharpe reflects the √365 basis (non-vacuous vs √252)", () => {
    openFigureGate();
    // A per-key book payload: buildPerKeyStrategyForBuilderSet tags each per-key
    // leg's asset_class from its key's exchange (155.2 G2); binance is a crypto
    // venue, so blendPeriodsPerYear over the selected legs → 365.
    const payload = makePayload({
      apiKeys: [
        {
          id: "key-crypto",
          exchange: "binance",
          label: "Desk",
          is_active: true,
          sync_status: null,
          last_sync_at: null,
          account_balance_usdt: null,
          created_at: "2026-01-01T00:00:00Z",
          sync_error: null,
          last_429_at: null,
          disconnected_at: null,
        },
      ],
      holdingsSummary: [
        { ...HOLDING_BTC, value_usd: 100_000, api_key_id: "key-crypto" },
      ],
      perKeyReturnsByApiKeyId: { "key-crypto": BLEND_SERIES },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: ["key-crypto"],
    });

    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // The blend basis threaded to the engine is 365 (any crypto leg).
    expect(latestPeriodsPerYear()).toBe(365);

    // Non-vacuous end-to-end: the engine's Sharpe equals the parity replica at
    // 365 over the engine's OWN portfolio_daily_returns — and DIFFERS from the
    // 252 value, proving the basis actually reached the numbers (not just the
    // call-site arg).
    const metrics = lastKpiScenarioMetrics();
    expect(metrics).toBeTruthy();
    const portfolioDaily = (metrics!.portfolio_daily_returns ?? []).map(
      (p) => p.value,
    );
    expect(portfolioDaily.length).toBeGreaterThanOrEqual(2);
    expect(metrics!.sharpe).toBe(sampleBasisRatios(portfolioDaily, 365).sharpe);
    expect(metrics!.sharpe).not.toBe(
      sampleBasisRatios(portfolioDaily, 252).sharpe,
    );
  });

  // 155.2 G2 (T-155.2-16) — the composer hands each key's exchange, from
  // payload.apiKeys, to the per-key builder. Without that argument every leg is
  // class-null and the blend reads 365, so a pure MT5 book would never reach
  // 252. The mt5 test fails if the argument is dropped; the mixed test fails if
  // a crypto key stops holding the blend at 365.
  const mkBlendKey = (id: string, exchange: string) => ({
    id,
    exchange,
    label: "Desk",
    is_active: true,
    sync_status: null,
    last_sync_at: null,
    account_balance_usdt: null,
    created_at: "2026-01-01T00:00:00Z",
    sync_error: null,
    last_429_at: null,
    disconnected_at: null,
  });
  // One row per calendar day, as an MT5 account stores them.
  const MT5_SERIES = Array.from({ length: 300 }, (_, i) => ({
    date: new Date(Date.UTC(2025, 0, 6 + i)).toISOString().slice(0, 10),
    value: 0.0006 + 0.008 * Math.sin(i * 1.7),
  }));
  const blendBookPayload = (keys: Array<[string, string]>) =>
    makePayload({
      apiKeys: keys.map(([id, exchange]) => mkBlendKey(id, exchange)),
      holdingsSummary: keys.map(([id]) => ({
        ...HOLDING_BTC,
        value_usd: 100_000,
        api_key_id: id,
      })),
      perKeyReturnsByApiKeyId: Object.fromEntries(
        keys.map(([id]) => [id, BLEND_SERIES]),
      ),
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: keys.map(([id]) => id),
    });

  it("155.2 G2: a book of only MT5 keys threads periodsPerYear=252 and the engine Sharpe reflects the 252 clock", () => {
    openFigureGate();
    render(
      <ScenarioComposer
        payload={blendBookPayload([
          ["key-mt5-a", "mt5"],
          ["key-mt5-b", "mt5"],
        ])}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    expect(latestPeriodsPerYear()).toBe(252);
    const metrics = lastKpiScenarioMetrics();
    expect(metrics).toBeTruthy();
    const portfolioDaily = (metrics!.portfolio_daily_returns ?? []).map(
      (p) => p.value,
    );
    expect(portfolioDaily.length).toBeGreaterThanOrEqual(2);
    expect(metrics!.sharpe).toBe(sampleBasisRatios(portfolioDaily, 252).sharpe);
    expect(metrics!.sharpe).not.toBe(
      sampleBasisRatios(portfolioDaily, 365).sharpe,
    );
  });

  it.each([
    ["closed", { folds: true, basis: 252 }],
    ["open", { folds: false, basis: 365 }],
  ] as const)(
    "an MT5 book marked %s hands every risk surface the engine's days and clock, and the record its asset class",
    (marker, want) => {
      openFigureGate();
      vi.mocked(RollingVolatilityChart).mockClear();
      render(
        <ScenarioComposer
          payload={{
            ...blendBookPayload([["key-mt5-a", "mt5"]]),
            perKeyReturnsByApiKeyId: { "key-mt5-a": MT5_SERIES },
            weekendMarketByApiKeyId: { "key-mt5-a": marker },
            equityHistoryState: "ready",
            equityDailyPoints: MT5_SERIES.map((p) => ({ date: p.date, value: 1 })),
            equityDailyReturns: MT5_SERIES,
          }}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      expect(vi.mocked(ScenarioFactsheetChart).mock.calls.at(-1)![0]).toMatchObject({
        foldsWeekends: want.folds,
        periodsPerYear: want.basis,
        recordPeriodsPerYear: 252,
        // An unchanged scenario differs from the allocation it is built on by nothing.
        scenarioOwnBookDelta: { sharpe: 0, sortino: 0, max_dd: 0 },
      });
      expect(btcSectionFolds).toEqual({ benchmark: want.folds, stress: want.folds });
      const days = vi.mocked(RollingVolatilityChart).mock.calls.at(-1)![0].data!.map((p) => p.date);
      expect(days.length).toBeGreaterThan(0);
      expect(days.some((d) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))).toBe(!want.folds);
    },
  );

  it("155.2 G2: a book with an MT5 key and a crypto key stays on the 365 clock", () => {
    openFigureGate();
    render(
      <ScenarioComposer
        payload={blendBookPayload([
          ["key-mt5-a", "mt5"],
          ["key-crypto-b", "binance"],
        ])}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    expect(latestPeriodsPerYear()).toBe(365);
  });

  it("RANK-06: an all-unknown-asset_class added-only blend derives periodsPerYear=365 (a lazily-unresolved class is a projection gap, not a tradfi leg)", () => {
    // gate=false → the added-only path. A drawer-added strategy with NO book
    // entry and no lazily-fetched asset_class (the /returns probe's
    // `.select("id, asset_class")` returned [] → null class) is an UNKNOWN leg.
    //
    // RANK-06 (159-04) changed this pin's economics deliberately: resolving
    // that unknown to 252 understated a crypto strategy's vol ~17% and inflated
    // its Sharpe ~×1.20 on the allocator-facing surface whenever the probe came
    // back empty. The unknown leg now fails toward the conservative crypto
    // clock, so the composer threads 365.
    const payload = makePayload({
      perKeyDailiesGateSatisfied: false,
      perKeyReturnsByApiKeyId: {},
      eligibleApiKeyIds: [],
      holdingsSummary: [],
    });

    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    addStrategy({
      id: "bbbbbbbb-1111-2222-3333-444444444444",
      name: "Unknown-class CSV strat",
      markets: ["nasdaq"],
      strategy_types: ["macro"],
    });

    // The unknown leg drives the conservative crypto clock.
    expect(latestPeriodsPerYear()).toBe(365);
    // Non-vacuous: this is the 365 case NOT because a leg says 'crypto' — no
    // leg says anything. Every selected engine leg is genuinely unknown-class,
    // which is precisely the projection-gap shape RANK-06 re-classified.
    const assetClasses = Object.values(
      computeScenarioStateArgs[computeScenarioStateArgs.length - 1]
        .assetClassById,
    );
    expect(assetClasses.length).toBeGreaterThan(0);
    expect(assetClasses.every((c) => c !== "crypto")).toBe(true);
    expect(assetClasses.every((c) => c == null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Phase 147 / SCEN-01 — the honest empty/degraded state (ROADMAP SC4).
// ---------------------------------------------------------------------------
// WHY THIS EXISTS: before 147, an added strategy whose analytics had not been
// computed contributed [] to the blend and rendered "0 overlapping days" / 0.00
// with NO signal — the surface asserted a number it did not have. The server now
// ships a three-valued `series_state` discriminator ("available" | "computing" |
// "empty") from BOTH reader paths (147-02 the lazy /returns route, 147-04 the
// book payload), and the row must say which kind of empty it is.
//
// The discriminator is SERVER-owned on purpose: `daily_returns.length === 0`
// cannot distinguish "still computing" from "terminal absence", so deriving it
// client-side would guarantee one of the two states is a lie (147-UI-SPEC §3).
// These tests therefore drive the state through the wire fields ONLY — none of
// them reaches into the component to set it.
describe("ScenarioComposer — Phase 147 SCEN-01 honest empty state (SC4)", () => {
  const SYNC_ID = "cccccccc-1111-2222-3333-444444444444";
  const SYNCING_NOTE = "First metrics arrive in ~10–15 min — not in the blend yet";
  const EMPTY_NOTE = "No return series available — not in the blend";

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  /** A fetch stub whose /returns response body is caller-supplied and resolved
   *  on demand, so each test can observe the row BEFORE and AFTER the wire
   *  value lands (the non-vacuous half — pre-resolve every row is "available"). */
  function stubReturnsFetch(body: Record<string, unknown>): () => void {
    let release: () => void = () => {};
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${SYNC_ID}/returns`)) {
        return new Promise((resolve) => {
          release = () =>
            resolve({ ok: true, status: 200, json: async () => body });
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);
    return () => release();
  }

  function addedRow(): HTMLElement {
    return screen.getByTestId("scenario-constituent-added");
  }

  /** Drive a NON-book (drawer-added) strategy through the lazy route with the
   *  given 200 body, and return once the response has settled. */
  async function renderWithLazyBody(
    body: Record<string, unknown>,
  ): Promise<void> {
    const release = stubReturnsFetch(body);
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: SYNC_ID,
      name: "Fresh Key Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    // Pre-resolve: nothing has been told to us yet → the conservative default.
    expect(addedRow()).toHaveAttribute("data-series-state", "available");
    await act(async () => {
      release();
      await Promise.resolve();
    });
  }

  /** A book payload row (147-04's path): the composer consults the payload
   *  FIRST for an in-book strategy and deliberately skips the lazy fetch, so
   *  this is a genuinely independent supply line for the SAME discriminator. */
  function makeBookPayload(
    seriesState: string,
    dailyReturns: unknown = [],
  ): MyAllocationDashboardPayload {
    return makePayload({
      strategies: [
        {
          strategy: {
            id: SYNC_ID,
            disclosure_tier: "verified",
            series_state: seriesState,
            strategy_analytics: {
              cagr: null,
              sharpe: null,
              daily_returns: dailyReturns,
            },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
      ],
    });
  }

  it("SC4-1 a lazily-fetched 'computing' series_state renders the SYNCING chip, the syncing note, and role=status (UI-SPEC #1)", async () => {
    await renderWithLazyBody({ daily_returns: [], series_state: "computing" });

    await waitFor(() => {
      expect(addedRow()).toHaveAttribute("data-series-state", "computing");
    });
    // The chip's uppercase is CSS (`uppercase`), so the DOM text is the label.
    expect(within(addedRow()).getByText("Syncing")).toBeInTheDocument();
    const note = screen.getByTestId("scenario-series-state-note");
    expect(note).toHaveTextContent(SYNCING_NOTE);
    // The syncing → in-blend transition happens without user action, so it must
    // be announced (DESIGN-05). polite, never role=alert — it is not an error.
    expect(note).toHaveAttribute("role", "status");
    expect(note).toHaveAttribute("aria-live", "polite");
  });

  it("SC4-2 a lazily-fetched 'empty' series_state renders the muted NO DATA chip and the terminal note WITHOUT a live region (UI-SPEC #2)", async () => {
    await renderWithLazyBody({ daily_returns: [], series_state: "empty" });

    await waitFor(() => {
      expect(addedRow()).toHaveAttribute("data-series-state", "empty");
    });
    expect(within(addedRow()).getByText("No data")).toBeInTheDocument();
    const note = screen.getByTestId("scenario-series-state-note");
    expect(note).toHaveTextContent(EMPTY_NOTE);
    // Terminal state — it does not transition on its own. An idle live region
    // on every no-series row is announcement spam.
    expect(note).not.toHaveAttribute("role");
  });

  it("SC4-3 a stale deploy that omits series_state degrades to 'available' — no chip, no note, no throw (T-147-13)", async () => {
    await renderWithLazyBody({ daily_returns: [] });

    // The row is still rendered (no throw) and reports the conservative default.
    expect(addedRow()).toHaveAttribute("data-series-state", "available");
    expect(within(addedRow()).queryByText("Syncing")).toBeNull();
    expect(within(addedRow()).queryByText("No data")).toBeNull();
    expect(screen.queryByTestId("scenario-series-state-note")).toBeNull();
  });

  it("SC4-4 a garbage series_state value collapses to 'available' rather than a false Syncing (T-147-13 literal-match tolerance)", async () => {
    await renderWithLazyBody({ daily_returns: [], series_state: "garbage" });

    expect(addedRow()).toHaveAttribute("data-series-state", "available");
    expect(within(addedRow()).queryByText("Syncing")).toBeNull();
    expect(within(addedRow()).queryByText("No data")).toBeNull();
    expect(screen.queryByTestId("scenario-series-state-note")).toBeNull();
  });

  it("SC4-5 the BOOK payload path renders the identical syncing surface — ONE derivation table, never a client re-derivation from array length (UI-SPEC §3 / SC2)", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: async () => [] }),
      ),
    );
    render(
      <ScenarioComposer
        payload={makeBookPayload("computing", [])}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: SYNC_ID,
      name: "Book Syncing Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // Same empty array as SC4-3/-4 carry — only the SERVER's discriminator
    // differs, which is precisely the thing array length cannot tell you.
    expect(addedRow()).toHaveAttribute("data-series-state", "computing");
    expect(within(addedRow()).getByText("Syncing")).toBeInTheDocument();
    expect(
      screen.getByTestId("scenario-series-state-note"),
    ).toHaveTextContent(SYNCING_NOTE);
  });

  it("SC4-6 the BOOK payload path renders the terminal empty surface", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: async () => [] }),
      ),
    );
    render(
      <ScenarioComposer
        payload={makeBookPayload("empty", [])}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: SYNC_ID,
      name: "Book Empty Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    expect(addedRow()).toHaveAttribute("data-series-state", "empty");
    expect(within(addedRow()).getByText("No data")).toBeInTheDocument();
    expect(
      screen.getByTestId("scenario-series-state-note"),
    ).toHaveTextContent(EMPTY_NOTE);
  });

  it("SC4-7 user intent wins: a manually-excluded row shows EXCLUDED and no series note, even while computing (precedence rung 1)", async () => {
    await renderWithLazyBody({ daily_returns: [], series_state: "computing" });
    await waitFor(() => {
      expect(within(addedRow()).getByText("Syncing")).toBeInTheDocument();
    });

    act(() => {
      fireEvent.click(
        within(addedRow()).getByRole("switch", { name: /Toggle .* on\/off/i }),
      );
    });

    // The toggle is the most recent and most explicit signal, so it labels the
    // row. Exactly ONE signal per row — the note does not double up.
    expect(within(addedRow()).getByText("Excluded")).toBeInTheDocument();
    expect(within(addedRow()).queryByText("Syncing")).toBeNull();
    expect(screen.queryByTestId("scenario-series-state-note")).toBeNull();
    // The data attribute still reports the SERVER fact — intent hides the chip,
    // it does not rewrite what the server said.
    expect(addedRow()).toHaveAttribute("data-series-state", "computing");
  });

  it("SC4-8 series_state outranks coverage eligibility: a computing row is never labelled IN BLEND (precedence rung 2)", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: async () => [] }),
      ),
    );
    // A book row carrying BOTH a real series (⇒ coverage-eligible) and a
    // "computing" discriminator. The server never emits this pair (a non-empty
    // resolved series short-circuits to "available"), so this exists purely to
    // pin the LADDER ORDER against a future reshuffle.
    const series = Array.from({ length: 14 }, (_, i) => ({
      date: `2026-02-${String(i + 1).padStart(2, "0")}`,
      value: 0.001,
    }));
    render(
      <ScenarioComposer
        payload={makeBookPayload("computing", series)}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: SYNC_ID,
      name: "Ladder Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    expect(within(addedRow()).getByText("Syncing")).toBeInTheDocument();
    expect(within(addedRow()).queryByText("In blend")).toBeNull();
  });

  it("SC4-9 remove + re-add purges the fetched series_state (a re-add starts clean, not stale-Syncing)", async () => {
    await renderWithLazyBody({ daily_returns: [], series_state: "computing" });
    await waitFor(() => {
      expect(addedRow()).toHaveAttribute("data-series-state", "computing");
    });

    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Remove from scenario/i }),
      );
    });
    expect(screen.queryByTestId("scenario-constituent-added")).toBeNull();

    // Re-add: the retry fetch is left in flight, so nothing has told us anything
    // yet. A surviving map entry would show a stale "computing" here.
    addStrategy({
      id: SYNC_ID,
      name: "Fresh Key Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(addedRow()).toHaveAttribute("data-series-state", "available");
    expect(within(addedRow()).queryByText("Syncing")).toBeNull();
  });

  it("SC4-10 (review WR-02) a computing leg NEVER appears in the auto-excluded group — the main-list Syncing chip is its ONE signal", async () => {
    // The founder scenario this phase targets: a fresh key still syncing
    // (~10–15 min) inside a mixed book with a LIVE intersection window. The
    // empty-series leg has a null span, so pre-fix the autoExcluded memo also
    // rendered it with "no data — outside window" — contradicting the main
    // list's "First metrics arrive in ~10–15 min — not in the blend yet"
    // (one says data is coming, the other that there is none). UI-SPEC §2:
    // one signal per row, and series availability outranks coverage.
    pickerOnApply = null;
    const release = stubReturnsFetch({
      daily_returns: [],
      series_state: "computing",
    });
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-wr02`}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: SYNC_ID,
      name: "Fresh Key Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await act(async () => {
      release();
      await Promise.resolve();
    });

    // Apply a window that drops B for coverage → the group RENDERS (non-vacuous:
    // the group exists, so the syncing leg's absence is a real skip, not an
    // absent group).
    fireEvent.click(
      screen.getByRole("button", { name: /set coverage window/i }),
    );
    act(() => {
      pickerOnApply!({ start: "2026-01-01", end: "2026-01-12" });
    });

    // Main list: the ONE signal — the amber Syncing chip + its note.
    await waitFor(() => {
      expect(addedRow()).toHaveAttribute("data-series-state", "computing");
    });
    expect(within(addedRow()).getByText("Syncing")).toBeInTheDocument();

    // The auto-excluded group renders B (a genuine coverage drop with a span)…
    const group = screen.getByTestId("scenario-auto-excluded-group");
    expect(
      within(group).getByTestId(`auto-excluded-row-${REF_WIN_B}`),
    ).toBeInTheDocument();
    // …but NEVER the computing leg — no second, contradictory caption.
    expect(
      within(group).queryByTestId(`auto-excluded-row-${SYNC_ID}`),
    ).toBeNull();
    expect(within(group).queryByText(/no data — outside window/i)).toBeNull();
  });

  // -------------------------------------------------------------------------
  // The remaining 147-UI-SPEC "Falsifiable Acceptance" items. Items 1 and 2 are
  // pinned by SC4-1/-2 above; these close the rest. Each test names its item.
  // -------------------------------------------------------------------------

  /** Every CoverageStateChip inside a row. The chip's BASE ladder
   *  (`text-fixed-11 uppercase tracking-wide`) identifies it unambiguously —
   *  the sibling TrustTierLabel badge is `text-xs` and never uppercase. */
  function chipsIn(row: HTMLElement): HTMLElement[] {
    return Array.from(row.querySelectorAll<HTMLElement>("span")).filter(
      (el) =>
        el.className.includes("text-fixed-11") &&
        el.className.includes("uppercase") &&
        el.className.includes("tracking-wide"),
    );
  }

  /** Every APPLIED negative token in a row. `hover:`-prefixed tokens are
   *  excluded deliberately: the Remove × carries `hover:border-negative
   *  hover:text-negative` on EVERY row in EVERY state (it is the destructive
   *  action's affordance, not the state's rendering), so counting it would make
   *  this assertion fail for a reason unrelated to the claim. */
  function appliedNegativeTokens(row: HTMLElement): string[] {
    const hits: string[] = [];
    for (const el of Array.from(row.querySelectorAll<HTMLElement>("*"))) {
      for (const token of el.className.split(/\s+/)) {
        if (token.startsWith("hover:")) continue;
        if (/^(text|bg|border)-negative$/.test(token)) hits.push(token);
      }
    }
    return hits;
  }

  it("UI-SPEC #3 neither new state dims or strikes through its row, and the include toggle stays ON", async () => {
    for (const state of ["computing", "empty"] as const) {
      cleanup();
      // The draft persists to localStorage — clear it so each iteration starts
      // from a genuinely fresh row (a leaked toggle state from the previous
      // iteration would silently invert the gesture below).
      lsStore.clear();
      await renderWithLazyBody({ daily_returns: [], series_state: state });
      await waitFor(() => {
        expect(addedRow()).toHaveAttribute("data-series-state", state);
      });

      // opacity-50 / line-through is the MANUAL-exclusion vocabulary. Wearing it
      // here would read as "you turned this off" when the user did nothing.
      expect(addedRow().className).not.toContain("opacity-50");
      expect(addedRow().className).not.toContain("line-through");
      // The strategy stays ADDED and SELECTED — it joins the blend by itself the
      // moment the series lands (147-CONTEXT locked).
      expect(
        within(addedRow()).getByRole("switch", { name: /Toggle .* on\/off/i }),
      ).toHaveAttribute("aria-checked", "true");
    }
  });

  it("UI-SPEC #4 neither new state disables the weight or leverage input (the typed weight is already correct when the series arrives)", async () => {
    for (const state of ["computing", "empty"] as const) {
      cleanup();
      lsStore.clear();
      await renderWithLazyBody({ daily_returns: [], series_state: state });
      await waitFor(() => {
        expect(addedRow()).toHaveAttribute("data-series-state", state);
      });

      expect(
        within(addedRow()).getByLabelText(/weight$/i),
      ).not.toBeDisabled();
      expect(
        within(addedRow()).getByLabelText(/leverage multiplier$/i),
      ).not.toBeDisabled();
    }
  });

  it("UI-SPEC #5 a FAILED computation (which the server maps to series_state 'empty') renders the MUTED chip — no applied negative token anywhere in the row", async () => {
    // computation_status "failed" never reaches the client: the server's ONE
    // derivation table maps it to "empty" because the user-facing fact on this
    // surface is absence. The remedy for a failed computation lives on the
    // strategy's own detail page, which this surface deliberately does not link
    // to. A red row here would claim the allocator's scenario had failed.
    await renderWithLazyBody({ daily_returns: [], series_state: "empty" });
    await waitFor(() => {
      expect(addedRow()).toHaveAttribute("data-series-state", "empty");
    });

    const chip = within(addedRow()).getByText("No data");
    // Phase 170-10: the grey data-state chip reads as secondary text on the track
    // (AA contrast; muted on bg-track was 4.34:1 at 11px).
    expect(chip.className).toContain("text-text-secondary");
    expect(chip.className).toContain("bg-track");
    expect(appliedNegativeTokens(addedRow())).toEqual([]);
    // Non-vacuous: the scanner DOES see this row's classes (it finds the
    // hover-only tokens it is deliberately excluding).
    expect(addedRow().innerHTML).toContain("hover:text-negative");
  });

  it("UI-SPEC #6 no row ever renders two chips — one signal per row across all four reachable states", async () => {
    // computing / empty / available-and-eligible / manually-excluded.
    for (const state of ["computing", "empty"] as const) {
      cleanup();
      lsStore.clear();
      await renderWithLazyBody({ daily_returns: [], series_state: state });
      await waitFor(() => {
        expect(addedRow()).toHaveAttribute("data-series-state", state);
      });
      expect(chipsIn(addedRow())).toHaveLength(1);

      // Toggling off swaps the chip for "Excluded" — it must not ADD one.
      act(() => {
        fireEvent.click(
          within(addedRow()).getByRole("switch", { name: /Toggle .* on\/off/i }),
        );
      });
      expect(chipsIn(addedRow())).toHaveLength(1);
      expect(within(addedRow()).getByText("Excluded")).toBeInTheDocument();
    }

    // A row with a real series: the in-blend chip, still exactly one.
    cleanup();
    lsStore.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: async () => [] }),
      ),
    );
    const series = Array.from({ length: 14 }, (_, i) => ({
      date: `2026-02-${String(i + 1).padStart(2, "0")}`,
      value: 0.001,
    }));
    render(
      <ScenarioComposer
        payload={makeBookPayload("available", series)}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: SYNC_ID,
      name: "In Blend Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(chipsIn(addedRow()).length).toBeLessThanOrEqual(1);
  });

  it("UI-SPEC #7 with zero contributing constituents the REAL blend KPI cells render em-dash, never the literal 0.00", async () => {
    // The composer's own KpiStrip is module-mocked in this file, so asserting
    // against the mock would be vacuous. Instead: capture the EXACT props the
    // composer handed it with a zero-contribution blend, then render the REAL
    // KpiStrip with those props. That is the wiring (real engine output → real
    // KPI renderer), not a helper's return value.
    await renderWithLazyBody({ daily_returns: [], series_state: "empty" });
    await waitFor(() => {
      expect(addedRow()).toHaveAttribute("data-series-state", "empty");
    });

    const kpiProps = vi.mocked(KpiStrip).mock.calls.at(-1)?.[0];
    expect(kpiProps).toBeDefined();
    // Non-vacuous: the blend genuinely has nothing to compute from.
    expect(kpiProps!.mode).toBe("scenario");

    cleanup();
    const actual =
      await vi.importActual<typeof import("./KpiStrip")>("./KpiStrip");
    const { container } = render(<actual.KpiStrip {...kpiProps!} />);

    // DESIGN.md Numbers Contract: null / non-finite → em-dash. Never 0, never
    // blank, never a fabricated value an LP could act on.
    expect(container.textContent).not.toContain("0.00");
    expect(container.textContent).toContain("—");
  });

  it("UI-SPEC #8 the UNIFY-04 loading banner still renders while a lazy fetch is in flight (a third, distinct axis — not folded into the new states)", async () => {
    const release = stubReturnsFetch({
      daily_returns: [],
      series_state: "computing",
    });
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    addStrategy({
      id: SYNC_ID,
      name: "In Flight Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // In flight — the client-fetch axis speaks, and the server-state axis is
    // silent (nothing has answered yet).
    expect(screen.getByTestId("scenario-loading-returns")).toBeInTheDocument();
    expect(screen.queryByTestId("scenario-series-state-note")).toBeNull();

    await act(async () => {
      release();
      await Promise.resolve();
    });

    // Settled — the banner retires and the server-state axis takes over. The
    // two never render at once, and neither replaced the other.
    await waitFor(() => {
      expect(screen.queryByTestId("scenario-loading-returns")).toBeNull();
    });
    expect(
      screen.getByTestId("scenario-series-state-note"),
    ).toHaveTextContent(SYNCING_NOTE);
  });
});

// ---------------------------------------------------------------------------
// Phase 147 / SCEN-01 — RESEARCH P6: a reopened / page-refreshed draft must
// re-fetch its added strategies' series.
// ---------------------------------------------------------------------------
// WHY THIS EXISTS: `fetchAddedReturns` had exactly TWO call sites, both ADD
// seams (handleAddStrategy and the BridgeDrawer onAdd). Neither
// `openSavedScenario` nor the localStorage-draft hydration fired it, and
// `addedReturnsById` starts empty on every fresh mount — so the founder could
// add a strategy, see the real series, press F5, and watch every added leg
// contribute [] again. That is a DISTINCT root cause from the phase's column
// fix (no fetch at all, vs. fetching the wrong column): the column fix alone
// leaves the SCEN-01 symptom fully reproducible one refresh later.
//
// These tests drive the hydration path the only honest way — by pre-seeding
// localStorage with a draft that already carries an added strategy and then
// mounting the component with NO user interaction whatsoever. Every `addStrategy`
// call in this block (there is exactly one, in the retry arm) is a deliberate
// SECOND gesture, never the trigger under test.
describe("ScenarioComposer — Phase 147 SCEN-01 hydration re-fetch (P6)", () => {
  const HYD_ID = "dddddddd-1111-2222-3333-444444444444";
  const HYD_SERIES = [
    { date: "2026-03-02", value: 0.011 },
    { date: "2026-03-03", value: -0.004 },
    { date: "2026-03-04", value: 0.007 },
  ];
  /** Fingerprint for makePayload()'s holdingsSummary [BTC, ETH, SOL] — matching,
   *  so the draft is ADOPTED on mount (a mismatch would re-initialize from
   *  holdings and drop the added strategy, making the test vacuous). */
  const MATCHING_FP = "BTC:binance:spot|ETH:binance:spot|SOL:binance:spot";

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  /** Persist a draft that already carries HYD_ID as an added strategy — exactly
   *  what a page refresh or an `openSavedScenario` reopen leaves behind. */
  function seedHydratedDraft(): void {
    lsStore.set(
      `allocations.scenario_v0_15.${ALLOCATOR_A}`,
      JSON.stringify({
        schema_version: 4,
        init_holdings_fingerprint: MATCHING_FP,
        toggleByScopeRef: {
          [REF_BTC]: true,
          [REF_ETH]: true,
          [REF_SOL]: true,
          [HYD_ID]: true,
        },
        addedStrategies: [
          {
            id: HYD_ID,
            name: "Reopened Strat",
            markets: ["binance"],
            strategy_types: ["momentum"],
          },
        ],
        weightOverrides: {
          [REF_BTC]: 0.45,
          [REF_ETH]: 0.225,
          [REF_SOL]: 0.075,
          [HYD_ID]: 0.25,
        },
        memberKeyIds: [],
        lastEditedAt: "2026-03-01T00:00:00Z",
      }),
    );
  }

  /** The per-id series the REAL engine set last carried into computeScenario.
   *  (The identically-shaped helper in the Plan-06b describe is out of scope
   *  here, so this block reads the module-level spy directly.) */
  function latestReturnsLookup(): Record<string, unknown[]> {
    expect(computeScenarioStateArgs.length).toBeGreaterThan(0);
    return computeScenarioStateArgs[computeScenarioStateArgs.length - 1]
      .returnsById as Record<string, unknown[]>;
  }

  /** Count the /returns requests fired for HYD_ID — the direct observable for
   *  "the effect fired" and for "the effect did NOT double-fire". */
  function returnsCalls(fetchMock: { mock: { calls: unknown[][] } }): number {
    return fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes(`/api/strategies/${HYD_ID}/returns`),
    ).length;
  }

  it("HYD-1 a REOPENED draft (added strategy already in localStorage, zero user interaction) fetches its series on mount and renders it", async () => {
    let release: () => void = () => {};
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${HYD_ID}/returns`)) {
        return new Promise((resolve) => {
          release = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({
                daily_returns: HYD_SERIES,
                series_state: "available",
              }),
            });
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    seedHydratedDraft();
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // The row IS in the draft (hydration worked) — so a still-[] lookup below is
    // the P6 defect, not a missing row.
    expect(screen.getAllByText(/Reopened Strat/i).length).toBeGreaterThan(0);

    // THE CLAIM: the fetch fired with no gesture at all.
    await waitFor(() => expect(returnsCalls(fetchMock)).toBe(1));

    // NON-VACUOUS half — before the response lands the leg contributes [] and
    // the honest in-flight affordance is up.
    expect(latestReturnsLookup()[HYD_ID]).toEqual([]);
    expect(screen.getByTestId("scenario-loading-returns")).toBeInTheDocument();

    await act(async () => {
      release();
      await Promise.resolve();
    });

    // The row leaves the loading state and the REAL series reaches the engine.
    await waitFor(() =>
      expect(latestReturnsLookup()[HYD_ID]).toEqual(HYD_SERIES),
    );
    expect(screen.queryByTestId("scenario-loading-returns")).toBeNull();
  });

  it("HYD-188 round 1 (MEDIUM-4) a drawer-added strategy's tiny_base_days from the /returns route reach the engine as undefined_return_days", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${HYD_ID}/returns`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            daily_returns: HYD_SERIES,
            series_state: "available",
            tiny_base_days: ["2026-03-03", "2026-03-04"],
            asset_class: "traditional",
            weekend_market: "closed",
          }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    seedHydratedDraft();
    render(
      <ScenarioComposer payload={makePayload()} allocatorId={ALLOCATOR_A} allocatorMandate={null} />,
    );

    await waitFor(() =>
      expect(
        computeScenarioStateArgs[computeScenarioStateArgs.length - 1].undefinedReturnDaysById[HYD_ID],
      ).toEqual(["2026-03-03", "2026-03-04"]),
    );
    // The MT5 weekend marker rides the same fetch onto the same leg.
    expect(computeScenarioStateArgs[computeScenarioStateArgs.length - 1]).toMatchObject({
      weekendMarketById: { [HYD_ID]: "closed" },
      periodsPerYear: 252,
    });
  });

  it("HYD-2 a hydrated added strategy that IS in the book fires NO lazy fetch (the book value is authoritative — same guard as the add seam)", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    seedHydratedDraft();
    render(
      <ScenarioComposer
        payload={makePayload({
          strategies: [
            {
              strategy: {
                id: HYD_ID,
                disclosure_tier: "verified",
                series_state: "available",
                strategy_analytics: {
                  cagr: null,
                  sharpe: null,
                  daily_returns: HYD_SERIES,
                },
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
              } as any,
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
          ],
        })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    // The book series reached the engine — so the leg IS resolved, just not by
    // the route. (Non-vacuity: proves the row exists and is wired.)
    await waitFor(() =>
      expect(latestReturnsLookup()[HYD_ID]).toEqual(HYD_SERIES),
    );
    // THE CLAIM: no request was ever made for a strategy the book already answers.
    expect(returnsCalls(fetchMock)).toBe(0);
    expect(screen.queryByTestId("scenario-loading-returns")).toBeNull();
  });

  it("HYD-3 the hydration effect is idempotent: re-renders while in flight AND after settle never fire a second fetch", async () => {
    let release: () => void = () => {};
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${HYD_ID}/returns`)) {
        return new Promise((resolve) => {
          release = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({
                daily_returns: HYD_SERIES,
                series_state: "available",
              }),
            });
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    seedHydratedDraft();
    const { rerender } = render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    await waitFor(() => expect(returnsCalls(fetchMock)).toBe(1));

    // Re-render with a FRESH payload object twice — new `strategies` array
    // identity re-runs every payload-derived memo (and therefore the effect)
    // while the first request is still in flight. The lazyAbortRef in-flight
    // guard inside fetchAddedReturns is what must hold here; a second
    // mechanism (ref-flag / mount latch) would be redundant.
    await act(async () => {
      rerender(
        <ScenarioComposer
          payload={makePayload()}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      rerender(
        <ScenarioComposer
          payload={makePayload()}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
    });
    expect(returnsCalls(fetchMock)).toBe(1);

    await act(async () => {
      release();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(latestReturnsLookup()[HYD_ID]).toEqual(HYD_SERIES),
    );

    // And after the entry is resolved, the `addedReturnsById[id] === undefined`
    // half of the guard is what stops the refetch.
    await act(async () => {
      rerender(
        <ScenarioComposer
          payload={makePayload()}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
    });
    expect(returnsCalls(fetchMock)).toBe(1);
  });

  it("HYD-4 a FAILED hydration fetch degrades through the existing WR-01 surface: honest [], no fabricated series, and the id stays retryable", async () => {
    let attempt = 0;
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${HYD_ID}/returns`)) {
        attempt += 1;
        // The hydration-triggered attempt fails; a later retry succeeds.
        if (attempt === 1) {
          return Promise.resolve({
            ok: false,
            status: 500,
            json: async () => ({}),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            daily_returns: HYD_SERIES,
            series_state: "available",
          }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);

    seedHydratedDraft();
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    await waitFor(() => expect(returnsCalls(fetchMock)).toBe(1));
    // Honest degrade: [] in the lookup (warm-up-gated out), the in-flight
    // affordance retires, and the component does not crash.
    await waitFor(() => expect(latestReturnsLookup()[HYD_ID]).toEqual([]));
    await waitFor(() =>
      expect(screen.queryByTestId("scenario-loading-returns")).toBeNull(),
    );
    expect(screen.getAllByText(/Reopened Strat/i).length).toBeGreaterThan(0);

    // WR-01 retryability: the failure left `addedReturnsById[id]` UNDEFINED, so
    // remove + re-add re-fires — a silent settle([]) would make this stay 1.
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Remove from scenario/i }),
      );
    });
    addStrategy({
      id: HYD_ID,
      name: "Reopened Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    await waitFor(() => expect(returnsCalls(fetchMock)).toBe(2));
    await waitFor(() =>
      expect(latestReturnsLookup()[HYD_ID]).toEqual(HYD_SERIES),
    );
  });
});

// ---------------------------------------------------------------------------
// Phase 151 / AUM-04 — the SPLIT book-entry gate.
//
// 151-02 added three additive payload fields BESIDE the untouched all-or-nothing
// `perKeyDailiesGateSatisfied`:
//   allocatorEligibleApiKeyIds — eligible keys MINUS strategy-linked (manager) keys
//   contributingApiKeyIds      — the allocator-eligible subset that HAS a per-key series
//   bookEntryGateSatisfied     — contributingApiKeyIds.length > 0 (SOME-semantics)
//
// This plan repoints exactly THREE composer consumers onto the new gate
// (canEnterBook, the mode-switch handler, usePerKeySources) and narrows the
// per-key toggle-row basis to the contributing set. Everything else — the
// liveBaselineMetrics selection (queries-side) and the MEMBER-04 derive/stamp —
// stays FROZEN on the old flag (RESEARCH Pitfall 3), and Test 4 pins that.
//
// Root cause being closed: the founder's ~$460k book (8 keys, 6 of them
// strategy-linked manager keys with no allocator per-key series) pinned the
// all-or-nothing gate FALSE, so the composer FORCE-initialized to blank and the
// "From my allocation" segment never rendered. Blank slate was forced, not chosen.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — AUM-04 split book-entry gate (partial book)", () => {
  const AUM4_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-03-${String(i + 1).padStart(2, "0")}`,
  );
  const AUM4_SERIES_A = AUM4_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const AUM4_SERIES_B = AUM4_DATES.map((date, i) => ({
    date,
    value: [-0.01, 0.02, -0.005, 0.015][i % 4],
  }));
  // Distinct symbol per key so every holding gets a unique scopeRef; the per-key
  // engine keys on api_key_id, never on the symbol.
  const AUM4_SYMS = [
    "BTC",
    "ETH",
    "SOL",
    "XRP",
    "ADA",
    "DOT",
    "LTC",
    "BCH",
    "AVAX",
    "LINK",
  ];
  const AUM4_VENUES = ["binance", "okx", "bybit", "deribit"];

  function aum4Key(id: string, idx: number) {
    return {
      id,
      exchange: AUM4_VENUES[idx % AUM4_VENUES.length],
      label: `Desk ${idx + 1}`,
      is_active: true,
      sync_status: null,
      last_sync_at: null,
      account_balance_usdt: null,
      created_at: "2026-01-01T00:00:00Z",
      sync_error: null,
      last_429_at: null,
      disconnected_at: null,
    };
  }

  function aum4Holdings(keyIds: string[]) {
    return keyIds.map((id, idx) => ({
      ...HOLDING_BTC,
      symbol: AUM4_SYMS[idx % AUM4_SYMS.length],
      venue: AUM4_VENUES[idx % AUM4_VENUES.length],
      value_usd: 50_000,
      api_key_id: id,
    }));
  }

  /** A PARTIAL book. `allocatorEligible` are the allocator's own keys;
   *  `contributing` is the subset with a per-key series; `managerKeys` are
   *  strategy-linked keys — present on `apiKeys` AND in the role-BLIND legacy
   *  `eligibleApiKeyIds`, but absent from `allocatorEligibleApiKeyIds`.
   *
   *  Manager keys deliberately DO carry a per-key series: that is what makes
   *  them manager-side (they back a published strategy), and it is precisely why
   *  neither a venue predicate nor the legacy eligible set can separate them.
   *  The OLD all-or-nothing gate is computed honestly from this fixture's own
   *  world (every eligible key has a series), never hand-set. */
  function partialBook(opts: {
    allocatorEligible: string[];
    contributing: string[];
    managerKeys?: string[];
    overrides?: Partial<MyAllocationDashboardPayload>;
  }): { payload: MyAllocationDashboardPayload; holdings: ReturnType<typeof aum4Holdings> } {
    const managerKeys = opts.managerKeys ?? [];
    const allKeys = [...opts.allocatorEligible, ...managerKeys];
    const withSeries = new Set([...opts.contributing, ...managerKeys]);
    const holdings = aum4Holdings(allKeys);
    const payload = makePayload({
      apiKeys: allKeys.map((id, idx) => aum4Key(id, idx)),
      holdingsSummary: holdings,
      perKeyReturnsByApiKeyId: Object.fromEntries(
        allKeys
          .filter((id) => withSeries.has(id))
          .map((id, i) => [id, i % 2 === 0 ? AUM4_SERIES_A : AUM4_SERIES_B]),
      ),
      perKeyDailiesGateSatisfied: allKeys.every((id) => withSeries.has(id)),
      eligibleApiKeyIds: allKeys,
      allocatorEligibleApiKeyIds: opts.allocatorEligible,
      contributingApiKeyIds: opts.contributing,
      bookEntryGateSatisfied: opts.contributing.length > 0,
      ...opts.overrides,
    });
    return { payload, holdings };
  }

  const AUM4_SAVE_URL_RE = /\/api\/allocator\/scenario\/saved/;
  function aum4SaveCalls(
    fetchMock: ReturnType<typeof vi.fn>,
  ): Array<[string, RequestInit | undefined]> {
    return fetchMock.mock.calls.filter((c) =>
      AUM4_SAVE_URL_RE.test(String(c[0])),
    ) as Array<[string, RequestInit | undefined]>;
  }
  /** The parsed draft on the nth captured save request body. */
  function aum4SavedDraft(
    fetchMock: ReturnType<typeof vi.fn>,
    n = 0,
  ): ScenarioDraft {
    const init = aum4SaveCalls(fetchMock)[n][1] as RequestInit;
    return JSON.parse(init.body as string).draft as ScenarioDraft;
  }
  function aum4OkSave(): ReturnType<typeof vi.fn> {
    return vi.fn(async (url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return { ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: "aum4-new-id", name: "AUM4" }),
      };
    });
  }

  let registeredOpen:
    | ((row: { id: string; name: string; draft: unknown }) => void)
    | null = null;

  function renderAum4(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open as typeof registeredOpen;
        }}
      />,
    );
  }

  /** Save a brand-new scenario through the real toolbar → name → Save gesture. */
  async function saveNewAum4(
    name: string,
    fetchMock: ReturnType<typeof vi.fn>,
    expectedCalls = 1,
  ) {
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: name },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));
    await waitFor(() => {
      expect(aum4SaveCalls(fetchMock)).toHaveLength(expectedCalls);
    });
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    registeredOpen = null;
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  // --- Task 1: the gate repoint ---------------------------------------------

  it("AUM-04 Test 1: a PARTIAL book reaches BOOK mode — the old all-or-nothing gate refuses, the new split gate admits, forced-blank is gone", () => {
    const { payload } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    // The fixture IS the defect's shape: the OLD gate says no, the NEW gate says yes.
    expect(payload.perKeyDailiesGateSatisfied).toBe(false);
    expect(payload.bookEntryGateSatisfied).toBe(true);

    renderAum4(payload);

    const bookSegment = screen.getByRole("radio", { name: /From my allocation/i });
    expect(bookSegment).toBeInTheDocument();
    // Initial entryMode is BOOK — the composer never force-initializes to blank
    // when the book is reachable (CONTEXT lock, UI-SPEC §3 "No forced blank").
    expect(bookSegment).toHaveAttribute("aria-checked", "true");
  });

  it("AUM-04 Test 2: ZERO contributing keys still initialize BLANK and keep the calm no-contributing note (deliberate Open-Q4 narrowing)", () => {
    const { payload } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: [],
    });
    expect(payload.bookEntryGateSatisfied).toBe(false);

    renderAum4(payload);

    // RECORDED NARROWING (not an oversight): CONTEXT's "never force-initializes
    // to blank" is narrowed on RESEARCH Open-Q4 grounds to the >= 1 contributing
    // case. An engineless "From my allocation" (zero per-key units) is a worse dead end
    // than blank mode, and 151-06's manual AUM input removes blank mode's
    // residual harm — it can then size and commit.
    expect(
      screen.queryByRole("radio", { name: /From my allocation/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Blank slate/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // The zero-contributing case KEEPS the pre-existing calm fallback note.
    expect(
      screen.getByTestId("scenario-constituent-fallback"),
    ).toBeInTheDocument();
  });

  it("AUM-04 Test 3: under a partial book the PER-KEY engine feeds the projection (usePerKeySources), not the added-only set", () => {
    const { payload } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    renderAum4(payload);

    // Observable 1 — the per-key constituent rows render at all
    // (showDataSources === usePerKeySources).
    expect(
      screen.getAllByTestId("scenario-constituent-perkey").length,
    ).toBeGreaterThan(0);
    // Observable 2 — the contributing key actually reached the ENGINE as a unit.
    // An added-only set would carry no api_key_id-keyed strategy at all.
    expect(
      computeScenarioStateArgs.some((a) => a.strategyIds.includes("key-a")),
    ).toBe(true);
  });

  // 151 review CR-02 + WR-07 SUPERSEDE 151-05's freeze of this seam.
  //
  // The freeze was recorded as DEF-151-05-B ("a reopened BOOK draft still lands
  // in BLANK mode under a partial book") and deliberately surfaced rather than
  // fixed, because 151-05 ran in a parallel worktree. Its cost, once book mode
  // became REACHABLE under a partial book, is a user-visible regression:
  //   • a BOOK save persisted `memberKeyIds: []` — the schema's meaning for
  //     "blank-authored, no book members" — so the saved row lied about what it
  //     models, and `scenario-compare`'s selector (`memberKeyIds.length > 0`)
  //     computed it added-only while the composer blended it per-key;
  //   • reopening it computed `targetEntryMode = "blank"` and silently dropped
  //     the book off screen.
  // The invariant the pair below pins is ECONOMIC, not structural: THE SAVED
  // MEMBERSHIP NAMES EXACTLY THE KEYS THE ENGINE BLENDS.
  it("AUM-04 Test 4 (rev. CR-02/WR-07): a partial-book BOOK save stamps the CONTRIBUTING keys — what the engine blends — and a no-engine book still stamps []", async () => {
    const fetchMock = aum4OkSave();
    vi.stubGlobal("fetch", fetchMock);

    // (a) The partial book: the NEW gate is true, the OLD one false. A manager
    // key is present so "contributing" and the role-blind "eligible" DIFFER —
    // stamping the legacy set would over-claim `mgr-1` here.
    const { payload: partial } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
      managerKeys: ["mgr-1"],
    });
    expect(partial.perKeyDailiesGateSatisfied).toBe(false);
    expect(partial.eligibleApiKeyIds).toEqual(["key-a", "key-b", "mgr-1"]);
    renderAum4(partial);
    // NON-VACUITY: the session IS in book mode, so the stamp's `entryMode ===
    // "book"` conjunct is satisfied and the id SET is the thing under test.
    expect(screen.getByRole("radio", { name: /From my allocation/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await saveNewAum4("Partial book", fetchMock, 1);
    // The engine's own basis, asserted independently of the stamp: only key-a
    // reached computeScenario as a unit. The stamp must equal THAT.
    const engineUnits = new Set<string>();
    for (const call of computeScenarioStateArgs) {
      for (const id of call.strategyIds) {
        if (id.startsWith("key-") || id.startsWith("mgr-")) engineUnits.add(id);
      }
    }
    expect([...engineUnits].sort()).toEqual(["key-a"]);
    expect(aum4SavedDraft(fetchMock, 0).memberKeyIds).toEqual(["key-a"]);

    // (b) The control: ZERO contributing keys — no per-source engine at all, so
    // book mode is unreachable and the stamp is [] (the F5 blank closure).
    cleanup();
    lsStore.clear();
    const { payload: noBook } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: [],
    });
    renderAum4(noBook);
    await saveNewAum4("No contributing keys", fetchMock, 2);
    expect(aum4SavedDraft(fetchMock, 1).memberKeyIds).toEqual([]);
  });

  it("AUM-04 Test 4b (CR-02, discharges DEF-151-05-B): a saved BOOK draft REOPENS in book mode under a partial book — it no longer loses its book", () => {
    const { payload, holdings } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    renderAum4(payload);
    expect(registeredOpen).not.toBeNull();

    // A book-authored draft: same live-book fingerprint (→ not drifted), and
    // membership naming the contributing key.
    const savedBook = {
      ...defaultDraftFromHoldings(
        holdings as Parameters<typeof defaultDraftFromHoldings>[0],
      ),
      memberKeyIds: ["key-a"],
    };
    // Start the session in BLANK so the reopen has to MOVE the mode — otherwise
    // the assertion would pass on the initial mode and prove nothing.
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(screen.getByRole("radio", { name: /Blank slate/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    act(() => {
      registeredOpen!({ id: "book-row", name: "My book", draft: savedBook });
    });

    // Pre-fix: `targetEntryMode` read the all-or-nothing flag (false here), so
    // the reopen stayed BLANK, `holdingsSummary` was gated to [] and the book
    // rows vanished.
    expect(screen.getByRole("radio", { name: /From my allocation/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(
      screen
        .getAllByTestId("scenario-constituent-perkey")
        .map((r) => r.getAttribute("data-scope-ref")),
    ).toEqual(["key-a"]);
  });

  it("AUM-04 Test 4c (CR-02): an UNDERIVED draft reopened under a partial book derives membership = the contributing keys, never [] and never the manager keys", async () => {
    const fetchMock = aum4OkSave();
    vi.stubGlobal("fetch", fetchMock);
    const { payload, holdings } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
      managerKeys: ["mgr-1"],
    });
    renderAum4(payload);

    // The shape a v2/v3 upgrade (or a round-tripped underived v4) decodes to.
    const underived = {
      ...defaultDraftFromHoldings(
        holdings as Parameters<typeof defaultDraftFromHoldings>[0],
      ),
      memberKeyIds: undefined,
    };
    act(() => {
      registeredOpen!({ id: "upgraded", name: "Upgraded", draft: underived });
    });

    // The DERIVE's real observable: the WORKING draft is self-describing
    // immediately, so the localStorage persist carries it before any save.
    await waitFor(() => {
      const raw = lsStore.get(`allocations.scenario_v0_15.${ALLOCATOR_A}`);
      expect(raw).toBeTruthy();
      expect((JSON.parse(raw as string) as ScenarioDraft).memberKeyIds).toEqual([
        "key-a",
      ]);
    });
  });

  // --- Task 2: the narrowed row basis + the partial-book note ---------------

  const FOUR = ["key-a", "key-b", "key-c", "key-d"];
  const SIX_MANAGER = ["mgr-1", "mgr-2", "mgr-3", "mgr-4", "mgr-5", "mgr-6"];
  /** The UI-SPEC copy template, typed out here rather than imported — an oracle
   *  that reads the source's own string would pass against any string. */
  const PARTIAL_NOTE_COPY =
    "2 of 4 keys not yet contributing — no per-key history or no capital in your allocation yet.";

  it("AUM-04 Test 5: only CONTRIBUTING keys get a toggle row — a non-contributing key renders no dead 0.000 row (Pitfall 4)", () => {
    const { payload } = partialBook({
      allocatorEligible: FOUR,
      contributing: ["key-a", "key-b"],
    });
    renderAum4(payload);

    const rows = screen.getAllByTestId("scenario-constituent-perkey");
    expect(rows).toHaveLength(2);
    expect(
      rows.map((r) => r.getAttribute("data-scope-ref")).sort(),
    ).toEqual(["key-a", "key-b"]);
    // A non-contributing key has NO engine unit, so a toggle row for it would
    // show a dead 0.000 weight and skew the bookEquity basis (which sums over
    // exactly this set). Its weight/leverage inputs must not exist at all.
    expect(document.querySelector("#weight-key-c")).toBeNull();
    expect(document.querySelector("#leverage-key-c")).toBeNull();
    expect(document.querySelector("#weight-key-d")).toBeNull();
  });

  it("AUM-04 Test 5b: the ENGINE basis equals the toggle-row basis — a manager key with a per-key series never rides the projection undisclosed (DSRC-03)", () => {
    const { payload } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
      managerKeys: ["mgr-1", "mgr-2"],
    });
    renderAum4(payload);

    expect(
      screen
        .getAllByTestId("scenario-constituent-perkey")
        .map((r) => r.getAttribute("data-scope-ref")),
    ).toEqual(["key-a"]);
    // DSRC-03's stated invariant: blend ONLY the keys that get a toggle row.
    // The manager keys ARE in the role-blind `eligibleApiKeyIds` AND do carry a
    // per-key series, so an engine still filtering on the legacy eligible set
    // would blend two undisclosed, untoggleable sources into the projection.
    const engineKeyUnits = new Set<string>();
    for (const call of computeScenarioStateArgs) {
      for (const id of call.strategyIds) {
        if (id.startsWith("key-") || id.startsWith("mgr-")) {
          engineKeyUnits.add(id);
        }
      }
    }
    expect([...engineKeyUnits].sort()).toEqual(["key-a"]);
  });

  it("AUM-04 Test 6: the partial-book note carries the exact UI-SPEC copy in MUTED steady-state styling — never amber, never role=alert", () => {
    const { payload } = partialBook({
      allocatorEligible: FOUR,
      contributing: ["key-a", "key-b"],
    });
    renderAum4(payload);

    const note = screen.getByTestId("scenario-partial-book-note");
    expect(note.textContent).toBe(PARTIAL_NOTE_COPY);
    // UI-SPEC color gate: a key with no per-key history is an honest STEADY
    // STATE — not a recoverable transient (amber) and not a failure (red).
    expect(note.className).toContain("text-text-muted");
    expect(note.className).not.toMatch(/warning|amber|danger|destructive/i);
    // Steady-state disclosure, not an event: plain static text.
    expect(note).not.toHaveAttribute("role");
    expect(note).not.toHaveAttribute("aria-live");
  });

  it("AUM-04 Test 7: manager keys are in NEITHER count — six strategy-linked keys never turn '2 of 4' into '2 of 10'", () => {
    const { payload } = partialBook({
      allocatorEligible: FOUR,
      contributing: ["key-a", "key-b"],
      managerKeys: SIX_MANAGER,
    });
    // The role-BLIND legacy set carries all ten; the note must read neither it
    // nor payload.apiKeys. "Not yet contributing" must never describe a key that
    // will never contribute (UI-SPEC partial-book invariant).
    expect(payload.eligibleApiKeyIds).toHaveLength(10);
    expect(payload.apiKeys).toHaveLength(10);

    renderAum4(payload);

    expect(
      screen.getByTestId("scenario-partial-book-note").textContent,
    ).toBe(PARTIAL_NOTE_COPY);
  });

  it("AUM-04 Test 8: the note is absent when every allocator key contributes, and absent in blank mode (book-mode-only, never silent otherwise)", () => {
    const { payload: full } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a", "key-b"],
    });
    renderAum4(full);
    expect(
      screen.queryByTestId("scenario-partial-book-note"),
    ).not.toBeInTheDocument();

    cleanup();
    lsStore.clear();

    const { payload: partial } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    renderAum4(partial);
    // Non-vacuity: the same fixture DOES show the note in book mode …
    expect(
      screen.getByTestId("scenario-partial-book-note"),
    ).toBeInTheDocument();
    // … and switching to blank retires it (a clean draft switches immediately).
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(
      screen.queryByTestId("scenario-partial-book-note"),
    ).not.toBeInTheDocument();
  });

  it("AUM-04 Test 9: the old whole-book-blend fallback yields to the partial-book note — it renders ONLY when no key contributes", () => {
    const { payload: partial } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    renderAum4(partial);
    // Its copy ("this projection blends your whole book") is FALSE under a
    // partial book — the projection blends exactly the contributing keys.
    expect(
      screen.queryByTestId("scenario-constituent-fallback"),
    ).not.toBeInTheDocument();

    cleanup();
    lsStore.clear();

    const { payload: none } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: [],
    });
    renderAum4(none);
    expect(
      screen.getByTestId("scenario-constituent-fallback"),
    ).toBeInTheDocument();
  });

  // ─────────────────────────────────────────────────────────────────────────
  // 151 red-team G2 / G4-c — THE TWO INTENTS THAT MEET ON `memberKeyIdsForUpdate`.
  //
  // Persisted membership is EXPLICIT: `computeMetricsForDraft` intersects it
  // against the live set rather than re-deriving it, and
  // `scenario-compare.ts:182` selects the whole per-key projection on
  // `memberKeyIds.length > 0`. So both directions are user-visible data loss:
  //   (a) an Update must NOT DROP a still-eligible member whose per-key series
  //       is transiently empty (backfill lag / a sync gap) — the key would be
  //       silently gone, with no message and no undo, and would NOT come back
  //       when its series did;
  //   (b) an Update after a deliberate BOOK→BLANK conversion MUST persist `[]` —
  //       union semantics can never shrink membership, so the old book members
  //       rode along and compare then projected the row as a per-key BOOK blend
  //       while the composer computed it added-only: the CR-02
  //       two-projections-of-one-portfolio defect.
  // They are reconciled by SCOPE — the union is a BOOK-MODE rule only.
  // ─────────────────────────────────────────────────────────────────────────
  it("151 red-team G2 (a) / G4-c: a BOOK Update KEEPS a member key that is still ELIGIBLE but is NOT contributing today", async () => {
    const fetchMock = aum4OkSave();
    vi.stubGlobal("fetch", fetchMock);
    // THE DISTINGUISHING FIXTURE. key-b is allocator-ELIGIBLE but carries no
    // per-key series right now, so it is NOT in `contributingApiKeyIds` — the
    // exact split every other fixture in this file lacks (their member keys are
    // all contributing, which makes the eligible-vs-contributing keep-set
    // indistinguishable and the assertion vacuous).
    const { payload, holdings } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    expect(payload.allocatorEligibleApiKeyIds).toEqual(["key-a", "key-b"]);
    expect(payload.contributingApiKeyIds).toEqual(["key-a"]);

    renderAum4(payload);
    // The saved BOOK draft names BOTH keys — authored when key-b still had a
    // series (or before the backlog swallowed it).
    act(() => {
      registeredOpen!({
        id: "book-row",
        name: "My book",
        draft: {
          ...defaultDraftFromHoldings(
            holdings as Parameters<typeof defaultDraftFromHoldings>[0],
          ),
          memberKeyIds: ["key-a", "key-b"],
        },
      });
    });
    // Non-vacuity: the session really is in BOOK mode, so the union arm — not
    // the blank stamp and not the F-1 freeze — is the code under test.
    expect(screen.getByRole("radio", { name: /From my allocation/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // …and key-b really is quiet: only the contributing key gets a row.
    expect(
      screen
        .getAllByTestId("scenario-constituent-perkey")
        .map((r) => r.getAttribute("data-scope-ref")),
    ).toEqual(["key-a"]);

    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => {
      expect(aum4SaveCalls(fetchMock)).toHaveLength(1);
    });

    // Narrowing the keep-set to the CONTRIBUTING ids turns this RED: key-b
    // disappears from the saved row for being quiet today. Eligibility is what
    // a key must LOSE to leave a book.
    expect([...aum4SavedDraft(fetchMock, 0).memberKeyIds!].sort()).toEqual([
      "key-a",
      "key-b",
    ]);
  });

  it("151 red-team G2 (b): converting a reopened BOOK draft to BLANK SLATE persists [] — the union must never outlive book mode", async () => {
    const fetchMock = aum4OkSave();
    vi.stubGlobal("fetch", fetchMock);
    const { payload, holdings } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    renderAum4(payload);

    act(() => {
      registeredOpen!({
        id: "book-row",
        name: "My book",
        draft: {
          ...defaultDraftFromHoldings(
            holdings as Parameters<typeof defaultDraftFromHoldings>[0],
          ),
          memberKeyIds: ["key-a"],
        },
      });
    });
    expect(screen.getByRole("radio", { name: /From my allocation/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    // THE CONVERSION — a clean draft switches immediately, no reset dialog.
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(screen.getByRole("radio", { name: /Blank slate/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // The book is GONE from the screen: zero per-key rows, so the portfolio the
    // allocator is now looking at has no book members in it at all. Whatever the
    // PUT persists has to agree with THIS.
    expect(
      screen.queryAllByTestId("scenario-constituent-perkey"),
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => {
      expect(aum4SaveCalls(fetchMock)).toHaveLength(1);
    });

    // Pre-fix the union carried `["key-a"]` through, so the saved row still
    // claimed a book member — and `scenario-compare` (usePerKeySources =
    // memberKeyIds.length > 0) then projected it as a per-key BOOK blend beside
    // a composer computing it added-only: two projections of one portfolio on
    // one screen.
    expect(aum4SavedDraft(fetchMock, 0).memberKeyIds).toEqual([]);
  });

  it("151 red-team G2 (b, boundary): the F-1 freeze still wins when book mode is UNRENDERABLE — a forced-blank session never wipes membership", async () => {
    // The blank stamp may only win when blank was CHOSEN. With the book gate
    // false there is no per-source engine, the session is FORCED to blank, and
    // persisting [] there would silently convert a book draft to
    // blank-authored — the F-1 hole. Ordering the new `entryMode` check ahead of
    // the gate check turns this RED.
    const fetchMock = aum4OkSave();
    vi.stubGlobal("fetch", fetchMock);
    const { payload, holdings } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: [],
    });
    expect(payload.bookEntryGateSatisfied).toBe(false);
    renderAum4(payload);

    act(() => {
      registeredOpen!({
        id: "book-row",
        name: "My book",
        draft: {
          ...defaultDraftFromHoldings(
            holdings as Parameters<typeof defaultDraftFromHoldings>[0],
          ),
          memberKeyIds: ["key-a"],
        },
      });
    });
    // Non-vacuity: blank here is FORCED (the book segment does not even render),
    // not chosen — the distinction the fix turns on.
    expect(screen.queryByRole("radio", { name: /From my allocation/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => {
      expect(aum4SaveCalls(fetchMock)).toHaveLength(1);
    });
    expect(aum4SavedDraft(fetchMock, 0).memberKeyIds).toEqual(["key-a"]);
  });

  it("AUM-04 Test 10 (WEIGHTS-02 class): a stored leverage override on a NOT-YET-contributing allocator key SURVIVES Save", async () => {
    const fetchMock = aum4OkSave();
    vi.stubGlobal("fetch", fetchMock);
    const { payload, holdings } = partialBook({
      allocatorEligible: ["key-a", "key-b"],
      contributing: ["key-a"],
    });
    renderAum4(payload);
    expect(registeredOpen).not.toBeNull();

    // A saved draft authored against the SAME live book (fingerprint matches →
    // not drifted → its leverage seeds) carrying an override on key-b, the
    // allocator-eligible key that has no per-key series YET.
    const savedRow = {
      ...defaultDraftFromHoldings(
        holdings as Parameters<typeof defaultDraftFromHoldings>[0],
      ),
      leverageOverrides: { "key-b": 2 },
    };
    act(() => {
      registeredOpen!({ id: "row-1", name: "Partial book", draft: savedRow });
    });
    fireEvent.click(screen.getByRole("button", { name: /Update scenario/i }));
    await waitFor(() => {
      expect(aum4SaveCalls(fetchMock)).toHaveLength(1);
    });

    // "Not YET contributing" is TEMPORARY — the key gets its series on the next
    // sync. Narrowing the prune keep-set to the contributing set would silently
    // drop the allocator's saved leverage at Save: the exact Phase-112 /
    // WEIGHTS-02 defect class. key-b is in NONE of the prune's other three keep
    // signals (it is not an added strategy, and the holdings-seeded draft keys
    // its toggles/weights by holding ref), so eligibility is the only thing
    // keeping it — this assertion is non-vacuous.
    expect(aum4SavedDraft(fetchMock, 0).leverageOverrides).toEqual({
      "key-b": 2,
    });
  });
});

// ---------------------------------------------------------------------------
// Phase 151 / AUM-01 — the direct Scenario AUM input.
//
// AUM was DERIVED-ONLY before this plan: the sum of the toggled-on live
// holdings. A blank-slate scenario — the primary use case — therefore had an
// AUM of exactly 0 and structurally could not size or commit.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — AUM-01 Scenario AUM input", () => {
  const A1_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-04-${String(i + 1).padStart(2, "0")}`,
  );
  const A1_SERIES_A = A1_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const A1_SERIES_B = A1_DATES.map((date, i) => ({
    date,
    value: [-0.01, 0.02, -0.005, 0.015][i % 4],
  }));
  const A1_SYMS = ["BTC", "ETH", "SOL", "XRP"];
  const A1_VENUES = ["binance", "okx", "bybit", "deribit"];

  function a1Key(id: string, idx: number) {
    return {
      id,
      exchange: A1_VENUES[idx % A1_VENUES.length],
      label: `Desk ${idx + 1}`,
      is_active: true,
      sync_status: null,
      last_sync_at: null,
      account_balance_usdt: null,
      created_at: "2026-01-01T00:00:00Z",
      sync_error: null,
      last_429_at: null,
      disconnected_at: null,
    };
  }

  /** A fully-contributing live book: one holding per key, so the derived
   *  live-holdings sum is exactly `sum(values)`. */
  function aumBook(values: number[]) {
    const keyIds = values.map((_, i) => `aum1-key-${i}`);
    const holdings = values.map((v, i) => ({
      ...HOLDING_BTC,
      symbol: A1_SYMS[i % A1_SYMS.length],
      venue: A1_VENUES[i % A1_VENUES.length],
      value_usd: v,
      api_key_id: keyIds[i],
    }));
    const payload = makePayload({
      apiKeys: keyIds.map((id, i) => a1Key(id, i)),
      holdingsSummary: holdings,
      perKeyReturnsByApiKeyId: Object.fromEntries(
        keyIds.map((id, i) => [id, i % 2 === 0 ? A1_SERIES_A : A1_SERIES_B]),
      ),
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: keyIds,
      allocatorEligibleApiKeyIds: keyIds,
      contributingApiKeyIds: keyIds,
      bookEntryGateSatisfied: true,
    });
    return { payload, holdings, keyIds };
  }

  /** A no-book allocator — blank mode by construction (hasLiveBook false), so
   *  the live-holdings sum is 0 and manual AUM is the ONLY possible source. */
  function blankSlate(
    overrides: Partial<MyAllocationDashboardPayload> = {},
  ): MyAllocationDashboardPayload {
    return makePayload({
      holdingsSummary: [],
      apiKeys: [],
      perKeyReturnsByApiKeyId: {},
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: [],
      allocatorEligibleApiKeyIds: [],
      contributingApiKeyIds: [],
      bookEntryGateSatisfied: false,
      ...overrides,
    });
  }

  function renderAum1(payload: MyAllocationDashboardPayload) {
    return render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function aumInput(): HTMLInputElement {
    return screen.getByTestId("scenario-aum-input") as HTMLInputElement;
  }
  /** Type + blur — the composer commits the value on blur/Enter, never per key. */
  function setAum(raw: string) {
    const el = aumInput();
    fireEvent.change(el, { target: { value: raw } });
    fireEvent.blur(el);
  }
  /** The scenarioAum every downstream consumer reads, observed at its
   *  commit-boundary consumer (the established oracle in this file). */
  function drawerAum(): number | undefined {
    return vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.scenarioAum;
  }
  function alertText(): string {
    return screen
      .queryAllByRole("alert")
      .map((a) => a.textContent ?? "")
      .join(" ");
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("AUM-01 Test 5 (blank-mode sizing): typing an AUM sizes the scenario — the commit AUM gate clears and the illustrative note goes away", () => {
    renderAum1(blankSlate());
    addStrategy({
      id: "aum1-strat-5",
      name: "Blank Slate Strategy",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    // The defect's shape: no live book → derived AUM is 0 → the chart discloses
    // it is illustrative and the commit gate refuses. Non-vacuity for below.
    expect(drawerAum()).toBe(0);
    expect(screen.getByText(/Illustrative shape only/i)).toBeInTheDocument();

    setAum("1000000");

    // The manual value is now THE scenario AUM for every scenarioAum consumer.
    expect(drawerAum()).toBe(1_000_000);
    // Recorded UI-SPEC decision: the illustrative note keys off scenarioAum <= 0
    // and clears itself once AUM is set (the persistent PROJECTED pill still
    // carries the hypothetical disclosure).
    expect(screen.queryByText(/Illustrative shape only/i)).toBeNull();

    // And the commit no longer trips the AUM gate.
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    expect(alertText()).not.toMatch(/scenario AUM is not set/);
  });

  it("AUM-01 Test 6 (a zero is a claim): blank mode starts EMPTY, never pre-filled 0, and says what the field is for", () => {
    renderAum1(blankSlate());
    addStrategy({
      id: "aum1-strat-6",
      name: "Blank Slate Strategy",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    expect(aumInput().value).toBe("");
    expect(screen.getByText("Required to size and commit.")).toBeInTheDocument();
  });

  it("AUM-01 Test 7 (book seed + override note + no re-snap): pre-fills from the live sum, an edit overrides it, and a holdings refresh does not clobber the edit", () => {
    const { payload, holdings } = aumBook([300_000, 160_000]);
    const { rerender } = renderAum1(payload);

    // Book mode pre-fills from the live-holdings total.
    expect(aumInput().value).toBe("460000");
    expect(drawerAum()).toBe(460_000);
    // No divergence yet → no override note.
    expect(screen.queryByText(/Overrides modelled equity/i)).toBeNull();

    setAum("500000");
    expect(drawerAum()).toBe(500_000);
    expect(
      screen.getByText("Overrides modelled equity $460,000."),
    ).toBeInTheDocument();

    // A holdings VALUE refresh (same symbol/venue/type set → SAME fingerprint,
    // so no drift and no draft rebase) must NOT re-snap the input back to the
    // live sum — that is the windowTouchedRef seed idiom, not a controlled value.
    rerender(
      <ScenarioComposer
        payload={{
          ...payload,
          holdingsSummary: holdings.map((h) => ({
            ...h,
            value_usd: h.value_usd * 2,
          })),
        }}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(aumInput().value).toBe("500000");
    expect(drawerAum()).toBe(500_000);
  });

  // 151 review WR-04 — a blur that commits the value already displayed is not
  // an edit. Book mode SEEDS the field with the derived live-holdings sum, so
  // without this guard a bare focus→blur (a keyboard user tabbing through the
  // form) silently converted the DERIVED size into a persisted manual OVERRIDE.
  it("AUM-01 / WR-04: a bare focus→blur does NOT turn the derived live sum into a manual override", () => {
    const { payload, holdings } = aumBook([300_000, 160_000]);
    const { rerender } = renderAum1(payload);
    expect(aumInput().value).toBe("460000");

    // The gesture: focus and blur, no keystroke.
    const el = aumInput();
    fireEvent.focus(el);
    fireEvent.blur(el);

    // (a) No override note — the composer still considers the AUM derived.
    expect(screen.queryByText(/Overrides modelled equity/i)).toBeNull();
    // (b) No manual value reaches the commit drawer, so the commit body (and
    // with it the idempotency request_hash) is unchanged for this caller.
    expect(
      vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.manualAumUsd,
    ).toBeUndefined();
    // (c) THE BEHAVIOURAL PROOF: the AUM still TRACKS custody. A holdings
    // refresh that doubles the book moves the scenario AUM; a frozen manual
    // override would pin it at 460,000.
    rerender(
      <ScenarioComposer
        payload={{
          ...payload,
          holdingsSummary: holdings.map((h) => ({
            ...h,
            value_usd: h.value_usd * 2,
          })),
        }}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(drawerAum()).toBe(920_000);
  });

  it("AUM-01 / WR-04 (control): a REAL edit still commits, and re-blurring the same number is idempotent", () => {
    const { payload } = aumBook([300_000, 160_000]);
    renderAum1(payload);

    setAum("500000");
    expect(drawerAum()).toBe(500_000);
    expect(
      screen.getByText("Overrides modelled equity $460,000."),
    ).toBeInTheDocument();

    // Blurring the SAME committed value again changes nothing (and must not
    // clear the override the user really made).
    const el = aumInput();
    fireEvent.focus(el);
    fireEvent.blur(el);
    expect(drawerAum()).toBe(500_000);
    expect(
      screen.getByText("Overrides modelled equity $460,000."),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // 151 UAT (founder, 2026-08-07) — WHOLE DOLLARS in the Scenario AUM field.
  //
  // The founder's book summed to a float, so the seeded field read
  // `39963.1076231`: eleven digits of false precision on a money input, and a
  // number nobody would type. The per-strategy USD input already rounds for
  // display; this mirrors it.
  //
  // The load-bearing half is the INTERACTION with WR-04. Rounding the display
  // while comparing the blur against the raw float would make a bare focus→blur
  // weigh "39963" against 39963.1076231, call it an edit, and persist the
  // rounded number as a manual OVERRIDE — re-opening exactly the hole WR-04
  // closed, through the same no-keystroke gesture.
  // -------------------------------------------------------------------------
  it("151 UAT: the seeded Scenario AUM displays WHOLE dollars while state keeps the precise value", () => {
    // A float book — the founder's shape (sums to 39963.1076231).
    const { payload } = aumBook([21_000.5076231, 18_962.6]);
    renderAum1(payload);

    // What the founder saw: 39963.1076231. What they must see now:
    expect(aumInput().value).toBe("39963");
    // …while every consumer still reads the PRECISE sum — the rounding is
    // display-only and is never written back into the draft.
    expect(drawerAum()).toBeCloseTo(39_963.1076231, 6);
    expect(drawerAum()).not.toBe(39_963);
  });

  /** The manual override as the commit boundary sees it — `undefined` means the
   *  size is still DERIVED and no `manual_aum_usd` reaches the request body. */
  function manualAumOnWire(): number | undefined {
    return vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.manualAumUsd;
  }

  it("151 UAT: a bare focus→blur on the ROUNDED seed is still not an edit (WR-04 holds under rounding)", () => {
    // WR-04's invariant, stated once so the arms below are readable: A BARE
    // BLUR IS NEVER AN EDIT. No keystroke behind a blur ⇒ the DERIVED size is
    // never converted into a persisted manual OVERRIDE. The harm it prevents is
    // not cosmetic: an override freezes the scenario against later custody
    // syncs, raises the "Overrides modelled equity" note for an override
    // nobody made, and puts `manual_aum_usd` on the commit body — changing the
    // request bytes and therefore the idempotency `request_hash` for a caller
    // the design deliberately left unchanged (T-151-21).
    //
    // ⚠️ WHAT THIS TEST NO LONGER CLAIMS (Review [9], and why the change is a
    // narrowing rather than a weakening). It previously ALSO asserted that
    // TYPING a number equal to the live-holdings sum was a no-op, because the
    // guard was a value comparison (`Math.round(parsed)` against the displayed
    // text). That comparison cannot tell a bare blur apart from a deliberate
    // override that happens to land on the same integer, so it silently DROPPED
    // the founder's pin gesture — see the `Review [9]` test below, which pins
    // the replacement contract. The two claims are mutually exclusive: one
    // gesture (type 39963, blur) cannot be both a no-op and a persisted
    // override. The guard is now `aumTouchedRef`, which answers the actual WR-04
    // question — "was there a keystroke?" — with no value comparison to alias
    // over. Everything below is the invariant itself, tested through BOTH doors
    // a derived value can enter the field by (initial seed, and re-seed on a
    // holdings refresh); only the value-equality corollary is gone.
    const { payload, holdings } = aumBook([21_000.5076231, 18_962.6]);
    const { rerender } = renderAum1(payload);
    expect(aumInput().value).toBe("39963");

    // (a) The WR-04 gesture against the rounded text, on the INITIAL seed.
    const el = aumInput();
    fireEvent.focus(el);
    fireEvent.blur(el);

    // Still derived — no override note, no manual value on the wire.
    expect(screen.queryByText(/Overrides modelled equity/i)).toBeNull();
    expect(manualAumOnWire()).toBeUndefined();

    // (b) BEHAVIOURAL PROOF: the AUM still TRACKS custody. A frozen override
    // would pin it — and it would pin it at the ROUNDED 39963, which is also
    // how a naive float comparison would have failed (it would have written
    // 39963 and lost the cents).
    rerender(
      <ScenarioComposer
        payload={{
          ...payload,
          holdingsSummary: holdings.map((h) => ({
            ...h,
            value_usd: h.value_usd * 2,
          })),
        }}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(drawerAum()).toBeCloseTo(79_926.2152462, 6);

    // (c) THE SECOND DOOR, and the arm that replaces the retired value-equality
    // corollary. The refresh above did not merely move the number — it RE-SEEDED
    // the input's text through the mirror effect, which writes the field without
    // any keystroke. A bare blur on THAT text is the same WR-04 harm arriving by
    // the other route, and it is the one the `aumTouchedRef` mechanism is
    // uniquely responsible for: the ref is armed by `onChange` only, so a
    // programmatic re-seed must leave it false. Arm it anywhere in the seed path
    // (or drop the guard) and a routine holdings sync followed by a tab-through
    // silently freezes the allocator's scenario at whatever custody happened to
    // read that minute.
    expect(aumInput().value).toBe("79926");
    const reseeded = aumInput();
    fireEvent.focus(reseeded);
    fireEvent.blur(reseeded);
    expect(manualAumOnWire()).toBeUndefined();
    expect(screen.queryByText(/Overrides modelled equity/i)).toBeNull();
    // …and the size is still the PRECISE derived sum, not the 79926 on screen.
    expect(drawerAum()).toBeCloseTo(79_926.2152462, 6);
    expect(drawerAum()).not.toBe(79_926);
  });

  it("151 UAT / Review [9]: typing the ROUNDED seed IS a deliberate override — the pin gesture is no longer dropped", () => {
    // The contract that REPLACED the retired value-equality corollary above, and
    // the reason WR-04's guard had to stop being a value comparison.
    //
    // The founder's gesture: the field shows "39963" (a display rounding of
    // 39963.1076231) and the allocator types that same integer BECAUSE they want
    // the scenario pinned to a round number — so it stops drifting every time
    // custody syncs. Under the old `Math.round(parsed) === displayed` guard the
    // write was dropped on the floor: no `manualAumUsd`, no override note, no
    // `manual_aum_usd` on the commit body, and the field snapped back to the
    // exact text they had just typed — so it LOOKED like it had worked. A money
    // input that silently discards the number the user typed is the failure this
    // pins against.
    const { payload, holdings } = aumBook([21_000.5076231, 18_962.6]);
    const { rerender } = renderAum1(payload);
    expect(aumInput().value).toBe("39963");

    // ⚠️ NOT `setAum("39963")`. React's controlled-input value tracker swallows
    // a `change` event whose target value equals the value already in the DOM,
    // so the shared helper would fire NO `onChange` here and the assertions
    // below would be measuring a bare blur — the previous test — rather than a
    // typed override. The real gesture is select-all → delete → retype, which
    // does move the DOM value; this reproduces it. (The blank intermediate is
    // itself a no-op commit only if blurred, and it is not blurred.)
    const el = aumInput();
    fireEvent.change(el, { target: { value: "" } });
    fireEvent.change(el, { target: { value: "39963" } });
    fireEvent.blur(el);

    // The write landed, as the exact integer typed — not the float behind it.
    expect(manualAumOnWire()).toBe(39_963);
    expect(drawerAum()).toBe(39_963);
    // It is a real override of a numerically-near-identical custody figure, and
    // says so on screen (39963 ≠ 39963.1076231).
    expect(
      screen.getByTestId("scenario-aum-override-note"),
    ).toBeInTheDocument();

    // And it does what pinning MEANS: a later custody sync no longer moves it.
    // This is the half a "did the number change?" guard can never deliver — it
    // would have left the scenario tracking the doubled sum.
    rerender(
      <ScenarioComposer
        payload={{
          ...payload,
          holdingsSummary: holdings.map((h) => ({
            ...h,
            value_usd: h.value_usd * 2,
          })),
        }}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(drawerAum()).toBe(39_963);
    expect(manualAumOnWire()).toBe(39_963);
  });

  it("151 UAT (control): a REAL edit on a float book still commits — rounding did not disable the field", () => {
    const { payload } = aumBook([21_000.5076231, 18_962.6]);
    renderAum1(payload);
    expect(aumInput().value).toBe("39963");

    setAum("50000");
    expect(drawerAum()).toBe(50_000);
    expect(
      screen.getByText(/Overrides modelled equity/i),
    ).toBeInTheDocument();
    // A manual value also displays whole.
    expect(aumInput().value).toBe("50000");
  });

  // ─────────────────────────────────────────────────────────────────────────
  // 151 red-team G1 — A REFUSAL IS NOT AN EDIT IN PROGRESS.
  //
  // WR-04's guard is `aumTouchedRef` ("was there a keystroke behind this
  // blur?"). Every arm that REFUSES a keystroke snaps the text back to the
  // committed value, so it must also DISARM the ref — otherwise the refusal
  // leaves the composer believing an uncommitted edit is still pending, and the
  // very next bare blur commits the SNAPPED-BACK derived figure. That is the
  // full WR-04 harm reached by a second door:
  //   • the derived size freezes (a later custody sync no longer moves it),
  //   • it freezes QUANTIZED — 39963.1076231 becomes the displayed 39963,
  //   • "Overrides modelled equity" appears for an override nobody made,
  //   • `manual_aum_usd` joins the commit body, moving the idempotency
  //     `request_hash` for a caller T-151-21 deliberately left unchanged.
  //
  // Both refusing arms are exercised, because they are separate `return`s:
  // the ZERO/invalid arm and the BLANK arm.
  // ─────────────────────────────────────────────────────────────────────────
  it("151 red-team G1: a REFUSED AUM (zero) does not leave an edit pending — the next bare blur must not commit the snapped-back derived figure", () => {
    const { payload, holdings } = aumBook([21_000.5076231, 18_962.6]);
    const { rerender } = renderAum1(payload);
    expect(aumInput().value).toBe("39963");

    // (1) The refused gesture: type 0, commit with Enter. A zero is a claim,
    // not an absence, so it is refused and the text snaps back.
    const el = aumInput();
    fireEvent.change(el, { target: { value: "0" } });
    fireEvent.keyDown(el, { key: "Enter" });
    expect(screen.getByTestId("scenario-commit-error").textContent).toContain(
      "Scenario AUM must be greater than $0",
    );
    expect(aumInput().value).toBe("39963");
    // Non-vacuity: the refusal really refused — nothing was written.
    expect(manualAumOnWire()).toBeUndefined();

    // (2) THE REGRESSION. Refocus and blur with NO keystroke. Pre-fix the ref
    // was still armed from step (1), so this committed `setManualAum(39963)`.
    const after = aumInput();
    fireEvent.focus(after);
    fireEvent.blur(after);

    expect(manualAumOnWire()).toBeUndefined();
    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
    // The precise derived sum survived — pre-fix it was quantized to 39963.
    expect(drawerAum()).toBeCloseTo(39_963.1076231, 6);
    expect(drawerAum()).not.toBe(39_963);

    // (3) BEHAVIOURAL PROOF: the size still TRACKS custody. A frozen override
    // would pin it at 39963 through this refresh.
    rerender(
      <ScenarioComposer
        payload={{
          ...payload,
          holdingsSummary: holdings.map((h) => ({
            ...h,
            value_usd: h.value_usd * 2,
          })),
        }}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(drawerAum()).toBeCloseTo(79_926.2152462, 6);
  });

  it("151 red-team G1: the BLANK arm disarms too — clearing the field then bare-blurring never converts the derived size into an override", () => {
    // The same hole through the OTHER refusing `return`. Emptying the field is
    // "no value entered" (never a 0), so it commits nothing and snaps back —
    // but the keystroke that emptied it armed the ref just the same.
    const { payload } = aumBook([21_000.5076231, 18_962.6]);
    renderAum1(payload);
    expect(aumInput().value).toBe("39963");

    const el = aumInput();
    fireEvent.change(el, { target: { value: "" } });
    fireEvent.blur(el);
    expect(aumInput().value).toBe("39963");
    expect(manualAumOnWire()).toBeUndefined();

    const after = aumInput();
    fireEvent.focus(after);
    fireEvent.blur(after);

    expect(manualAumOnWire()).toBeUndefined();
    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
    expect(drawerAum()).toBeCloseTo(39_963.1076231, 6);
  });

  it("151 red-team G1 (control): a refusal does not disable the field — a REAL edit right after one still commits", () => {
    // Non-vacuity for the pair above: disarming on refusal must not swallow the
    // NEXT genuine keystroke. If it did, the "fix" would be a money input that
    // silently discards what the allocator typed.
    const { payload } = aumBook([21_000.5076231, 18_962.6]);
    renderAum1(payload);

    const el = aumInput();
    fireEvent.change(el, { target: { value: "0" } });
    fireEvent.blur(el);
    expect(manualAumOnWire()).toBeUndefined();

    setAum("50000");
    expect(manualAumOnWire()).toBe(50_000);
    expect(drawerAum()).toBe(50_000);
    expect(
      screen.getByTestId("scenario-aum-override-note"),
    ).toBeInTheDocument();
  });

  it("AUM-01 Test 8 (metrics invariance — AUM-01 is NOT the SCEN-01 fix): editing AUM leaves scenarioMetrics identical", () => {
    openFigureGate();
    const { payload } = aumBook([300_000, 160_000]);
    renderAum1(payload);

    const before = lastKpiScenarioMetrics();
    // Non-vacuity: the engine actually produced a blend, so "identical" is a
    // claim about real numbers, not about two empty metric objects.
    expect(before?.n ?? 0).toBeGreaterThan(0);
    expect(before?.sharpe).not.toBeNull();
    const engineCallsBefore = computeScenarioStateArgs.length;

    setAum("5000000");
    // The edit really landed (otherwise the invariance below is vacuous).
    expect(drawerAum()).toBe(5_000_000);

    const after = lastKpiScenarioMetrics();
    expect(after?.sharpe).toBe(before?.sharpe);
    expect(after?.cagr).toBe(before?.cagr);
    expect(after?.max_drawdown).toBe(before?.max_drawdown);
    expect(after?.n).toBe(before?.n);
    // The sharp falsifier: adding scenarioAum to the scenarioMetrics dep array
    // would re-invoke the engine on every AUM edit. Weights are the single
    // source of truth; AUM rescales DOLLARS, never returns.
    expect(computeScenarioStateArgs.length).toBe(engineCallsBefore);
  });

  it("AUM-01 Test 9 (sanitize on read): a corrupt persisted manualAumUsd reads as UNSET — never a negative, over-cap or null AUM", () => {
    const { payload, holdings } = aumBook([300_000, 160_000]);
    const storageKey = `allocations.scenario_v0_15.${ALLOCATOR_A}`;
    const seed = (manualAumUsd: number | null) => {
      cleanup();
      lsStore.clear();
      vi.mocked(ScenarioCommitDrawer).mockClear();
      lsStore.set(
        storageKey,
        JSON.stringify({
          ...defaultDraftFromHoldings(
            holdings as Parameters<typeof defaultDraftFromHoldings>[0],
          ),
          manualAumUsd,
        }),
      );
      renderAum1(payload);
    };

    // POSITIVE CONTROL — the seeding mechanism genuinely reaches the composer
    // (same fingerprint → adopted, not reset), so the refusals below are real.
    seed(750_000);
    expect(aumInput().value).toBe("750000");
    expect(drawerAum()).toBe(750_000);

    // -5 (a client typo), 2e12 (above the isValidDollar 1e12 ceiling) and null
    // (what JSON.stringify writes for a NaN) all sanitize to UNSET on read, so
    // the composer falls back to the live-holdings sum.
    for (const corrupt of [-5, 2e12, null]) {
      seed(corrupt);
      expect(aumInput().value).toBe("460000");
      expect(drawerAum()).toBe(460_000);
      expect(screen.queryByText(/Overrides modelled equity/i)).toBeNull();
    }
  });

  // AUM-03 Test 11 — the SECOND refusal variant. The "From my allocation" clause is
  // named ONLY when that segment genuinely renders; offering a control the user
  // cannot see is the same class of lie as the old "toggle on a live holding".
  it("AUM-03 Test 11 (book reachable): the refusal offers 'From my allocation' — but only because the segment actually renders", () => {
    const { payload } = aumBook([300_000, 160_000]);
    const onCommitRequested = vi.fn();
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onCommitRequested={onCommitRequested}
        useInternalCommitDrawer={false}
      />,
    );

    // Non-vacuity: the segment IS on screen, so the clause below is honest.
    expect(
      screen.getByRole("radio", { name: /From my allocation/i }),
    ).toBeInTheDocument();

    // Switch to blank slate (a clean draft switches immediately), which drops
    // the live holdings — and with them the derived AUM — to nothing. This is
    // the only way to reach an unset AUM while the book is still reachable.
    fireEvent.click(screen.getByTestId("scenario-entry-mode-blank"));
    addStrategy({
      id: "aum3-strat-11",
      name: "Blank Slate Strategy",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(aumInput().value).toBe("");
    expect(drawerAum()).toBe(0);

    fireEvent.click(screen.getByTestId("scenario-footer-commit"));

    const banner = screen.getByTestId("scenario-commit-error");
    expect(banner.textContent).toBe(
      'Can\'t record a scenario commit: scenario AUM is not set. Set scenario AUM, or switch to "From my allocation", before submitting.',
    );
    expect(banner.textContent).not.toContain("toggle on a live holding");
    expect(banner.textContent).not.toContain("Connect an exchange API key");
    expect(onCommitRequested).not.toHaveBeenCalled();
    expect(screen.queryByTestId("commit-drawer-mock")).toBeNull();
  });

  // 151 review CR-01 — the headline flow's dead end. In blank mode the draft is
  // seeded from `[]`, so its `init_holdings_fingerprint` is the EMPTY STRING.
  // The drawer forwards the prop whenever it is `!== null`, and the RPC's
  // optimistic-concurrency precondition reads an empty fingerprint as the empty
  // token SET — so for an allocator who HAS holdings every blank-mode commit
  // came back 409 with remedy copy ("Refresh to load the latest holdings") that
  // no refresh could satisfy. Freezing `null` instead is the explicit "this
  // draft has no holdings basis to be stale against".
  it("AUM-01 / CR-01: a BLANK-mode commit by an allocator WITH a live book freezes a NULL fingerprint — never the empty string that 409s", () => {
    // The FORCE-blanked shape the review pins as reachable: live holdings, but
    // ZERO contributing keys, so `canEnterBook` is false and the composer
    // initializes BLANK — the draft is seeded from `[]` and its fingerprint is
    // the empty string, while the SERVER still has this allocator's holdings.
    const { payload: book } = aumBook([300_000, 160_000]);
    const payload = {
      ...book,
      perKeyDailiesGateSatisfied: false,
      contributingApiKeyIds: [],
      bookEntryGateSatisfied: false,
    };
    renderAum1(payload);

    // Non-vacuity part 1: the allocator genuinely HAS a live book (so a
    // forwarded "" would diverge from the server's token set), and the composer
    // really is in forced-blank mode (the derived sum is gated away to 0).
    expect(payload.holdingsSummary.length).toBeGreaterThan(0);
    expect(drawerAum()).toBe(0);

    addStrategy({
      id: "aum1-strat-cr01",
      name: "Blank Slate Strategy",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    setAum("1000000");
    expect(drawerAum()).toBe(1_000_000);

    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    const props = vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0];
    // Non-vacuity part 2: the commit really opened (diffs were built), so the
    // fingerprint assertion below is about a REAL commit, not a refused one.
    expect(props?.diffs?.length).toBeGreaterThan(0);
    expect(props?.initHoldingsFingerprint).toBeNull();
  });

  // The other half: a BOOK-mode commit still freezes the real fingerprint, so
  // the anti-stale precondition keeps protecting the case it was written for.
  it("AUM-01 / CR-01 (guarantee preserved): a BOOK-mode commit still freezes the live-book fingerprint", () => {
    const { payload } = aumBook([300_000, 160_000]);
    renderAum1(payload);
    addStrategy({
      id: "aum1-strat-cr01b",
      name: "Book Mode Strategy",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });

    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    const props = vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0];
    expect(props?.diffs?.length).toBeGreaterThan(0);
    expect(props?.initHoldingsFingerprint).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Phase 151 / AUM-01 — the per-strategy DOLLAR input ("allocate $500k to this
// strategy" — the founder's literal sentence, made expressible).
//
// Dollars are a second VIEW of the weight, never a second weight-WRITE path.
// Every commit routes through the composer's ONE `handleWeightChange`, so the
// >1 clamp + its banner, the mixed-book engine-unit basis choice and the
// sole-unit refusal are INHERITED rather than re-implemented (the v1.11
// weight-basis landmines).
//
// Oracles are ECONOMIC and HAND-COMPUTED (151-VALIDATION "Binding Oracle
// Rules"): `dollar = weight × AUM` and `weight = dollar / AUM` must round-trip
// on the COMPOSED state. No assertion below recomputes `weight × AUM` from the
// implementation's own formula — every expected figure is a literal typed here.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — AUM-01 per-strategy dollar input", () => {
  const D_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-05-${String(i + 1).padStart(2, "0")}`,
  );
  const D_KEY_SERIES = D_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const D_STRAT_SERIES = D_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.008, 0.012][i % 3],
  }));

  const D_A = "usd1-strat-a";
  const D_B = "usd1-strat-b";
  const D_K1 = "usd1-key-1";

  /** A no-book allocator — blank mode by construction, so the live-holdings sum
   *  is 0 and the manual AUM input is the ONLY possible source of size. */
  function blankSlatePayload(): MyAllocationDashboardPayload {
    return makePayload({
      holdingsSummary: [],
      apiKeys: [],
      perKeyReturnsByApiKeyId: {},
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: [],
      allocatorEligibleApiKeyIds: [],
      contributingApiKeyIds: [],
      bookEntryGateSatisfied: false,
    });
  }

  /** A MIXED book: one per-key engine unit (K1) plus a catalogued added
   *  strategy, so `isMixedPerKeyBook` is true and a weight edit takes the
   *  engine-unit-basis branch of handleWeightChange. */
  function mixedBookPayload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([{ id: D_K1, returns: D_KEY_SERIES, valueUsd: 60_000 }]),
      apiKeys: [winApiKey(D_K1)],
      strategies: [catalogStrategy(D_A, "Dollar Strat A", D_STRAT_SERIES)],
    });
  }

  function renderUsd(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function add(id: string, name: string) {
    addStrategy({
      id,
      name,
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
  }

  /** Set the scenario AUM through the AUM-01 input (commits on blur). */
  function setAum(raw: string) {
    const el = screen.getByTestId("scenario-aum-input") as HTMLInputElement;
    act(() => {
      fireEvent.change(el, { target: { value: raw } });
      fireEvent.blur(el);
    });
  }

  /** The scenarioAum every downstream consumer reads, observed at its
   *  commit-boundary consumer (the established oracle in this file). */
  function usdDrawerAum(): number | undefined {
    return vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.scenarioAum;
  }
  /** The Scenario AUM field's displayed (whole-dollar) text. */
  function aumInputValue(): string {
    return (screen.getByTestId("scenario-aum-input") as HTMLInputElement).value;
  }
  function weightInput(ref: string): HTMLInputElement {
    const el = document.getElementById(`weight-${ref}`);
    expect(el).not.toBeNull();
    return el as HTMLInputElement;
  }
  function dollarInput(ref: string): HTMLInputElement {
    const el = document.getElementById(`alloc-usd-${ref}`);
    expect(el).not.toBeNull();
    return el as HTMLInputElement;
  }
  /** Type an amount into a row's dollar field and commit it (blur). */
  function setDollar(ref: string, raw: string) {
    const el = dollarInput(ref);
    act(() => {
      fireEvent.change(el, { target: { value: raw } });
      fireEvent.blur(el);
    });
  }
  /** The per-row sizes the commit pipeline would record — read at the drawer,
   *  the established commit-boundary oracle in this file. */
  function committedSizes(): Record<string, number> {
    fireEvent.click(screen.getByTestId("scenario-footer-commit"));
    const diffs = vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.diffs;
    const out: Record<string, number> = {};
    for (const d of diffs ?? []) {
      if (d.kind === "voluntary_add") {
        out[d.strategy_id] = d.size_at_decision_usd;
      }
    }
    return out;
  }
  function alertText(): string {
    return screen
      .queryAllByRole("alert")
      .map((a) => a.textContent ?? "")
      .join(" ");
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    computeScenarioStateArgs.length = 0;
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  // Test 1 — THE FOUNDER'S SENTENCE. Invertibility (oracle 2): typing a dollar
  // amount back-computes the weight, and the weight the commit pipeline sizes
  // from reproduces exactly the dollars that were typed.
  it("AUM-01 Test 1 (invertibility): typing a $500,000 dollar allocation against a $2,000,000 AUM sets weight 0.250 and commits a $500,000 size", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    setAum("2000000");

    // Non-vacuity: a lone added strategy starts at the whole book, so the field
    // opens at the full AUM — the starting state is a real size, not a blank.
    expect(dollarInput(D_A).value).toBe("2000000");
    expect(weightInput(D_A).value).toBe("1.000");

    setDollar(D_A, "500000");

    // 151 UAT — BOTTOM-UP. In BLANK mode the dollar input is THE entry point:
    // the portfolio resizes around the typed amount instead of the amount
    // competing for a fixed pie. With one row and nothing else allocated,
    // AUM' = 0 + 500,000 and the row is the whole portfolio.
    expect(aumInputValue()).toBe("500000");
    expect(weightInput(D_A).value).toBe("1.000");
    expect(dollarInput(D_A).value).toBe("500000");
    // The founder's sentence is UNCHANGED and is the load-bearing half: the
    // number the audit trail records is the number typed.
    expect(committedSizes()[D_A]).toBe(500_000);
  });

  // A commit writes one recorded add per strategy. One that is switched off is not in the
  // scenario, so recording it would state an allocation nobody made.
  it("a strategy that is switched off is not recorded as an add, and alone it cannot be committed", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("1000000");
    const commit = screen.getByTestId("scenario-footer-commit") as HTMLButtonElement;
    const off = (name: RegExp) => fireEvent.click(screen.getByRole("switch", { name }));

    expect(Object.keys(committedSizes()).sort()).toEqual([D_A, D_B].sort());
    off(/Dollar Strat B/);
    // Strategy A is the whole scenario now, so it is recorded with the whole size.
    expect(committedSizes()).toEqual({ [D_A]: 1_000_000 });
    expect(commit.disabled).toBe(false);
    off(/Dollar Strat A/);
    expect(commit.disabled).toBe(true);
  });

  // ─────────────────────────────────────────────────────────────────────────
  // 151 red-team G4 — THE REFUSALS MUST BE VISIBLE, AND THE BOUND MUST BIND.
  //
  // Three lines in `commitDollarInput` / `bottomUpAumFor` had no test that
  // could fail: deleting `onRefuseEdit` at either call site, and downgrading
  // `isValidDollar` to `Number.isFinite`, all left the suite green. A refusal
  // the allocator cannot see is indistinguishable from a money input that
  // silently ate what they typed — that is the whole reason Review [10] added
  // the banner — and an unbounded AUM is written into the draft only to be
  // discarded by the read side one render later, while the autosave and the
  // saved-scenario PUT still carry the out-of-range number.
  //
  // The copy is typed out here rather than imported: an oracle that reads the
  // source's own string passes against any string.
  // ─────────────────────────────────────────────────────────────────────────
  it("151 red-team G4: zeroing the LAST funded row is refused ON SCREEN — the no-size refusal names the remedy, it is not a silent snap-back", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    setDollar(D_A, "500000");
    // Non-vacuity: the portfolio really is funded, and by this row alone.
    expect(aumInputValue()).toBe("500000");
    expect(alertText()).not.toContain("A scenario needs a size");

    // The ordinary gesture that reaches this arm: type 0 to drop the last
    // funded row. AUM' would be 0 — no size to divide by.
    setDollar(D_A, "0");

    expect(screen.getByTestId("scenario-commit-error").textContent).toBe(
      "A scenario needs a size — zeroing the last funded strategy would leave nothing to allocate. Set another strategy's dollars first, or exclude this row instead.",
    );
    // The refusal REFUSED: no 0/NaN AUM was written, the field snapped back.
    expect(aumInputValue()).toBe("500000");
    expect(usdDrawerAum()).toBe(500_000);
    expect(dollarInput(D_A).value).toBe("500000");
  });

  it("151 red-team G4: an INVALID dollar amount is refused ON SCREEN with its own cause-accurate copy, not the no-size one", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("1000000");
    expect(dollarInput(D_A).value).toBe("500000");

    // Negative — `isValidDollar` is [0, 1e12), so this never reaches the
    // bottom-up arm at all. A DIFFERENT cause than "no size", and the two must
    // not share one vague sentence (the sibling-arm rule the AUM field follows).
    setDollar(D_A, "-100");

    expect(screen.getByTestId("scenario-commit-error").textContent).toBe(
      "Invalid dollar allocation — enter a positive amount under $1,000,000,000,000. The previous value was kept.",
    );
    // Previous value kept — never clamped to a number nobody typed.
    expect(dollarInput(D_A).value).toBe("500000");
    expect(weightInput(D_A).value).toBe("0.500");
    expect(usdDrawerAum()).toBe(1_000_000);
  });

  it("151 red-team G4: a bottom-up resize that would breach the $1e12 ceiling is REFUSED — the write side and the read side must agree", () => {
    // `bottomUpAumFor` validates the RESULTING portfolio size against the same
    // shared [0, 1e12) bound `commitAumInput` enforces, not merely
    // finite/positive. `sanitizedManualAum` re-reads the stored value through
    // that bound on EVERY render, so a merely-finite sum gets written into the
    // draft and then discarded one render later: `scenarioAum` collapses to the
    // blank-mode 0 and the autosave still carries the out-of-range figure.
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    // $900bn, split evenly → $450bn a row. Inside the bound, so the state this
    // test starts from is legitimate.
    setAum("900000000000");
    expect(dollarInput(D_A).value).toBe("450000000000");
    expect(dollarInput(D_B).value).toBe("450000000000");

    // AUM' = 450,000,000,000 (B held) + 600,000,000,000 = 1,050,000,000,000 —
    // hand-computed, and $50bn OVER the $1,000,000,000,000 ceiling. Finite, so
    // a `Number.isFinite` guard admits it.
    setDollar(D_A, "600000000000");

    // Refused: the portfolio did not resize, and nothing out of range reached
    // the draft. Under `Number.isFinite` the AUM field goes BLANK here and
    // `scenarioAum` reads 0 — the read side discarding what the write side
    // stored.
    expect(aumInputValue()).toBe("900000000000");
    expect(usdDrawerAum()).toBe(900_000_000_000);
    expect(dollarInput(D_A).value).toBe("450000000000");
    expect(dollarInput(D_B).value).toBe("450000000000");
  });

  it("151 red-team G4 (control): a bottom-up resize JUST INSIDE the ceiling still commits — the bound binds, it does not block", () => {
    // Non-vacuity for the test above: same fixture, same arm, a resize $50bn
    // the other side of the ceiling. A guard that refused everything large
    // would pass the test above for the wrong reason.
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("900000000000");

    // AUM' = 450,000,000,000 + 500,000,000,000 = 950,000,000,000 < 1e12.
    setDollar(D_A, "500000000000");

    expect(aumInputValue()).toBe("950000000000");
    expect(usdDrawerAum()).toBe(950_000_000_000);
    expect(dollarInput(D_A).value).toBe("500000000000");
    expect(dollarInput(D_B).value).toBe("450000000000");
  });

  // Test 1b — the BOOK-mode twin, which keeps the pre-151-UAT top-down
  // semantics verbatim: the AUM is what custody says the book is worth, so a
  // dollar edit back-computes a weight WITHIN that fixed size. This is the
  // non-vacuity control for Test 1 — without it, "bottom-up" could have been
  // implemented as "everywhere" and nothing would fail.
  it("AUM-01 Test 1b (book mode stays TOP-DOWN): $500,000 against a fixed $2,000,000 AUM sets weight 0.250 and does NOT resize the portfolio", () => {
    renderUsd(mixedBookPayload());
    add(D_A, "Dollar Strat A");
    setAum("2000000");

    setDollar(D_A, "500000");

    // 500,000 / 2,000,000 = 0.25 — hand-computed, never recomputed here.
    expect(weightInput(D_A).value).toBe("0.250");
    expect(dollarInput(D_A).value).toBe("500000");
    // THE book-mode invariant: the portfolio size did not move.
    expect(aumInputValue()).toBe("2000000");
    expect(committedSizes()[D_A]).toBe(500_000);
  });

  // -----------------------------------------------------------------------
  // 151 UAT — THE ECONOMIC ORACLE for bottom-up, stated as an INVARIANT over
  // composed state rather than as a replay of the implementation's own
  // arithmetic:
  //
  //     AUM' = Σ_j d_j     and     w_i = d_i / AUM'     for every row
  //
  // plus the HOLD-OTHERS-FIXED property: editing row i must not move any other
  // row's DOLLAR figure — only its weight, and only because the denominator
  // grew.
  // -----------------------------------------------------------------------
  it("151 UAT (bottom-up oracle): editing one row to $500,000 beside a $250,000 row makes AUM $750,000 with weights 2/3 and 1/3", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    // Seed a state with literal, hand-checkable dollars: $500,000 total, split
    // evenly, so each row sits at $250,000.
    setAum("500000");
    expect(dollarInput(D_A).value).toBe("250000");
    expect(dollarInput(D_B).value).toBe("250000");

    // Raise row A to $500,000. Row B is HELD at its current $250,000.
    setDollar(D_A, "500000");

    // AUM' = 500,000 + 250,000 = 750,000 (literals, not recomputed).
    expect(aumInputValue()).toBe("750000");
    // w = d / AUM' → 2/3 and 1/3.
    expect(weightInput(D_A).value).toBe("0.667");
    expect(weightInput(D_B).value).toBe("0.333");
    // HOLD-OTHERS-FIXED: B's DOLLARS are untouched. Its weight moved only
    // because the denominator grew — which is the whole point.
    expect(dollarInput(D_B).value).toBe("250000");
    expect(dollarInput(D_A).value).toBe("500000");
    // And the conservation invariant closes: Σ dollars === AUM.
    expect(
      Number(dollarInput(D_A).value) + Number(dollarInput(D_B).value),
    ).toBe(750_000);
    // The audit trail records what was typed, for BOTH rows.
    const sizes = committedSizes();
    expect(sizes[D_A]).toBe(500_000);
    // Sub-cent tolerance on the HELD row only: its weight is the stored 1/3, so
    // 1/3 × 750,000 lands at 250000.00000000003 in binary floating point. That
    // is inherent to storing weights (not dollars) as the source of truth — the
    // rendered figure is exact (asserted above), and the residual is ~3e-11 of a
    // dollar. Pinned to the cent so a REAL drift (a wrong denominator, a lost
    // renormalization) still fails.
    expect(sizes[D_B]).toBeCloseTo(250_000, 2);
    // The conservation invariant on the COMMITTED numbers, not just the render.
    expect(sizes[D_A] + sizes[D_B]).toBeCloseTo(750_000, 2);
  });

  it("151 UAT (bottom-up, shrink direction): lowering a row shrinks the portfolio and still holds the other row's dollars", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("500000");

    // Down, not up — the invariant is direction-agnostic.
    setDollar(D_A, "50000");

    // AUM' = 50,000 + 250,000 = 300,000.
    expect(aumInputValue()).toBe("300000");
    expect(dollarInput(D_B).value).toBe("250000");
    expect(dollarInput(D_A).value).toBe("50000");
    // 50,000/300,000 = 1/6 ≈ 0.167; 250,000/300,000 = 5/6 ≈ 0.833.
    expect(weightInput(D_A).value).toBe("0.167");
    expect(weightInput(D_B).value).toBe("0.833");
  });

  // The reason `bottomUpAumFor` sums the OTHER rows explicitly instead of
  // taking the shortcut `AUM − d_i`. Those two agree only when the weights sum
  // to 1, and the added-only carve-out deliberately lets a LONE added unit keep
  // its RAW typed weight rather than be renormalized to 1.0 (the zero-size and
  // >1 clamp gates read that raw value). With a sole row at w=0.5 the shortcut
  // invents 500,000 of "other" money that no row on screen holds.
  //
  // Falsify: swap the sum for `scenarioAum - weightForRef(ref) * scenarioAum`
  // and this reads 1,100,000 / 0.545 instead of 600,000 / 1.000.
  it("151 UAT (bottom-up, no phantom money): a SOLE row whose weight is not 1 resizes to exactly the typed amount", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    setAum("1000000");
    // Drive the lone row OFF 1.0 — the added-only carve-out preserves the raw
    // typed weight here rather than renormalizing back to the whole book.
    fireEvent.change(weightInput(D_A), { target: { value: "0.5" } });
    expect(weightInput(D_A).value).toBe("0.500");
    expect(dollarInput(D_A).value).toBe("500000");

    setDollar(D_A, "600000");

    // Nothing else is allocated, so the portfolio IS this row: AUM' = 600,000.
    expect(aumInputValue()).toBe("600000");
    expect(weightInput(D_A).value).toBe("1.000");
    expect(dollarInput(D_A).value).toBe("600000");
  });

  it("151 UAT (the AUM field is the OTHER direction): editing scenario AUM holds WEIGHTS fixed and rescales dollars proportionally", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("500000");
    fireEvent.change(weightInput(D_A), { target: { value: "0.25" } });
    expect(weightInput(D_B).value).toBe("0.750");

    // Double the portfolio through the AUM field.
    setAum("1000000");

    // Weights are UNCHANGED; the dollars scaled with the pie. This is the
    // founder's stated complement to bottom-up, and it is what makes the two
    // inputs non-redundant.
    expect(weightInput(D_A).value).toBe("0.250");
    expect(weightInput(D_B).value).toBe("0.750");
    expect(dollarInput(D_A).value).toBe("250000");
    expect(dollarInput(D_B).value).toBe("750000");
  });

  // Test 2 — CONSERVATION (oracle 1): the dollar column is a partition of the
  // AUM. Two weights summing to 1 must render two dollar figures summing to the
  // AUM, to the cent.
  it("AUM-01 Test 2 (conservation): weights 0.25 / 0.75 over a $1,000,000 AUM render a dollar column of 250,000 and 750,000", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("1000000");

    // Drive the WEIGHT input (not the dollar one) so the dollar column is a
    // pure read-out here — the reverse direction of Test 1.
    fireEvent.change(weightInput(D_A), { target: { value: "0.25" } });
    expect(weightInput(D_A).value).toBe("0.250");
    expect(weightInput(D_B).value).toBe("0.750");

    const a = Number(dollarInput(D_A).value);
    const b = Number(dollarInput(D_B).value);
    expect(a).toBe(250_000);
    expect(b).toBe(750_000);
    expect(Math.abs(a + b - 1_000_000)).toBeLessThan(0.01);
  });

  // Test 3 — THE WIRING FALSIFIER (151-VALIDATION SC1 ledger row). The dollar
  // edit must write the weight through `handleWeightChange` and nothing else.
  // `userWeightOverrides` is the observable: `setWeightOverride` /
  // `applyWeightOverrides` are its ONLY writers and handleWeightChange is the
  // composer's only caller of either, so a stamped entry proves the gesture
  // travelled the one path. Neutering handleWeightChange (an early `return`)
  // turns this RED — observed once during 151-07 Task 1, then reverted.
  it("AUM-01 Test 3 (wiring falsifier): the dollar edit writes the weight through handleWeightChange — the ONE weight-write path", async () => {
    // 151 UAT — TWO rows, so the weight bottom-up produces is a non-trivial
    // fraction (2/3) rather than the 1.0 a lone row would carry anyway. The
    // stamp then genuinely proves the gesture travelled the weight path.
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("1000000");
    expect(dollarInput(D_A).value).toBe("500000");

    // AUM' = 1,000,000 + 500,000 = 1,500,000 → w_A = 2/3.
    setDollar(D_A, "1000000");

    expect(weightInput(D_A).value).toBe("0.667");
    await waitFor(() => {
      const raw = lsStore.get(`allocations.scenario_v0_15.${ALLOCATOR_A}`);
      expect(raw).toBeTruthy();
      const persisted = JSON.parse(raw as string) as ScenarioDraft;
      // The user-gesture stamp: only the weight-write path sets this.
      expect(persisted.userWeightOverrides?.[D_A]).toBeCloseTo(2 / 3, 10);
      expect(persisted.weightOverrides[D_A]).toBeCloseTo(2 / 3, 10);
      // …and the AUM half of the atomic pair really landed in the SAME draft.
      expect(persisted.manualAumUsd).toBe(1_500_000);
    });
  });

  // Test 4 — CLAMP INHERITANCE. An amount larger than the whole book is a
  // weight > 1; the dollar path must surface the EXISTING banner verbatim
  // rather than clamping silently or minting a second message.
  // 151 UAT — this now runs on the BOOK path. Under bottom-up (blank mode) a
  // weight > 1 is STRUCTURALLY unreachable from a dollar edit: the typed amount
  // is itself part of the new denominator, so `amount / AUM'` can never exceed
  // 1. That is not the clamp being lost — you simply cannot over-allocate a pie
  // you are defining by allocating. The guard is still INHERITED (the dollar
  // path calls the same `handleWeightChange`), and it stays reachable exactly
  // where a fixed pie exists: book mode, pinned here, plus the weight input in
  // either mode.
  it("AUM-01 Test 4 (clamp inheritance): a dollar amount above a FIXED book AUM fires the existing clamp banner and lands the weight at 1", () => {
    renderUsd(mixedBookPayload());
    add(D_A, "Dollar Strat A");
    setAum("2000000");
    // Non-vacuity: the row shares the book with the per-key unit, so a clamp to
    // 1 is a real move.
    expect(weightInput(D_K1).value).not.toBe("0.000");

    setDollar(D_A, "5000000");

    expect(screen.getByTestId("scenario-commit-error").textContent).toBe(
      "Weight clamped to 1 — the most one strategy can take is 100% of scenario AUM.",
    );
    expect(weightInput(D_A).value).toBe("1.000");
    expect(weightInput(D_K1).value).toBe("0.000");
  });

  it("151 UAT (bottom-up makes over-allocation meaningless): a huge blank-mode amount grows the portfolio instead of clamping", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("1000000");
    expect(weightInput(D_A).value).toBe("0.500");

    setDollar(D_A, "5000000");

    // AUM' = 5,000,000 + 500,000 = 5,500,000. No clamp, no banner — the
    // portfolio grew to hold the allocation.
    expect(aumInputValue()).toBe("5500000");
    expect(screen.queryByTestId("scenario-commit-error")).toBeNull();
    expect(dollarInput(D_A).value).toBe("5000000");
    // B is held at its dollars, exactly as the hold-others-fixed rule says.
    expect(dollarInput(D_B).value).toBe("500000");
  });

  // Test 5 — GUARD INHERITANCE in a MIXED book (a selected per-key engine unit
  // alongside the added strategy).
  //
  // 5a: the dollar edit takes handleWeightChange's ENGINE-UNIT-BASIS branch, so
  //     the typed fraction REPRODUCES. This is exactly the v1.11 CR-01 failure
  //     the basis choice exists to prevent — under `enabledIdsOf` the typed 0.25
  //     renders as ~0% because it competes with raw per-key equity dollars.
  // 5b: the sole-unit REFUSAL ("A single constituent is always 100%.") is live
  //     on that same shared path and writes NOTHING (refuse, never renormalize).
  //     Note the refusal is structurally UNREACHABLE from a dollar edit: the
  //     dollar input lives only on added rows (UI-SPEC §2), and the refusal only
  //     fires when the SOLE selected engine unit is the edited ref while the
  //     book is mixed — a state that requires a selected per-key unit, which
  //     would itself make `otherIds` non-empty. It is therefore pinned where it
  //     IS reachable, on the shared function the dollar path calls.
  it("AUM-01 Test 5 (mixed-book basis + sole-unit refusal): the dollar edit renormalizes over the engine basis, and the shared path still refuses a sole constituent", () => {
    renderUsd(mixedBookPayload());
    add(D_A, "Dollar Strat A");
    setAum("2000000");

    // 5a — 500,000 / 2,000,000 = 0.25 typed; the remaining 0.75 goes to the
    // per-key unit. Both are hand-computed.
    setDollar(D_A, "500000");
    expect(weightInput(D_A).value).toBe("0.250");
    expect(weightInput(D_K1).value).toBe("0.750");
    expect(dollarInput(D_A).value).toBe("500000");
    // 201 U-07 / U-09: the per-strategy dollar field's help names an amount and
    // the scenario's size, never a portfolio.
    expect(dollarInput(D_A).title).toBe(
      "Amount in dollars = weight × scenario AUM. Commits on blur/Enter and back-computes the weight.",
    );

    // 5b — collapse the basis to a single constituent (no added row), then edit
    // the sole remaining unit's weight on the SAME handler.
    cleanup();
    lsStore.clear();
    renderUsd(mixedBookPayload());
    expect(weightInput(D_K1).value).toBe("1.000");
    // No added strategy ⇒ no dollar input on screen: the sole-unit state and a
    // dollar edit cannot coexist (see the note above).
    expect(screen.queryAllByTestId("scenario-constituent-dollar")).toHaveLength(
      0,
    );

    fireEvent.change(weightInput(D_K1), { target: { value: "0.5" } });
    expect(alertText()).toContain("A single constituent is always 100%.");
    expect(weightInput(D_K1).value).toBe("1.000");
  });

  // 151 review WR-05 — A BLUR IS NOT AN EDIT (the dollar twin of WR-04).
  //
  // The field displays `round(weight × AUM)`, so committing the DISPLAYED
  // figure writes `round(w·A)/A` back — a lossy round-trip that moves the
  // weight by up to `0.5 / AUM` and, through `handleWeightChange`, rescales
  // every other constituent. And because an added row in a mixed book renders
  // its DERIVED blend share, that write also STAMPS `userWeightOverrides`,
  // pinning a row that was riding the blend. Both by a keyboard tab.
  it("AUM-01 / WR-05: a bare focus→blur on a dollar field never stamps a user weight override", async () => {
    renderUsd(mixedBookPayload());
    add(D_A, "Dollar Strat A");
    // Non-vacuity: the row renders a real dollar figure (AUM = the live book),
    // so the blur below genuinely reaches commitDollarInput.
    expect(Number(dollarInput(D_A).value)).toBeGreaterThan(0);

    const el = dollarInput(D_A);
    act(() => {
      fireEvent.focus(el);
      fireEvent.blur(el);
    });

    await waitFor(() => {
      expect(
        lsStore.get(`allocations.scenario_v0_15.${ALLOCATOR_A}`),
      ).toBeTruthy();
    });
    const persisted = JSON.parse(
      lsStore.get(`allocations.scenario_v0_15.${ALLOCATOR_A}`) as string,
    ) as ScenarioDraft;
    // `userWeightOverrides` is the user-gesture stamp — the thing that pins a
    // derived-blend row to an explicit weight forever.
    expect(persisted.userWeightOverrides?.[D_A]).toBeUndefined();
  });

  it("AUM-01 / WR-05: a bare focus→blur on a dollar field never moves the weight vector (the lossy round-trip)", () => {
    const D_C = "usd1-strat-c";
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    add(D_C, "Dollar Strat C");
    // A modelling AUM small enough that whole-dollar rounding is LOSSY: three
    // equal legs of $1,000 are $333.33 each, and the field shows 333.
    setAum("1000");
    const before = [D_A, D_B, D_C].map((r) => weightInput(r).value);
    expect(dollarInput(D_A).value).toBe("333");

    const el = dollarInput(D_A);
    act(() => {
      fireEvent.focus(el);
      fireEvent.blur(el);
    });

    // Pre-fix: 333/1000 = 0.333 was written back and the other two legs were
    // rescaled to absorb the lost third of a cent.
    expect([D_A, D_B, D_C].map((r) => weightInput(r).value)).toEqual(before);
  });

  it("AUM-01 / WR-05 (control): a REAL dollar edit still writes through the one weight path", async () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");
    add(D_B, "Dollar Strat B");
    setAum("1000000");

    // 151 UAT — bottom-up: AUM' = 250,000 + 500,000 (B held) = 750,000, so
    // w_A = 1/3. The point of the control is unchanged — a REAL edit stamps a
    // user weight override, unlike the bare blur above.
    setDollar(D_A, "250000");

    expect(weightInput(D_A).value).toBe("0.333");
    await waitFor(() => {
      const persisted = JSON.parse(
        lsStore.get(`allocations.scenario_v0_15.${ALLOCATOR_A}`) as string,
      ) as ScenarioDraft;
      expect(persisted.userWeightOverrides?.[D_A]).toBeCloseTo(1 / 3, 10);
    });
  });

  // Test 6 — AUM UNSET. A non-derivable dollar figure is the em-dash, never a
  // silently disabled input and never $0 (DESIGN.md Numbers Contract). The
  // `title` is duplicated into an sr-only span because a title alone is
  // unreachable by keyboard/touch (UI-SPEC §2). No division executes.
  //
  // ⚠️ THE EM-DASH IS MODE-SCOPED (Review [8]) — this is one contract with two
  // arms, and reading it as one rule made the founder's UAT-1 gesture
  // unperformable. The causality runs OPPOSITE ways in the two entry modes:
  //
  //   BOOK mode   — the portfolio's size is CUSTODY's answer, and a row's
  //                 dollars are `weight × AUM`. Before custody answers, the
  //                 row's dollar figure genuinely DOES NOT EXIST, so an input
  //                 would be an invitation to author a number the composer
  //                 would then have to discard. Em-dash. (Arm 1.)
  //   BLANK mode  — the row's dollars are the INPUT and the portfolio's size is
  //                 their SUM. A zero AUM is not "unset, come back later"; it is
  //                 the empty portfolio the allocator is about to fill. An
  //                 em-dash here is a dead end: `liveHoldingsSum` is 0 by
  //                 construction and nothing has been typed, so EVERY row
  //                 rendered the em-dash and the allocator had to seed a
  //                 top-down Scenario AUM first — exactly the flow UAT-1
  //                 replaced. Live input. (Arm 2.)
  //
  // Both arms are kept because collapsing them in EITHER direction is a real
  // defect: em-dash everywhere breaks bottom-up entry, input everywhere invents
  // a $0 for a book whose size custody has not reported.
  //
  /** A BOOK-mode allocator whose custody answer sums to ZERO — the arm-1 state.
   *  Reachable and not contrived: `hasLiveBook` keys on the PRESENCE of holdings
   *  rows while the AUM sums their VALUES, and a non-positive equity is exactly
   *  what the MT5 floored-$0 row reports. So the allocator is in book mode, with
   *  a real per-key engine unit, and no size. */
  function bookNoValuePayload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([{ id: D_K1, returns: D_KEY_SERIES, valueUsd: 0 }]),
      apiKeys: [winApiKey(D_K1)],
      strategies: [catalogStrategy(D_A, "Dollar Strat A", D_STRAT_SERIES)],
    });
  }

  it("AUM-01 Test 6 arm 1 (BOOK mode, AUM unset): the dollar cell is a read-only em-dash carrying the remedy in text, not a $0 and not a NaN", () => {
    renderUsd(bookNoValuePayload());
    add(D_A, "Dollar Strat A");

    // Non-vacuity part 1: this really is BOOK mode — otherwise the assertion
    // below would be re-testing arm 2's state and would pass for the wrong
    // reason (the em-dash was, at one point, what BOTH modes rendered).
    expect(
      screen.getByTestId("scenario-entry-mode-book").getAttribute("aria-checked"),
    ).toBe("true");
    // Non-vacuity part 2: and it really is the AUM-unset state (custody summed
    // to zero, nothing typed).
    expect(
      (screen.getByTestId("scenario-aum-input") as HTMLInputElement).value,
    ).toBe("");
    expect(screen.queryAllByTestId("scenario-constituent-dollar")).toHaveLength(
      0,
    );

    const cell = screen.getAllByTestId("scenario-constituent-usd-unset")[0];
    expect(cell.tagName).toBe("SPAN");
    expect(cell.getAttribute("title")).toBe(
      "Set scenario AUM to size in dollars",
    );
    expect(cell.textContent).toContain("—");
    expect(
      within(cell).getByText("Set scenario AUM to size in dollars"),
    ).toBeInTheDocument();
    // No fabricated zero, no NaN leaking out of a divide-by-zero.
    expect(
      screen.getByTestId("scenario-constituent-list").textContent,
    ).not.toMatch(/NaN/);

    // …and the state is genuinely reversible: setting an AUM turns the em-dash
    // into a real editable field.
    setAum("400000");
    expect(screen.queryByTestId("scenario-constituent-usd-unset")).toBeNull();
    expect(dollarInput(D_A).value).toBe("400000");
  });

  it("AUM-01 Test 6 arm 2 (BLANK mode, AUM unset): the dollar cell is a LIVE input, and the first amount typed seeds the portfolio (founder UAT-1)", () => {
    renderUsd(blankSlatePayload());
    add(D_A, "Dollar Strat A");

    // Non-vacuity: blank mode, and the AUM is genuinely unset — this is the
    // fresh-scenario state the founder starts from, with no top-down seed.
    expect(screen.queryByTestId("scenario-entry-mode-book")).toBeNull();
    expect(aumInputValue()).toBe("");
    expect(usdDrawerAum()).toBe(0);

    // The em-dash must NOT be here: a zero AUM in bottom-up mode is the empty
    // portfolio, not a non-derivable figure.
    expect(screen.queryByTestId("scenario-constituent-usd-unset")).toBeNull();
    expect(screen.queryAllByTestId("scenario-constituent-dollar")).toHaveLength(
      1,
    );

    // THE UAT-1 GESTURE, which had no test at all: type an amount into the
    // row's dollar field on a fresh blank scenario. HAND-COMPUTED oracle — the
    // only constituent, so AUM' = Σ_{j≠i} d_j + d_i' = 0 + 500,000.
    setDollar(D_A, "500000");

    expect(
      vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.manualAumUsd,
    ).toBe(500_000);
    expect(usdDrawerAum()).toBe(500_000);
    // The portfolio really is sized now: the AUM field reflects it, and the row
    // reads back the amount that was typed (dollar → weight → dollar
    // round-trips on the composed state).
    expect(aumInputValue()).toBe("500000");
    expect(dollarInput(D_A).value).toBe("500000");
    // No fabricated zero and no NaN reached the screen on the way through.
    expect(
      screen.getByTestId("scenario-constituent-list").textContent,
    ).not.toMatch(/NaN/);
  });

  // Test 7 — METRICS INVARIANCE re-checked on the COMPOSED state after this
  // task's wiring (oracle 3). A dollar edit changes WEIGHTS, so the engine
  // legitimately re-runs; a pure AUM change must still leave scenarioMetrics
  // byte-identical and must not re-invoke the engine at all. AUM rescales
  // DOLLARS, never returns — that is what keeps AUM-01 distinct from SCEN-01.
  it("AUM-01 Test 7 (metrics invariance after the dollar wiring): a dollar edit moves weights, a pure AUM change moves nothing", () => {
    openFigureGate();
    renderUsd(mixedBookPayload());
    add(D_A, "Dollar Strat A");
    setAum("2000000");

    const callsBeforeDollar = computeScenarioStateArgs.length;
    setDollar(D_A, "500000");
    // Non-vacuity: the weight edit really reached the engine.
    expect(computeScenarioStateArgs.length).toBeGreaterThan(callsBeforeDollar);

    const before = lastKpiScenarioMetrics();
    expect(before?.n ?? 0).toBeGreaterThan(0);
    expect(before?.sharpe).not.toBeNull();
    const callsBeforeAum = computeScenarioStateArgs.length;

    setAum("9000000");
    // The AUM edit landed (otherwise the invariance below is vacuous):
    // 0.25 × 9,000,000 = 2,250,000, hand-computed.
    expect(dollarInput(D_A).value).toBe("2250000");

    const after = lastKpiScenarioMetrics();
    expect(after?.sharpe).toBe(before?.sharpe);
    expect(after?.cagr).toBe(before?.cagr);
    expect(after?.max_drawdown).toBe(before?.max_drawdown);
    expect(after?.n).toBe(before?.n);
    expect(computeScenarioStateArgs.length).toBe(callsBeforeAum);
  });

  // Test 12 — the COMMIT-PERSISTENCE seam. The composer hands the drawer
  // `sanitizedManualAum`, NOT `scenarioAum`: only a genuinely manual value may
  // cross to the server as a client assertion. A book-mode commit that never
  // touched the AUM field must omit the field entirely so its audit row stays
  // on the SERVER-recomputed path (NEW-C18-04) rather than being re-labelled a
  // client assertion carrying the live-holdings sum.
  it("AUM-01 Test 12 (drawer threading): a manual AUM reaches the drawer; an untouched book-mode AUM does not", () => {
    function drawerManualAum(): number | undefined {
      return vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]
        ?.manualAumUsd;
    }

    // Book mode, nothing typed: the live sum sizes the scenario locally, but
    // NOTHING is asserted to the server.
    renderUsd(mixedBookPayload());
    add(D_A, "Dollar Strat A");
    expect(
      vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.scenarioAum,
    ).toBe(60_000);
    expect(drawerManualAum()).toBeUndefined();

    // …and the moment the allocator overrides it, the assertion travels.
    setAum("2000000");
    expect(drawerManualAum()).toBe(2_000_000);
  });
});

// ---------------------------------------------------------------------------
// Phase 152 / SCEN-04 — "What do the numbers actually mean?" (founder verbatim).
//
// The composer's added-strategy row is five unlabelled numeric columns. This
// block pins ONE aria-hidden mono-eyebrow header strip above the ADDED group,
// labelling those columns: WEIGHT · USD · MODE · LEV · NOTIONAL (UI-SPEC's
// correction of CONTEXT's four labels — Phase 151 shipped a per-row USD input
// BETWEEN weight and mode, so a four-label header would silently label the
// dollar column as part of WEIGHT).
//
// The strip carries no data and adds no affordance, so every assertion below is
// a RENDER RULE (renders iff ≥1 added row, exactly once, in the right sibling
// slot) or exact COPY — never a visual property, which no jsdom test can honour.
// The aria-hidden assertion is load-bearing rather than cosmetic: every control
// in the row already carries its own sr-only label / aria-label, so an
// announced eyebrow strip would double-label the whole group.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — SCEN-04 header (Phase 152)", () => {
  const S_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-05-${String(i + 1).padStart(2, "0")}`,
  );
  const S_KEY_SERIES = S_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const S_STRAT_SERIES = S_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.008, 0.012][i % 3],
  }));

  const S_A = "scen04-strat-a";
  const S_B = "scen04-strat-b";
  const S_K1 = "scen04-key-1";

  /** A LIVE per-key book (so per-key constituent rows genuinely render) plus two
   *  catalogued strategies available to add. The book matters: the zero-added
   *  case must prove the header is absent while OTHER rows are on screen — an
   *  empty list would make that assertion vacuous. */
  function bookedPayload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([{ id: S_K1, returns: S_KEY_SERIES, valueUsd: 60_000 }]),
      apiKeys: [winApiKey(S_K1)],
      strategies: [
        catalogStrategy(S_A, "Scen04 Strat A", S_STRAT_SERIES),
        catalogStrategy(S_B, "Scen04 Strat B", S_STRAT_SERIES),
      ],
    });
  }

  function renderScen(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function add(id: string, name: string) {
    addStrategy({
      id,
      name,
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
  }

  // Re-install the CAPTURING browse-drawer mock (every top-level describe owns
  // its own — the file-level `vi.clearAllMocks()` wipes the implementation, and
  // without it `addStrategy` has no captured `onAdd` to call).
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("SCEN-04 header (render rule, absent): zero added strategies renders NO header — even while per-key rows are on screen", () => {
    renderScen(bookedPayload());

    // Non-vacuity: the list really is rendering rows, just not added ones.
    expect(
      document.querySelectorAll('[data-testid="scenario-constituent-added"]'),
    ).toHaveLength(0);
    expect(
      document.querySelectorAll(`[data-scope-ref="${S_K1}"]`).length,
    ).toBeGreaterThan(0);

    expect(screen.queryByTestId("scenario-added-header")).toBeNull();
    // The separator the header shares a guard with is absent too — the two
    // render together or not at all.
    expect(screen.queryByText(/Strategies added ·/)).toBeNull();
  });

  it("SCEN-04 header (render rule, exactly once): two added strategies still render a SINGLE header, never one per row", () => {
    renderScen(bookedPayload());
    add(S_A, "Scen04 Strat A");
    add(S_B, "Scen04 Strat B");

    // Non-vacuity: two added rows are genuinely on screen.
    expect(
      screen.getAllByTestId("scenario-constituent-added"),
    ).toHaveLength(2);
    expect(screen.getAllByTestId("scenario-added-header")).toHaveLength(1);
  });

  it("SCEN-04 header (a11y): the strip is aria-hidden so it never double-labels controls that already name themselves", () => {
    renderScen(bookedPayload());
    add(S_A, "Scen04 Strat A");

    const header = screen.getByTestId("scenario-added-header");
    expect(header.getAttribute("aria-hidden")).toBe("true");
    // The labels are consequently unreachable through the accessible tree:
    // "WEIGHT" as an accessible name belongs to nothing.
    expect(screen.queryByLabelText("WEIGHT")).toBeNull();
  });

  it("SCEN-04 header (copy): exactly five labels — WEIGHT, USD, MODE, LEV, NOTIONAL — in DOM order, with no separator glyphs", () => {
    renderScen(bookedPayload());
    add(S_A, "Scen04 Strat A");

    const header = screen.getByTestId("scenario-added-header");
    const labels = within(header)
      .getAllByTestId("scenario-added-header-label")
      .map((el) => el.textContent);
    expect(labels).toEqual(["WEIGHT", "USD", "MODE", "LEV", "NOTIONAL"]);
    // Column alignment carries the separation (UI-SPEC Contract 3) — an
    // interpunct between labels would be a second, competing separator.
    expect(labels.join("")).not.toContain("·");
  });

  it("SCEN-04 header (placement): the strip sits AFTER the 'Strategies added ·' separator and BEFORE the first added row", () => {
    renderScen(bookedPayload());
    add(S_A, "Scen04 Strat A");

    const header = screen.getByTestId("scenario-added-header");
    const separator = header.previousElementSibling;
    const firstRow = header.nextElementSibling;

    expect(separator?.textContent).toContain("Strategies added ·");
    expect(firstRow?.getAttribute("data-testid")).toBe(
      "scenario-constituent-added",
    );
    // Belt-and-braces on the ordering, independent of sibling walking.
    expect(
      separator!.compareDocumentPosition(header) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      header.compareDocumentPosition(firstRow!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // 151/152 UAT (founder, 2026-08-07) — the PER-KEY column-label strip.
  //
  // This SUPERSEDES the 152 scope call that per-key rows "deliberately get
  // none". On the founder's deribit book those rows read `0.000` and `1` with
  // nothing on screen to say what either number was — the same complaint
  // SCEN-04 fixed for added rows, one row-type short.
  //
  // Phase 152 declined a SHARED header for a real reason (the two row types
  // have different column sets, so one strip would drift ~104px), and that
  // reason still stands — hence a SECOND variant sized to the per-key cluster:
  // WEIGHT · MODE · LEV · NOTIONAL, with NO USD column and NO trailing ×
  // spacer, because a per-key row has neither control.
  // -------------------------------------------------------------------------
  it("151 UAT per-key header (copy): exactly four labels — WEIGHT, MODE, LEV, NOTIONAL — in DOM order, and NO USD", () => {
    renderScen(bookedPayload());

    const header = screen.getByTestId("scenario-perkey-header");
    const labels = within(header)
      .getAllByTestId("scenario-perkey-header-label")
      .map((el) => el.textContent);
    // USD is the added-row-only column: a per-key row has no dollar input, so
    // labelling one would point at nothing.
    expect(labels).toEqual(["WEIGHT", "MODE", "LEV", "NOTIONAL"]);
    expect(labels).not.toContain("USD");
    // Column alignment carries the separation — no competing separator glyph.
    expect(labels.join("")).not.toContain("·");
  });

  it("151 UAT per-key header (render rule): renders once above the per-key group, and NOT when there are no per-key rows", () => {
    renderScen(bookedPayload());
    // Non-vacuity: per-key rows really are on screen.
    expect(
      document.querySelectorAll(`[data-scope-ref="${S_K1}"]`).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByTestId("scenario-perkey-header")).toHaveLength(1);

    // The strip sits immediately BEFORE the first per-key row.
    const header = screen.getByTestId("scenario-perkey-header");
    expect(header.nextElementSibling?.getAttribute("data-testid")).toBe(
      "scenario-constituent-perkey",
    );

    // A book-less (blank-mode) allocator has no per-key rows → no strip.
    cleanup();
    renderScen(
      makePayload({
        holdingsSummary: [],
        apiKeys: [],
        perKeyReturnsByApiKeyId: {},
        perKeyDailiesGateSatisfied: false,
        eligibleApiKeyIds: [],
        allocatorEligibleApiKeyIds: [],
        contributingApiKeyIds: [],
        bookEntryGateSatisfied: false,
      }),
    );
    expect(screen.queryByTestId("scenario-perkey-header")).toBeNull();
  });

  it("151 UAT per-key header (a11y): aria-hidden, so it never double-labels controls that already name themselves", () => {
    renderScen(bookedPayload());

    const header = screen.getByTestId("scenario-perkey-header");
    expect(header.getAttribute("aria-hidden")).toBe("true");
    // The per-key weight/leverage inputs carry their own sr-only labels, so the
    // eyebrow must not become a competing accessible name.
    expect(screen.queryByLabelText("WEIGHT")).toBeNull();
    expect(screen.queryByLabelText("LEV")).toBeNull();
  });

  it("151 UAT per-key header (independence): the added header still renders its own five labels alongside it", () => {
    renderScen(bookedPayload());
    add(S_A, "Scen04 Strat A");

    // Both strips coexist, each sized to its own cluster — the drift the 152
    // scope call was protecting against is avoided by having TWO, not by having
    // none.
    expect(
      within(screen.getByTestId("scenario-perkey-header"))
        .getAllByTestId("scenario-perkey-header-label")
        .map((el) => el.textContent),
    ).toEqual(["WEIGHT", "MODE", "LEV", "NOTIONAL"]);
    expect(
      within(screen.getByTestId("scenario-added-header"))
        .getAllByTestId("scenario-added-header-label")
        .map((el) => el.textContent),
    ).toEqual(["WEIGHT", "USD", "MODE", "LEV", "NOTIONAL"]);
  });
});

// ---------------------------------------------------------------------------
// Phase 152 / SCEN-04 — the honest non-derivable NOTIONAL on the added row.
//
// An unexplained `—` reads "broken". 151's em-dash pattern (title + a duplicated
// sr-only sentence, because a title alone is unreachable by keyboard/touch)
// makes it read "not applicable, and here is why".
//
// The sentence is CAUSE-ACCURATE by decision D-3, and that is the whole point of
// the tests below. Shipping CONTEXT's "Set scenario AUM to size in dollars"
// here would tell a book-less allocator to type a number that CANNOT make the
// cell derivable: a dishonest remedy, which is precisely the defect class this
// phase exists to remove. That sentence stays on the USD cell, where it is true.
//
// ⚠️ Review CR-01 — "cause-accurate" means ONE SENTENCE PER CAUSE, and the
// original suite could not see the difference. The em-dash has three independent
// causes (no live book equity / the ref carries no blend share / a degenerate
// product) and SCEN-04 pinned the equity sentence for all of them. The suite
// only ever exercised a BOOK-LESS payload, so the most common em-dash state — a
// row toggled OFF while the allocator HAS a live book — rendered "Notional needs
// live book equity" to someone holding $60,000 of it, and no test could fail.
// The excluded-row tests below are the ones that close that hole: they assert
// the note does NOT mention book equity, on a payload where book equity exists.
//
// The derived-branch test is the FALSIFIER for "patched the wrong branch": it
// pins the original derived title byte-for-byte, so widening any remedy title to
// cover the derived state goes RED.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — SCEN-04 honest notional (Phase 152)", () => {
  /** The pinned copy (D-3), for the `totalBookEquity == null` cause ONLY.
   *  U+2014 em-dash, matching the file's Numbers Contract. Typed here as a
   *  literal, never imported from the component — an oracle that reads the
   *  implementation's own constant asserts nothing. */
  const NOTIONAL_NOTE =
    "Notional needs live allocation equity — not derivable in this scenario";
  /** Review CR-01 — the pinned copy for the "ref absent from blendShareByRef"
   *  cause: an excluded row, or a selected weight mass of 0. A literal, byte
   *  for byte. */
  const NOT_IN_BLEND_NOTE =
    "Notional needs a blend share — this row is not in the blend";
  /** The pre-existing DERIVED title, byte-verbatim from the shipped tree. */
  const DERIVED_TITLE =
    "Notional = equity × blend share × leverage — derived, informative only (minimum-investment check); never a weight input";

  const N_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-05-${String(i + 1).padStart(2, "0")}`,
  );
  const N_KEY_SERIES = N_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const N_STRAT_SERIES = N_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.008, 0.012][i % 3],
  }));

  const N_A = "scen04n-strat-a";
  const N_K1 = "scen04n-key-1";

  /** No book at all → `usePerKeySources` false → `totalBookEquity` null → the
   *  notional is structurally non-derivable. Also the ONLY row on screen, so
   *  the single `scenario-constituent-notional` testid is unambiguous. */
  function blankSlatePayload(): MyAllocationDashboardPayload {
    return makePayload({
      holdingsSummary: [],
      apiKeys: [],
      perKeyReturnsByApiKeyId: {},
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: [],
      allocatorEligibleApiKeyIds: [],
      contributingApiKeyIds: [],
      bookEntryGateSatisfied: false,
      strategies: [catalogStrategy(N_A, "Scen04N Strat A", N_STRAT_SERIES)],
    });
  }

  /** A live $60,000 book, so the added leg joins the blend and its notional
   *  genuinely derives (equity × share × leverage). */
  function bookedPayload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([{ id: N_K1, returns: N_KEY_SERIES, valueUsd: 60_000 }]),
      apiKeys: [winApiKey(N_K1)],
      strategies: [catalogStrategy(N_A, "Scen04N Strat A", N_STRAT_SERIES)],
    });
  }

  function renderScen(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function add(id: string, name: string) {
    addStrategy({
      id,
      name,
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
  }

  /** The ADDED row's notional cell, scoped by data-scope-ref — never a bare
   *  getByTestId: the same testid also lives on every per-key row. */
  function addedNotionalCell(ref: string): HTMLElement {
    const el = document.querySelector(
      `[data-scope-ref="${ref}"] [data-testid="scenario-constituent-notional"]`,
    );
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("SCEN-04 honest notional (non-derivable): the em-dash carries a CAUSE-ACCURATE title and the same sentence in sr-only text", () => {
    renderScen(blankSlatePayload());
    add(N_A, "Scen04N Strat A");

    // Non-vacuity + scope proof: with no book there is exactly ONE notional
    // cell on screen, and it belongs to the added row.
    expect(
      screen.queryAllByTestId("scenario-constituent-notional"),
    ).toHaveLength(1);

    const cell = addedNotionalCell(N_A);
    expect(cell.tagName).toBe("SPAN");
    expect(cell.textContent).toContain("—");
    expect(cell.getAttribute("title")).toBe(NOTIONAL_NOTE);
    // The title alone is unreachable by keyboard/touch — the sentence must also
    // exist as text inside the cell (151's pattern).
    expect(within(cell).getByText(NOTIONAL_NOTE)).toBeInTheDocument();

    // …and it names the RIGHT remedy: the AUM sentence would be a lie here,
    // because typing an AUM cannot make this cell derivable.
    expect(cell.getAttribute("title")).not.toBe(
      "Set scenario AUM to size in dollars",
    );
  });

  it("SCEN-04 honest notional (derived): the derivable cell keeps its original title byte-verbatim and grows no remedy note", () => {
    renderScen(bookedPayload());
    add(N_A, "Scen04N Strat A");

    const cell = addedNotionalCell(N_A);
    // Non-vacuity: this really IS the derived branch — a dollar figure, not the
    // em-dash the other test asserts.
    expect(cell.textContent).not.toContain("—");
    expect(cell.textContent).toContain("$");

    // The falsifier for "patched the wrong branch": widening the remedy title
    // to cover both states turns this line RED.
    expect(cell.getAttribute("title")).toBe(DERIVED_TITLE);
    expect(within(cell).queryByText(NOTIONAL_NOTE)).toBeNull();
  });

  it("SCEN-04 honest notional (derived, per-key): a DERIVABLE per-key notional keeps the original title and grows no remedy note", () => {
    renderScen(bookedPayload());
    add(N_A, "Scen04N Strat A");

    const perKeyCell = document.querySelector(
      `[data-scope-ref="${N_K1}"] [data-testid="scenario-constituent-notional"]`,
    );
    expect(perKeyCell).not.toBeNull();
    // Non-vacuity: this is genuinely the derived branch.
    expect(perKeyCell!.textContent).toContain("$");
    expect(perKeyCell!.getAttribute("title")).toBe(DERIVED_TITLE);
    expect(perKeyCell!.textContent).not.toContain(NOTIONAL_NOTE);
    expect(perKeyCell!.textContent).not.toContain(NOT_IN_BLEND_NOTE);
  });

  // -------------------------------------------------------------------------
  // Review CR-01 / WR-06 — the excluded-row arm, WITH a live book.
  //
  // These are the tests the shipped SCEN-04 could not have: every prior notional
  // test either had no book (so "needs live book equity" was true) or was
  // derivable (so no note rendered). Toggling a row OFF against a $60,000 book
  // is the dominant em-dash state in real use — exclusion is a first-class
  // gesture with its own chip — and it is exactly where the single pinned
  // sentence lied.
  //
  // The load-bearing assertion in each is the NEGATIVE one: the note must not
  // mention book equity. Reverting the fix (one string for all causes) turns it
  // RED; a fix that merely reworded the equity sentence would not satisfy it.
  // -------------------------------------------------------------------------

  /** The row's include/exclude `role="switch"`, scoped by data-scope-ref so the
   *  per-key and added switches can never be confused for one another. */
  function rowSwitch(ref: string): HTMLElement {
    const el = document.querySelector(
      `[data-scope-ref="${ref}"] [role="switch"]`,
    );
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  it("SCEN-04 honest notional (CR-01, added row excluded): with a LIVE book, an excluded row's note names the blend share — never book equity", () => {
    renderScen(bookedPayload());
    add(N_A, "Scen04N Strat A");

    // Precondition: with the row included the cell DERIVES, which proves the
    // book equity this test depends on is genuinely live.
    expect(addedNotionalCell(N_A).textContent).toContain("$");

    fireEvent.click(rowSwitch(N_A));

    const cell = addedNotionalCell(N_A);
    expect(cell.textContent).toContain("—");
    // The false diagnosis this fix removes: the allocator HAS $60,000 of book
    // equity on screen. Naming it as the blocker is a lie whose implied remedy
    // (get a live book) cannot make the cell derivable.
    expect(cell.getAttribute("title")).not.toBe(NOTIONAL_NOTE);
    expect(cell.textContent).not.toContain("live allocation equity");
    // …and the cause it DOES name is the real one, with a reachable remedy
    // (re-include the row).
    expect(cell.getAttribute("title")).toBe(NOT_IN_BLEND_NOTE);
    expect(within(cell).getByText(NOT_IN_BLEND_NOTE)).toBeInTheDocument();
  });

  it("SCEN-04 honest notional (WR-06, per-key row excluded): the PER-KEY em-dash explains itself too, with its own cause-accurate sentence", () => {
    renderScen(bookedPayload());
    add(N_A, "Scen04N Strat A");

    const perKeyCell = () => {
      const el = document.querySelector(
        `[data-scope-ref="${N_K1}"] [data-testid="scenario-constituent-notional"]`,
      );
      expect(el).not.toBeNull();
      return el as HTMLElement;
    };
    // Precondition: derivable while included.
    expect(perKeyCell().textContent).toContain("$");

    fireEvent.click(rowSwitch(N_K1));

    const cell = perKeyCell();
    expect(cell.textContent).toContain("—");
    // WR-06: before the fix this half of the list kept the DERIVED sentence on a
    // cell showing no number at all — the original "what does this mean?"
    // complaint, left standing directly above the rows that answered it.
    expect(cell.getAttribute("title")).not.toBe(DERIVED_TITLE);
    expect(cell.getAttribute("title")).toBe(NOT_IN_BLEND_NOTE);
    // Same title+sr-only treatment as the added row — a title alone is
    // unreachable by keyboard/touch.
    expect(within(cell).getByText(NOT_IN_BLEND_NOTE)).toBeInTheDocument();
    expect(cell.textContent).not.toContain("live allocation equity");
  });

  it("SCEN-04 honest notional (CR-01, book-less row): the equity sentence survives — it is still the right one for ITS cause", () => {
    // The falsifier for over-correction: a fix that replaced the equity sentence
    // everywhere (rather than branching on the cause) turns this RED.
    renderScen(blankSlatePayload());
    add(N_A, "Scen04N Strat A");

    const cell = addedNotionalCell(N_A);
    expect(cell.getAttribute("title")).toBe(NOTIONAL_NOTE);
    expect(cell.getAttribute("title")).not.toBe(NOT_IN_BLEND_NOTE);
  });
});

// ===========================================================================
// Phase 152 / SCEN-02 — the composer's TWO Browse add seams and the "Yours"
// chip they feed.
//
// Why two `it`s with different payloads rather than two adds in one render:
// `browseOnAdd` is a single module-scoped variable that the capturing drawer
// mock OVERWRITES on every render, and exactly ONE StrategyBrowseDrawer mounts
// per branch — the empty-state twin lives inside the blank-slate early return,
// the main-body twin in the composed one. A second invocation inside one render
// therefore re-enters the SAME seam; it proves nothing about the other. The two
// literals are byte-identical, which makes a one-of-two edit the most likely
// defect in this phase and a single-render test the one that would miss it.
// ===========================================================================
describe("ScenarioComposer — SCEN-02 seams + chip (Phase 152)", () => {
  const S_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-05-${String(i + 1).padStart(2, "0")}`,
  );
  const S_KEY_SERIES = S_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const S_STRAT_SERIES = S_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.008, 0.012][i % 3],
  }));

  const OWN_ID = "scen02-own";
  const OTHER_ID = "scen02-other";
  const S_K1 = "scen02-key-1";

  /** No book at all → the composer takes its empty-state early return, so the
   *  ONLY drawer that mounts is the empty-state twin (Seam A). */
  function blankSlatePayload(): MyAllocationDashboardPayload {
    return makePayload({
      holdingsSummary: [],
      apiKeys: [],
      perKeyReturnsByApiKeyId: {},
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: [],
      allocatorEligibleApiKeyIds: [],
      contributingApiKeyIds: [],
      bookEntryGateSatisfied: false,
      strategies: [
        catalogStrategy(OWN_ID, "Scen02 Own", S_STRAT_SERIES),
        catalogStrategy(OTHER_ID, "Scen02 Other", S_STRAT_SERIES),
      ],
    });
  }

  /** A live book → the empty-state return is skipped, so the ONLY drawer that
   *  mounts is the main-body twin (Seam B). */
  function bookedPayload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([{ id: S_K1, returns: S_KEY_SERIES, valueUsd: 60_000 }]),
      apiKeys: [winApiKey(S_K1)],
      strategies: [
        catalogStrategy(OWN_ID, "Scen02 Own", S_STRAT_SERIES),
        catalogStrategy(OTHER_ID, "Scen02 Other", S_STRAT_SERIES),
      ],
    });
  }

  function renderScen(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  /** Deliberately NOT the shared `addStrategy` helper: its `AddStrategyInput`
   *  has no `isOwn`, and widening it would let a future test pass the field
   *  everywhere by accident. These seam tests must control the payload shape
   *  exactly — including the absent-key case, which is the never-fabricate
   *  falsifier and cannot be expressed as `isOwn: undefined` on a typed helper
   *  without the reader wondering which one is under test. */
  function addRaw(s: {
    id: string;
    name: string;
    markets: string[];
    strategy_types: string[];
    isOwn?: boolean | null;
  }): void {
    expect(browseOnAdd).not.toBeNull();
    act(() => {
      browseOnAdd!(s);
    });
  }

  function addOwn(id: string, name: string) {
    addRaw({
      id,
      name,
      markets: ["binance"],
      strategy_types: ["momentum"],
      isOwn: true,
    });
  }

  /** The legacy / Bridge payload shape — the `isOwn` KEY is absent entirely,
   *  not present-and-undefined. */
  function addWithoutOwnership(id: string, name: string) {
    addRaw({
      id,
      name,
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
  }

  function addedRow(id: string): HTMLElement {
    const el = document.querySelector(`[data-scope-ref="${id}"]`);
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("SCEN-02 seam A (empty-state drawer mount): an own strategy added from the blank slate carries isOwn into the draft and shows the Yours chip", () => {
    renderScen(blankSlatePayload());
    // Non-vacuity / seam identity: the blank-slate card is on screen, so the
    // captured onAdd belongs to the EMPTY-STATE twin. Without this line the
    // test could silently be re-testing Seam B.
    expect(screen.getByText("Start a scenario")).toBeInTheDocument();

    addOwn(OWN_ID, "Scen02 Own");

    const chip = within(addedRow(OWN_ID)).getByTestId(
      `scenario-yours-${OWN_ID}`,
    );
    expect(chip).toHaveTextContent("Yours");
  });

  it("SCEN-02 seam B (main-body drawer mount): an own strategy added over a live book carries isOwn into the draft and shows the Yours chip", () => {
    renderScen(bookedPayload());
    // Non-vacuity / seam identity: the blank-slate card is ABSENT, so the only
    // drawer that mounted is the MAIN-BODY twin. This run cannot be exercising
    // Seam A, which is what makes it a second, independent proof.
    expect(screen.queryByText("Start a scenario")).toBeNull();

    addOwn(OWN_ID, "Scen02 Own");

    const chip = within(addedRow(OWN_ID)).getByTestId(
      `scenario-yours-${OWN_ID}`,
    );
    expect(chip).toHaveTextContent("Yours");
  });

  it("SCEN-02 never fabricates: a payload with NO isOwn key (Bridge candidate / legacy persisted draft) shows no chip, while an own sibling in the SAME list does", () => {
    renderScen(bookedPayload());
    addOwn(OWN_ID, "Scen02 Own");
    addWithoutOwnership(OTHER_ID, "Scen02 Other");

    // The own row still claims ownership …
    expect(
      within(addedRow(OWN_ID)).getByTestId(`scenario-yours-${OWN_ID}`),
    ).toBeInTheDocument();
    // … and the signal-less row does not.
    expect(
      within(addedRow(OTHER_ID)).queryByTestId(`scenario-yours-${OTHER_ID}`),
    ).toBeNull();
    // The paired count is the real falsifier: an implementation that renders
    // the chip unconditionally (or gates on `!== false`) puts TWO on screen and
    // still satisfies the positive assertion above on its own.
    expect(
      document.querySelectorAll('[data-testid^="scenario-yours-"]'),
    ).toHaveLength(1);
  });

  it("WR-01 (composer seam): re-adding a chip-less row from Browse makes the Yours chip appear — the refresh path the gating comment promised", () => {
    renderScen(bookedPayload());
    // A pre-152 draft's row: added with no ownership signal at all.
    addWithoutOwnership(OWN_ID, "Scen02 Own");
    expect(
      within(addedRow(OWN_ID)).queryByTestId(`scenario-yours-${OWN_ID}`),
    ).toBeNull();

    // The allocator hits Add again in Browse; the post-152 wire says it's
    // theirs. Before the WR-01 fix `addStrategyBrowse`'s dedupe branch returned
    // the draft untouched, so this was a silent no-op and the row stayed
    // chip-less forever — no user-reachable remedy short of remove + re-add.
    addOwn(OWN_ID, "Scen02 Own");

    expect(
      within(addedRow(OWN_ID)).getByTestId(`scenario-yours-${OWN_ID}`),
    ).toHaveTextContent("Yours");
    // The backfill is not a second add: still exactly one row for this id.
    expect(
      document.querySelectorAll(`[data-scope-ref="${OWN_ID}"]`),
    ).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // Chip render states. The gate is `=== true`; `false`, `null` and an absent
  // key are three DIFFERENT wire shapes that must all render nothing, and they
  // fail different wrong gates: `!== false` survives the false case but not
  // null/absent, a truthiness gate (`a.isOwn &&`) survives all three, and a
  // `!= null` gate survives only the absent one. Asserting all three is what
  // makes the gate pinned rather than merely exercised.
  // -------------------------------------------------------------------------

  /** The chip's anatomy + ink, byte-verbatim from `YoursChip.tsx` (which in turn
   *  copies `OwnershipTag.tsx:35` / `:48`). Listed as literals, never read off
   *  the component — an oracle that imports the implementation's own constant
   *  cannot fail when the constant changes. Since
   *  Phase 312 every badge has the one DESIGN.md form (4px, caps by CSS). */
  const CHIP_CLASSES = [
    "inline-flex",
    "items-center",
    "rounded-sm",
    "px-2",
    "py-0.5",
    "text-fixed-11",
    "font-medium",
    "uppercase",
    "bg-badge-other/10",
    "text-text-secondary",
  ];

  it("SCEN-02 chip (isOwn true): renders the shared YoursChip anatomy — sentence-case label, badge form, neutral ink", () => {
    renderScen(bookedPayload());
    addOwn(OWN_ID, "Scen02 Own");

    const chip = within(addedRow(OWN_ID)).getByTestId(
      `scenario-yours-${OWN_ID}`,
    );
    // The text is sentence case; the caps are CSS.
    expect(chip.textContent).toBe("Yours");
    for (const cls of CHIP_CLASSES) {
      expect(chip).toHaveClass(cls);
    }
    // Placement-independent proof that it is a leaf span in the name cluster,
    // not a wrapper that swallowed the row.
    expect(chip.tagName).toBe("SPAN");
    expect(chip).toHaveClass("shrink-0");
  });

  it("SCEN-02 chip (isOwn false): an explicit not-mine renders NO chip node", () => {
    renderScen(bookedPayload());
    addRaw({
      id: OWN_ID,
      name: "Scen02 Own",
      markets: ["binance"],
      strategy_types: ["momentum"],
      isOwn: false,
    });

    expect(addedRow(OWN_ID)).toBeInTheDocument();
    expect(
      within(addedRow(OWN_ID)).queryByTestId(`scenario-yours-${OWN_ID}`),
    ).toBeNull();
  });

  it("SCEN-02 chip (isOwn null): the JSON.stringify round-trip shape renders NO chip node", () => {
    renderScen(bookedPayload());
    addRaw({
      id: OWN_ID,
      name: "Scen02 Own",
      markets: ["binance"],
      strategy_types: ["momentum"],
      // `null` is what a persisted draft carries when the value could not be
      // represented — 152-02 declared the schema `.nullish()` precisely so this
      // decodes instead of resetting the draft. UNKNOWN is not ownership.
      isOwn: null,
    });

    expect(addedRow(OWN_ID)).toBeInTheDocument();
    expect(
      within(addedRow(OWN_ID)).queryByTestId(`scenario-yours-${OWN_ID}`),
    ).toBeNull();
  });

  it("SCEN-02 chip (isOwn absent): a legacy persisted draft row renders NO chip node — un-marked until the next browse/add", () => {
    renderScen(bookedPayload());
    addWithoutOwnership(OWN_ID, "Scen02 Own");

    expect(addedRow(OWN_ID)).toBeInTheDocument();
    expect(
      within(addedRow(OWN_ID)).queryByTestId(`scenario-yours-${OWN_ID}`),
    ).toBeNull();
  });

  it("SCEN-02 chip order: name cluster reads provenance → ownership → coverage (identity facts before derived state)", () => {
    // A trust tier so TrustTierLabel actually renders, and a toggled-OFF row so
    // CoverageStateChip actually renders — an order assertion over absent
    // neighbours proves nothing.
    const base = catalogStrategy(OWN_ID, "Scen02 Own", S_STRAT_SERIES);
    renderScen(
      makePayload({
        ...perKeyBook([{ id: S_K1, returns: S_KEY_SERIES, valueUsd: 60_000 }]),
        apiKeys: [winApiKey(S_K1)],
        strategies: [
          { ...base, strategy: { ...base.strategy, trust_tier: "csv_uploaded" } },
        ],
      }),
    );
    addOwn(OWN_ID, "Scen02 Own");

    const row = addedRow(OWN_ID);
    fireEvent.click(
      within(row).getByRole("switch", {
        name: "Toggle Scen02 Own on/off in scenario",
      }),
    );

    const trust = within(addedRow(OWN_ID)).getByTestId("trust-tier-label");
    const chip = within(addedRow(OWN_ID)).getByTestId(
      `scenario-yours-${OWN_ID}`,
    );
    const coverage = within(addedRow(OWN_ID)).getByText("Excluded");

    expect(
      trust.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      chip.compareDocumentPosition(coverage) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

// ===========================================================================
// Phase 152 / SCEN-03 — the composer row stops being a dead end.
//
// Clicking the strategy NAME (a real <button>, so Enter/Space work natively)
// expands ONE inline detail panel below the row: provenance / markets / types /
// CAGR / Sharpe, then a "View factsheet →" link. The panel is a pure projection
// of data ALREADY in memory — CONTEXT locks NO new fetches this phase, so there
// is no loading state and no failure state to test; there is only honest
// absence.
//
// Two hazards drive the shape of this block:
//
//   B-1 (the double-toggle). The row <li> also toggles on pointer click
//   (amplification), and the name button lives in the row's LEFT cluster, which
//   sits OUTSIDE the control-cluster stopPropagation wrapper. Without the
//   button's own `e.stopPropagation()` both handlers run the SAME functional
//   toggle and one click nets to a no-op — the panel could never open, by
//   pointer OR keyboard (a native button dispatches click for Enter/Space). So
//   the expand test asserts the panel is open AFTER ONE click, never after two.
//
//   Fabrication. `formatPercent`/`formatNumber` return "—" for null, so a
//   drawer-added leg with no analytics must never render "+0.0%" / "0.00". The
//   honesty test pins the exact note AND sweeps the panel's text for a
//   zero-shaped figure — an implementation that swapped the null-guard for
//   `?? 0` would satisfy a note-only assertion.
//
// Oracle rule: the formatter outputs are pinned as LITERALS ("+23.4%", "1.87"),
// never re-derived by calling the formatter in the test — an oracle that runs
// the implementation's own formula cannot fail when that formula drifts.
// ===========================================================================
describe("ScenarioComposer — SCEN-03 detail (Phase 152)", () => {
  const D_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-05-${String(i + 1).padStart(2, "0")}`,
  );
  const D_KEY_SERIES = D_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const D_STRAT_SERIES = D_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.008, 0.012][i % 3],
  }));

  /** Book strategy WITH analytics (real cagr + sharpe). */
  const D_A = "scen03-strat-a";
  /** Second book strategy WITH analytics — the one-open-at-a-time partner. */
  const D_B = "scen03-strat-b";
  /** Strategy whose analytics are BOTH null — the metrics-absent arm. */
  const D_NULL = "scen03-strat-null";
  /** Strategy with a sharpe but NO cagr — the single-null arm. */
  const D_HALF = "scen03-strat-half";
  const D_K1 = "scen03-key-1";

  /** The pinned metrics-absent copy (162-UI-SPEC C-4). U+2014 em-dash. A
   *  literal here, never imported from the component.
   *
   *  Phase 162 / HONEST-05 — REVISED. The old copy ("Metrics not available in
   *  the composer — open the factsheet for full detail.") claimed the SURFACE
   *  could not show metrics, which was true only while the drawer-added
   *  population had no source for them. This phase widened
   *  /api/strategies/[id]/returns to co-serve cagr+sharpe, so that claim became
   *  false. The revised copy claims something narrower and still true: this
   *  STRATEGY has no computed metrics (no analytics row, or a run that did not
   *  finish — the route withholds those). */
  const ABSENT_NOTE =
    "No computed metrics for this strategy — open the factsheet for detail.";

  /** A catalog strategy carrying REAL analytics — this is the BOOK arm of
   *  `addedStrategyMetadataLookup` (`found.strategy.strategy_analytics.*`).
   *  `catalogStrategy` defaults cagr/sharpe to null, which is exactly the
   *  drawer-added state, so the absent arm needs no override. */
  function withMetrics(
    id: string,
    name: string,
    cagr: number | null,
    sharpe: number | null,
    trustTier?: string,
  ) {
    const base = catalogStrategy(id, name, D_STRAT_SERIES);
    return {
      ...base,
      strategy: {
        ...base.strategy,
        ...(trustTier ? { trust_tier: trustTier } : {}),
        strategy_analytics: { ...base.strategy.strategy_analytics, cagr, sharpe },
      },
    };
  }

  /** A live per-key book so the composer takes its COMPOSED branch, plus four
   *  catalogued strategies. Every id under test is IN the catalog on purpose:
   *  an id absent from `payload.strategies` triggers the lazy
   *  `/api/strategies/{id}/returns` fetch, which is orthogonal to this panel
   *  (the panel reads the in-memory lookup, whose null pair is byte-identical
   *  whether it came from a drawer-add or from a book row with no analytics). */
  function bookedPayload(): MyAllocationDashboardPayload {
    return makePayload({
      ...perKeyBook([{ id: D_K1, returns: D_KEY_SERIES, valueUsd: 60_000 }]),
      apiKeys: [winApiKey(D_K1)],
      strategies: [
        withMetrics(D_A, "Scen03 Strat A", 0.234, 1.87, "csv_uploaded"),
        withMetrics(D_B, "Scen03 Strat B", 0.051, 0.62),
        withMetrics(D_NULL, "Scen03 Strat Null", null, null),
        withMetrics(D_HALF, "Scen03 Strat Half", null, 1.25),
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
  }

  function renderScen(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function add(id: string, name: string) {
    addStrategy({
      id,
      name,
      markets: ["binance", "okx"],
      strategy_types: ["momentum"],
    });
  }

  function addedRow(id: string): HTMLElement {
    const el = document.querySelector(`[data-scope-ref="${id}"]`);
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  /** The strategy-NAME button. Exact-string name matching keeps this off the
   *  mode toggle, whose aria-label merely STARTS with the strategy name. */
  function nameButton(id: string, name: string): HTMLElement {
    return within(addedRow(id)).getByRole("button", { name });
  }

  function openDetail(id: string, name: string) {
    fireEvent.click(nameButton(id, name));
  }

  function panel(id: string): HTMLElement | null {
    return screen.queryByTestId(`scenario-detail-${id}`);
  }

  /** Panels carry an `id` (for aria-controls); the field spans inside them do
   *  not. Counting on `[id^=...]` therefore counts PANELS, not fields — which
   *  is what makes the one-open-at-a-time assertion discriminating. */
  function openPanelCount(): number {
    return document.querySelectorAll('[id^="scenario-detail-"]').length;
  }

  // Re-install the CAPTURING browse-drawer mock (the file-level
  // `vi.clearAllMocks()` wipes the implementation and every top-level describe
  // owns its own — without it `addStrategy` has no captured onAdd to call).
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("SCEN-03 expand: ONE click on the strategy-name button opens the detail and LEAVES it open; a second click collapses it", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");

    // Collapsed by default — the panel is not merely hidden, it is unmounted.
    expect(panel(D_A)).toBeNull();

    openDetail(D_A, "Scen03 Strat A");
    // THE B-1 ASSERTION. If the button's click bubbles into the row <li>'s
    // pointer-amplification handler, the same functional toggle runs twice and
    // this ONE click nets to a no-op — the panel would be null here and could
    // never be opened by any means.
    expect(panel(D_A)).toBeInTheDocument();

    openDetail(D_A, "Scen03 Strat A");
    expect(panel(D_A)).toBeNull();
  });

  it("SCEN-03 one-open-at-a-time: opening row B closes row A (a single string|null, never a Set)", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    add(D_B, "Scen03 Strat B");

    openDetail(D_A, "Scen03 Strat A");
    expect(panel(D_A)).toBeInTheDocument();
    expect(panel(D_B)).toBeNull();

    openDetail(D_B, "Scen03 Strat B");
    expect(panel(D_A)).toBeNull();
    expect(panel(D_B)).toBeInTheDocument();
    // A Set-based state would leave BOTH mounted and still satisfy the
    // "B is present" line above on its own.
    expect(openPanelCount()).toBe(1);
  });

  it("SCEN-03 metrics (book strategy): renders the formatter's OWN renderings — signed 1dp CAGR, 2dp Sharpe — as pinned literals", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    openDetail(D_A, "Scen03 Strat A");

    const p = panel(D_A)!;
    // 0.234 → formatPercent(v, 1) → "+23.4%" (signed by default).
    expect(
      within(p).getByTestId(`scenario-detail-cagr-${D_A}`).textContent,
    ).toBe("+23.4%");
    // 1.87 → formatNumber(v, 2) → "1.87".
    expect(
      within(p).getByTestId(`scenario-detail-sharpe-${D_A}`).textContent,
    ).toBe("1.87");
    // Eyebrow labels are present so the figures are legible without the row.
    expect(within(p).getByText("CAGR")).toBeInTheDocument();
    expect(within(p).getByText("SHARPE")).toBeInTheDocument();
    // A metrics-bearing row must NOT carry the absence note.
    expect(within(p).queryByText(ABSENT_NOTE)).toBeNull();
    // Markets / types come off the ADDED row itself (in-memory), `·`-joined.
    expect(
      within(p).getByTestId(`scenario-detail-markets-${D_A}`).textContent,
    ).toBe("binance · okx");
    expect(
      within(p).getByTestId(`scenario-detail-types-${D_A}`).textContent,
    ).toBe("momentum");
  });

  // -------------------------------------------------------------------------
  // Review WR-03 — `expandedAddedId` must not outlive the row it names.
  //
  // The state is keyed by strategy id, not by position, so removing an EXPANDED
  // row left the id held. Re-adding the same strategy in the same session then
  // mounted its row PRE-EXPANDED with aria-expanded="true" and no user gesture —
  // which a screen reader announces as expanded on first encounter.
  //
  // The second assertion pair is the falsifier for an over-broad fix: clearing
  // the id on any draft change (rather than on the row's disappearance) would
  // collapse an open panel on every weight edit, so the last block edits a
  // weight and requires the panel to survive.
  // -------------------------------------------------------------------------
  it("WR-03: removing an expanded row releases the id — re-adding it mounts COLLAPSED, not pre-expanded", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    openDetail(D_A, "Scen03 Strat A");
    expect(panel(D_A)).not.toBeNull();

    // Remove the expanded row via its own × button.
    fireEvent.click(
      within(addedRow(D_A)).getByRole("button", {
        name: "Remove from scenario",
      }),
    );
    expect(document.querySelector(`[data-scope-ref="${D_A}"]`)).toBeNull();

    // Add it straight back. Nothing has been clicked to open anything.
    add(D_A, "Scen03 Strat A");
    expect(panel(D_A)).toBeNull();
    expect(
      nameButton(D_A, "Scen03 Strat A").getAttribute("aria-expanded"),
    ).toBe("false");
    // Belt and braces: no panel anywhere, so the row did not merely re-key.
    expect(openPanelCount()).toBe(0);
  });

  it("WR-03 (over-correction falsifier): an open panel SURVIVES an unrelated draft change to the same row", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    openDetail(D_A, "Scen03 Strat A");
    expect(panel(D_A)).not.toBeNull();

    // A weight edit rewrites `draft.addedStrategies`' containing draft. Clearing
    // the id on any draft change would collapse the panel here.
    const weightInput = within(addedRow(D_A)).getByLabelText(
      "Scen03 Strat A weight",
    );
    fireEvent.change(weightInput, { target: { value: "0.400" } });

    expect(panel(D_A)).not.toBeNull();
  });

  it("SCEN-03 honesty (both metrics null): renders the exact absence note and NO fabricated zero figure", () => {
    renderScen(bookedPayload());
    add(D_NULL, "Scen03 Strat Null");
    openDetail(D_NULL, "Scen03 Strat Null");

    const p = panel(D_NULL)!;
    expect(within(p).getByText(ABSENT_NOTE)).toBeInTheDocument();
    // The falsifier for a `?? 0` "fix": a zero-shaped figure anywhere in the
    // panel means the surface invented a metric it does not have.
    expect(p.textContent).not.toMatch(/0\.00/);
    expect(p.textContent).not.toMatch(/[+-]?0\.0%/);
    // Phase 162 / HONEST-05 (UI-SPEC C-4) — the metric blocks now RENDER, as an
    // em-dash pair, in every state. They used to be hidden here on the grounds
    // that "— —" plus the note said the same thing twice; that held only while
    // the state was permanent. Now the pair fills in when a lazy fetch settles,
    // so the eyebrows must exist beforehand or the panel reflows on arrival —
    // and, more importantly, the pre-settle row would otherwise show no metric
    // affordance at all. This row IS settled (it is a book row with null
    // analytics), so it gets both the dashes and the note.
    expect(
      within(p).getByTestId(`scenario-detail-cagr-${D_NULL}`).textContent,
    ).toBe("—");
    expect(
      within(p).getByTestId(`scenario-detail-sharpe-${D_NULL}`).textContent,
    ).toBe("—");
  });

  // -------------------------------------------------------------------------
  // WR-02 → Phase 162 / HONEST-05 — the drawer-added population, now that it
  // HAS a metrics source.
  //
  // Every other test in this describe seeds the strategy into
  // `payload.strategies` so the metric pair can be exercised. A real
  // drawer-added strategy is by construction NOT in the book (that payload is
  // the portfolio_strategies join). That used to mean
  // `addedStrategyMetadataLookup` yielded null for both FOREVER, which is why
  // the old copy named the surface. The widened /returns route removed the
  // "forever": a drawer-added leg with computed analytics now renders real
  // figures (covered in ScenarioComposer.added-metrics.test.tsx), so this test
  // keeps the OTHER half — a leg whose answer carries no metrics still says so,
  // in copy that no longer claims the composer is the obstacle.
  // -------------------------------------------------------------------------
  it("WR-02 (drawer-added population): a leg ABSENT from the book whose fetch carries no metrics settles to em-dashes + the strategy-scoped absence note", async () => {
    // The lazy /api/strategies/{id}/returns fetch fires for an id outside the
    // book. Stub it to a bare series so the panel's metrics arm — not the
    // network — is what this test observes.
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ daily_returns: D_STRAT_SERIES }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderScen(bookedPayload());
    const OFF_BOOK = "scen03-not-in-book";
    add(OFF_BOOK, "Scen03 Off Book");
    openDetail(OFF_BOOK, "Scen03 Off Book");

    const p = panel(OFF_BOOK)!;
    // Non-vacuity: the panel really opened and really has in-memory content —
    // markets come off the added row itself, so they render for an off-book leg.
    expect(
      within(p).getByTestId(`scenario-detail-markets-${OFF_BOOK}`).textContent,
    ).toBe("binance · okx");

    // The metrics arm. Phase 162 / HONEST-05: this stub answers WITHOUT
    // cagr/sharpe (a strategy with no computed analytics — or a stale deploy
    // predating the widened route), so the leg settles to a null pair. Settled
    // absence earns the note; the eyebrows render as em-dashes rather than
    // vanishing (UI-SPEC C-4).
    await waitFor(() => {
      expect(within(p).getByText(ABSENT_NOTE)).toBeInTheDocument();
    });
    expect(
      within(p).getByTestId(`scenario-detail-cagr-${OFF_BOOK}`).textContent,
    ).toBe("—");
    expect(
      within(p).getByTestId(`scenario-detail-sharpe-${OFF_BOOK}`).textContent,
    ).toBe("—");
    // The retired copy must have no remaining render path on this surface.
    expect(p.textContent).not.toContain("not available in this view");
    expect(p.textContent).not.toContain("not available in the composer");
  });

  it("SCEN-03 honesty (ONE metric null): the pair still renders and the missing one is an em-dash, not the absence note", () => {
    renderScen(bookedPayload());
    add(D_HALF, "Scen03 Strat Half");
    openDetail(D_HALF, "Scen03 Strat Half");

    const p = panel(D_HALF)!;
    // The note is for a TOTAL absence; a half-known row still has something to
    // say, so it says it and dashes the rest (Numbers Contract).
    expect(within(p).queryByText(ABSENT_NOTE)).toBeNull();
    expect(
      within(p).getByTestId(`scenario-detail-cagr-${D_HALF}`).textContent,
    ).toBe("—");
    expect(
      within(p).getByTestId(`scenario-detail-sharpe-${D_HALF}`).textContent,
    ).toBe("1.25");
  });

  it("SCEN-03 provenance: a tiered row renders the shared TrustTierLabel; an untiered one renders an explicit em-dash", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A"); // trust_tier csv_uploaded
    add(D_NULL, "Scen03 Strat Null"); // no trust tier at all

    // Positive arm first — without it the em-dash assertion below would pass
    // against a panel that renders no provenance row whatsoever.
    openDetail(D_A, "Scen03 Strat A");
    const tiered = within(panel(D_A)!).getByTestId(
      `scenario-detail-provenance-${D_A}`,
    );
    expect(within(tiered).getByTestId("trust-tier-label")).toBeInTheDocument();
    expect(tiered.textContent).not.toBe("—");

    openDetail(D_NULL, "Scen03 Strat Null");
    const untiered = within(panel(D_NULL)!).getByTestId(
      `scenario-detail-provenance-${D_NULL}`,
    );
    // TrustTierLabel returns null for a null tier — a labelled empty space is
    // not honest absence, so the panel writes the dash itself.
    expect(untiered.textContent).toBe("—");
    expect(within(untiered).queryByTestId("trust-tier-label")).toBeNull();
  });

  it("SCEN-03 factsheet link: href is exactly /factsheet/{id}?from=allocations and the text is the pinned CTA", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    openDetail(D_A, "Scen03 Strat A");

    const link = within(panel(D_A)!).getByRole("link", {
      name: "View factsheet →",
    });
    // getAttribute, not `.href`: jsdom resolves the property to an absolute URL,
    // which would still pass against a wrong base path.
    expect(link.getAttribute("href")).toBe(`/factsheet/${D_A}?from=allocations`);
  });

  it("SCEN-03 wiring: the name button's aria-controls names the panel's own id", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    openDetail(D_A, "Scen03 Strat A");

    const btn = nameButton(D_A, "Scen03 Strat A");
    const p = panel(D_A)!;
    expect(btn.getAttribute("aria-controls")).toBe(`scenario-detail-${D_A}`);
    // The controls target must EXIST under that id — an aria-controls pointing
    // at nothing is a broken relationship a screen reader silently drops.
    expect(p.getAttribute("id")).toBe(btn.getAttribute("aria-controls"));
  });

  // -------------------------------------------------------------------------
  // Keyboard reach. The affordance is a REAL <button>, so Enter and Space are
  // native — there is no onKeyDown in the source and there must not be one. The
  // tests therefore drive the browser's own activation path via user-event
  // (fireEvent.keyDown would dispatch a key event that nothing listens for and
  // pass against a component with no keyboard support at all).
  //
  // The criteria are phrased "on the focused strategy-name BUTTON", never "on
  // the focused row" (152-UI-SPEC acceptance-phrasing rule): the row container
  // is deliberately not focusable, so a row-focus criterion would pin an
  // affordance the contract forbids.
  // -------------------------------------------------------------------------

  it("SCEN-03 keyboard: Enter on the focused strategy-name button toggles the detail", async () => {
    const user = userEvent.setup();
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");

    nameButton(D_A, "Scen03 Strat A").focus();
    expect(nameButton(D_A, "Scen03 Strat A")).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(panel(D_A)).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(panel(D_A)).toBeNull();
  });

  it("SCEN-03 keyboard: Space on the focused strategy-name button toggles the detail", async () => {
    const user = userEvent.setup();
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");

    nameButton(D_A, "Scen03 Strat A").focus();
    expect(nameButton(D_A, "Scen03 Strat A")).toHaveFocus();

    await user.keyboard(" ");
    expect(panel(D_A)).toBeInTheDocument();
    await user.keyboard(" ");
    expect(panel(D_A)).toBeNull();
  });

  it("SCEN-03 keyboard: aria-expanded tracks the panel — 'false' collapsed, 'true' expanded", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");

    expect(
      nameButton(D_A, "Scen03 Strat A").getAttribute("aria-expanded"),
    ).toBe("false");
    openDetail(D_A, "Scen03 Strat A");
    expect(
      nameButton(D_A, "Scen03 Strat A").getAttribute("aria-expanded"),
    ).toBe("true");
    openDetail(D_A, "Scen03 Strat A");
    expect(
      nameButton(D_A, "Scen03 Strat A").getAttribute("aria-expanded"),
    ).toBe("false");
  });

  // -------------------------------------------------------------------------
  // Control exclusions. The row <li> toggles on pointer click (amplification),
  // so every interactive descendant must stop propagation or the composer
  // becomes unusable — every weight edit would expand or collapse a panel under
  // the user's cursor.
  //
  // FIVE of the six controls are asserted in BOTH directions (a collapsed panel
  // must not open, an open one must not close). One direction alone is weak:
  // "still closed" passes trivially against a component whose panel never opens,
  // and "still open" passes against one that never closes.
  // -------------------------------------------------------------------------

  /** Click `getControl()` with the panel collapsed and again with it expanded;
   *  neither click may change the panel's presence. The control is re-queried
   *  each time because some of them (the switch) re-render their own row. */
  function expectExcluded(
    id: string,
    name: string,
    getControl: () => HTMLElement,
  ) {
    expect(panel(id)).toBeNull();
    fireEvent.click(getControl());
    expect(panel(id)).toBeNull();

    openDetail(id, name);
    expect(panel(id)).toBeInTheDocument();
    fireEvent.click(getControl());
    expect(panel(id)).toBeInTheDocument();
  }

  /** Set the scenario AUM through the AUM-01 input (commits on blur) so the
   *  per-row dollar cell renders as an INPUT rather than its em-dash
   *  read-only state — otherwise the dollar exclusion would test nothing. */
  function setAum(raw: string) {
    const el = screen.getByTestId("scenario-aum-input") as HTMLInputElement;
    act(() => {
      fireEvent.change(el, { target: { value: raw } });
      fireEvent.blur(el);
    });
  }

  it("SCEN-03 exclusion (weight input): clicking the weight field never toggles the detail", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    expectExcluded(D_A, "Scen03 Strat A", () => {
      const el = document.getElementById(`weight-${D_A}`);
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
  });

  it("SCEN-03 exclusion (dollar input): clicking the USD field never toggles the detail", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    setAum("1000000");
    // Non-vacuity: the dollar INPUT genuinely rendered (unset AUM renders a
    // read-only em-dash instead, which would make the click meaningless).
    expect(document.getElementById(`alloc-usd-${D_A}`)).not.toBeNull();

    expectExcluded(D_A, "Scen03 Strat A", () => {
      const el = document.getElementById(`alloc-usd-${D_A}`);
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
  });

  it("SCEN-03 exclusion (mode toggle): clicking the Leverage/Target mode toggle never toggles the detail", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    expectExcluded(D_A, "Scen03 Strat A", () =>
      within(addedRow(D_A)).getByTestId("scenario-leverage-mode-toggle"),
    );
  });

  it("SCEN-03 exclusion (leverage input): clicking the leverage field never toggles the detail", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    expectExcluded(D_A, "Scen03 Strat A", () => {
      const el = document.getElementById(`leverage-${D_A}`);
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
  });

  it("SCEN-03 exclusion (include/exclude switch): the on/off toggle never toggles the detail — it sits OUTSIDE the control-cluster wrapper", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    // Checker B-2: this switch lives in the row's LEFT cluster, so the ONE
    // stopPropagation wrapper around the numeric controls does not cover it. It
    // needs its own — without it, excluding a row also expands it.
    expectExcluded(D_A, "Scen03 Strat A", () =>
      within(addedRow(D_A)).getByRole("switch", {
        name: "Toggle Scen03 Strat A on/off in scenario",
      }),
    );
  });

  it("SCEN-03 exclusion (remove button): removing row B while row A is expanded leaves A's panel open", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    add(D_B, "Scen03 Strat B");

    openDetail(D_A, "Scen03 Strat A");
    expect(panel(D_A)).toBeInTheDocument();

    fireEvent.click(
      within(addedRow(D_B)).getByRole("button", { name: "Remove from scenario" }),
    );

    // B is gone …
    expect(document.querySelector(`[data-scope-ref="${D_B}"]`)).toBeNull();
    // … and A's panel survived: the remove click neither collapsed A (a bubbled
    // toggle on B's row would not have, but an unscoped one would) nor left a
    // second panel behind.
    expect(panel(D_A)).toBeInTheDocument();
    expect(openPanelCount()).toBe(1);
  });

  it("SCEN-03 panel click: clicking INSIDE the open panel does not collapse it", () => {
    renderScen(bookedPayload());
    add(D_A, "Scen03 Strat A");
    openDetail(D_A, "Scen03 Strat A");

    // The panel is new DOM inside the clickable row; without its own
    // stopPropagation, selecting a figure in it would collapse the thing you
    // were reading.
    fireEvent.click(
      within(panel(D_A)!).getByTestId(`scenario-detail-markets-${D_A}`),
    );
    expect(panel(D_A)).toBeInTheDocument();
  });
});

// ===========================================================================
// Review round 2 (F2 / F4 / F5) — the partial book is the DEFAULT case.
//
// The founder's real account is 8 allocator-eligible keys of which 2 carry a
// per-key return series, so every number on this surface is rendered against a
// partial book in production. These tests fix the fixture in that shape and
// pin three things the reviews found broken there:
//
//   F2 — one dollar BASIS. The AUM the per-row dollars are drawn from and the
//        equity the NOTIONAL column is drawn from must be the SAME book.
//   F4 — the Scenario AUM refusal must be VISIBLE, not console-only.
//   F5 — the NOTIONAL column must have an accessible name on BOTH branches.
//
// The money oracle is hand-computed from the fixture below and never re-derived
// from the component: the equities are stated once, the modelled book is their
// sum written out as a literal, and the expected cell strings are written out
// as literals too.
// ===========================================================================
describe("ScenarioComposer — review round 2: partial-book dollars (F2/F4/F5)", () => {
  const F2_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
  );
  // DISTINCT return patterns per contributing key. Identical patterns would let
  // a key-set discriminator pass by coincidence (the vacuous-fixture trap): with
  // the same series on every key, blending the wrong set produces the same
  // curve, and only the DOLLAR assertions below would still bite.
  const F2_SERIES_A = F2_DATES.map((date, i) => ({
    date,
    value: [0.004, -0.001, 0.002, 0.0005][i % 4],
  }));
  const F2_SERIES_B = F2_DATES.map((date, i) => ({
    date,
    value: [-0.012, 0.021, -0.006, 0.017][i % 4],
  }));

  const F2_KEY_A = "f2-key-a";
  const F2_KEY_B = "f2-key-b";
  const F2_KEY_C = "f2-key-c";
  const F2_KEY_D = "f2-key-d";
  const F2_ALL_KEYS = [F2_KEY_A, F2_KEY_B, F2_KEY_C, F2_KEY_D];
  const F2_CONTRIBUTING = [F2_KEY_A, F2_KEY_B];

  // ── THE HAND-COMPUTED BOOK ────────────────────────────────────────────────
  //   modelled (a + b, the keys with a series)  30,000 + 10,000 =  40,000
  //   dormant  (c + d, no series)              200,000 + 220,000 = 420,000
  //   custody total                                              = 460,000
  // The 11.5× gap between modelled and custody is deliberate: it is far larger
  // than any rounding or formatting slack, so a basis mix-up cannot hide inside
  // a tolerance.
  const F2_EQUITY: Record<string, number> = {
    [F2_KEY_A]: 30_000,
    [F2_KEY_B]: 10_000,
    [F2_KEY_C]: 200_000,
    [F2_KEY_D]: 220_000,
  };
  const F2_MODELLED_BOOK = 40_000;
  const F2_CUSTODY_BOOK = 460_000;
  // Each contributing key's share of the MODELLED book, and the notional cell
  // that share must produce at the default 1× leverage:
  //   key-a  30,000 / 40,000 = 0.75  →  0.75 × 40,000 = 30,000  →  "$30K"
  //   key-b  10,000 / 40,000 = 0.25  →  0.25 × 40,000 = 10,000  →  "$10K"
  const F2_NOTIONAL_A = "$30K";
  const F2_NOTIONAL_B = "$10K";

  const F2_SYMS = ["BTC", "ETH", "SOL", "XRP"];
  const F2_VENUES = ["binance", "okx", "bybit", "deribit"];

  /** A book of four allocator-eligible keys; `contributing` names the subset
   *  that carries a per-key return series. Holdings are SPOT, so each key's
   *  equity contribution IS its `value_usd` and the fixture's arithmetic is the
   *  reader's arithmetic. */
  function f2Payload(
    contributing: string[] = F2_CONTRIBUTING,
  ): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: F2_ALL_KEYS.map((id) => winApiKey(id)),
      holdingsSummary: F2_ALL_KEYS.map((id, idx) => ({
        ...HOLDING_BTC,
        symbol: F2_SYMS[idx],
        venue: F2_VENUES[idx],
        holding_type: "spot" as const,
        value_usd: F2_EQUITY[id],
        api_key_id: id,
      })),
      perKeyReturnsByApiKeyId: Object.fromEntries(
        contributing.map((id, i) => [
          id,
          i % 2 === 0 ? F2_SERIES_A : F2_SERIES_B,
        ]),
      ),
      perKeyDailiesGateSatisfied: contributing.length === F2_ALL_KEYS.length,
      eligibleApiKeyIds: [...F2_ALL_KEYS],
      allocatorEligibleApiKeyIds: [...F2_ALL_KEYS],
      contributingApiKeyIds: contributing,
      bookEntryGateSatisfied: contributing.length > 0,
    });
  }

  function renderF2(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function aumField(): HTMLInputElement {
    return screen.getByTestId("scenario-aum-input") as HTMLInputElement;
  }

  /** A per-key row's notional cell, scoped by data-scope-ref — the testid also
   *  lives on every other row. */
  function notionalCell(ref: string): HTMLElement {
    const el = document.querySelector(
      `[data-scope-ref="${ref}"] [data-testid="scenario-constituent-notional"]`,
    );
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  function rowSwitchF2(ref: string): HTMLElement {
    const el = document.querySelector(
      `[data-scope-ref="${ref}"] [role="switch"]`,
    );
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  // -------------------------------------------------------------------------
  // F2 — THE ECONOMIC INVARIANT: the rows add up to the book they are drawn from
  // -------------------------------------------------------------------------
  it("F2: in a partial book the per-row dollars sum to the modelled book — Σ notional === SCENARIO AUM === $40,000, not the $460,000 custody total", () => {
    const payload = f2Payload();

    // Fixture self-proof (non-vacuity): custody really does hold 11.5× the
    // modelled book, so the two candidate bases are unmistakably different and
    // an assertion below cannot pass under both.
    expect(
      payload.holdingsSummary.reduce((s, h) => s + h.value_usd, 0),
    ).toBe(F2_CUSTODY_BOOK);
    expect(F2_EQUITY[F2_KEY_A] + F2_EQUITY[F2_KEY_B]).toBe(F2_MODELLED_BOOK);
    expect(F2_CUSTODY_BOOK - F2_MODELLED_BOOK).toBe(420_000);

    renderF2(payload);

    // Only the contributing keys get rows — the set the weights renormalize
    // across, and therefore the set the dollars must be drawn from.
    expect(
      screen
        .getAllByTestId("scenario-constituent-perkey")
        .map((r) => r.getAttribute("data-scope-ref")),
    ).toEqual([F2_KEY_A, F2_KEY_B]);

    // (1) The NOTIONAL column — share × book equity × leverage. Hand-computed
    // above from the fixture's own equities; unchanged by this fix, and so the
    // FIXED reference the AUM has to agree with.
    expect(notionalCell(F2_KEY_A).textContent).toContain(F2_NOTIONAL_A);
    expect(notionalCell(F2_KEY_B).textContent).toContain(F2_NOTIONAL_B);

    // (2) The headline SCENARIO AUM — the denominator every per-row USD cell
    // is `Math.round(weight × AUM)` of. Pre-fix this summed EVERY holding
    // toggle in the draft (defaultDraftFromHoldings seeds them all true), so it
    // read the custody total while the notionals above read the modelled book:
    // one row, two dollar figures, 11.5× apart.
    expect(aumField().value).toBe(String(F2_MODELLED_BOOK));

    // (3) THE INVARIANT, stated as arithmetic on the two numbers above rather
    // than as a restatement of either: the rows add up to the book.
    expect(30_000 + 10_000).toBe(Number(aumField().value));

    // (4) The discriminating negative. Without the narrowing this is exactly
    // what the field showed.
    expect(aumField().value).not.toBe(String(F2_CUSTODY_BOOK));
  });

  it("F2: a WHOLE book is untouched — when every eligible key contributes, the AUM is the full $460,000 and no modelled-set note is shown", () => {
    // The over-correction falsifier: a fix that simply shrank the AUM (or
    // hard-coded a narrowing) turns this RED. Same fixture, same holdings — only
    // the contributing set changes.
    renderF2(f2Payload(F2_ALL_KEYS));

    expect(aumField().value).toBe(String(F2_CUSTODY_BOOK));
    expect(
      screen.queryByTestId("scenario-aum-modelled-note"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("scenario-partial-book-note"),
    ).not.toBeInTheDocument();
  });

  it("F2: the narrowed AUM is DISCLOSED next to the field — 'Models 2 of 4 keys', muted, and absent in blank mode", () => {
    renderF2(f2Payload());

    const note = screen.getByTestId("scenario-aum-modelled-note");
    // Typed out, not imported: an oracle that reads the source's own string
    // would pass against any string.
    expect(note.textContent).toBe(
      "Models 2 of 4 keys — the ones with a return series and capital in your allocation.",
    );
    // Steady-state disclosure, matching the sibling partial-book note's voice:
    // muted, never amber, never an alert.
    expect(note.className).toContain("text-text-muted");
    expect(note.className).not.toMatch(/warning|amber|danger|destructive/i);
    expect(note).not.toHaveAttribute("role");

    // 194 D-08: in book mode the figure is the MODELLED book, and its label
    // says so, beside the Models-N-of-M note.
    const aumLabel = () => document.querySelector('label[for="scenario-aum"]');
    expect(aumLabel()?.textContent).toBe("Modelled equity (USD)");

    // Blank mode has no key basis to disclose — the AUM there is whatever the
    // allocator typed, and the typed input keeps its own label.
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(
      screen.queryByTestId("scenario-aum-modelled-note"),
    ).not.toBeInTheDocument();
    expect(aumLabel()?.textContent).toBe("SCENARIO AUM (USD)");
  });

  // -------------------------------------------------------------------------
  // F4 — the AUM refusal is visible
  // -------------------------------------------------------------------------
  it("F4: an invalid Scenario AUM surfaces a cause-accurate banner naming the accepted range — not a console.warn and a silent snap-back", () => {
    renderF2(f2Payload());
    // Pre-condition: no banner, and the field holds the modelled book.
    expect(screen.queryByTestId("scenario-commit-error")).not.toBeInTheDocument();
    expect(aumField().value).toBe(String(F2_MODELLED_BOOK));

    fireEvent.change(aumField(), { target: { value: "-5" } });
    fireEvent.blur(aumField());

    const banner = screen.getByTestId("scenario-commit-error");
    expect(banner.textContent).toBe(
      "Invalid scenario AUM — enter a positive amount under $1,000,000,000,000. The previous value was kept.",
    );
    // The pre-existing half of the behaviour is intact: the field never
    // displays a number the draft does not hold.
    expect(aumField().value).toBe(String(F2_MODELLED_BOOK));
  });

  it("F4: a ZERO AUM gets its own sentence — a zero is a claim, not the same defect as a malformed number", () => {
    renderF2(f2Payload());

    fireEvent.change(aumField(), { target: { value: "0" } });
    fireEvent.blur(aumField());

    expect(screen.getByTestId("scenario-commit-error").textContent).toBe(
      "Scenario AUM must be greater than $0 — a zero size cannot be allocated. The zero was not applied.",
    );
  });

  /**
   * 151 red-team K1 — THE REFUSAL MAY NOT INSTRUCT AN ACTION THE CODE CANNOT
   * PERFORM.
   *
   * The zero arm used to end "Clear the field instead to leave it unset." No
   * caller of `setManualAum(undefined)` exists anywhere in `src/`: the blank
   * arm of `commitAumInput` only snaps the text back to the committed value,
   * deliberately, because that is what makes "a benign focus→blur of an empty
   * field commits nothing" (WR-04) hold. So the sentence was false in exactly
   * the state an allocator would act on it from — book mode with a committed
   * manual override they want to remove — and merely harmless in the never-set
   * blank state it happened to be written for.
   *
   * This test pins BOTH halves so the sentence cannot come back:
   *   1. the mechanism — clearing a field holding a committed override does NOT
   *      unset it, so any future re-added "clear it" instruction is provably a
   *      lie at the moment it is added; and
   *   2. the copy — the message names the rule and what happened, and instructs
   *      no clearing.
   *
   * ⚠️ If the missing capability is ever built (a real "clear the override"
   * path back to the derived live-holdings size), assertion (1) is the one that
   * SHOULD go red — and at that point restoring the instruction is correct.
   * Assertion (1) failing is therefore a prompt to re-read this block, not a
   * flake to silence.
   */
  it("F4/K1: clearing a committed manual AUM does NOT unset it — so the zero refusal must not tell the allocator to clear the field", () => {
    renderF2(f2Payload());
    // Precondition: the field is seeded with the DERIVED modelled book, and
    // nothing manual has been committed.
    expect(aumField().value).toBe(String(F2_MODELLED_BOOK));
    expect(
      vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.manualAumUsd,
    ).toBeUndefined();

    // Commit a manual override — the state the dropped sentence addressed.
    fireEvent.change(aumField(), { target: { value: "500000" } });
    fireEvent.blur(aumField());
    expect(aumField().value).toBe("500000");
    expect(
      vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.manualAumUsd,
    ).toBe(500_000);

    // (1) Now do what the old copy told them to do: clear the field and blur.
    fireEvent.change(aumField(), { target: { value: "" } });
    fireEvent.blur(aumField());

    // …and the override is untouched. The field re-displays it, the draft still
    // holds it, and it is still on the commit body. "Leave it unset" did not
    // happen and cannot happen through this control.
    expect(aumField().value).toBe("500000");
    expect(
      vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.manualAumUsd,
    ).toBe(500_000);
    // The override note is the user-visible proof the override survived.
    expect(
      screen.getByTestId("scenario-aum-override-note"),
    ).toBeInTheDocument();

    // (2) Given (1), the zero refusal may not point at that non-existent
    // remedy. Typed out rather than imported: an oracle that read the source's
    // own string would pass against any string, including the false one.
    fireEvent.change(aumField(), { target: { value: "0" } });
    fireEvent.blur(aumField());
    const banner = screen.getByTestId("scenario-commit-error");
    expect(banner.textContent).toBe(
      "Scenario AUM must be greater than $0 — a zero size cannot be allocated. The zero was not applied.",
    );
    // The specific lie, named — any rewording that again sends the allocator to
    // the field-clearing gesture (1) just proved is a no-op fails here.
    expect(banner.textContent).not.toMatch(/clear(ing)? the field/i);
    expect(banner.textContent).not.toMatch(/unset/i);
  });

  it("F4: a subsequent VALID AUM clears the banner — the refusal cannot outlive the value it described", () => {
    renderF2(f2Payload());

    fireEvent.change(aumField(), { target: { value: "-5" } });
    fireEvent.blur(aumField());
    expect(screen.getByTestId("scenario-commit-error")).toBeInTheDocument();

    fireEvent.change(aumField(), { target: { value: "75000" } });
    fireEvent.blur(aumField());

    // The banner has no dismiss control, so this is the only way it goes away.
    expect(screen.queryByTestId("scenario-commit-error")).not.toBeInTheDocument();
    expect(aumField().value).toBe("75000");
  });

  // -------------------------------------------------------------------------
  // F5 — the NOTIONAL column's accessible name
  // -------------------------------------------------------------------------
  it("F5: the DERIVED notional carries an accessible name — a screen reader hears the column, not a bare '$30K'", () => {
    renderF2(f2Payload());

    const cell = notionalCell(F2_KEY_A);
    // Non-vacuity: this really is the derived branch (a currency figure, not
    // the em-dash), which pre-fix carried NO sr-only text at all.
    expect(cell.textContent).toContain(F2_NOTIONAL_A);
    expect(cell.textContent).not.toContain("—");
    // The name, in the row's own terms. Both column-label strips are
    // aria-hidden, so this span is the only thing that says which column the
    // figure came from.
    expect(within(cell).getByText(`${F2_KEY_A} notional.`)).toBeInTheDocument();
  });

  it("F5: the EM-DASH notional keeps its cause sentence AND gains the same name — the fix covers both branches, not one", () => {
    renderF2(f2Payload());
    // Precondition: derivable while included.
    expect(notionalCell(F2_KEY_B).textContent).toContain(F2_NOTIONAL_B);

    fireEvent.click(rowSwitchF2(F2_KEY_B));

    const cell = notionalCell(F2_KEY_B);
    expect(cell.textContent).toContain("—");
    expect(within(cell).getByText(`${F2_KEY_B} notional.`)).toBeInTheDocument();
    // The pre-existing cause-accurate sentence is not displaced by the name.
    expect(
      within(cell).getByText(
        "Notional needs a blend share — this row is not in the blend",
      ),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // E1 — ONE VALUE BASIS, on a DERIVATIVES book
  //
  // F2 above closed the key-SET divergence and its fixture is deliberately
  // SPOT-only, where `value_usd` and the equity contribution are the same
  // number — so it cannot see a VALUE-basis divergence at all. The founder's
  // production book is Deribit, i.e. derivatives, where the two definitions
  // come apart by the leverage factor: `value_usd` on a derivative is the
  // NOTIONAL contract size and the equity at stake is `unrealized_pnl_usd`.
  //
  // ── THE HAND-COMPUTED BOOK (arithmetic done here, not re-derived from the
  //    component; the composer never sees these literals) ────────────────────
  //   key-A  DERIVATIVE   notional  value_usd = 900,000
  //                       equity    unrealized_pnl_usd = 30,000   ← 30× apart
  //   key-B  SPOT         value_usd = 10,000, no P&L  ⇒ equity = 10,000
  //   key-C  SPOT, NOT contributing (no series)  value_usd = 250,000
  //
  //   MODELLED book equity   = 30,000 + 10,000            =  40,000
  //   MODELLED book NOTIONAL = 900,000 + 10,000           = 910,000  ← pre-fix
  //   custody grand total    = 900,000 + 10,000 + 250,000 = 1,160,000
  //
  //   shares of the modelled book, and the 1× notional cells they produce:
  //     key-A  30,000 / 40,000 = 0.75 → 0.75 × 40,000 = 30,000 → "$30K"
  //     key-B  10,000 / 40,000 = 0.25 → 0.25 × 40,000 = 10,000 → "$10K"
  //   per-row USD cells are Math.round(weight × AUM) of the SAME two shares,
  //   so Σ row dollars must land on the same 40,000.
  //
  // The three candidate bases (40,000 / 910,000 / 1,160,000) are pairwise
  // 20×-and-more apart, so no assertion below can pass under two of them.
  // -------------------------------------------------------------------------
  const E1_KEY_DERIV = "e1-key-deriv";
  const E1_KEY_SPOT = "e1-key-spot";
  const E1_KEY_DORMANT = "e1-key-dormant";

  const E1_DERIV_NOTIONAL = 900_000;
  const E1_DERIV_EQUITY = 30_000;
  const E1_SPOT_EQUITY = 10_000;
  const E1_DORMANT_VALUE = 250_000;

  const E1_MODELLED_EQUITY = 40_000; // 30,000 + 10,000
  const E1_MODELLED_NOTIONAL = 910_000; // 900,000 + 10,000 — the pre-fix figure
  const E1_CUSTODY_TOTAL = 1_160_000;

  const E1_NOTIONAL_DERIV = "$30K";
  const E1_NOTIONAL_SPOT = "$10K";

  /** Two contributing keys — one DERIVATIVE, one SPOT — plus a dormant spot
   *  key. The spot/derivative split is the point: with a uniform holding_type
   *  the two bases coincide and every assertion below would pass vacuously. */
  function e1DerivativesPayload(): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [E1_KEY_DERIV, E1_KEY_SPOT, E1_KEY_DORMANT].map((id) =>
        winApiKey(id),
      ),
      holdingsSummary: [
        {
          ...HOLDING_BTC,
          symbol: "BTC-PERP",
          venue: "deribit",
          holding_type: "derivative" as const,
          // Notional and equity are BOTH populated and 30× apart, so a reader
          // of the wrong field produces an unmistakably wrong number.
          value_usd: E1_DERIV_NOTIONAL,
          unrealized_pnl_usd: E1_DERIV_EQUITY,
          side: "long" as const,
          api_key_id: E1_KEY_DERIV,
        },
        {
          ...HOLDING_BTC,
          symbol: "ETH",
          venue: "binance",
          holding_type: "spot" as const,
          value_usd: E1_SPOT_EQUITY,
          api_key_id: E1_KEY_SPOT,
        },
        {
          ...HOLDING_BTC,
          symbol: "SOL",
          venue: "okx",
          holding_type: "spot" as const,
          value_usd: E1_DORMANT_VALUE,
          api_key_id: E1_KEY_DORMANT,
        },
      ],
      perKeyReturnsByApiKeyId: {
        [E1_KEY_DERIV]: F2_SERIES_A,
        [E1_KEY_SPOT]: F2_SERIES_B,
      },
      perKeyDailiesGateSatisfied: false,
      eligibleApiKeyIds: [E1_KEY_DERIV, E1_KEY_SPOT, E1_KEY_DORMANT],
      allocatorEligibleApiKeyIds: [E1_KEY_DERIV, E1_KEY_SPOT, E1_KEY_DORMANT],
      contributingApiKeyIds: [E1_KEY_DERIV, E1_KEY_SPOT],
      bookEntryGateSatisfied: true,
    });
  }

  /** The rendered notional figures, parsed back to dollars. `formatUsd`
   *  renders these compactly ("$30K"), so the reader can add them up. */
  function notionalDollars(refs: string[]): number[] {
    return refs.map((ref) => {
      const text = notionalCell(ref).textContent ?? "";
      const m = /\$([\d.]+)K/.exec(text);
      expect(m).not.toBeNull();
      return Number(m![1]) * 1_000;
    });
  }

  it("E1: on a DERIVATIVES book the AUM, the per-row dollars and the notional basis are ONE number — $40,000 of equity, not $910,000 of notional", () => {
    const payload = e1DerivativesPayload();

    // Fixture self-proof (non-vacuity). Both candidate sums are computed off
    // the fixture's OWN rows and shown to differ by 22.75×, so the assertions
    // below cannot be satisfied by both.
    const notionalSum = payload.holdingsSummary
      .filter((h) => h.api_key_id !== E1_KEY_DORMANT)
      .reduce((s, h) => s + h.value_usd, 0);
    expect(notionalSum).toBe(E1_MODELLED_NOTIONAL);
    expect(E1_DERIV_EQUITY + E1_SPOT_EQUITY).toBe(E1_MODELLED_EQUITY);
    expect(E1_MODELLED_NOTIONAL - E1_MODELLED_EQUITY).toBe(870_000);
    // And the spot/derivative distinction really is present in the fixture —
    // a uniform book would make this test pass for the wrong reason.
    expect(new Set(payload.holdingsSummary.map((h) => h.holding_type))).toEqual(
      new Set(["derivative", "spot"]),
    );

    renderF2(payload);

    // (1) The NOTIONAL column — `share × totalBookEquity × L`, the basis that
    // was already equity-defined and is therefore the FIXED reference.
    expect(notionalCell(E1_KEY_DERIV).textContent).toContain(
      E1_NOTIONAL_DERIV,
    );
    expect(notionalCell(E1_KEY_SPOT).textContent).toContain(E1_NOTIONAL_SPOT);

    // (2) The headline SCENARIO AUM. Pre-fix this summed `value_usd`, so the
    // derivative's leveraged notional went in whole and the field read
    // $910,000 while the notionals above described a $40,000 book.
    expect(aumField().value).toBe(String(E1_MODELLED_EQUITY));

    // (3) THE INVARIANT, as arithmetic over the two columns rather than a
    // restatement of either: the per-row notionals add up to the headline AUM.
    // The per-row DOLLAR column is `Math.round(weight × scenarioAum)` off this
    // very AUM (ScenarioComposer.tsx `renderDollarInput`), so pinning the AUM
    // pins that column too — it renders only on ADDED rows, and this fixture
    // has none.
    expect(
      notionalDollars([E1_KEY_DERIV, E1_KEY_SPOT]).reduce((a, b) => a + b, 0),
    ).toBe(Number(aumField().value));
    expect(Number(aumField().value)).toBe(E1_DERIV_EQUITY + E1_SPOT_EQUITY);

    // (5) The discriminating negatives — the two figures the other bases give.
    expect(aumField().value).not.toBe(String(E1_MODELLED_NOTIONAL));
    expect(aumField().value).not.toBe(String(E1_CUSTODY_TOTAL));
  });

  it("E1: a SPOT-only book is byte-unchanged — the two definitions coincide there, so the fix must move nothing", () => {
    // The over-correction falsifier. Same F2 fixture, all spot: if the rebase
    // had reached for `unrealized_pnl_usd` unconditionally (null on spot ⇒ 0),
    // this AUM would collapse to 0 and the whole surface would go em-dash.
    renderF2(f2Payload());
    expect(aumField().value).toBe(String(F2_MODELLED_BOOK));
    expect(
      notionalDollars([F2_KEY_A, F2_KEY_B]).reduce((a, b) => a + b, 0),
    ).toBe(F2_MODELLED_BOOK);
  });
});

// ---------------------------------------------------------------------------
// Phase 167.1 AUMTRUST — the headline AUM says when it includes holdings from
// keys needing attention.
//
// Founder decision 2026-09-22, binding: KEEP THE TOTAL AND FLAG IT. A holding
// from a key whose sync is untrusted (`sign_in_failed`, `revoked`) stays in the
// SCENARIO AUM field's live total, and a muted sentence beside the field names
// how many of those dollars come from such keys. Excluding them was rejected: a
// password rotation would then read as an AUM loss.
//
// This block carries the tracer case (State A). Plan 03 extends it with State B
// (the override note), every absence state, and the component half of D-06.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — AUMTRUST (Phase 167.1)", () => {
  const AT_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
  );
  // Distinct series per key, for the same reason F2 gives: identical series
  // would let a wrong key set pass by coincidence.
  const AT_SERIES_A = AT_DATES.map((date, i) => ({
    date,
    value: [0.004, -0.001, 0.002, 0.0005][i % 4],
  }));
  const AT_SERIES_B = AT_DATES.map((date, i) => ({
    date,
    value: [-0.012, 0.021, -0.006, 0.017][i % 4],
  }));

  // Synthetic identifiers only — the repo and `.planning/` are public.
  const AT_KEY_TRUSTED = "aumtrust-key-a";
  const AT_KEY_SIGN_IN_FAILED = "aumtrust-key-b";
  /** The D-06 pin's key. Its own id, so the name says the status it carries. */
  const AT_KEY_REVOKED = "aumtrust-key-d";
  const AT_ALL_KEYS = [AT_KEY_TRUSTED, AT_KEY_SIGN_IN_FAILED];

  // ── THE HAND-COMPUTED BOOK ────────────────────────────────────────────────
  //   trusted        (key-a, spot)   480,000
  //   sign_in_failed (key-b, spot)    12,345
  //   live total                     492,345   ← the field, unchanged by 167.1
  //   total − untrusted              480,000   ← the REJECTED alternative
  // The ~39× gap between the two holdings keeps a basis or set mix-up far
  // outside any rounding slack. SPOT holdings, so each equity contribution IS
  // its `value_usd` and the fixture's arithmetic is the reader's arithmetic.
  const AT_TRUSTED_USD = 480_000;
  const AT_UNTRUSTED_USD = 12_345;
  const AT_LIVE_TOTAL = 492_345;
  const AT_TOTAL_MINUS_UNTRUSTED = 480_000;

  /** Two contributing keys, the second `sign_in_failed`. Each holding carries
   *  its OWN (venue, symbol, holding_type) triple: `holdingByRef` keys on that
   *  triple, not on the key, so a shared triple would collapse two holdings
   *  into one map entry and one of them would silently vanish from the sum. */
  function atPayload(): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [
        winApiKey(AT_KEY_TRUSTED),
        { ...winApiKey(AT_KEY_SIGN_IN_FAILED), sync_status: "sign_in_failed" },
      ],
      holdingsSummary: [
        {
          ...HOLDING_BTC,
          venue: "binance",
          symbol: "AUMTRUST-A",
          holding_type: "spot" as const,
          value_usd: AT_TRUSTED_USD,
          api_key_id: AT_KEY_TRUSTED,
        },
        {
          ...HOLDING_BTC,
          venue: "okx",
          symbol: "AUMTRUST-B",
          holding_type: "spot" as const,
          value_usd: AT_UNTRUSTED_USD,
          api_key_id: AT_KEY_SIGN_IN_FAILED,
        },
      ],
      perKeyReturnsByApiKeyId: {
        [AT_KEY_TRUSTED]: AT_SERIES_A,
        [AT_KEY_SIGN_IN_FAILED]: AT_SERIES_B,
      },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: [...AT_ALL_KEYS],
      allocatorEligibleApiKeyIds: [...AT_ALL_KEYS],
      contributingApiKeyIds: [...AT_ALL_KEYS],
      bookEntryGateSatisfied: true,
    });
  }

  function renderAt(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function aumField(): HTMLInputElement {
    return screen.getByTestId("scenario-aum-input") as HTMLInputElement;
  }

  /** One key and its one holding, for the state-by-state cases (plan 03). */
  interface AtKeySpec {
    id: string;
    status: string | null;
    venue: string;
    symbol: string;
    /** Spot holding: its `value_usd` IS its equity contribution. */
    spotUsd?: number;
    /** Derivative holding: its equity contribution is `unrealized_pnl_usd`.
     *  `value_usd` is a far-away notional, so a wrong-field read shows.
     *  `null` is a derivative whose P&L the venue did not report. */
    derivPnlUsd?: number | null;
    /** Defaults true. False drops the key from `contributingApiKeyIds` and
     *  gives it no return series. */
    contributing?: boolean;
    /** Defaults true. False drops the key from BOTH eligibility sets (and
     *  therefore from the contributing set too). */
    eligible?: boolean;
    /** Phase 167.1.1 D-02. Defaults null (connected). A timestamp makes the
     *  key soft-disconnected, whatever its `status`. */
    disconnectedAt?: string | null;
    /** Phase 167.2.1.1.1.1 D-07. The spot holding's stored mark. Left unset it
     *  keeps `HOLDING_BTC`'s positive mark (a priced row); `0` or `null` makes
     *  the row a price gap (a quantity of 1 with no usable mark). */
    markPriceUsd?: number | null;
  }

  /** A book built from `AtKeySpec`s. Every spec carries its OWN
   *  (venue, symbol), so each holding has a distinct `buildHoldingRef` triple
   *  (see `atPayload`); each case asserts that as its self-proof. */
  function atBook(specs: AtKeySpec[]): MyAllocationDashboardPayload {
    const eligible = specs.filter((s) => s.eligible !== false).map((s) => s.id);
    const contributing = specs
      .filter((s) => s.eligible !== false && s.contributing !== false)
      .map((s) => s.id);
    return makePayload({
      apiKeys: specs.map((s) => ({
        ...winApiKey(s.id),
        sync_status: s.status,
        disconnected_at: s.disconnectedAt ?? null,
      })),
      holdingsSummary: specs.map((s) =>
        s.derivPnlUsd !== undefined
          ? {
              ...HOLDING_BTC,
              venue: s.venue,
              symbol: s.symbol,
              holding_type: "derivative" as const,
              value_usd: 900_000,
              unrealized_pnl_usd: s.derivPnlUsd,
              side: "long" as const,
              api_key_id: s.id,
            }
          : {
              ...HOLDING_BTC,
              venue: s.venue,
              symbol: s.symbol,
              holding_type: "spot" as const,
              value_usd: s.spotUsd ?? 0,
              api_key_id: s.id,
              ...(s.markPriceUsd !== undefined
                ? { mark_price_usd: s.markPriceUsd }
                : {}),
            },
      ),
      perKeyReturnsByApiKeyId: Object.fromEntries(
        contributing.map((id, i) => [
          id,
          i % 2 === 0 ? AT_SERIES_A : AT_SERIES_B,
        ]),
      ),
      perKeyDailiesGateSatisfied: contributing.length === eligible.length,
      eligibleApiKeyIds: eligible,
      allocatorEligibleApiKeyIds: eligible,
      contributingApiKeyIds: contributing,
      bookEntryGateSatisfied: contributing.length > 0,
    });
  }

  /** Fixture self-proof: no two holdings share a triple, so none collapses
   *  out of `holdingByRef` and silently vanishes from the sum. */
  function expectDistinctTriples(payload: MyAllocationDashboardPayload) {
    expect(new Set(payload.holdingsSummary.map(buildHoldingRef)).size).toBe(
      payload.holdingsSummary.length,
    );
  }

  /** A COMMITTED manual AUM: a change, then the blur that commits it. */
  function commitAum(value: string) {
    const el = aumField();
    fireEvent.change(el, { target: { value } });
    fireEvent.blur(el);
  }

  // ── THE STATE B BOOK ──────────────────────────────────────────────────────
  //   trusted        (key-a, spot)   37,655
  //   untrusted      (key-b, spot)   12,345
  //   live total                     50,000   ← what the override note quotes
  //   committed manual override      75,000   ← what the field then shows
  const AT_B_TRUSTED_USD = 37_655;
  const AT_B_UNTRUSTED_USD = 12_345;
  const AT_B_LIVE_TOTAL = 50_000;
  function atStateBBook(
    secondKeyStatus: string | null = "sign_in_failed",
  ): MyAllocationDashboardPayload {
    return atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: secondKeyStatus,
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: AT_B_UNTRUSTED_USD,
      },
    ]);
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("AUMTRUST tracer (D-02/D-03, D-15 pin 1): a sign_in_failed holding stays in the SCENARIO AUM field and the field says so — 'Includes $12,345 from keys needing attention.'", () => {
    const payload = atPayload();

    // Fixture self-proof (non-vacuity). (1) Every holding has a distinct
    // triple, so none collapses out of `holdingByRef`. (2) The hand-typed
    // total is the arithmetic of the two holdings. (3) The rejected
    // alternative really is a different number from the kept total, so the
    // discriminating negative below cannot pass under both.
    expect(new Set(payload.holdingsSummary.map(buildHoldingRef)).size).toBe(
      payload.holdingsSummary.length,
    );
    expect(AT_TRUSTED_USD + AT_UNTRUSTED_USD).toBe(AT_LIVE_TOTAL);
    expect(AT_LIVE_TOTAL - AT_UNTRUSTED_USD).toBe(AT_TOTAL_MINUS_UNTRUSTED);
    expect(AT_TOTAL_MINUS_UNTRUSTED).not.toBe(AT_LIVE_TOTAL);

    renderAt(payload);

    // D-03 / D-15 pin 1 — the untrusted holding is STILL COUNTED. The field
    // shows the same total it showed before this phase.
    expect(aumField().value).toBe(String(AT_LIVE_TOTAL));
    // The discriminating negative: dropping the untrusted holding is the
    // alternative the founder rejected, and it must not be reachable by
    // accident.
    expect(aumField().value).not.toBe(String(AT_TOTAL_MINUS_UNTRUSTED));

    // D-02 — exactly ONE disclosure for the one number (D-08), and its text is
    // typed out here, never built from the noun constant or the formatter: an
    // oracle that reads the source's own string would pass against any string.
    const notes = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe(
      "Includes $12,345 from keys needing attention.",
    );
  });

  it("AUMTRUST State B (D-08/D-18): a committed override moves the disclosure INTO the override note, as a clause on the live total it quotes — one marker, never two", () => {
    const payload = atStateBBook();
    expectDistinctTriples(payload);
    expect(AT_B_TRUSTED_USD + AT_B_UNTRUSTED_USD).toBe(AT_B_LIVE_TOTAL);
    renderAt(payload);
    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));

    commitAum("75000");

    // The field now shows the allocator's own number, so a standalone
    // "Includes …" beside it would read as qualifying the MANUAL value, which
    // is false. The disclosure follows the live total into the note.
    expect(aumField().value).toBe("75000");
    const note = screen.getByTestId("scenario-aum-override-note");
    expect(note.textContent).toBe(
      "Overrides modelled equity $50,000, which includes $12,345 from keys needing attention.",
    );
    // D-08: exactly ONE marker for the one number, and it is the nested one.
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "includes $12,345 from keys needing attention",
    );
    expect(
      markers[0].closest('[data-testid="scenario-aum-override-note"]'),
    ).toBe(note);
  });

  it("AUMTRUST State B regression (UI-SPEC § 1): with no untrusted holding the override note is byte-identical to today and no marker exists", () => {
    // Same book, second key trusted: the one difference from the State B case.
    const payload = atStateBBook(null);
    expectDistinctTriples(payload);
    renderAt(payload);
    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));

    commitAum("75000");

    expect(screen.getByTestId("scenario-aum-override-note").textContent).toBe(
      "Overrides modelled equity $50,000.",
    );
    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
  });

  it("170.4 D-08: two live keys holding ONE venue:symbol:type are both summed — SCENARIO AUM 65,000 (40,000 + 25,000), the second key's row is never overwritten, and the sign_in_failed key's 25,000 is the disclosed part", () => {
    // Both rows share ONE scope ref (binance:AUMTRUST-A:spot). Before D-08 the
    // composer kept the last row per ref, so the field read 25,000.
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: 40_000,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: "sign_in_failed",
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: 25_000,
      },
    ]);
    // Fixture self-proof: the two rows really share one triple.
    expect(new Set(payload.holdingsSummary.map(buildHoldingRef)).size).toBe(1);
    expect(payload.holdingsSummary).toHaveLength(2);
    renderAt(payload);
    expect(aumField().value).toBe("65000");
    expect(
      screen.getByTestId("scenario-aum-untrusted-note").textContent,
    ).toBe("Includes $25,000 from keys needing attention.");
  });

  it("AUMTRUST placement follows the COMMITTED value (RESEARCH Pitfall 3): typing without a blur neither moves nor removes the marker", () => {
    const payload = atStateBBook();
    expectDistinctTriples(payload);
    renderAt(payload);

    // Mid-typing: the field text is the allocator's, but nothing is committed,
    // so the marker stays standalone (State A) and no override note exists.
    fireEvent.change(aumField(), { target: { value: "75000" } });
    expect(aumField().value).toBe("75000");
    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
    const typing = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(typing).toHaveLength(1);
    expect(typing[0].textContent).toBe(
      "Includes $12,345 from keys needing attention.",
    );
    expect(
      typing[0].closest('[data-testid="scenario-aum-override-note"]'),
    ).toBeNull();

    // The blur commits, and only then does the marker move (State B).
    fireEvent.blur(aumField());
    const committed = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(committed).toHaveLength(1);
    expect(committed[0].textContent).toBe(
      "includes $12,345 from keys needing attention",
    );
    expect(
      committed[0].closest('[data-testid="scenario-aum-override-note"]'),
    ).not.toBeNull();
  });

  // ── The absence states (UI-SPEC § 1 states 1, 2, 4, 6, 7), the count gate,
  //    pin 4, the tone and the component half of D-06 ─────────────────────────

  /** The manual override as the commit boundary sees it: `undefined` means no
   *  manual value is committed. Used as the non-vacuity check that a commit
   *  really landed before asserting where the marker is (or is not). */
  function atManualAumOnWire(): number | undefined {
    return vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.manualAumUsd;
  }

  // ── THE LIVE ≤ 0 BOOK ─────────────────────────────────────────────────────
  //   trusted        (key-a, derivative, unrealized)  -5,000
  //   sign_in_failed (key-b, spot)                      1,000
  //   live total                                       -4,000   ← not on screen
  // An untrusted holding IS summed here, so only the "is the live total on
  // screen?" half of the gate keeps the marker away.
  function atNonPositiveBook(): MyAllocationDashboardPayload {
    return atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "deribit",
        symbol: "AUMTRUST-A-PERP",
        derivPnlUsd: -5_000,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: "sign_in_failed",
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: 1_000,
      },
    ]);
  }

  it("AUMTRUST absent, state 1 (blank slate): switching to Blank slate removes the marker — the AUM is the allocator's own and has no key basis", () => {
    const payload = atPayload();
    expectDistinctTriples(payload);
    renderAt(payload);
    // Non-vacuity: the same book in book mode DOES carry the marker.
    expect(screen.getAllByTestId("scenario-aum-untrusted-note")).toHaveLength(1);

    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(
      screen.getByRole("radio", { name: /Blank slate/i }),
    ).toHaveAttribute("aria-checked", "true");

    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
  });

  it("AUMTRUST absent, state 2 (D-15 pin 3): an all-trusted book renders NO marker element — never an 'Includes $0' claim when no untrusted holding exists", () => {
    const payload = atStateBBook(null);
    expectDistinctTriples(payload);
    renderAt(payload);
    // The live total IS on screen, so only the count gate keeps the marker away.
    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));

    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
    expect(screen.queryByText(/keys needing attention/i)).toBeNull();
  });

  // ⛔ D-18 REOPENED 2026-09-24 by the founder ("Reopen, show the marker"):
  // whenever the figure on screen includes untrusted dollars, the marker
  // shows. This case used to pin state 4 as ABSENT (review WR-04 recorded the
  // vanishing marker as a known limit); it now pins State C, flipped
  // deliberately, not drifted.
  it("AUMTRUST state 4, State C (D-18 REOPENED, review WR-04): the field is blank because the live total is <= 0, and the hint now names that total and the untrusted part of it — the marker does not vanish", () => {
    const payload = atNonPositiveBook();
    expectDistinctTriples(payload);
    renderAt(payload);

    // The field is still blank and still asks for a value (D-03: the number
    // and its refusal are unchanged; only the disclosure moved).
    expect(aumField().value).toBe("");
    const hint = screen.getByTestId("scenario-aum-required-note");
    expect(hint.textContent).toBe(
      "Required to size and commit. The modelled equity is -$4,000, which includes $1,000 from keys needing attention.",
    );
    // D-08: ONE marker, nested in the hint as a clause on the total it names.
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "includes $1,000 from keys needing attention",
    );
    expect(markers[0].closest('[data-testid="scenario-aum-required-note"]')).toBe(
      hint,
    );
    expect(markers[0].hasAttribute("class")).toBe(false);
    // The blank field's accessible description is the hint that explains it.
    expect(aumField()).toHaveAccessibleDescription(
      "Required to size and commit. The modelled equity is -$4,000, which includes $1,000 from keys needing attention.",
    );
  });

  it("AUMTRUST state 4 regression (D-18 REOPENED): with no untrusted holding the blank-field hint is byte-identical to before and the input carries no description", () => {
    const base = atNonPositiveBook();
    const payload: MyAllocationDashboardPayload = {
      ...base,
      apiKeys: base.apiKeys.map((k) => ({ ...k, sync_status: null })),
    };
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe("");
    expect(screen.getByTestId("scenario-aum-required-note").textContent).toBe(
      "Required to size and commit.",
    );
    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
    expect(aumField().hasAttribute("aria-describedby")).toBe(false);
  });

  // ⛔ D-18 REOPENED 2026-09-24 (review IN-06): this case used to pin state 6
  // as ABSENT. The number on screen then IS the live total, so it now pins
  // State A beside the field, flipped deliberately.
  it("AUMTRUST state 6 (D-18 REOPENED, review IN-06): a committed manual value EQUAL to the live total renders no override note, and the field — which then shows the live total — carries State A", () => {
    const payload = atStateBBook();
    expectDistinctTriples(payload);
    renderAt(payload);
    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));

    // Select-all → delete → retype, then blur: React's value tracker swallows a
    // change to the value already in the DOM (see the 151 WR-04 note above), so
    // a single change to "50000" would commit nothing and test a bare blur.
    const el = aumField();
    fireEvent.change(el, { target: { value: "" } });
    fireEvent.change(el, { target: { value: "50000" } });
    fireEvent.blur(el);
    // Non-vacuity: a manual value really is committed, and equals the live one.
    expect(atManualAumOnWire()).toBe(AT_B_LIVE_TOTAL);

    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Includes $12,345 from keys needing attention.",
    );
    expect(aumField()).toHaveAccessibleDescription(
      "Includes $12,345 from keys needing attention.",
    );
  });

  it("AUMTRUST absent, state 7 (D-18): a committed manual value with a live total <= 0 renders no override note and no marker", () => {
    const payload = atNonPositiveBook();
    expectDistinctTriples(payload);
    renderAt(payload);

    commitAum("75000");
    expect(atManualAumOnWire()).toBe(75_000);
    expect(aumField().value).toBe("75000");

    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
  });

  it("AUMTRUST D-07: the gate is the untrusted COUNT, not the amount — a lone untrusted derivative with negative unrealized P&L renders its signed amount", () => {
    // trusted spot 50,000 keeps the live total > 0 (48,765.4); the only
    // untrusted holding is a derivative whose equity is -1,234.6. The
    // derivative gets its OWN venue/symbol so its triple differs.
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: 50_000,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: "sign_in_failed",
        venue: "deribit",
        symbol: "AUMTRUST-B-PERP",
        derivPnlUsd: -1_234.6,
      },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    // Hyphen-minus, as the composer's whole-dollar renderer emits it.
    expect(markers[0].textContent).toBe(
      "Includes -$1,235 from keys needing attention.",
    );
  });

  it("AUMTRUST review IN-02: the disclosed part may EXCEED the total it qualifies — a trusted losing derivative beside an untrusted spot holding prints $5,000 beside 1000, unclamped (D-07: amount <= total is not an invariant)", () => {
    //   trusted        (key-a, derivative, unrealized)  -4,000
    //   sign_in_failed (key-b, spot)                      5,000
    //   live total                                        1,000
    // Pinned so a later "clamp the part to the whole" change is deliberate:
    // clamping would under-state the dollars from keys needing attention.
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "deribit",
        symbol: "AUMTRUST-A-PERP",
        derivPnlUsd: -4_000,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: "sign_in_failed",
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: 5_000,
      },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe("1000");
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Includes $5,000 from keys needing attention.",
    );
  });

  // ⛔ D-06 answered (b) 2026-09-24: this case used to end "and renders no
  // marker". Pin 4 is unchanged (the key adds nothing to the field or to the
  // includes amount); what changed is that D-20's $Y now renders, so the
  // excluded holding is named instead of silently absent.
  it("AUMTRUST D-15 pin 4 (component): a sign_in_failed key that is allocator-eligible but NOT contributing adds nothing to the field or the includes amount, and D-06 (b) names it as excluded", () => {
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_TRUSTED_USD,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: "sign_in_failed",
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: AT_UNTRUSTED_USD,
        contributing: false,
      },
    ]);
    expectDistinctTriples(payload);
    // Fixture self-proof: the key IS allocator-eligible and is NOT contributing.
    expect(payload.allocatorEligibleApiKeyIds).toContain(AT_KEY_SIGN_IN_FAILED);
    expect(payload.contributingApiKeyIds).not.toContain(AT_KEY_SIGN_IN_FAILED);
    renderAt(payload);

    // The field is the modelled book only: 480,000, not 492,345.
    expect(aumField().value).toBe(String(AT_TRUSTED_USD));
    expect(aumField().value).not.toBe(String(AT_LIVE_TOTAL));
    // No includes part (nothing untrusted is summed); the excludes part only.
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $12,345 from keys needing attention.",
    );
  });

  it("AUMTRUST tone (D-09, UI-SPEC U-01): State A is muted steady-state text with no role, no aria-live and no warning colour", () => {
    renderAt(atPayload());
    const marker = screen.getByTestId("scenario-aum-untrusted-note");
    const cls = marker.getAttribute("class") ?? "";
    expect(cls).toContain("text-xs");
    expect(cls).toContain("text-text-muted");
    expect(cls).not.toMatch(/warning|amber|danger|destructive|accent/i);
    expect(marker.hasAttribute("role")).toBe(false);
    expect(marker.hasAttribute("aria-live")).toBe(false);
  });

  it("AUMTRUST tone (D-09): State B's nested marker carries no class of its own and inherits the override note's muted voice", () => {
    renderAt(atStateBBook());
    commitAum("75000");

    const marker = screen.getByTestId("scenario-aum-untrusted-note");
    expect(marker.hasAttribute("class")).toBe(false);
    expect(marker.hasAttribute("role")).toBe(false);
    expect(marker.hasAttribute("aria-live")).toBe(false);
    const note = marker.closest(
      '[data-testid="scenario-aum-override-note"]',
    ) as HTMLElement | null;
    expect(note).not.toBeNull();
    const cls = note?.getAttribute("class") ?? "";
    expect(cls).toContain("text-text-muted");
    expect(cls).not.toMatch(/warning|amber|danger|destructive|accent/i);
    expect(note?.hasAttribute("role")).toBe(false);
    expect(note?.hasAttribute("aria-live")).toBe(false);
  });

  it("AUMTRUST review WR-03 (167.1.1.2 D-06): an untrusted derivative with no reported P&L is left out of the total and of the untrusted part, named by the left-out sentence and never shown as a known $0 — in State A and inside the override note", () => {
    // trusted spot 37,655 + sign_in_failed spot 12,345 + sign_in_failed
    // derivative with a null P&L (left out of the total AND of every includes
    // part, 167.1.1.2 D-06 / UI-SPEC U-05) = 50,000, unchanged (D-03).
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: "sign_in_failed",
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: AT_B_UNTRUSTED_USD,
      },
      {
        id: "aumtrust-key-c",
        status: "sign_in_failed",
        venue: "deribit",
        symbol: "AUMTRUST-C-PERP",
        derivPnlUsd: null,
      },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);
    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));

    const stateA = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(stateA).toHaveLength(1);
    expect(stateA[0].textContent).toBe(
      "Includes $12,345 from keys needing attention.",
    );
    // 167.1.1.2 D-06: the derivative is named, once, by the founder's sentence.
    const missingA = screen.getAllByTestId("scenario-aum-pnl-missing-note");
    expect(missingA).toHaveLength(1);
    expect(missingA[0].textContent).toBe(
      "1 derivative without reported P&L left out.",
    );
    expect(
      stateA[0].compareDocumentPosition(missingA[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    commitAum("75000");
    expect(screen.getByTestId("scenario-aum-override-note").textContent).toBe(
      "Overrides modelled equity $50,000, which includes $12,345 from keys needing attention. 1 derivative without reported P&L left out.",
    );
    expect(screen.getAllByTestId("scenario-aum-untrusted-note")).toHaveLength(1);
    expect(screen.getAllByTestId("scenario-aum-pnl-missing-note")).toHaveLength(1);
  });

  // ── THE MISSING-KEY BOOK (review WR-05) ──────────────────────────────────
  // A payload asserting book entry with an EMPTY contributing set (the degrade
  // branch, the one place such a holding is summed), and a third holding whose
  // key is absent from apiKeys (the key list dropped it).
  //
  // ⚠️ Review round 2 IN-06: SSR CANNOT EMIT THIS PAYLOAD. In production
  // `bookEntryGateSatisfied === contributingApiKeyIds.length > 0`, so
  // `bookEntryGateSatisfied: true` beside an empty contributing set never
  // arrives. The cases built on this book pin a GUARD for a payload that
  // breaks that invariant (the flag is read, not re-derived), not a state an
  // allocator can reach today. Read a failure here as "the degrade branch
  // stopped failing loud", not as a production regression.
  const AT_KEY_MISSING = "aumtrust-key-h";
  function atMissingKeyBook(
    secondKeyStatus: string | null,
  ): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [
        winApiKey(AT_KEY_TRUSTED),
        { ...winApiKey(AT_KEY_SIGN_IN_FAILED), sync_status: secondKeyStatus },
      ],
      holdingsSummary: [
        {
          ...HOLDING_BTC,
          venue: "binance",
          symbol: "AUMTRUST-A",
          holding_type: "spot" as const,
          value_usd: AT_TRUSTED_USD,
          api_key_id: AT_KEY_TRUSTED,
        },
        {
          ...HOLDING_BTC,
          venue: "okx",
          symbol: "AUMTRUST-B",
          holding_type: "spot" as const,
          value_usd: AT_UNTRUSTED_USD,
          api_key_id: AT_KEY_SIGN_IN_FAILED,
        },
        {
          ...HOLDING_BTC,
          venue: "kraken",
          symbol: "AUMTRUST-H",
          holding_type: "spot" as const,
          value_usd: 4_444,
          api_key_id: AT_KEY_MISSING,
        },
      ],
      perKeyReturnsByApiKeyId: {
        [AT_KEY_TRUSTED]: AT_SERIES_A,
        [AT_KEY_SIGN_IN_FAILED]: AT_SERIES_B,
      },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: [...AT_ALL_KEYS],
      allocatorEligibleApiKeyIds: [...AT_ALL_KEYS],
      contributingApiKeyIds: [],
      bookEntryGateSatisfied: true,
    });
  }

  it("AUMTRUST review WR-05: a summed holding whose key is missing from apiKeys is disclosed as from a key with an unknown sync status — never read as trusted — and logged", () => {
    // The degrade branch (a payload asserting book entry with an EMPTY
    // contributing set) is the one place such a holding is summed.
    //   trusted        (key-a, spot)            480,000
    //   sign_in_failed (key-b, spot)             12,345
    //   key missing from apiKeys (spot)           4,444
    //   live total                              496,789
    const payload = atMissingKeyBook("sign_in_failed");
    expectDistinctTriples(payload);
    // Fixture self-proof: the third key really is absent from apiKeys.
    expect(payload.apiKeys.map((k) => k.id)).not.toContain(AT_KEY_MISSING);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderAt(payload);

      // D-03: the total is unchanged — the missing-key holding stays in.
      expect(aumField().value).toBe("496789");
      const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
      expect(markers).toHaveLength(1);
      expect(markers[0].textContent).toBe(
        "Includes $12,345 from keys needing attention and $4,444 from keys with an unknown sync status.",
      );
      expect(
        errSpy.mock.calls.some((c) =>
          String(c[0]).includes("missing from the key list"),
        ),
      ).toBe(true);
      // Review round 2 IN-02: the log carries a count, never a key id — not
      // the missing key's, nor either listed key's.
      const logged = errSpy.mock.calls.flat().map(String).join(" ");
      for (const keyId of [AT_KEY_MISSING, AT_KEY_TRUSTED, AT_KEY_SIGN_IN_FAILED]) {
        expect(logged).not.toContain(keyId);
      }
    } finally {
      errSpy.mockRestore();
    }
  });

  it("AUMTRUST review round 2 WR-04: the missing-key anomaly reaches an operator — one warning-level Sentry capture tagged holding_key_missing_from_key_list, carrying the count and never a key id", () => {
    const payload = atMissingKeyBook("sign_in_failed");
    composerSentryCalls.length = 0;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderAt(payload);
      const captures = composerSentryCalls.filter(
        (c) => c.options.tags.reason === "holding_key_missing_from_key_list",
      );
      expect(captures).toHaveLength(1);
      expect(captures[0].options.level).toBe("warning");
      expect(captures[0].options.tags).toEqual({
        component: "ScenarioComposer",
        reason: "holding_key_missing_from_key_list",
      });
      expect(captures[0].options.extra).toEqual({ unknown_status_count: 1 });
      // No key id anywhere in what leaves for Sentry: not the missing key,
      // and not either listed key.
      const sent = JSON.stringify({
        message: (captures[0].err as Error).message,
        options: captures[0].options,
      });
      for (const keyId of [AT_KEY_MISSING, AT_KEY_TRUSTED, AT_KEY_SIGN_IN_FAILED]) {
        expect(sent).not.toContain(keyId);
      }
    } finally {
      errSpy.mockRestore();
    }
  });

  it("AUMTRUST review round 2 WR-04 (control): a book with no missing key sends no missing-key capture", () => {
    composerSentryCalls.length = 0;
    renderAt(atStateBBook());
    expect(
      composerSentryCalls.filter(
        (c) => c.options.tags.reason === "holding_key_missing_from_key_list",
      ),
    ).toHaveLength(0);
  });

  it("AUMTRUST review round 2 IN-01 / IN-05 (167.1.1.2 D-06): a derivative with no reported P&L on an untrusted key does not open the untrusted part, so the marker names only the unknown-status amount", () => {
    // The untrusted key's one holding is a derivative whose P&L the venue did
    // not report: left out of the total and of every includes part (167.1.1.2
    // D-06, UI-SPEC U-05). Live total: 480,000 + 4,444 = 484,444. The
    // "(value unavailable for N …)" ordering intent this test used to pin is
    // now pinned at the builder level (live-holdings-summary.test.ts,
    // buildKeyTrustClause).
    const base = atMissingKeyBook("sign_in_failed");
    const payload: MyAllocationDashboardPayload = {
      ...base,
      holdingsSummary: base.holdingsSummary.map((h) =>
        h.api_key_id === AT_KEY_SIGN_IN_FAILED
          ? {
              ...h,
              symbol: "AUMTRUST-B-PERP",
              holding_type: "derivative" as const,
              value_usd: 900_000,
              unrealized_pnl_usd: null,
              side: "long" as const,
            }
          : h,
      ),
    };
    expectDistinctTriples(payload);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderAt(payload);
      expect(aumField().value).toBe("484444");
      const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
      expect(markers).toHaveLength(1);
      // The untrusted part is empty, so the marker no longer opens "Includes
      // ... from keys needing attention".
      expect(markers[0].textContent).toBe(
        "Includes $4,444 from keys with an unknown sync status.",
      );
      // 167.1.1.2 D-06: the left-out derivative is named by the sentence.
      const missing = screen.getAllByTestId("scenario-aum-pnl-missing-note");
      expect(missing).toHaveLength(1);
      expect(missing[0].textContent).toBe(
        "1 derivative without reported P&L left out.",
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  // ── 167.1.1.2 D-06 / UI-SPEC P1 — "N derivatives without reported P&L left
  //    out." beside the live-holdings total ───────────────────────────────────
  // Every expected string is typed literally from the UI-SPEC tables; none is
  // produced by calling the builder under test. A derivative with
  // `derivPnlUsd: null` is one the venue reported no P&L for.
  const AT_KEY_C = "aumtrust-key-c";
  const AT_KEY_E = "aumtrust-key-e";
  const AT_KEY_F = "aumtrust-key-f";
  const MISSING_ID = "scenario-aum-pnl-missing-note";

  /** trusted spot 50,000 + `leftOut` trusted derivatives with no reported P&L.
   *  Live total stays 50,000 (a left-out row adds nothing). */
  function atLeftOutBook(leftOut: 1 | 2): MyAllocationDashboardPayload {
    return atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null },
      ...(leftOut === 2
        ? [{ id: AT_KEY_E, status: null, venue: "bybit", symbol: "AUMTRUST-E-PERP", derivPnlUsd: null }]
        : []),
    ]);
  }

  /** A book whose live total is exactly 0 because EVERY holding is a
   *  derivative with no reported P&L (3 of them). */
  function atAllLeftOutBook(): MyAllocationDashboardPayload {
    return atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "deribit", symbol: "AUMTRUST-A-PERP", derivPnlUsd: null },
      { id: AT_KEY_C, status: null, venue: "bybit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null },
      { id: AT_KEY_E, status: null, venue: "okx", symbol: "AUMTRUST-E-PERP", derivPnlUsd: null },
    ]);
  }

  it("167.1.1.2 State A, many: two left-out derivatives render the plural sentence right after the input, and the input's description names it", () => {
    const payload = atLeftOutBook(2);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe("50000");
    const notes = screen.getAllByTestId(MISSING_ID);
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe(
      "2 derivatives without reported P&L left out.",
    );
    expect(notes[0].id).toBe(MISSING_ID);
    expect(notes[0].className).toContain("text-xs");
    expect(notes[0].className).toContain("text-text-muted");
    expect(notes[0].hasAttribute("role")).toBe(false);
    expect(notes[0].hasAttribute("aria-live")).toBe(false);
    expect(
      aumField().compareDocumentPosition(notes[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(aumField().getAttribute("aria-describedby")).toBe(MISSING_ID);
    expect(aumField()).toHaveAccessibleDescription(
      "2 derivatives without reported P&L left out.",
    );
    // Nothing else in the row claims the key-trust voice.
    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
  });

  it("167.1.1.2 State A, one: a single left-out derivative uses the singular noun", () => {
    renderAt(atLeftOutBook(1));
    expect(screen.getByTestId(MISSING_ID).textContent).toBe(
      "1 derivative without reported P&L left out.",
    );
  });

  it("167.1.1.2 State A with the key-trust marker: two flex items in order — 'Includes $12,345 …' then the sentence — and the description lists the untrusted note id first", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: AT_B_TRUSTED_USD },
      { id: AT_KEY_SIGN_IN_FAILED, status: "sign_in_failed", venue: "okx", symbol: "AUMTRUST-B", spotUsd: AT_B_UNTRUSTED_USD },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null },
      { id: AT_KEY_E, status: null, venue: "bybit", symbol: "AUMTRUST-E-PERP", derivPnlUsd: null },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    const marker = screen.getByTestId("scenario-aum-untrusted-note");
    const missing = screen.getByTestId(MISSING_ID);
    expect(marker.textContent).toBe("Includes $12,345 from keys needing attention.");
    expect(missing.textContent).toBe("2 derivatives without reported P&L left out.");
    expect(marker.parentElement).toBe(missing.parentElement);
    expect(
      marker.compareDocumentPosition(missing) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(aumField().getAttribute("aria-describedby")).toBe(
      "scenario-aum-untrusted-note scenario-aum-pnl-missing-note",
    );
    expect(aumField()).toHaveAccessibleDescription(
      "Includes $12,345 from keys needing attention. 2 derivatives without reported P&L left out.",
    );
  });

  it("167.1.1.2 State A sits BEFORE the modelled-book note", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null },
      { id: AT_KEY_SIGN_IN_FAILED, status: null, venue: "okx", symbol: "AUMTRUST-B", spotUsd: 1_000, contributing: false },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    const missing = screen.getByTestId(MISSING_ID);
    const modelled = screen.getByTestId("scenario-aum-modelled-note");
    expect(missing.textContent).toBe("1 derivative without reported P&L left out.");
    expect(
      missing.compareDocumentPosition(modelled) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("167.1.1.2 State B: a committed manual value moves the sentence INTO the override note, after its period — exactly one element carries the id, and it has no class of its own", () => {
    renderAt(atLeftOutBook(1));
    commitAum("40000");
    expect(atManualAumOnWire()).toBe(40_000);

    const note = screen.getByTestId("scenario-aum-override-note");
    expect(note.textContent).toBe(
      "Overrides modelled equity $50,000. 1 derivative without reported P&L left out.",
    );
    const nested = screen.getAllByTestId(MISSING_ID);
    expect(nested).toHaveLength(1);
    expect(nested[0].closest('[data-testid="scenario-aum-override-note"]')).toBe(note);
    expect(nested[0].hasAttribute("class")).toBe(false);
    expect(nested[0].hasAttribute("id")).toBe(false);
    // The override note is already the field's description; the sentence is inside it.
    expect(aumField().getAttribute("aria-describedby")).toBe("scenario-aum-override-note");
    expect(aumField()).toHaveAccessibleDescription(
      "Overrides modelled equity $50,000. 1 derivative without reported P&L left out.",
    );
  });

  it("167.1.1.2 State C: a live total of $0 produced only by left-out derivatives is explained — hint, sentence, and the input is described by the hint", () => {
    const payload = atAllLeftOutBook();
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe("");
    const hint = screen.getByTestId("scenario-aum-required-note");
    expect(hint.textContent).toBe(
      "Required to size and commit. The modelled equity is $0. 3 derivatives without reported P&L left out.",
    );
    const nested = screen.getAllByTestId(MISSING_ID);
    expect(nested).toHaveLength(1);
    expect(nested[0].closest('[data-testid="scenario-aum-required-note"]')).toBe(hint);
    expect(nested[0].hasAttribute("class")).toBe(false);
    expect(aumField().getAttribute("aria-describedby")).toBe("scenario-aum-required-note");
    expect(aumField()).toHaveAccessibleDescription(
      "Required to size and commit. The modelled equity is $0. 3 derivatives without reported P&L left out.",
    );
  });

  it("167.1.1.2 State C with the key-trust marker and one left-out derivative: the sentence follows the clause's closing period", () => {
    const base = atNonPositiveBook();
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "deribit", symbol: "AUMTRUST-A-PERP", derivPnlUsd: -5_000 },
      { id: AT_KEY_SIGN_IN_FAILED, status: "sign_in_failed", venue: "okx", symbol: "AUMTRUST-B", spotUsd: 1_000 },
      { id: AT_KEY_C, status: null, venue: "bybit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null },
    ]);
    // Fixture self-proof: the same book as the live <= 0 book plus one row.
    expect(payload.holdingsSummary).toHaveLength(base.holdingsSummary.length + 1);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe("");
    expect(screen.getByTestId("scenario-aum-required-note").textContent).toBe(
      "Required to size and commit. The modelled equity is -$4,000, which includes $1,000 from keys needing attention. 1 derivative without reported P&L left out.",
    );
    expect(screen.getAllByTestId(MISSING_ID)).toHaveLength(1);
    expect(screen.getAllByTestId("scenario-aum-untrusted-note")).toHaveLength(1);
  });

  it("167.1.1.2 state 7: a manual value with a live total at or below 0 shows NO sentence — nothing on screen holds the live total", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "deribit", symbol: "AUMTRUST-A-PERP", derivPnlUsd: -5_000 },
      { id: AT_KEY_SIGN_IN_FAILED, status: "sign_in_failed", venue: "okx", symbol: "AUMTRUST-B", spotUsd: 1_000 },
      { id: AT_KEY_C, status: null, venue: "bybit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null },
      { id: AT_KEY_E, status: null, venue: "okx", symbol: "AUMTRUST-E-PERP", derivPnlUsd: null },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);
    // Non-vacuity: before the commit the hint DOES carry the sentence (count 2).
    expect(screen.getByTestId(MISSING_ID).textContent).toBe(
      "2 derivatives without reported P&L left out.",
    );

    commitAum("75000");
    expect(atManualAumOnWire()).toBe(75_000);
    expect(screen.queryByTestId(MISSING_ID)).toBeNull();
    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
    expect(screen.queryByText(/without reported P&L/)).toBeNull();
  });

  it("167.1.1.2 count 0: no sentence element and no '0 derivatives' text in any state, and the plain hint stays undescribed", () => {
    renderAt(atStateBBook(null));
    expect(screen.queryByTestId(MISSING_ID)).toBeNull();
    commitAum("75000");
    expect(screen.queryByTestId(MISSING_ID)).toBeNull();
    expect(document.body.textContent).not.toContain("without reported P&L");

    cleanup();
    const base = atNonPositiveBook();
    renderAt({
      ...base,
      apiKeys: base.apiKeys.map((k) => ({ ...k, sync_status: null })),
    });
    expect(screen.getByTestId("scenario-aum-required-note").textContent).toBe(
      "Required to size and commit.",
    );
    expect(screen.queryByTestId(MISSING_ID)).toBeNull();
    expect(aumField().hasAttribute("aria-describedby")).toBe(false);
  });

  it("167.1.1.2 blank slate: no sentence — the AUM is the allocator's own and holdingsSummary is not read", () => {
    renderAt(atLeftOutBook(2));
    // Non-vacuity: the same book in book mode carries the sentence.
    expect(screen.getByTestId(MISSING_ID).textContent).toBe(
      "2 derivatives without reported P&L left out.",
    );
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(screen.queryByTestId(MISSING_ID)).toBeNull();
  });

  it("167.1.1.2 non-finite P&L is counted like a null, and a spot row is never counted", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: Number.NaN },
      { id: AT_KEY_E, status: null, venue: "bybit", symbol: "AUMTRUST-E-PERP", derivPnlUsd: Number.POSITIVE_INFINITY },
      { id: AT_KEY_F, status: null, venue: "okx", symbol: "AUMTRUST-F", spotUsd: Number.NaN },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);
    expect(screen.getByTestId(MISSING_ID).textContent).toBe(
      "2 derivatives without reported P&L left out.",
    );
  });

  it("167.1.1.2 counting is per row: two keys holding the SAME perp with no reported P&L count as 2", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-SHARED-PERP", derivPnlUsd: null },
      { id: AT_KEY_E, status: null, venue: "deribit", symbol: "AUMTRUST-SHARED-PERP", derivPnlUsd: null },
    ]);
    // Fixture self-proof: the two derivative rows share ONE triple.
    expect(new Set(payload.holdingsSummary.map(buildHoldingRef)).size).toBe(2);
    expect(payload.holdingsSummary).toHaveLength(3);
    renderAt(payload);
    expect(screen.getByTestId(MISSING_ID).textContent).toBe(
      "2 derivatives without reported P&L left out.",
    );
  });

  it("167.1.1.2 a left-out derivative on a key the modelled-book narrowing dropped is NOT counted here", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null, contributing: false },
    ]);
    expectDistinctTriples(payload);
    expect(payload.contributingApiKeyIds).not.toContain(AT_KEY_C);
    renderAt(payload);
    expect(aumField().value).toBe("50000");
    expect(screen.queryByTestId(MISSING_ID)).toBeNull();
  });

  // ── 167.2.1.1.1.1 D-07 / UI-SPEC P2 — "N holdings without a price left out."
  //    beside the live-holdings total ─────────────────────────────────────────
  // Every expected string is typed literally from the UI-SPEC tables. A spot
  // holding with `markPriceUsd: 0` (quantity 1, stored value 0) is a price gap.
  const GAP_ID = "scenario-aum-price-gap-note";
  const AT_KEY_G = "aumtrust-key-g";

  /** trusted priced spot 50,000 + `gaps` price-gap spot holdings. The live
   *  total stays 50,000: a gap row's equity was 0 and is left out. */
  function atGapBook(gaps: 1 | 3): MyAllocationDashboardPayload {
    return atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-GAP-C", markPriceUsd: 0 },
      ...(gaps === 3
        ? [
            { id: AT_KEY_E, status: null, venue: "bybit", symbol: "AUMTRUST-GAP-E", markPriceUsd: null },
            { id: AT_KEY_F, status: null, venue: "okx", symbol: "AUMTRUST-GAP-F", markPriceUsd: 0 },
          ]
        : []),
    ]);
  }

  it("167.2.1.1.1.1 State A, one: a single price-gap holding renders the singular sentence after the input and before the modelled note, and the input's description names it", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-GAP-C", markPriceUsd: 0 },
      { id: AT_KEY_G, status: null, venue: "okx", symbol: "AUMTRUST-G", spotUsd: 1_000, contributing: false },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe("50000");
    const notes = screen.getAllByTestId(GAP_ID);
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe("1 holding without a price left out.");
    expect(notes[0].id).toBe(GAP_ID);
    expect(notes[0].className).toBe("text-xs text-text-muted");
    expect(notes[0].hasAttribute("role")).toBe(false);
    expect(notes[0].hasAttribute("aria-live")).toBe(false);
    expect(
      aumField().compareDocumentPosition(notes[0]) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      notes[0].compareDocumentPosition(screen.getByTestId("scenario-aum-modelled-note")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(aumField().getAttribute("aria-describedby")).toContain(GAP_ID);
    expect(aumField()).toHaveAccessibleDescription(
      "Excludes $1,000 from connected keys with no return history yet. 1 holding without a price left out.",
    );
  });

  it("167.2.1.1.1.1 State A with the derivative sentence: two flex items in order, '2 derivatives without reported P&L left out.' then '3 holdings without a price left out.'", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-C-PERP", derivPnlUsd: null },
      { id: AT_KEY_E, status: null, venue: "bybit", symbol: "AUMTRUST-E-PERP", derivPnlUsd: null },
      { id: AT_KEY_F, status: null, venue: "okx", symbol: "AUMTRUST-GAP-F", markPriceUsd: 0 },
      { id: AT_KEY_G, status: null, venue: "kraken", symbol: "AUMTRUST-GAP-G", markPriceUsd: null },
      { id: "aumtrust-key-h", status: null, venue: "coinbase", symbol: "AUMTRUST-GAP-H", markPriceUsd: 0 },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    const missing = screen.getByTestId(MISSING_ID);
    const gap = screen.getByTestId(GAP_ID);
    expect(missing.textContent).toBe("2 derivatives without reported P&L left out.");
    expect(gap.textContent).toBe("3 holdings without a price left out.");
    expect(missing.parentElement).toBe(gap.parentElement);
    expect(
      missing.compareDocumentPosition(gap) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(aumField().getAttribute("aria-describedby")).toBe(
      "scenario-aum-pnl-missing-note scenario-aum-price-gap-note",
    );
    expect(aumField()).toHaveAccessibleDescription(
      "2 derivatives without reported P&L left out. 3 holdings without a price left out.",
    );
  });

  it("167.2.1.1.1.1 State A, many: three price-gap holdings render the plural sentence", () => {
    const payload = atGapBook(3);
    expectDistinctTriples(payload);
    renderAt(payload);
    expect(aumField().value).toBe("50000");
    expect(screen.getByTestId(GAP_ID).textContent).toBe("3 holdings without a price left out.");
    expect(aumField().getAttribute("aria-describedby")).toBe(GAP_ID);
  });

  it("167.2.1.1.1.1 State B: a committed manual value moves the sentence INTO the override note after its period; one element carries the test id and it has no class or id", () => {
    // Sized so the live total is exactly $39,963 (UI-SPEC rendered example).
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 39_963 },
      { id: AT_KEY_C, status: null, venue: "deribit", symbol: "AUMTRUST-GAP-C", markPriceUsd: 0 },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);
    commitAum("75000");
    expect(atManualAumOnWire()).toBe(75_000);

    const note = screen.getByTestId("scenario-aum-override-note");
    expect(note.textContent).toBe(
      "Overrides modelled equity $39,963. 1 holding without a price left out.",
    );
    const nested = screen.getAllByTestId(GAP_ID);
    expect(nested).toHaveLength(1);
    expect(nested[0].closest('[data-testid="scenario-aum-override-note"]')).toBe(note);
    expect(nested[0].hasAttribute("class")).toBe(false);
    expect(nested[0].hasAttribute("id")).toBe(false);
    expect(aumField().getAttribute("aria-describedby")).toBe("scenario-aum-override-note");
    expect(aumField()).toHaveAccessibleDescription(
      "Overrides modelled equity $39,963. 1 holding without a price left out.",
    );
  });

  it("167.2.1.1.1.1 State C: a live total of $0 produced only by price-gap holdings is explained, and the input is described by the hint with no marker and no derivative sentence", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-GAP-A", markPriceUsd: 0 },
      { id: AT_KEY_C, status: null, venue: "okx", symbol: "AUMTRUST-GAP-C", markPriceUsd: null },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe("");
    const hint = screen.getByTestId("scenario-aum-required-note");
    expect(hint.textContent).toBe(
      "Required to size and commit. The modelled equity is $0. 2 holdings without a price left out.",
    );
    const nested = screen.getAllByTestId(GAP_ID);
    expect(nested).toHaveLength(1);
    expect(nested[0].closest('[data-testid="scenario-aum-required-note"]')).toBe(hint);
    expect(nested[0].hasAttribute("class")).toBe(false);
    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
    expect(screen.queryByTestId(MISSING_ID)).toBeNull();
    expect(aumField().getAttribute("aria-describedby")).toBe("scenario-aum-required-note");
    expect(aumField()).toHaveAccessibleDescription(
      "Required to size and commit. The modelled equity is $0. 2 holdings without a price left out.",
    );
  });

  it("167.2.1.1.1.1 count 0, blank slate and state 7: no sentence and no '0 holdings' text", () => {
    renderAt(atStateBBook(null));
    expect(screen.queryByTestId(GAP_ID)).toBeNull();
    commitAum("75000");
    expect(screen.queryByTestId(GAP_ID)).toBeNull();
    expect(document.body.textContent).not.toContain("without a price");

    cleanup();
    renderAt(atGapBook(1));
    // Non-vacuity: the same book in book mode carries the sentence.
    expect(screen.getByTestId(GAP_ID).textContent).toBe("1 holding without a price left out.");
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(screen.queryByTestId(GAP_ID)).toBeNull();

    cleanup();
    // State 7: a manual value with a live total at or below 0 and a gap row.
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "deribit", symbol: "AUMTRUST-A-PERP", derivPnlUsd: -5_000 },
      { id: AT_KEY_C, status: null, venue: "okx", symbol: "AUMTRUST-GAP-C", markPriceUsd: 0 },
    ]);
    renderAt(payload);
    expect(screen.getByTestId(GAP_ID).textContent).toBe("1 holding without a price left out.");
    commitAum("75000");
    expect(screen.queryByTestId(GAP_ID)).toBeNull();
    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
  });

  it("167.2.1.1.1.1 a closed spot row (quantity 0, mark 0) and a derivative with mark 0 are never counted", () => {
    const base = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "okx", symbol: "AUMTRUST-CLOSED", markPriceUsd: 0 },
      { id: AT_KEY_E, status: null, venue: "deribit", symbol: "AUMTRUST-E-PERP", derivPnlUsd: 10 },
    ]);
    const payload: MyAllocationDashboardPayload = {
      ...base,
      holdingsSummary: base.holdingsSummary.map((h) =>
        h.symbol === "AUMTRUST-CLOSED"
          ? { ...h, quantity: 0 }
          : h.symbol === "AUMTRUST-E-PERP"
            ? { ...h, mark_price_usd: 0 }
            : h,
      ),
    };
    expectDistinctTriples(payload);
    renderAt(payload);
    expect(screen.queryByTestId(GAP_ID)).toBeNull();
  });

  it("167.2.1.1.1.1 a price-gap holding on a key needing attention is counted in the sentence only: the 'Includes ...' clause keeps its $12,345", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: AT_B_TRUSTED_USD },
      { id: AT_KEY_SIGN_IN_FAILED, status: "sign_in_failed", venue: "okx", symbol: "AUMTRUST-B", spotUsd: AT_B_UNTRUSTED_USD },
      { id: AT_KEY_C, status: "sign_in_failed", venue: "bybit", symbol: "AUMTRUST-GAP-C", markPriceUsd: 0 },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    expect(screen.getByTestId("scenario-aum-untrusted-note").textContent).toBe(
      "Includes $12,345 from keys needing attention.",
    );
    expect(screen.getByTestId(GAP_ID).textContent).toBe("1 holding without a price left out.");
  });

  it("167.2.1.1.1.1 a price-gap holding on a key the modelled-book narrowing dropped is NOT counted in the sentence; its excluded part says the value is unavailable", () => {
    const payload = atBook([
      { id: AT_KEY_TRUSTED, status: null, venue: "binance", symbol: "AUMTRUST-A", spotUsd: 50_000 },
      { id: AT_KEY_C, status: null, venue: "okx", symbol: "AUMTRUST-GAP-C", markPriceUsd: 0, contributing: false },
    ]);
    expectDistinctTriples(payload);
    expect(payload.contributingApiKeyIds).not.toContain(AT_KEY_C);
    renderAt(payload);

    expect(aumField().value).toBe("50000");
    expect(screen.queryByTestId(GAP_ID)).toBeNull();
    expect(screen.getByTestId("scenario-aum-untrusted-note").textContent).toBe(
      "Excludes 1 holding from connected keys with no return history yet (value unavailable for 1 holding).",
    );
  });

  it("AUMTRUST review WR-05: a missing-key holding alone (every listed key trusted) still renders the marker — the gate counts unknown-status holdings too", () => {
    const payload = atMissingKeyBook(null);
    expectDistinctTriples(payload);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderAt(payload);
      expect(aumField().value).toBe("496789");
      const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
      expect(markers).toHaveLength(1);
      expect(markers[0].textContent).toBe(
        "Includes $4,444 from keys with an unknown sync status.",
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("AUMTRUST a11y (review WR-02): the SCENARIO AUM input's accessible description is whichever note qualifies its value — the State A disclosure, then the override note once a manual value is committed", () => {
    renderAt(atStateBBook());
    // State A: focus on the field announces the disclosure beside it. The
    // expected text is typed, never read back from the DOM node.
    expect(aumField()).toHaveAccessibleDescription(
      "Includes $12,345 from keys needing attention.",
    );

    commitAum("75000");
    // State B: the field shows the allocator's own number, and the note that
    // qualifies it (and carries the nested clause) is the description.
    expect(aumField()).toHaveAccessibleDescription(
      "Overrides modelled equity $50,000, which includes $12,345 from keys needing attention.",
    );
  });

  it("AUMTRUST a11y (review WR-02): with no untrusted holding and no override the input carries no aria-describedby, so it never points at an element that is not rendered", () => {
    renderAt(atStateBBook(null));
    expect(aumField().hasAttribute("aria-describedby")).toBe(false);

    commitAum("75000");
    expect(aumField()).toHaveAccessibleDescription(
      "Overrides modelled equity $50,000.",
    );
  });

  it("D-06 (component pin, answered (b) 2026-09-24): a revoked key's holding outside the eligible and contributing sets stays out of the field, and the marker now says so — 'Excludes $55,555 from keys needing attention.'", () => {
    // ⭐ CONTEXT D-06 RESOLVED 2026-09-24 by the founder: option (b). Until
    // plan 05 this test pinned the OPEN behaviour — the revoked key's holdings
    // silently absent and `queryByText(/excludes/i)` null. It is flipped here
    // DELIBERATELY to the UI-SPEC § 3 string: the total is unchanged (D-03),
    // and the exclusion is disclosed rather than silent.
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_TRUSTED_USD,
      },
      {
        id: AT_KEY_REVOKED,
        status: "revoked",
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: 55_555,
        eligible: false,
      },
    ]);
    expectDistinctTriples(payload);
    // Fixture self-proof: the revoked key is in neither set.
    expect(payload.allocatorEligibleApiKeyIds).not.toContain(AT_KEY_REVOKED);
    expect(payload.contributingApiKeyIds).not.toContain(AT_KEY_REVOKED);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_TRUSTED_USD));
    expect(aumField().value).not.toBe(String(AT_TRUSTED_USD + 55_555));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $55,555 from keys needing attention.",
    );
  });

  // ── D-06 (b), UI-SPEC § 3 (M3) — every textContent row ─────────────────────
  //   trusted        (key-a, spot, contributing)       37,655
  //   sign_in_failed (key-b, spot, contributing)       12,345   ← X (includes)
  //   revoked        (key-d, spot, in no eligible set)  8,000   ← Y (excludes)
  //   live total                                       50,000   ← unchanged
  // `withIncludes: false` makes key-b trusted, so the book carries Y only.
  const AT_M3_EXCLUDED_USD = 8_000;
  function atM3Book(withIncludes: boolean): MyAllocationDashboardPayload {
    return atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: withIncludes ? "sign_in_failed" : null,
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: AT_B_UNTRUSTED_USD,
      },
      {
        id: AT_KEY_REVOKED,
        status: "revoked",
        venue: "kraken",
        symbol: "AUMTRUST-D",
        spotUsd: AT_M3_EXCLUDED_USD,
        eligible: false,
      },
    ]);
  }

  it("D-06 (b) M3 State A, excludes only: 'Excludes $8,000 from keys needing attention.' — one marker, the field unchanged", () => {
    const payload = atM3Book(false);
    expectDistinctTriples(payload);
    expect(payload.contributingApiKeyIds).not.toContain(AT_KEY_REVOKED);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $8,000 from keys needing attention.",
    );
  });

  it("D-06 (b) M3 State A, both: 'Includes $12,345 and excludes $8,000 from keys needing attention.' — one marker, the field unchanged", () => {
    const payload = atM3Book(true);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Includes $12,345 and excludes $8,000 from keys needing attention.",
    );
  });

  it("D-06 (b) M3 State B, excludes only: the override note reads '…$50,000, which excludes $8,000 from keys needing attention.' with the one nested marker", () => {
    const payload = atM3Book(false);
    expectDistinctTriples(payload);
    renderAt(payload);
    commitAum("75000");

    expect(aumField().value).toBe("75000");
    const note = screen.getByTestId("scenario-aum-override-note");
    expect(note.textContent).toBe(
      "Overrides modelled equity $50,000, which excludes $8,000 from keys needing attention.",
    );
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "excludes $8,000 from keys needing attention",
    );
    expect(markers[0].closest('[data-testid="scenario-aum-override-note"]')).toBe(
      note,
    );
  });

  it("D-06 (b) M3 State B, both: the override note reads '…$50,000, which includes $12,345 and excludes $8,000 from keys needing attention.'", () => {
    const payload = atM3Book(true);
    expectDistinctTriples(payload);
    renderAt(payload);
    commitAum("75000");

    expect(screen.getByTestId("scenario-aum-override-note").textContent).toBe(
      "Overrides modelled equity $50,000, which includes $12,345 and excludes $8,000 from keys needing attention.",
    );
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "includes $12,345 and excludes $8,000 from keys needing attention",
    );
  });

  it("D-06 (b) count gate: an excluded untrusted holding whose equity is exactly $0 still renders 'Excludes $0 from keys needing attention.' — the gate is the excluded COUNT, never the amount", () => {
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_LIVE_TOTAL,
      },
      {
        id: AT_KEY_REVOKED,
        status: "revoked",
        venue: "deribit",
        symbol: "AUMTRUST-D-PERP",
        derivPnlUsd: 0,
        eligible: false,
      },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $0 from keys needing attention.",
    );
  });

  it("D-06 (b): the excludes clause is absent in blank mode, and absent in state 7 (a manual value with a live total <= 0), where no figure on screen contains the live total", () => {
    // Blank mode: the same book carries the excludes marker in book mode.
    renderAt(atM3Book(false));
    expect(screen.getAllByTestId("scenario-aum-untrusted-note")).toHaveLength(1);
    fireEvent.click(screen.getByRole("radio", { name: /Blank slate/i }));
    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
    expect(screen.queryByText(/excludes/i)).toBeNull();
    cleanup();

    // State 7: trusted derivative -5,000 is the whole live total; the revoked
    // spot 8,000 is excluded. A committed manual value hides the live total.
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "deribit",
        symbol: "AUMTRUST-A-PERP",
        derivPnlUsd: -5_000,
      },
      {
        id: AT_KEY_REVOKED,
        status: "revoked",
        venue: "kraken",
        symbol: "AUMTRUST-D",
        spotUsd: AT_M3_EXCLUDED_USD,
        eligible: false,
      },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);
    // Non-vacuity: before the commit the live total is named in the hint
    // (State C), and the excludes clause is there.
    expect(screen.getByTestId("scenario-aum-required-note").textContent).toBe(
      "Required to size and commit. The modelled equity is -$5,000, which excludes $8,000 from keys needing attention.",
    );
    commitAum("75000");
    expect(atManualAumOnWire()).toBe(75_000);
    expect(screen.queryByTestId("scenario-aum-override-note")).toBeNull();
    expect(screen.queryByTestId("scenario-aum-untrusted-note")).toBeNull();
    expect(screen.queryByText(/excludes/i)).toBeNull();
  });

  // ── Review round 3 WR-01 — the production-reachable missing-key path ──────
  // `getUserApiKeys` drops a key row on an unsupported exchange, but that
  // key's holdings still arrive. It is in no eligible set, so the narrowing
  // (always on in production) drops them. Until round 3 they landed in no
  // part and the marker said nothing: "nothing silently disappears" failed on
  // the one path an allocator can reach.
  const AT_KEY_UNLISTED = "aumtrust-key-u";
  function atUnlistedKeyBook(
    unlisted: { spotUsd?: number; derivPnlUsd?: number },
    withIncludes = false,
  ): MyAllocationDashboardPayload {
    const base = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: withIncludes ? "sign_in_failed" : null,
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: AT_B_UNTRUSTED_USD,
      },
      {
        id: AT_KEY_UNLISTED,
        status: null,
        venue: "kraken",
        symbol: unlisted.derivPnlUsd !== undefined ? "AUMTRUST-U-PERP" : "AUMTRUST-U",
        ...unlisted,
        eligible: false,
      },
    ]);
    // The key list dropped the row, as `getUserApiKeys` does.
    return {
      ...base,
      apiKeys: base.apiKeys.filter((k) => k.id !== AT_KEY_UNLISTED),
    };
  }

  it("review round 3 WR-01 State A: a holding whose key the key list dropped stays out of the field, and the marker says so — 'Excludes $4,444 from keys with an unknown sync status.'", () => {
    const payload = atUnlistedKeyBook({ spotUsd: 4_444 });
    expectDistinctTriples(payload);
    // Fixture self-proof: the holding arrives, its key does not, and it is in
    // neither eligible set nor the contributing set.
    expect(payload.holdingsSummary.map((h) => h.api_key_id)).toContain(AT_KEY_UNLISTED);
    expect(payload.apiKeys.map((k) => k.id)).not.toContain(AT_KEY_UNLISTED);
    expect(payload.eligibleApiKeyIds).not.toContain(AT_KEY_UNLISTED);
    expect(payload.contributingApiKeyIds).not.toContain(AT_KEY_UNLISTED);
    renderAt(payload);

    // D-03: the field is the contributing book only, 50,000 not 54,444.
    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $4,444 from keys with an unknown sync status.",
    );
  });

  it("review round 3 WR-01 State B, with an includes part: '…$50,000, which includes $12,345 from keys needing attention, and excludes $4,444 from keys with an unknown sync status.'", () => {
    const payload = atUnlistedKeyBook({ spotUsd: 4_444 }, true);
    expectDistinctTriples(payload);
    renderAt(payload);
    commitAum("75000");

    expect(screen.getByTestId("scenario-aum-override-note").textContent).toBe(
      "Overrides modelled equity $50,000, which includes $12,345 from keys needing attention, and excludes $4,444 from keys with an unknown sync status.",
    );
    expect(screen.getAllByTestId("scenario-aum-untrusted-note")).toHaveLength(1);
  });

  it("review round 3 WR-01 count gate: a dropped unknown-status holding whose equity is exactly $0 still renders 'Excludes $0 from keys with an unknown sync status.' — the gate is the COUNT, never the amount", () => {
    const payload = atUnlistedKeyBook({ derivPnlUsd: 0 });
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $0 from keys with an unknown sync status.",
    );
  });

  // ── Phase 167.1.2 SC-4 — a trusted key with no return history ──────────────
  //   trusted  (key-a, spot, contributing)                37,655  ← the field
  //   trusted  (key-e, spot, eligible, NOT contributing)   12,345  ← excluded
  // Before 167.1.2 key-e's dollars were in neither the total nor any excluded
  // part, so the composer said nothing about them. That is where the founder's
  // shared-account dollars sat. They are now named, and the field is unchanged.
  const AT_KEY_NO_HISTORY = "aumtrust-key-e";
  it("167.1.2 SC-4: a trusted key with no return history yet is named — 'Excludes $12,345 from connected keys with no return history yet.' — and the field is unchanged", () => {
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_NO_HISTORY,
        status: null,
        venue: "okx",
        symbol: "AUMTRUST-E",
        spotUsd: 12_345,
        contributing: false,
      },
    ]);
    expectDistinctTriples(payload);
    // Fixture self-proof: the key is allocator-eligible, trusted (null status)
    // and NOT contributing, so only the new part can carry its dollars.
    expect(payload.allocatorEligibleApiKeyIds).toContain(AT_KEY_NO_HISTORY);
    expect(payload.contributingApiKeyIds).not.toContain(AT_KEY_NO_HISTORY);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_TRUSTED_USD));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $12,345 from connected keys with no return history yet.",
    );
  });

  // Review C2 WR-03: a key that is not connected (not in the payload's
  // eligible set) but whose status is not untrusted used to be named as one of
  // the "connected keys with no return history yet". Its dollars get their own
  // noun, and the field is unchanged.
  it("review C2 WR-03: a key that is not connected is named 'Excludes $3,300 from keys that are not connected.', never as a connected key", () => {
    const AT_KEY_GONE = "aumtrust-key-gone";
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_GONE,
        status: "complete",
        venue: "okx",
        symbol: "AUMTRUST-GONE",
        spotUsd: 3_300,
        eligible: false,
      },
    ]);
    expectDistinctTriples(payload);
    // Fixture self-proof: the key is in the key list with a trusted status,
    // and in no eligible set.
    expect(payload.apiKeys.map((k) => k.id)).toContain(AT_KEY_GONE);
    expect(payload.eligibleApiKeyIds).not.toContain(AT_KEY_GONE);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_TRUSTED_USD));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $3,300 from keys that are not connected.",
    );
  });

  // Phase 167.1.1 D-02 (founder, 2026-10-15): a soft-disconnected key's holdings
  // are disclosed as "keys needing attention", the same noun an untrusted key's
  // use, whatever the key's `sync_status`. On this path (the narrowed book
  // branch, the one production runs) a soft-disconnected key is never
  // contributing, so its dollars are NOT in the AUM: they were excluded before
  // D-02 and still are, so the field does not move. Only the NAME of the
  // excluded part changes, from "keys that are not connected" (C2 WR-03) to
  // "keys needing attention". They are in the total only in the degrade branch
  // (round-1 WR-03).
  it("167.1.1 D-02: a soft-disconnected key (sync_status complete) is named 'Excludes $3,300 from keys needing attention.', not 'keys that are not connected' — and the field is unchanged", () => {
    const AT_KEY_SOFT_DISCONNECTED = "aumtrust-key-soft";
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_SOFT_DISCONNECTED,
        status: "complete",
        venue: "okx",
        symbol: "AUMTRUST-SOFT",
        spotUsd: 3_300,
        eligible: false,
        disconnectedAt: "2026-10-01T00:00:00Z",
      },
    ]);
    expectDistinctTriples(payload);
    // Fixture self-proof: the key is in the key list, carries a trusted sync
    // status AND a disconnect timestamp, and is in no eligible set.
    const softKey = payload.apiKeys.find((k) => k.id === AT_KEY_SOFT_DISCONNECTED);
    expect(softKey?.sync_status).toBe("complete");
    expect(softKey?.disconnected_at).toBe("2026-10-01T00:00:00Z");
    expect(payload.eligibleApiKeyIds).not.toContain(AT_KEY_SOFT_DISCONNECTED);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_TRUSTED_USD));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Excludes $3,300 from keys needing attention.",
    );
    expect(markers[0].textContent).not.toContain("keys that are not connected");
  });

  it("167.1.2 SC-4: beside includes and excluded untrusted parts, the trusted exclusion is still named, never swallowed by the shared-noun form", () => {
    const payload = atBook([
      {
        id: AT_KEY_TRUSTED,
        status: null,
        venue: "binance",
        symbol: "AUMTRUST-A",
        spotUsd: AT_B_TRUSTED_USD,
      },
      {
        id: AT_KEY_SIGN_IN_FAILED,
        status: "sign_in_failed",
        venue: "okx",
        symbol: "AUMTRUST-B",
        spotUsd: AT_B_UNTRUSTED_USD,
      },
      {
        id: AT_KEY_REVOKED,
        status: "revoked",
        venue: "kraken",
        symbol: "AUMTRUST-D",
        spotUsd: 8_000,
        eligible: false,
      },
      {
        id: AT_KEY_NO_HISTORY,
        status: null,
        venue: "bybit",
        symbol: "AUMTRUST-E",
        spotUsd: 5_000,
        contributing: false,
      },
    ]);
    expectDistinctTriples(payload);
    renderAt(payload);

    expect(aumField().value).toBe(String(AT_B_LIVE_TOTAL));
    const markers = screen.getAllByTestId("scenario-aum-untrusted-note");
    expect(markers).toHaveLength(1);
    expect(markers[0].textContent).toBe(
      "Includes $12,345 from keys needing attention, and excludes $8,000 from keys needing attention and $5,000 from connected keys with no return history yet.",
    );
  });
});

// ---------------------------------------------------------------------------
// Phase 167.1.2 / D-02 + D-03 — the own-book comparison is hidden while the
// allocator's equity history is rebuilt, and the absence is DISCLOSED.
//
// Why this matters: the own-book line and the "vs your book" delta are built
// from `equityDailyPoints`, the curve D-02 withholds because it could count one
// exchange account twice or read a no-sync day as zero. A Sharpe/Sortino/max-DD
// delta against that curve would be a wrong number the allocator can act on.
// Hiding it silently would read as "no book"; the one sentence says why.
// The live-book KPIs (`liveBaselineMetrics`) come from the per-key blend, not
// from that curve, so D-03 keeps them visible.
//
// The fixture carries a 3-point curve (2 derivable returns, the minimum for a
// delta), so case 3 proves the SAME fixture yields a delta when "ready" and the
// absences in case 1 are the gate, not a too-short series.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — 167.1.2 D-02 own-book comparison hidden while rebuilding", () => {
  // Phase 199 plan 15 (D-04): the Scenario's own-book sentence is the registry line
  // the Overview's MissingDataMessage prints for the same reason, not a string of its
  // own. Both literals are written out here (not read from the registry) so a registry
  // edit that moves both surfaces together still fails this file.
  //   - the default fixture carries no reason, so it reads the unknown-reason line;
  //   - `producerRebuildingPayload` names `awaiting_derivation`.
  const OWN_BOOK_UNKNOWN_REASON_COPY =
    "The equity chart and the ratios built from it are hidden for your whole history for now. Use the contact form to have it checked.";
  const OWN_BOOK_AWAITING_COPY =
    "Your allocation's history is recomputed once a day from each account's returns and cash flows. Until the next recompute, the equity chart and the ratios built from it are hidden for your whole history. They appear after the next daily recompute.";
  const THREE_POINT_CURVE = [
    { date: "2026-01-01", value: 100_000 },
    { date: "2026-01-02", value: 101_000 },
    { date: "2026-01-03", value: 99_500 },
  ];
  // Plan 11 (D-06): the payload's persisted returns for the same book. A
  // "ready" payload always carries both (derivePhase07Fields sets them
  // together), so the fixtures below do too.
  const THREE_POINT_RETURNS = [
    { date: "2026-01-02", value: 0.01 },
    { date: "2026-01-03", value: -0.0148 },
  ];
  type D02ChartProps = {
    equityDailyPoints: Array<{ date: string; value: number }>;
    scenarioOwnBookDelta?: { book_n?: number } | undefined;
  };
  const lastChart = (): D02ChartProps =>
    vi.mocked(ScenarioFactsheetChart).mock.calls.at(-1)![0] as D02ChartProps;

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    cleanup();
  });

  it("rebuilding: no own-book series reaches the chart, no own-book delta, and the disclosure renders once (and not in blank mode)", () => {
    // Returns are present too, so an absent delta is the gate and not a
    // missing input (plan 11 moved the delta onto them).
    const payload = makePayload({
      ...oneKeyBook(),
      equityDailyPoints: THREE_POINT_CURVE,
      equityDailyReturns: THREE_POINT_RETURNS,
      equityHistoryState: "rebuilding",
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );

    const props = lastChart();
    expect(props.equityDailyPoints).toEqual([]);
    expect(props.scenarioOwnBookDelta).toBeUndefined();

    const notes = screen.getAllByTestId("scenario-ownbook-rebuilding");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe(OWN_BOOK_UNKNOWN_REASON_COPY);

    // Blank slate has no own book to compare against, so the sentence would
    // explain an absence the user chose; it does not render there.
    fireEvent.click(screen.getByRole("radio", { name: /blank slate/i }));
    expect(screen.queryByTestId("scenario-ownbook-rebuilding")).toBeNull();
  });

  // Review round 1 (WR-01 / SFH-01): the composer gate is fail-closed. A
  // payload with NO field, null, "" or an unknown state withholds the own-book
  // series exactly like "rebuilding"; only an explicit "ready" shows it. The
  // 3-point curve is present in every case, so an absent delta is the gate.
  it.each([
    ["missing", undefined, true],
    ["null", null, false],
    ["an empty string", "", false],
    ["an unrecognised state", "partial", false],
  ])("equityHistoryState %s → the own-book series is withheld and disclosed (fail-closed)", (_label, value, deleteField) => {
    const payload = makePayload({
      ...oneKeyBook(),
      equityDailyPoints: THREE_POINT_CURVE,
      equityHistoryState: value as never,
    });
    if (deleteField) {
      delete (payload as Partial<MyAllocationDashboardPayload>).equityHistoryState;
      expect("equityHistoryState" in payload).toBe(false);
    }
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const props = lastChart();
    expect(props.equityDailyPoints).toEqual([]);
    expect(props.scenarioOwnBookDelta).toBeUndefined();
    expect(screen.getByTestId("scenario-ownbook-rebuilding")).toBeInTheDocument();
  });

  it("rebuilding: the live-book KPIs still reach the KPI strip (D-03)", () => {
    const payload = makePayload({
      ...oneKeyBook(),
      equityDailyPoints: THREE_POINT_CURVE,
      equityHistoryState: "rebuilding",
      // 198 plan 01: was pinned against the two-day default baseline (the ungated C6 Sharpe).
      liveBaselineMetrics: longLiveBaseline(),
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expectCurrentAllocationOnStrip(payload);
  });

  // Phase 167.1.2 D-15 (2026-09-27) supersedes IN-01 (2026-09-25): under
  // 'rebuilding' the copy is chosen by state, never by count, because the
  // warm-up line promises a timer the D-02 hold never honours.
  // The two arms below replaced review round 1 SFH-05 (no disclosure for a
  // book with no legacy snapshot) and review round 2 WR-02 (a derived curve
  // alone turned it on, "neither source" kept it off). The Overview shows its
  // rebuilding panel for every non-"ready" book, so the Scenario says the same
  // thing about the same book: the disclosure follows the state alone. Do NOT
  // restore a snapshot-count or curve-source condition on it.
  const expectLiveBookKpis = (payload: MyAllocationDashboardPayload) => {
    // D-03: the live-book KPIs come from the per-key blend, not the withheld
    // curve, so they reach the KPI strip in every arm.
    expectCurrentAllocationOnStrip(payload);
  };

  // Review C3 IN-03: the D-15 arms use the producer's own shape for a
  // non-ready book (`derivePhase07Fields` in src/lib/queries.ts): no curve,
  // no returns, a null `snapshotCount` (the count is the drawn derived days, so
  // it is null while the history is not ready), and a named reason. `makePayload`'s default
  // 2-point curve is a shape the producer never sends under "rebuilding", and
  // with it a gate that also required a curve would pass every arm while
  // hiding the disclosure for every real book.
  const producerRebuildingPayload = (
    overrides: Partial<MyAllocationDashboardPayload> = {},
  ) =>
    makePayload({
      equityHistoryState: "rebuilding",
      equityHistoryRebuildReason: "awaiting_derivation",
      equityDailyPoints: [],
      equityDailyReturns: [],
      derivedCurveComputedAt: null,
      snapshotCount: null,
      // 198 plan 01: was pinned against the two-day default baseline (the ungated C6 Sharpe).
      liveBaselineMetrics: longLiveBaseline(),
      ...overrides,
    });

  it.each([
    ["a null count with no source (SFH-05's book, the producer's own shape)", null, undefined],
    ["a non-null count of 3, which must not decide it (D-15: by state, never by count)", 3, undefined],
  ] as const)(
    "rebuilding + %s: the disclosure renders exactly once, and the live-book KPIs stay (D-15)",
    (_label, snapshotCount, equityCurveSource) => {
      const payload = producerRebuildingPayload({
        ...oneKeyBook(),
        snapshotCount,
        equityCurveSource,
      });
      render(
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      // Book mode is live (the default fixture has holdings), so blank mode
      // is not what decides the disclosure here.
      expect(screen.getByRole("radio", { name: /from my allocation/i })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      const notes = screen.getAllByTestId("scenario-ownbook-rebuilding");
      expect(notes).toHaveLength(1);
      expect(notes[0].textContent).toBe(OWN_BOOK_AWAITING_COPY);
      expect(lastChart().scenarioOwnBookDelta).toBeUndefined();
      expectLiveBookKpis(payload);
    },
  );

  // Phase 167.1.2 D-15 (2026-09-27) supersedes IN-01 (2026-09-25): under
  // 'rebuilding' the copy is chosen by state, never by count, because the
  // warm-up line promises a timer the D-02 hold never honours.
  // Review round 2 WR-02's two books, with and without a held-back derived
  // curve, now read the same: the disclosure renders for both. The
  // "neither source" book used to be the control that kept it off.
  // Producer-shaped (IN-03). The derived book is the one the producer stamps
  // "derived" under "rebuilding": a trustworthy v2 curve exists but is held
  // back (a key's account is still pending), so the payload carries the
  // source and its compute time and still no curve points. The "neither
  // source" book carries no curve at all.
  it.each([
    [
      "a derived curve held back",
      "derived",
      "2026-09-20T05:30:00Z",
      "account_identity_pending",
    ],
    [
      "neither source (no derived curve)",
      undefined,
      null,
      "awaiting_derivation",
    ],
  ] as const)(
    "rebuilding + %s: the disclosure renders (D-15, state-driven)",
    (_label, equityCurveSource, derivedCurveComputedAt, reason) => {
      const payload = producerRebuildingPayload({
        ...oneKeyBook(),
        equityCurveSource,
        derivedCurveComputedAt,
        equityHistoryRebuildReason: reason,
      });
      expect(payload.equityDailyPoints).toEqual([]);
      render(
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      expect(screen.getAllByTestId("scenario-ownbook-rebuilding")).toHaveLength(1);
      expectLiveBookKpis(payload);
    },
  );

  // D-15: blank mode has no own book to compare with, so the disclosure never
  // renders there, whatever the state and whatever the history shape.
  it.each([
    ["rebuilding", "rebuilding", undefined],
    ["rebuilding", "rebuilding", "derived"],
    ["null", null, undefined],
    ["an unrecognised state", "partial", undefined],
    ["ready", "ready", "derived"],
  ] as const)(
    // Review C3 SFH-C3-05 / IN-04: one placeholder per column, in row order
    // (label, state, source), so a red run names its case.
    "blank mode + %s (equityHistoryState %s, %s source): no disclosure",
    (_label, state, equityCurveSource) => {
      // Review C3 IN-03: producer-shaped. Only "ready" carries a curve and its
      // returns; every other state carries none, as `derivePhase07Fields`
      // sends it.
      const payload =
        state === "ready"
          ? makePayload({
              equityHistoryState: "ready",
              equityHistoryRebuildReason: null,
              equityDailyPoints: THREE_POINT_CURVE,
              equityDailyReturns: THREE_POINT_RETURNS,
              // The producer's count for a ready book: the drawn derived days.
              snapshotCount: THREE_POINT_CURVE.length,
              equityCurveSource,
            })
          : producerRebuildingPayload({
              equityHistoryState: state as never,
              equityCurveSource,
            });
      render(
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />,
      );
      fireEvent.click(screen.getByRole("radio", { name: /blank slate/i }));
      expect(screen.getByRole("radio", { name: /blank slate/i })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      expect(screen.queryByTestId("scenario-ownbook-rebuilding")).toBeNull();
    },
  );

  // Review C3 SFH-C3-01, as rewritten by Phase 199 plan 15 (D-04): the Scenario
  // sentence says WHY the comparison is withheld, and it is the SAME registry entry
  // the Overview's message prints for the same reason: same id, same words. Before
  // this plan the Scenario kept four class-keyed strings of its own, so an edit to
  // the Overview's line could leave the Scenario telling a different story.
  //
  // The id per reason is written out here, NOT read from the component's table, so a
  // reason moved to the wrong entry fails this arm instead of moving both surfaces
  // together. The class stays in the row because the link and reload checks below
  // still follow the class (Review C3 round 2 WR-02: only a `rebuilding` reason
  // names a daily run). The type check forces a reason added to
  // `EquityHistoryRebuildReason` into this table.
  const REASON_LINES = [
    ["duplicate_account", "needs_action", "allocation.book.duplicate-account"],
    ["key_not_syncing", "needs_action", "allocation.book.key-not-syncing"],
    [
      "shared_account_no_working_key",
      "needs_action",
      "allocation.book.shared-account-no-working-key",
    ],
    ["history_read_failed", "read_failed", "allocation.book.history-read-failed"],
    ["awaiting_derivation", "rebuilding", "allocation.book.awaiting-derivation"],
    ["account_identity_pending", "rebuilding", "allocation.book.identity-pending"],
    ["derivation_rejected", "held_back", "allocation.book.derivation-rejected"],
    [
      "shared_account_history_truncated",
      "held_back",
      "allocation.book.shared-account-history-truncated",
    ],
  ] as const satisfies ReadonlyArray<
    readonly [
      EquityHistoryRebuildReason,
      "needs_action" | "read_failed" | "rebuilding" | "held_back",
      DegradeId,
    ]
  >;
  type UnlistedReason = Exclude<
    EquityHistoryRebuildReason,
    (typeof REASON_LINES)[number][0]
  >;
  // Compile-time only: `true` is not assignable when a reason is unlisted.
  const everyReasonListed: [UnlistedReason] extends [never] ? true : false = true;
  void everyReasonListed;

  const registryText = (id: DegradeId) =>
    degradePlainText(degradeSegments(id, undefined as never));

  const EXCHANGES_HREF = "/profile?tab=exchanges";

  /** The one registered line inside a surface: its marker id and its words. */
  const degradeLineOf = (surface: HTMLElement) => {
    const lines = surface.querySelectorAll("[data-degrade-id]");
    expect(lines).toHaveLength(1);
    return {
      id: lines[0].getAttribute("data-degrade-id"),
      text: lines[0].textContent,
    };
  };

  it.each(REASON_LINES)(
    "rebuilding reason %s (%s): the Scenario renders the Overview's registry line %s, same id and same words (D-04, SFH-C3-01)",
    (reason, reasonClass, id) => {
      // The producer's shape for a non-ready book: no curve, no returns.
      const payload = makePayload({
        equityHistoryState: "rebuilding",
        equityHistoryRebuildReason: reason,
        equityDailyPoints: [],
        equityDailyReturns: [],
      });
      render(
        <>
          <ScenarioComposer
            payload={payload}
            allocatorId={ALLOCATOR_A}
            allocatorMandate={null}
          />
          <MissingDataMessage
            lines={missingDataLines({
              gaps: [],
              apiKeys: [],
              rebuilding: true,
              reason: payload.equityHistoryRebuildReason,
              notSyncingKeys: null,
            })}
          />
        </>,
      );
      const scenario = screen.getByTestId("scenario-ownbook-rebuilding");
      const overview = screen.getByTestId("overview-missing-data");

      // The same entry on both surfaces: one id, one set of words.
      const onScenario = degradeLineOf(scenario);
      const onOverview = degradeLineOf(overview);
      expect(onScenario.id).toBe(id);
      expect(onOverview.id).toBe(id);
      expect(onScenario.text).toBe(onOverview.text);
      expect(onScenario.text).toBe(registryText(id));
      // The sentence is the entry and nothing else: no string of the Scenario's own.
      expect(scenario.textContent).toBe(onScenario.text);
      // Neither surface promises "appear once" (D-15).
      expect(scenario.textContent).not.toMatch(/appear once/);

      const exchangesLink = (el: HTMLElement) =>
        within(el)
          .queryAllByRole("link")
          .filter((a) => a.getAttribute("href") === EXCHANGES_HREF);
      const saysReload = (el: HTMLElement) => /reload the page/i.test(el.textContent ?? "");

      // The same class on both surfaces: a fix names the Exchanges page on
      // both, a failed read says reload on both, a wait does neither on either.
      const needsAction = reasonClass === "needs_action";
      const readFailed = reasonClass === "read_failed";
      expect(exchangesLink(scenario).length > 0).toBe(needsAction);
      expect(exchangesLink(overview).length > 0).toBe(needsAction);
      expect(saysReload(scenario)).toBe(readFailed);
      expect(saysReload(overview)).toBe(readFailed);

      // Review C3 round 2 WR-02: only a `rebuilding` reason names the daily run
      // that retries it, on either surface.
      const rebuilding = reasonClass === "rebuilding";
      expect(/\bdaily\b|once a day/i.test(scenario.textContent ?? "")).toBe(rebuilding);
      expect(/\bdaily\b|once a day/i.test(overview.textContent ?? "")).toBe(rebuilding);
    },
  );

  // By design the Scenario reads the reason's BOOK-LEVEL line. When the Overview
  // can name the key (a labelled gap in the owner-only `keyDataGaps`, or a resolved
  // `notSyncingKeys`), it prints that key's own line instead; the Scenario payload
  // reaches neither input here, so it keeps the unnamed line for the same reason.
  // The two never claim a different cause (the reason and its class are shared);
  // the Overview just names which key. Pinned so the divergence stays by design.
  it("an Overview that names the key prints the key's own registry line; the Scenario keeps the reason's book-level line", () => {
    const payload = makePayload({
      equityHistoryState: "rebuilding",
      equityHistoryRebuildReason: "key_not_syncing",
      equityDailyPoints: [],
      equityDailyReturns: [],
    });
    const apiKeys = [{ id: "key-gap-1", exchange: "binance", label: "Main" }];
    render(
      <>
        <ScenarioComposer
          payload={payload}
          allocatorId={ALLOCATOR_A}
          allocatorMandate={null}
        />
        <MissingDataMessage
          lines={missingDataLines({
            gaps: [
              {
                apiKeyIds: ["key-gap-1"],
                cause: "not_syncing",
                firstMissingDay: null,
                ranges: null,
              },
            ],
            apiKeys,
            rebuilding: true,
            reason: "key_not_syncing",
            notSyncingKeys: apiKeys,
          })}
        />
      </>,
    );
    expect(degradeLineOf(screen.getByTestId("scenario-ownbook-rebuilding")).id).toBe(
      "allocation.book.key-not-syncing",
    );
    expect(degradeLineOf(screen.getByTestId("overview-missing-data")).id).toBe(
      "allocation.key-gap.not-syncing",
    );
  });

  // Fail-closed: no reason, or a reason this build does not know (a stale
  // client, a reason added later, a prototype key), reads the unknown-reason
  // line, the one the Overview message prints for it, rather than claiming a
  // failed read or a key to fix.
  it.each([
    ["null", null],
    ["missing", undefined],
    ["a reason this build does not know", "some_later_reason"],
    ["a prototype key", "constructor"],
  ] as const)(
    "rebuilding with reason %s: the Scenario reads the unknown-reason line, as the Overview does (SFH-C3-01, fail-closed)",
    (_label, reason) => {
      const payload = makePayload({
        equityHistoryState: "rebuilding",
        equityHistoryRebuildReason: reason as never,
        equityDailyPoints: [],
        equityDailyReturns: [],
      });
      if (reason === undefined) {
        delete (payload as Partial<MyAllocationDashboardPayload>).equityHistoryRebuildReason;
        expect("equityHistoryRebuildReason" in payload).toBe(false);
      }
      render(
        <>
          <ScenarioComposer
            payload={payload}
            allocatorId={ALLOCATOR_A}
            allocatorMandate={null}
          />
          <MissingDataMessage
            lines={missingDataLines({
              gaps: [],
              apiKeys: [],
              rebuilding: true,
              reason: reason as never,
              notSyncingKeys: null,
            })}
          />
        </>,
      );
      const scenario = screen.getByTestId("scenario-ownbook-rebuilding");
      const onScenario = degradeLineOf(scenario);
      expect(onScenario.id).toBe("allocation.book.unknown-reason");
      expect(onScenario.text).toBe(OWN_BOOK_UNKNOWN_REASON_COPY);
      expect(degradeLineOf(screen.getByTestId("overview-missing-data"))).toEqual(onScenario);
    },
  );

  // Review C3 round 2 IN-01: the Overview message fails closed through the same
  // guard. An unknown reason or a prototype key used to reach the per-reason
  // table unguarded: an unknown string drew an empty line, and "constructor"
  // handed React a function. It must render exactly what a book with no reason
  // renders (the one shipped fallback line).
  it.each([
    ["a reason this build does not know", "some_later_reason"],
    ["a prototype key", "constructor"],
  ] as const)(
    "the Overview message with reason %s renders what a null reason renders (IN-01, fail-closed)",
    (_label, reason) => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const message = (r: EquityHistoryRebuildReason | null) => (
        <MissingDataMessage
          lines={missingDataLines({
            gaps: [],
            apiKeys: [],
            rebuilding: true,
            reason: r,
            notSyncingKeys: null,
          })}
        />
      );
      try {
        const { unmount } = render(message(null));
        const generic = screen.getByTestId("overview-missing-data");
        const genericText = generic.textContent;
        const genericLines = generic.querySelectorAll("p").length;
        expect(genericText).toContain("hidden for your whole history for now");
        unmount();

        render(message(reason as never));
        const panel = screen.getByTestId("overview-missing-data");
        expect(panel.textContent).toBe(genericText);
        expect(panel.querySelectorAll("p").length).toBe(genericLines);
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        errorSpy.mockRestore();
      }
    },
  );

  // Review round 1 (WR-02): the `bookReturns.length < 2` guard in
  // `scenarioOwnBookDelta`. A 2-point book yields ONE return, and a Sharpe or
  // Sortino delta from one observation is not a number worth showing. The
  // series DOES reach the chart (so "ready" is honoured); only the delta is
  // absent, which isolates the guard from the rebuilding gate above.
  it("ready + a 2-point book (one derivable return): the series reaches the chart but no own-book delta is built", () => {
    const TWO_POINT_CURVE = THREE_POINT_CURVE.slice(0, 2);
    const payload = makePayload({
      ...oneKeyBook(),
      equityDailyPoints: TWO_POINT_CURVE,
      equityDailyReturns: THREE_POINT_RETURNS.slice(0, 1),
      equityHistoryState: "ready",
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const props = lastChart();
    expect(props.equityDailyPoints).toEqual(TWO_POINT_CURVE);
    expect(props.scenarioOwnBookDelta).toBeUndefined();
    expect(screen.queryByTestId("scenario-ownbook-rebuilding")).toBeNull();
  });

  // Review C2 SFH-11 (b). The producer emits only finite returns, so this is a
  // guard on a broken contract. Before, a non-finite return was filtered out
  // silently and the Sharpe and Sortino deltas were computed on fewer
  // observations with nothing said. Now the own-book leg is absent (as for a
  // book with no series) and the broken contract is logged.
  it("ready + a non-finite persisted return: no own-book delta is built, and the broken contract is logged", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ScenarioComposer
        payload={makePayload({
          ...oneKeyBook(),
          equityDailyPoints: THREE_POINT_CURVE,
          equityDailyReturns: [
            { date: "2026-01-02", value: 0.01 },
            { date: "2026-01-03", value: Number.NaN },
            { date: "2026-01-04", value: -0.0148 },
          ],
          equityHistoryState: "ready",
        })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expect(lastChart().scenarioOwnBookDelta).toBeUndefined();
    const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("non-finite own-book return");
    errSpy.mockRestore();
  });

  it("ready (regression guard): the own-book series and delta flow as before and no disclosure renders", () => {
    const payload = makePayload({
      ...oneKeyBook(),
      equityDailyPoints: THREE_POINT_CURVE,
      equityDailyReturns: THREE_POINT_RETURNS,
      equityHistoryState: "ready",
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const props = lastChart();
    expect(props.equityDailyPoints).toEqual(THREE_POINT_CURVE);
    expect(props.scenarioOwnBookDelta).toBeDefined();
    // The key's days in the scenario's window, not the two days of the composed record.
    expect(props.scenarioOwnBookDelta?.book_n).toBe(WIN_DATES.length);
    expect(screen.queryByTestId("scenario-ownbook-rebuilding")).toBeNull();
  });

  // Plan 11 (D-06). A deposit raises the book's dollar level without earning
  // anything. The level ratio reads 201,000 / 101,000 - 1 = +99% that day and
  // feeds it into the book's Sharpe, Sortino and max drawdown; the persisted
  // flow-neutral return for that day is 0. The delta must be computed from the
  // keys' persisted returns over the scenario's window, so no series handed to
  // sampleBasisRatios ever contains the deposit.
  it("ready + a deposit day: the own-book delta is computed from the persisted returns, not the level ratios", () => {
    const DEPOSIT_CURVE = [
      { date: "2026-01-01", value: 100_000 },
      { date: "2026-01-02", value: 101_000 },
      { date: "2026-01-03", value: 201_000 },
      { date: "2026-01-04", value: 202_005 },
    ];
    const FLOW_NEUTRAL_RETURNS = [
      { date: "2026-01-02", value: 0.01 },
      { date: "2026-01-03", value: 0 },
      { date: "2026-01-04", value: 0.005 },
    ];
    render(
      <ScenarioComposer
        payload={makePayload({
          ...oneKeyBook(),
          equityDailyPoints: DEPOSIT_CURVE,
          equityDailyReturns: FLOW_NEUTRAL_RETURNS,
          equityHistoryState: "ready",
        })}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const props = lastChart();
    expect(props.scenarioOwnBookDelta?.book_n).toBe(WIN_DATES.length);
    const seriesSeen = vi
      .mocked(sampleBasisRatios)
      .mock.calls.map((call) => call[0]);
    expect(seriesSeen.some((series) => series.length === WIN_DATES.length)).toBe(true);
    for (const series of seriesSeen) {
      expect(series.some((r) => r > 0.5)).toBe(false);
    }
  });

  it("ready: the live-book KPIs still reach the KPI strip (D-03)", () => {
    const payload = makePayload({
      ...oneKeyBook(),
      equityDailyPoints: THREE_POINT_CURVE,
      equityDailyReturns: THREE_POINT_RETURNS,
      equityHistoryState: "ready",
    });
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    expectCurrentAllocationOnStrip(payload);
    // 194 R3 WR-01: the three-point book is under D-15's minimum, so its ANNUALISED Sharpe is
    // withheld on the strip (the footer's delta already was). TWR and Max DD are not annualised.
    expect(vi.mocked(KpiStrip).mock.calls.at(-1)![0].liveMetrics?.sharpe).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Phase 167.1.2 SC-4 — a book whose every contributing key has weight 0 shows
// "no result", never a flat +0.00% line.
//
// The founder's book: the shared account's holdings were attributed to a key
// that does not contribute, so every CONTRIBUTING key's equity (its per-key
// weight) was 0, and the engine drew 100 days of +0.00%. The engine now returns
// its honest empty shape on zero weight mass; this pins that the composer
// passes that shape through (null KPIs, no chart series) instead of drawing it.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — 167.1.2 SC-4 zero weight mass renders no result", () => {
  const ZM_DATES = Array.from(
    { length: 14 },
    (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
  );
  const ZM_SERIES_A = ZM_DATES.map((date, i) => ({
    date,
    value: [0.004, -0.001, 0.002, 0.0005][i % 4],
  }));
  const ZM_SERIES_B = ZM_DATES.map((date, i) => ({
    date,
    value: [-0.012, 0.021, -0.006, 0.017][i % 4],
  }));
  // Synthetic identifiers only — the repo and `.planning/` are public.
  const ZM_KEY_A = "zeromass-key-a";
  const ZM_KEY_B = "zeromass-key-b";

  /** Two contributing keys, each with one spot holding worth `usd`. A spot
   *  holding's equity IS its `value_usd`, so `usd = 0` is weight 0 per key. */
  function zmBook(usdA: number, usdB: number): MyAllocationDashboardPayload {
    const keys = [ZM_KEY_A, ZM_KEY_B];
    return makePayload({
      apiKeys: keys.map((id) => ({ ...winApiKey(id), sync_status: null })),
      holdingsSummary: [
        {
          ...HOLDING_BTC,
          venue: "binance",
          symbol: "ZEROMASS-A",
          holding_type: "spot" as const,
          value_usd: usdA,
          api_key_id: ZM_KEY_A,
        },
        {
          ...HOLDING_BTC,
          venue: "okx",
          symbol: "ZEROMASS-B",
          holding_type: "spot" as const,
          value_usd: usdB,
          api_key_id: ZM_KEY_B,
        },
      ],
      perKeyReturnsByApiKeyId: {
        [ZM_KEY_A]: ZM_SERIES_A,
        [ZM_KEY_B]: ZM_SERIES_B,
      },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: [...keys],
      allocatorEligibleApiKeyIds: [...keys],
      contributingApiKeyIds: [...keys],
      bookEntryGateSatisfied: true,
    });
  }

  type ZmMetrics = {
    n: number;
    twr: number | null;
    sharpe: number | null;
    equity_curve: Array<{ date: string; value: number }>;
    member_count?: number;
  };
  const lastKpiScenario = (): ZmMetrics =>
    vi.mocked(KpiStrip).mock.calls.at(-1)![0]
      .scenarioMetrics as unknown as ZmMetrics;
  const lastChartSeries = (): Array<{ date: string; value: number }> =>
    (
      vi.mocked(ScenarioFactsheetChart).mock.calls.at(-1)![0] as {
        scenarioSeries: Array<{ date: string; value: number }>;
      }
    ).scenarioSeries;

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    cleanup();
  });

  function renderZm(payload: MyAllocationDashboardPayload) {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  it("control: the same book with real weight blends both keys into a curve (the fixture reaches the engine)", () => {
    renderZm(zmBook(40_000, 10_000));
    const sc = lastKpiScenario();
    expect(sc.n).toBeGreaterThan(0);
    expect(sc.twr).not.toBeNull();
    expect(lastChartSeries().length).toBeGreaterThan(0);
  });

  it("every contributing key at weight 0 → the KPI strip gets null metrics and the chart gets NO scenario series (today: a flat +0.00% curve)", () => {
    renderZm(zmBook(0, 0));
    const sc = lastKpiScenario();
    expect(sc.n).toBe(0);
    expect(sc.twr).toBeNull();
    expect(sc.sharpe).toBeNull();
    expect(sc.equity_curve).toEqual([]);
    // The members did exist: the composer's coverage cross-check reads them.
    expect(sc.member_count).toBe(2);
    // No flat line reaches the chart: an empty series, not 14 points at 1.0.
    expect(lastChartSeries()).toEqual([]);
    // No "+0.00%" anywhere on the surface (the fabricated figure).
    expect(document.body.textContent ?? "").not.toContain("+0.00%");
    // The blend header must not claim a mean over a window it does not have
    // (before the BlendHeader branch it read "Mean of 2 strategies · –").
    expect(screen.getByTestId("scenario-blend-header").textContent).toBe(
      "No weight on the selected strategies — not a blend",
    );
  });
});

// ---------------------------------------------------------------------------
// Phase 170 / SC1-LAYERS (C1-A2, 2026-09-28) — the scenario KPI strip stops
// being a second free-standing KPI layer. It is the last row of one square
// Blend-window data panel under a non-comparative "Scenario blend" eyebrow.
// KpiStrip is mocked in this file, so the case pins the shell and the
// variant passthrough; cell values, pills and sub-lines stay in KpiStrip's
// own suites (which this phase does not edit).
// ---------------------------------------------------------------------------

function classTokens(className: string): string[] {
  return className.split(/\s+/).filter(Boolean);
}

/** The square Blend-window panel: border + surface, no radius. */
function blendWindowPanel(from: HTMLElement): HTMLElement {
  let el: HTMLElement | null = from;
  while (el) {
    const tokens = classTokens(el.className || "");
    if (
      tokens.includes("border") &&
      tokens.includes("border-border") &&
      tokens.includes("bg-surface") &&
      !tokens.some((token) => token.startsWith("rounded"))
    ) {
      return el;
    }
    el = el.parentElement;
  }
  throw new Error("blend window panel not found");
}

/**
 * The "Scenario blend" eyebrow `<p>`. Phase 201 plan 34 (U-27) wraps its first word in a Term span, so
 * the paragraph's own text nodes read " blend" and `getByText("Scenario blend")` no longer finds it.
 * Find the Term and walk up to the paragraph whose full text is the label.
 */
function scenarioBlendEyebrow(): HTMLElement {
  const eyebrow = screen
    .getAllByText("Scenario", { selector: '[data-term="scenario"]' })
    .map((term) => term.closest("p"))
    .find((p) => p?.textContent === "Scenario blend");
  if (!eyebrow) throw new Error("Scenario blend eyebrow not found");
  return eyebrow;
}

// Phase 201 plan 34 (F-04, F-08, U-27): the composer's static "Scenario ..." labels explain the word
// through Form A, a `Term` around only the word `Scenario`. The visible text of each label is
// unchanged. The arms fail when a Term goes (no [data-term]), when a Term grows past the one word,
// when the label's text changes, and when an excluded string (the uppercase SCENARIO AUM field label,
// an accessible name, a prose sentence) picks up a Term.
describe("ScenarioComposer — Phase 201 plan 34 the Scenario labels explain scenario (U-27)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    cleanup();
  });

  function renderComposer(): void {
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  it("the h2 still reads Scenario draft and its word Scenario is the term", () => {
    renderComposer();
    const h2 = screen.getByRole("heading", { level: 2, name: "Scenario draft" });
    expect(h2.textContent).toBe("Scenario draft");
    const term = h2.querySelector('[data-term="scenario"]');
    expect(term).not.toBeNull();
    expect(term?.textContent).toBe("Scenario");
  });

  it("the KPI eyebrow still reads Scenario blend, keeps its mono uppercase voice, and its word Scenario is the term", () => {
    renderComposer();
    const eyebrow = scenarioBlendEyebrow();
    expect(eyebrow.textContent).toBe("Scenario blend");
    expect(eyebrow.querySelector('[data-term="scenario"]')?.textContent).toBe("Scenario");
    expect(eyebrow.className).toContain("font-mono");
    expect(eyebrow.className).toContain("uppercase");
  });

  it("no excluded string carries a Term: the SCENARIO AUM label, the footer's accessible name, a prose sentence", () => {
    renderComposer();
    const aum = document.querySelector('label[for="scenario-aum"]');
    expect(aum).not.toBeNull();
    expect(aum?.querySelector("[data-term]")).toBeNull();
    const footer = screen.getByRole("region", { name: /Scenario draft summary and actions/i });
    expect(footer.getAttribute("aria-label")).toBe("Scenario draft summary and actions");
    // Every Term of this key sits inside the one h2 or the one eyebrow, or the max-DD label:
    // never in a form label, a region name, or a sentence.
    for (const term of Array.from(document.querySelectorAll('[data-term="scenario"]'))) {
      expect(term.closest("label, [role=region]")).toBeNull();
    }
  });
});

describe("ScenarioComposer — Phase 170 SC1-LAYERS blend window (C1-A2)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    cleanup();
  });

  it("the scenario KPI strip sits in one square panel under a non-comparative Scenario blend eyebrow", () => {
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    const eyebrow = scenarioBlendEyebrow();
    const kpi = screen.getByTestId("kpi-strip-mock");
    // The eyebrow is immediately above the KPI group, not a sibling section.
    expect(eyebrow.nextElementSibling).toBe(kpi);
    expect(eyebrow.className).toContain("text-micro");
    expect(eyebrow.className).toContain("font-mono");
    expect(eyebrow.className).toContain("uppercase");
    expect(eyebrow.className).toContain("tracking-[0.18em]");
    expect(eyebrow.className).toContain("text-text-muted");
    // Frozen 170.1 COPY item (b): the eyebrow does not say what deltas compare
    // against. The row's only words are the label itself.
    expect(eyebrow.textContent).toBe("Scenario blend");
    expect(eyebrow.parentElement?.textContent?.trim()).toBe("Scenario blend");
    const panel = blendWindowPanel(kpi);
    expect(panel).toContainElement(eyebrow);
    expect(classTokens(panel.className).some((token) => token.startsWith("rounded"))).toBe(
      false,
    );
    const props = vi.mocked(KpiStrip).mock.calls.at(-1)?.[0];
    expect(props?.mode).toBe("scenario");
    expect(props?.variant).toBe("panel");
  });

  it("C1-A1: with a coverage window the header, control and timeline are hairline rows of the blend panel, ahead of the KPI row", () => {
    render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={`${ALLOCATOR_A}-p170-rows`}
        allocatorMandate={null}
      />,
    );
    const panel = screen.getByTestId("scenario-blend-window");
    const rows = Array.from(panel.children);
    expect(rows).toHaveLength(4);
    const header = screen.getByTestId("scenario-blend-header");
    const windowRow = screen.getByTestId("scenario-coverage-window");
    const timeline = document.getElementById("scenario-coverage-timeline");
    expect(timeline).not.toBeNull();
    expect(rows[0]).toBe(header.parentElement);
    expect(rows[1]).toBe(windowRow);
    expect(rows[2]).toBe(timeline!.parentElement);
    expect(rows[3]).toContainElement(scenarioBlendEyebrow());

    // Row 1 is padding only. Rows 2–4 carry the interior hairline.
    expect(classTokens(rows[0].className)).toEqual(
      expect.arrayContaining(["px-4", "py-3"]),
    );
    expect(classTokens(rows[0].className)).not.toContain("border-t");
    for (const row of rows.slice(1)) {
      const tokens = classTokens(row.className);
      expect(tokens).toContain("border-t");
      expect(tokens).toContain("border-border");
    }
    // 2026-09-28 Phase 170 C1-A1 — the window control is a panel row, not its
    // own rounded box. The class it replaced was
    // `mt-6 flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface px-4 py-3`.
    // RT-5 still focuses this same element (tabIndex -1, same testid).
    const windowTokens = classTokens(windowRow.className);
    expect(windowTokens).not.toContain("rounded-md");
    expect(windowTokens.some((token) => token.startsWith("rounded"))).toBe(false);
    expect(windowTokens).not.toContain("border");
    expect(windowTokens).not.toContain("bg-surface");
    expect(windowTokens).not.toContain("mt-6");
    expect(windowTokens).toEqual(
      expect.arrayContaining([
        "flex",
        "flex-wrap",
        "items-center",
        "gap-3",
        "px-4",
        "py-3",
      ]),
    );
    expect(windowRow).toHaveAttribute("tabindex", "-1");
  });

  it("C1-A1: with no window bounds the blend panel is the KPI row alone and that row has no leading hairline", () => {
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-p170-nowindow`}
        allocatorMandate={null}
      />,
    );
    expect(screen.queryByTestId("scenario-coverage-window")).not.toBeInTheDocument();
    expect(screen.queryByTestId("scenario-blend-header")).not.toBeInTheDocument();
    expect(document.getElementById("scenario-coverage-timeline")).toBeNull();
    const panel = screen.getByTestId("scenario-blend-window");
    const rows = Array.from(panel.children);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContainElement(scenarioBlendEyebrow());
    expect(classTokens(rows[0].className)).not.toContain("border-t");
  });

  it("C1-A3: the distribution and rolling cards sit in one closed section, and their headings are h3", () => {
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-p170-blend-detail`}
        allocatorMandate={null}
      />,
    );
    const details = document.getElementById(
      "composer-blend-detail",
    ) as HTMLDetailsElement | null;
    expect(details).not.toBeNull();
    expect(details!.tagName).toBe("DETAILS");
    // Closed by default. CollapsibleSection keeps children mounted, so both
    // data-panels are in the DOM while the section is shut.
    expect(details!.open).toBe(false);
    expect(details!.querySelector("summary")?.textContent).toContain(
      "Blend distribution and rolling windows",
    );
    const dist = details!.querySelector(
      '[data-panel="blend-returns-distribution"]',
    );
    const roll = details!.querySelector('[data-panel="blend-rolling"]');
    expect(dist).not.toBeNull();
    expect(roll).not.toBeNull();
    // 2026-09-28 Phase 170 C1-A3 — these two headings drop from h2 to h3 under
    // the section title. Size and weight classes stay `text-base font-semibold`.
    // The pre-existing getByText pins in the Phase 30 block still match the
    // words; they never pinned the heading level.
    const distHeading = dist!.querySelector("h3");
    const rollHeading = roll!.querySelector("h3");
    expect(distHeading?.textContent).toBe("Returns distribution");
    expect(rollHeading?.textContent).toBe("Rolling metrics");
    expect(distHeading?.className).toContain("text-base");
    expect(distHeading?.className).toContain("font-semibold");
    expect(rollHeading?.className).toContain("text-base");
    expect(rollHeading?.className).toContain("font-semibold");
    expect(dist!.querySelector("h2")).toBeNull();
    expect(roll!.querySelector("h2")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 194 plan 05 (D-04 as superseded by D-15) — the "Scenario blend" strip's
// annualised figures follow the blend's overlapping record. The blend of a
// per-key book is crypto (every supported venue is a crypto venue, so
// `blendPeriodsPerYear` gives 365), so the bound here is 90 CALENDAR days, not
// an observation count. These tests run the REAL gate (the afterEach above
// restores it) and read what the composer hands the strip.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — 194 D-15 blend figure gate", () => {
  /** A crypto per-key book whose overlap covers exactly `days` days (D-20: one daily return per day). */
  function blendOfDays(days: number) {
    const start = Date.UTC(2024, 0, 1);
    const series = Array.from({ length: days }, (_, i) => ({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      value: [0.012, -0.008, 0.02, -0.006, 0.014][i % 5],
    }));
    return makePayload({
      apiKeys: [
        {
          id: "key-crypto",
          exchange: "binance",
          label: "Desk",
          is_active: true,
          sync_status: null,
          last_sync_at: null,
          account_balance_usdt: null,
          created_at: "2026-01-01T00:00:00Z",
          sync_error: null,
          last_429_at: null,
          disconnected_at: null,
        },
      ],
      holdingsSummary: [
        { ...HOLDING_BTC, value_usd: 100_000, api_key_id: "key-crypto" },
      ],
      perKeyReturnsByApiKeyId: { "key-crypto": series },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: ["key-crypto"],
    });
  }

  /** Render the blend and return the metrics the composer handed the strip. */
  function renderBlend(days: number) {
    render(
      <ScenarioComposer
        payload={blendOfDays(days)}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
    return vi.mocked(KpiStrip).mock.calls.at(-1)![0].scenarioMetrics!;
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    cleanup();
  });

  it("89 days of crypto overlap: the annualised figures are withheld and one blend-worded reason says why", () => {
    const handed = renderBlend(89);
    expect(handed.cagr).toBeNull();
    expect(handed.volatility).toBeNull();
    expect(handed.sharpe).toBeNull();
    expect(handed.sortino).toBeNull();
    expect(screen.getByTestId("scenario-figure-gate-note").textContent).toBe(
      "Annualized figures appear once the blend's overlapping record reaches 90 days. It covers 89 days.",
    );
  });

  it("the blend is crypto by its legs: 89 observations would clear a 60-observation bound and is still withheld (89 days is under 90)", () => {
    // Were the record built on the 252 basis (a non-crypto blend, bound = 60
    // observations) this record would clear and show its figures.
    const handed = renderBlend(89);
    expect(handed.sharpe).toBeNull();
    expect(screen.getByTestId("scenario-figure-gate-note")).toBeInTheDocument();
  });

  it("exactly 90 days: the figures show, with the blend short-track note", () => {
    const handed = renderBlend(90);
    expect(Number.isFinite(handed.sharpe)).toBe(true);
    expect(handed.volatility).not.toBeNull();
    expect(screen.getByTestId("scenario-figure-gate-note").textContent).toBe(
      "CAGR, volatility, Sharpe, Sortino and Calmar are annualized from 90 days of overlapping record, under one year.",
    );
  });

  it("200 days: the figures show with '200 days of overlapping record'", () => {
    const handed = renderBlend(200);
    expect(Number.isFinite(handed.sharpe)).toBe(true);
    expect(screen.getByTestId("scenario-figure-gate-note").textContent).toContain(
      "200 days of overlapping record",
    );
  });

  it("500 days: the figures show and there is no note", () => {
    const handed = renderBlend(500);
    expect(Number.isFinite(handed.sharpe)).toBe(true);
    expect(screen.queryByTestId("scenario-figure-gate-note")).toBeNull();
  });
});

// ===========================================================================
// Phase 237 / FACT-02 (plan 08) — the composer's drawer-added row says "Updating"
// during a re-run (UI-SPEC S8).
//
// The returns API (plan 01) holds a pending or computing row over its stored
// success and says so with `analytics_updating: true`. The composer reads that
// boolean STRICTLY (=== true) off the lazily fetched body, merges it with the
// same precedence as series_state (book wins, then the lazy value, then false),
// purges it on removal, and prints ANALYTICS_UPDATING_LINE in the row's detail
// note slot. It never coexists with the metrics-absent or metrics-unavailable
// notes, because a held row carries figures.
// ===========================================================================
describe("ScenarioComposer — Phase 237 FACT-02 S8 the Updating line on a drawer-added row", () => {
  const UPD_ID = "dddddddd-1111-2222-3333-444444444444";
  const UPD_NAME = "Rerun Strat";
  const UPD_DATES = Array.from({ length: 12 }, (_, i) =>
    `2026-01-${String(i + 1).padStart(2, "0")}`,
  );
  const UPD_SERIES = UPD_DATES.map((date, i) => ({
    date,
    value: [0.01, -0.008, 0.012][i % 3],
  }));
  /** A held row's body: stored series AND stored scalars, the updating flag on top. */
  const heldBody = (extra: Record<string, unknown> = {}) => ({
    daily_returns: UPD_SERIES,
    series_state: "available",
    cagr: 0.234,
    sharpe: 1.87,
    ...extra,
  });
  const lineId = `scenario-detail-analytics-updating-${UPD_ID}`;

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  /** A fetch stub whose /returns responses come off a queue: each call parks
   *  until released, then answers the next queued body. */
  function stubQueuedReturns(bodies: Record<string, unknown>[]) {
    const releases: Array<() => void> = [];
    let call = 0;
    const fetchMock = vi.fn((url: string) => {
      if (String(url).startsWith("/api/benchmark/btc/prices")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
      }
      if (String(url).includes(`/api/strategies/${UPD_ID}/returns`)) {
        const body = bodies[Math.min(call, bodies.length - 1)];
        call += 1;
        return new Promise((resolve) => {
          releases.push(() =>
            resolve({ ok: true, status: 200, json: async () => body }),
          );
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    vi.stubGlobal("fetch", fetchMock);
    return {
      fetchMock,
      /** Resolve the oldest parked /returns call. */
      release: async () => {
        await act(async () => {
          releases.shift()?.();
          await Promise.resolve();
        });
      },
    };
  }

  function addRow() {
    addStrategy({
      id: UPD_ID,
      name: UPD_NAME,
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
  }

  function row(): HTMLElement {
    const el = document.querySelector(`[data-scope-ref="${UPD_ID}"]`);
    expect(el).not.toBeNull();
    return el as HTMLElement;
  }

  function openPanel(): HTMLElement {
    fireEvent.click(within(row()).getByRole("button", { name: UPD_NAME }));
    return screen.getByTestId(`scenario-detail-${UPD_ID}`);
  }

  /** Drive a drawer-added strategy through the lazy route with `body`, open its
   *  detail panel, and return the panel once the response has settled. */
  async function settledPanel(
    body: Record<string, unknown>,
    payload = makePayload(),
  ): Promise<HTMLElement> {
    const { release } = stubQueuedReturns([body]);
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    await release();
    return openPanel();
  }

  it("S8-1 a returns body that says analytics_updating true prints the verbatim line in the row's detail, with its degrade id, and the chip reads In blend", async () => {
    const p = await settledPanel(heldBody({ analytics_updating: true }));

    // Non-vacuity: the stored figures are on the row, so this is a held row and not an absent one.
    await waitFor(() => {
      expect(within(p).getByTestId(`scenario-detail-cagr-${UPD_ID}`).textContent).toBe("+23.4%");
    });
    const line = within(p).getByTestId(lineId);
    expect(line.textContent).toBe(ANALYTICS_UPDATING_LINE);
    expect(line.getAttribute("data-degrade-id")).toBe("scenario.analytics-updating");
    expect(line.tagName).toBe("P");
    expect(line.className).toContain("text-xs");
    expect(line.className).toContain("text-text-muted");
    // The chip is the S8 detail: a held series is `available`, so In blend and not Syncing.
    expect(row()).toHaveAttribute("data-series-state", "available");
    expect(within(row()).getByText("In blend")).toBeInTheDocument();
    expect(within(row()).queryByText("Syncing")).toBeNull();
  });

  it.each([
    ["false", { analytics_updating: false }],
    ["absent", {}],
    ["the string 'true'", { analytics_updating: "true" }],
    ["the number 1", { analytics_updating: 1 }],
    ["null", { analytics_updating: null }],
  ])("S8-2 analytics_updating %s is not a claim: no line (strict === true, T-237-14)", async (_label, extra) => {
    const p = await settledPanel(heldBody(extra));

    // Non-vacuity: the figures settled, so the panel is past its pending state.
    await waitFor(() => {
      expect(within(p).getByTestId(`scenario-detail-cagr-${UPD_ID}`).textContent).toBe("+23.4%");
    });
    expect(within(p).queryByTestId(lineId)).toBeNull();
    expect(p.textContent).not.toContain(ANALYTICS_UPDATING_LINE);
  });

  it("S8-3 with the unpriced note also rendered, the Updating line FOLLOWS it", async () => {
    const p = await settledPanel(
      heldBody({ analytics_updating: true, returns_unit: "BTC", native_unpriced: true }),
    );

    const unpriced = await within(p).findByTestId(`scenario-detail-usd-unpriced-${UPD_ID}`);
    const line = within(p).getByTestId(lineId);
    expect(
      unpriced.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("S8-4 never coexists with the metrics-absent note: a body with the flag but no figures shows the absence note and no line", async () => {
    const p = await settledPanel({
      daily_returns: UPD_SERIES,
      series_state: "available",
      analytics_updating: true,
    });

    await waitFor(() => {
      expect(
        within(p).getByText("No computed metrics for this strategy — open the factsheet for detail."),
      ).toBeInTheDocument();
    });
    expect(within(p).queryByTestId(lineId)).toBeNull();
  });

  it("S8-5 never coexists with the metrics-unavailable note: a failed fetch says it could not load, and no line", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (String(url).startsWith("/api/benchmark/btc/prices")) {
          return Promise.resolve({ ok: true, status: 200, json: async () => EMPTY_BTC_CLOSES });
        }
        if (String(url).includes(`/api/strategies/${UPD_ID}/returns`)) {
          return Promise.resolve({ ok: false, status: 500, json: async () => ({}) });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
      }),
    );
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    const p = openPanel();

    await waitFor(() => {
      expect(
        within(p).getByText("We could not load metrics for this strategy right now."),
      ).toBeInTheDocument();
    });
    expect(within(p).queryByTestId(lineId)).toBeNull();
    // Phase 315: the result leaves this strategy out, so the bar must not call it "about the same".
    expect(
      screen.getByText("A strategy has no figures here, so there is no comparison."),
    ).toBeInTheDocument();
  });

  it("S8-6 remove then re-add purges the fetched flag: the re-added row shows no line while its retry is in flight, and none after a body that says false", async () => {
    const { release } = stubQueuedReturns([
      heldBody({ analytics_updating: true }),
      heldBody({ analytics_updating: false }),
    ]);
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    await release();
    let p = openPanel();
    expect(within(p).getByTestId(lineId)).toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Remove from scenario/i }));
    });
    expect(document.querySelector(`[data-scope-ref="${UPD_ID}"]`)).toBeNull();

    // Re-add: the retry is parked, so nothing has told us anything yet. A surviving
    // map entry would print a stale line here.
    addRow();
    p = openPanel();
    expect(within(p).queryByTestId(lineId)).toBeNull();

    await release();
    await waitFor(() => {
      expect(within(p).getByTestId(`scenario-detail-cagr-${UPD_ID}`).textContent).toBe("+23.4%");
    });
    expect(within(p).queryByTestId(lineId)).toBeNull();
  });

  // Phase 237 plan 13 (S8b) — the book-strategy rows. The book value is the My-allocation
  // payload's `analytics_updating` (decided server-side by `analyticsHold`); a book row with
  // stored figures needs them on the payload, because a book row never fetches lazily.
  const bookStrategy = (updating: boolean | undefined) => {
    const row = catalogStrategy(UPD_ID, UPD_NAME, UPD_SERIES);
    row.strategy.strategy_analytics.cagr = 0.234;
    row.strategy.strategy_analytics.sharpe = 1.87;
    row.strategy.series_state = "available";
    if (updating !== undefined) row.strategy.analytics_updating = updating;
    return row;
  };
  const bookPayload = (updating: boolean | undefined) =>
    makePayload({ strategies: [bookStrategy(updating)] });

  /** A fetch stub for a book row: nothing but the BTC closes is ever asked for. */
  function stubNoLazyFetch() {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: async () =>
            String(url).startsWith("/api/benchmark/btc/prices") ? EMPTY_BTC_CLOSES : {},
        }),
      ),
    );
  }

  it("S8-7 a strategy that is in the book takes the book value, not the lazily fetched one: book false hides a lazy true", async () => {
    // Added while NOT in the book, the lazy body says true and the line shows.
    const { release } = stubQueuedReturns([heldBody({ analytics_updating: true })]);
    const { rerender } = render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    await release();
    const p = openPanel();
    expect(within(p).getByTestId(lineId)).toBeInTheDocument();

    // The same id now arrives in the book payload saying false: the book branch wins,
    // whatever the lazy map still holds for it.
    rerender(
      <ScenarioComposer
        payload={bookPayload(false)}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    expect(document.querySelector(`[data-scope-ref="${UPD_ID}"]`)).not.toBeNull();
    // Non-vacuity: the book row is on screen with its figures, so the absence is the rule's.
    expect(screen.getByTestId(`scenario-detail-cagr-${UPD_ID}`).textContent).toBe("+23.4%");
    expect(screen.queryByTestId(lineId)).toBeNull();
  });

  it("S8-8 a strategy that is in the book takes the book value: book true shows the line over a lazy false", async () => {
    const { release } = stubQueuedReturns([heldBody({ analytics_updating: false })]);
    const { rerender } = render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    await release();
    const p = openPanel();
    expect(within(p).queryByTestId(lineId)).toBeNull();

    rerender(
      <ScenarioComposer
        payload={bookPayload(true)}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    const line = screen.getByTestId(lineId);
    expect(line.textContent).toBe(ANALYTICS_UPDATING_LINE);
  });

  it("S8-9 a book-strategy row whose payload says analytics_updating true shows the same element as a drawer-added row, byte for byte", async () => {
    // The book row's detail panel renders with no lazy fetch at all.
    stubNoLazyFetch();
    const { unmount } = render(
      <ScenarioComposer
        payload={bookPayload(true)}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    const p = openPanel();
    expect(within(p).getByTestId(`scenario-detail-cagr-${UPD_ID}`).textContent).toBe("+23.4%");
    const bookLine = within(p).getByTestId(lineId);
    expect(bookLine.tagName).toBe("P");
    expect(bookLine.getAttribute("data-degrade-id")).toBe("scenario.analytics-updating");
    expect(bookLine.textContent).toBe(ANALYTICS_UPDATING_LINE);
    const bookHtml = bookLine.outerHTML;
    // No other surface of the composer (Holdings, the compare panel, the MTD column)
    // printed the claim: the row's own line is the only one.
    expect(
      document.querySelectorAll('[data-degrade-id="scenario.analytics-updating"]'),
    ).toHaveLength(1);
    unmount();
    cleanup();

    // The drawer-added row for the same strategy renders the identical element.
    lsStore.clear();
    const { release } = stubQueuedReturns([heldBody({ analytics_updating: true })]);
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    await release();
    const p2 = openPanel();
    expect(within(p2).getByTestId(lineId).outerHTML).toBe(bookHtml);
  });

  it.each([
    ["false", false],
    ["absent", undefined],
  ])("S8-10 a book strategy whose payload says analytics_updating %s shows no line", async (_label, value) => {
    stubNoLazyFetch();
    render(
      <ScenarioComposer
        payload={bookPayload(value)}
        allocatorId={`${ALLOCATOR_A}-p237-s8`}
        allocatorMandate={null}
      />,
    );
    addRow();
    const p = openPanel();
    expect(within(p).getByTestId(`scenario-detail-cagr-${UPD_ID}`).textContent).toBe("+23.4%");
    expect(within(p).queryByTestId(lineId)).toBeNull();
    expect(document.body.textContent).not.toContain(ANALYTICS_UPDATING_LINE);
  });
});

// ---------------------------------------------------------------------------
// Phase 282 COPY-01 — the composer hands the blend strip ONE explicit answer to
// "does this Scenario hold any strategy". KpiStrip is mocked in this file, so the
// observable is the `blankSlate` prop of its last call. The predicate is
// `engineSet.strategies.length === 0`, never the live book's day count.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — blank slate (COPY-01)", () => {
  const BS_DATES = Array.from({ length: 14 }, (_, i) =>
    `2026-03-${String(i + 1).padStart(2, "0")}`,
  );
  const BS_SERIES = BS_DATES.map((date, i) => ({
    date,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return props.isOpen ? <div data-testid="browse-drawer-mock" /> : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  function renderBlankSlateComposer(payload: MyAllocationDashboardPayload): void {
    render(
      <ScenarioComposer
        payload={payload}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  function lastBlankSlateProp(): boolean | undefined {
    return vi.mocked(KpiStrip).mock.calls.at(-1)?.[0]?.blankSlate;
  }

  it("COPY-01 blank slate: forced blank with nothing added passes blankSlate true", () => {
    // A book holder whose gate is unsatisfied is forced blank; nothing is added.
    renderBlankSlateComposer(makePayload({ perKeyDailiesGateSatisfied: false }));
    expect(KpiStrip).toHaveBeenCalled();
    expect(lastBlankSlateProp()).toBe(true);
  });

  it("COPY-01 one added strategy passes blankSlate false", () => {
    renderBlankSlateComposer(makePayload({ perKeyDailiesGateSatisfied: false }));
    expect(lastBlankSlateProp()).toBe(true);
    addStrategy({
      id: "copy01-added",
      name: "Copy01 Added",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    // One constituent is enough, even while its returns load.
    expect(lastBlankSlateProp()).toBe(false);
  });

  it("COPY-01 a book holder who chooses blank with nothing added gets blankSlate true", () => {
    renderBlankSlateComposer(
      makePayload(perKeyBook([{ id: "copy01-key", returns: BS_SERIES }])),
    );
    // The book is the entry mode and contributes a unit.
    expect(lastBlankSlateProp()).toBe(false);
    fireEvent.click(screen.getByTestId("scenario-entry-mode-blank"));
    expect(lastBlankSlateProp()).toBe(true);
  });

  it("COPY-01 a per-key book gets blankSlate false (the day count is not the predicate)", () => {
    // snapshotCount 5 would warm up the live strip; the scenario still holds a unit.
    renderBlankSlateComposer(
      makePayload({
        ...perKeyBook([{ id: "copy01-key", returns: BS_SERIES }]),
        snapshotCount: 5,
      }),
    );
    expect(lastBlankSlateProp()).toBe(false);
  });

  it("COPY-01 every source excluded still has constituents: blankSlate false and the 'Select at least one source' card renders", () => {
    renderBlankSlateComposer(
      makePayload({
        ...perKeyBook([{ id: "copy01-key", returns: BS_SERIES }]),
        apiKeys: [
          {
            id: "copy01-key",
            exchange: "binance",
            label: "Main desk",
            is_active: true,
            sync_status: null,
            last_sync_at: null,
            account_balance_usdt: null,
            created_at: "2026-01-01T00:00:00Z",
            sync_error: null,
            last_429_at: null,
            disconnected_at: null,
          },
        ],
      }),
    );
    fireEvent.click(
      screen.getByRole("switch", { name: "Include Binance — Main desk in projection" }),
    );
    expect(screen.getByTestId("scenario-constituent-empty")).toBeInTheDocument();
    expect(screen.getByText("Select at least one source")).toBeInTheDocument();
    expect(lastBlankSlateProp()).toBe(false);
  });

  // COPY-01 factsheet half — the slot reads the SAME isBlankSlate the tiles read. A
  // scenario with nothing in it must not mount the factsheet (it would print "0
  // observations" and a generic thesis) nor offer a benchmark overlay with no curve.
  it("COPY-01 blank slate: the factsheet slot is the empty card, with no chart and no BTC toggle", () => {
    renderBlankSlateComposer(makePayload({ perKeyDailiesGateSatisfied: false }));
    expect(screen.getByText("Scenario factsheet unavailable")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This scenario has no projected return history yet, so there's no factsheet to show. Add strategies with enough history to the scenario first.",
      ),
    ).toBeInTheDocument();
    expect(ScenarioFactsheetChart).not.toHaveBeenCalled();
    expect(screen.queryByTestId("scenario-factsheet-chart-mock")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /BTC Benchmark/ })).toBeNull();
    // The "Illustrative shape only" note describes a curve; none is drawn here (AUM is 0 by
    // construction in blank mode, so only the blank-slate predicate keeps it away).
    expect(screen.queryByText(/Illustrative shape only/)).toBeNull();
  });

  it("COPY-01 one added strategy mounts the factsheet and the BTC toggle", () => {
    renderBlankSlateComposer(makePayload({ perKeyDailiesGateSatisfied: false }));
    expect(screen.getByText("Scenario factsheet unavailable")).toBeInTheDocument();
    expect(screen.queryByText(/Illustrative shape only/)).toBeNull();
    addStrategy({
      id: "copy01-factsheet-added",
      name: "Copy01 Factsheet Added",
      markets: ["binance"],
      strategy_types: ["momentum"],
    });
    expect(ScenarioFactsheetChart).toHaveBeenCalled();
    expect(screen.queryByText("Scenario factsheet unavailable")).toBeNull();
    expect(screen.getByRole("checkbox", { name: /BTC Benchmark/ })).toBeInTheDocument();
    // AUM is still 0 here, so the note returns: the gate reads the blank-slate predicate, not AUM alone.
    expect(screen.getByText(/Illustrative shape only/)).toBeInTheDocument();
  });
});

// ===========================================================================
// 311 ROLEWALK — a scenario's author and the people it is shared with see one
// set of figures. The walk's case: two strategies at 50 % each with unequal
// histories, whose returns arrive one after the other. The composer froze its
// default window on the first arrival, the second fell out as "outside window",
// and the author read +22.17 % where the shared page read +6.64 %.
// ===========================================================================
describe("ScenarioComposer — 311 one window for the author, the saved scenario and the shared page", () => {
  const RECENT_ID = "31100000-0000-4000-8000-00000000000a";
  const LONG_ID = "31100000-0000-4000-8000-00000000000b";
  const series = (from: string, days: number, cycle: number[]) => {
    const t0 = Date.parse(`${from}T00:00:00Z`);
    return Array.from({ length: days }, (_, i) => ({
      date: new Date(t0 + i * 86_400_000).toISOString().slice(0, 10),
      value: cycle[i % cycle.length],
    }));
  };
  // RECENT: 2025-11-18 .. 2026-12-22. LONG: 2024-01-01 .. 2026-11-30, so neither covers the other.
  const SERIES: Record<string, { date: string; value: number }[]> = {
    [RECENT_ID]: series("2025-11-18", 400, [0.01, -0.008, 0.006, -0.005]),
    [LONG_ID]: series("2024-01-01", 1065, [-0.004, 0.003, 0.002]),
  };
  const COMMON = { start: "2025-11-18", end: "2026-11-30" };
  // A selected strategy that answers with no returns; set by the one test that uses it.
  const EMPTY_ID = "31100000-0000-4000-8000-00000000000c";
  const TRADITIONAL = { [RECENT_ID]: "traditional", [LONG_ID]: "traditional" };
  let assetClassById: Record<string, string>;
  let gone: Set<string>;

  let arrive: Record<string, () => void>;

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    pickerOnApply = null;
    arrive = {};
    assetClassById = {};
    gone = new Set();
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: {
      isOpen: boolean;
      onAdd: (s: unknown) => void;
    }) => {
      browseOnAdd = props.onAdd;
      return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const id = [RECENT_ID, LONG_ID, EMPTY_ID].find((x) =>
          String(url).includes(`/api/strategies/${x}/returns`),
        );
        if (id) {
          return new Promise((resolve) => {
            arrive[id] = () =>
              resolve({
                ok: !gone.has(id),
                status: gone.has(id) ? 404 : 200,
                json: async () => ({
                  daily_returns: SERIES[id] ?? [],
                  series_state: SERIES[id] ? "available" : "empty",
                  asset_class: assetClassById[id],
                }),
              });
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () =>
            String(url).startsWith("/api/benchmark/btc/prices") ? EMPTY_BTC_CLOSES : {},
        });
      }),
    );
    cleanup();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function deliver(id: string) {
    await waitFor(() => expect(arrive[id]).toBeDefined());
    await act(async () => {
      arrive[id]();
      await Promise.resolve();
    });
  }

  function renderWithBothAdded(key: string) {
    render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={`${ALLOCATOR_A}-311-${key}`}
        allocatorMandate={null}
      />,
    );
    for (const id of [RECENT_ID, LONG_ID]) {
      addStrategy({ id, name: `name-${id.slice(-1)}`, markets: [], strategy_types: [] });
    }
  }

  /** The draft the composer itself persisted, i.e. what Save and Share carry. */
  async function persistedDraft(key: string): Promise<ScenarioDraft> {
    let raw: string | undefined;
    await waitFor(() => {
      raw = [...lsStore.entries()].find(([k]) => k.endsWith(`-311-${key}`))?.[1];
      expect(raw).toContain(LONG_ID);
    });
    return JSON.parse(raw!) as ScenarioDraft;
  }

  type Metrics = {
    twr: number | null;
    sharpe: number | null;
    max_drawdown: number | null;
    n: number;
    effective_start: string | null;
    effective_end: string | null;
    member_ids?: string[];
  };
  const pick = (m: Metrics) => ({
    twr: m.twr,
    sharpe: m.sharpe,
    max_drawdown: m.max_drawdown,
    n: m.n,
    start: m.effective_start,
    end: m.effective_end,
    members: [...(m.member_ids ?? [])].sort(),
  });

  /** The same draft through the public page's resolver and the saved-scenario column. */
  function otherReaders(draft: ScenarioDraft) {
    const shared = resolveSharedScenario(
      {
        name: "s",
        draft,
        schema_version: draft.schema_version,
        series: [RECENT_ID, LONG_ID].map((id) => ({
          strategy_id: id,
          daily_returns: SERIES[id],
        })),
      },
      assetClassById,
    );
    if (shared.kind !== "ok") throw new Error(`shared page: ${shared.kind}`);
    const saved = computeMetricsForDraft(draft, {
      addedStrategyReturnsLookup: SERIES,
      addedStrategyMetadataLookup: Object.fromEntries(
        Object.entries(assetClassById).map(([id, asset_class]) => [
          id,
          { disclosure_tier: "public" as const, cagr: null, sharpe: null, asset_class },
        ]),
      ),
    });
    return { shared: pick(shared.metrics), saved: pick(saved), leftOut: shared.leftOut };
  }

  it.each([
    ["recent-first", [RECENT_ID, LONG_ID]],
    ["long-first", [LONG_ID, RECENT_ID]],
  ])("same window, members and figures on all three, whatever arrives first (%s)", async (key, order) => {
    renderWithBothAdded(key);
    await deliver(order[0]);
    await deliver(order[1]);
    await waitFor(() => expect(lastScenarioMetrics()?.member_count).toBe(2));

    const author = pick(lastScenarioMetrics() as unknown as Metrics);
    expect(author).toMatchObject(COMMON);
    const { shared, saved, leftOut } = otherReaders(await persistedDraft(key));
    expect(shared).toEqual(author);
    expect(saved).toEqual(author);
    expect(leftOut).toEqual({ names: [], unnamed: 0 });
    expect(screen.queryByTestId("scenario-auto-excluded-group")).not.toBeInTheDocument();
  });

  // The review of round 3: a strategy that is "not included" still set the day basis, and
  // without a common window it also sat in the divisor.
  it.each(["no-returns", "gone"])("a selected strategy without returns changes no figure on any of the three (%s)", async (key) => {
    if (key === "gone") gone.add(EMPTY_ID);
    const sharpeNow = () => (lastScenarioMetrics() as unknown as Metrics | undefined)?.sharpe;
    assetClassById = TRADITIONAL;
    renderWithBothAdded(key);
    await deliver(RECENT_ID);
    await deliver(LONG_ID);
    await waitFor(() => expect(sharpeNow()).toEqual(expect.any(Number)));
    const before = pick(lastScenarioMetrics() as unknown as Metrics);

    addStrategy({ id: EMPTY_ID, name: "name-c", markets: [], strategy_types: [] });
    await deliver(EMPTY_ID);
    await waitFor(() =>
      expect(screen.getByTestId("scenario-blend-header")).toHaveTextContent(
        "1 selected strategy not included",
      ),
    );
    await waitFor(() => expect(sharpeNow()).toBe(before.sharpe));
    let draft = await persistedDraft(key);
    await waitFor(async () => {
      draft = await persistedDraft(key);
      expect(draft.addedStrategies).toHaveLength(3);
    });
    const { shared, saved } = otherReaders(draft);
    expect(shared).toEqual(before);
    expect(saved).toEqual(before);
  });

  it("a strategy still loading is counted as not included, not listed as outside the window", async () => {
    renderWithBothAdded("loading");
    await deliver(RECENT_ID);
    await waitFor(() => expect(lastScenarioMetrics()?.member_count).toBe(1));
    expect(screen.getByTestId("scenario-blend-header")).toHaveTextContent(
      "1 strategy — not a blend · 1 selected strategy not included",
    );
    expect(screen.queryByTestId("scenario-auto-excluded-group")).not.toBeInTheDocument();
    await deliver(LONG_ID);
    await waitFor(() =>
      expect(screen.getByTestId("scenario-blend-header")).not.toHaveTextContent("not included"),
    );
  });

  it("a window the user set does not move when a late series arrives, and all three readers name the one it leaves out", async () => {
    renderWithBothAdded("own-window");
    await deliver(RECENT_ID);
    await waitFor(() => expect(lastScenarioMetrics()?.member_count).toBe(1));
    const own = { start: "2026-01-01", end: "2026-12-22" };
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => pickerOnApply!(own));
    await deliver(LONG_ID);
    await waitFor(() =>
      expect(screen.getByTestId("scenario-auto-excluded-group")).toHaveTextContent("name-b"),
    );

    const author = pick(lastScenarioMetrics() as unknown as Metrics);
    expect(author).toMatchObject({ ...own, members: [RECENT_ID] });
    let draft = await persistedDraft("own-window");
    await waitFor(async () => {
      draft = await persistedDraft("own-window");
      expect(draft.window).toEqual(own);
    });
    const { shared, saved, leftOut } = otherReaders(draft);
    expect(shared).toEqual(author);
    expect(saved).toEqual(author);
    expect(leftOut).toEqual({ names: ["name-b"], unnamed: 0 });
  });
});

// The default window is the common period of what is selected NOW. A window the user set stays.
describe("ScenarioComposer — a changed set of strategies gets its own common period", () => {
  const KEY = "win-set-key";
  const LONG = "win-set-long";
  const SHORT = "win-set-short";
  const ENDED = "win-set-ended";
  const windowText = () => screen.getByTestId("scenario-coverage-window-value").textContent;
  const jan = (from: number, to: number) => `Jan\u00a0${from},\u00a02026 – Jan\u00a0${to},\u00a02026`;
  const add = (id: string) => addStrategy({ id, name: id, markets: [], strategy_types: [] });

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    browseOnAdd = null;
    pickerOnApply = null;
    vi.mocked(StrategyBrowseDrawer).mockImplementation(((props: { onAdd: (s: unknown) => void }) => {
      browseOnAdd = props.onAdd;
      return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any);
    cleanup();
  });

  // The book's key covers 4 to 9 January, LONG 1 to 12, SHORT 6 to 12, ENDED 1 to 3.
  function mount(test: string) {
    let open: ((row: { id: string; name: string; draft: unknown }) => void) | null = null;
    render(
      <ScenarioComposer
        payload={makePayload({
          ...winUnits([{ id: KEY, dates: WIN_DATES.slice(3, 9) }]),
          apiKeys: [winApiKey(KEY)],
          strategies: [
            catalogStrategy(LONG, LONG, mkWinStrat(LONG, WIN_DATES).daily_returns),
            catalogStrategy(SHORT, SHORT, mkWinStrat(SHORT, WIN_DATES.slice(5)).daily_returns),
            catalogStrategy(ENDED, ENDED, mkWinStrat(ENDED, WIN_DATES.slice(0, 3)).daily_returns),
          ],
        })}
        allocatorId={`${ALLOCATOR_A}-winset-${test}`}
        allocatorMandate={null}
        onRegisterOpen={(fn) => {
          open = fn;
        }}
      />,
    );
    expect(windowText()).toContain(jan(4, 9));
    return (row: { id: string; name: string; draft: unknown }) => act(() => open!(row));
  }

  it("Blank slate, then one strategy: its full record, not the period of the book shown before", () => {
    mount("blank");
    fireEvent.click(screen.getByTestId("scenario-entry-mode-blank"));
    add(LONG);
    expect(windowText()).toContain(jan(1, 12));
  });

  it("adding a strategy narrows the period to what all share, removing it widens it again", () => {
    mount("add-remove");
    fireEvent.click(screen.getByTestId("scenario-entry-mode-blank"));
    add(LONG);
    add(SHORT);
    expect(windowText()).toContain(jan(6, 12));
    expect(lastScenarioMetrics()?.member_count).toBe(2);
    fireEvent.click(screen.getAllByRole("button", { name: /Remove from scenario/i })[1]);
    expect(windowText()).toContain(jan(1, 12));
  });

  // Without a common period the engine blends over all history, where an ended strategy
  // keeps its weight and adds 0. The reader must be told what the figures count.
  it("without a common period the page says what the figures cover", () => {
    mount("no-overlap");
    fireEvent.click(screen.getByTestId("scenario-entry-mode-blank"));
    add(ENDED);
    add(SHORT);
    expect(lastScenarioMetrics()?.member_count).toBe(2);
    expect(screen.getByTestId("scenario-empty-intersection-banner")).toHaveTextContent(
      "The figures below cover all history and count a strategy as 0% after its record ends",
    );
  });

  it("switching a key off gives the period of the rest", () => {
    mount("key-off");
    add(LONG);
    expect(windowText()).toContain(jan(4, 9));
    fireEvent.click(screen.getByRole("switch", { name: /^Include .* in projection$/ }));
    expect(windowText()).toContain(jan(1, 12));
  });

  it("opening a saved scenario without a window of its own gives that scenario's common period", () => {
    const openSaved = mount("saved");
    fireEvent.click(screen.getByTestId("scenario-entry-mode-blank"));
    add(SHORT);
    expect(windowText()).toContain(jan(6, 12));
    openSaved({
      id: "winset-saved",
      name: "Saved",
      draft: defaultDraftFromHoldings(
        winUnits([{ id: KEY, dates: WIN_DATES.slice(3, 9) }]).holdingsSummary as Parameters<typeof defaultDraftFromHoldings>[0],
      ),
    });
    expect(windowText()).toContain(jan(4, 9));
  });

  it("a window the user set stays when the set changes", () => {
    mount("own-window");
    add(LONG);
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => pickerOnApply!({ start: "2026-01-05", end: "2026-01-08" }));
    fireEvent.click(screen.getByRole("switch", { name: /^Include .* in projection$/ }));
    expect(windowText()).toContain(jan(5, 8));
  });
});

// The founder's rule of 24 December: "vs current allocation" compares one period on both sides.
describe("ScenarioComposer — the current allocation is read over the scenario's own period", () => {
  const LATE = "one-period-late-key";
  // The first half moves far more than the second, so a whole-record figure cannot pass for one
  // of the second half.
  const DAYS = Array.from({ length: 400 }, (_, i) =>
    new Date(Date.UTC(2025, 6, 1) + i * 86_400_000).toISOString().slice(0, 10),
  );
  const BOOK_KEY = "one-period-key";
  const wild = DAYS.map((date, i) => ({
    date,
    value: (i < 200 ? [0.03, -0.04, 0.02] : [0.004, -0.003, 0.002])[i % 3],
  }));
  // The strip's four cells plus the two whole-period figures the footer compares.
  const FIGURES = ["ytd_twr", "sharpe", "max_drawdown_12m", "avg_pairwise_correlation", "twr", "max_drawdown"] as const;

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    pickerOnApply = null;
    cleanup();
  });

  function mount(test: string, lateFrom?: number) {
    const keys = [
      { id: BOOK_KEY, dates: DAYS },
      ...(lateFrom === undefined ? [] : [{ id: LATE, dates: DAYS.slice(lateFrom) }]),
    ];
    render(
      <ScenarioComposer
        payload={makePayload({
          ...winUnits(keys),
          perKeyReturnsByApiKeyId: {
            [BOOK_KEY]: wild,
            ...(lateFrom === undefined
              ? {}
              : { [LATE]: wild.slice(lateFrom).map((d, i) => ({ ...d, value: i % 2 ? 0.002 : -0.001 })) }),
          },
          apiKeys: keys.map((k) => winApiKey(k.id)),
          // What the server sends: the whole record. Nothing may be compared with it.
          liveBaselineMetrics: {
            aum: 1, ytdTwr: 9, sharpe: 9, maxDd: -0.9, avgRho: 0.9,
            equity: DAYS.map((date) => ({ date, value: 1 })), drawdown: [],
          },
        })}
        allocatorId={`${ALLOCATOR_A}-one-period-${test}`}
        allocatorMandate={null}
      />,
    );
  }
  const setWindow = (start: string, end: string) => {
    fireEvent.click(screen.getByRole("button", { name: /set coverage window/i }));
    act(() => pickerOnApply!({ start, end }));
  };
  const strip = () => vi.mocked(KpiStrip).mock.calls.at(-1)![0];

  it("an unchanged scenario on a shorter window differs from the current allocation by nothing", () => {
    mount("same");
    setWindow(DAYS[200], DAYS[399]);
    for (const k of ["sharpe", "max_drawdown_12m", "twr", "max_drawdown"] as const) {
      expect(strip().liveMetrics?.[k]).toEqual(expect.any(Number));
      expect(strip().liveMetrics?.[k]).toBe(strip().scenarioMetrics?.[k]);
    }
  });

  it("a key that does not cover the scenario's window leaves no current figure in any comparison", () => {
    mount("late", 300);
    setWindow(DAYS[200], DAYS[399]);
    // The scenario itself still has figures: the late key is left out of it, and says so.
    expect(lastScenarioMetrics()?.member_count).toBe(1);
    expect(strip().scenarioMetrics?.twr).toEqual(expect.any(Number));
    for (const k of FIGURES) expect(strip().liveMetrics?.[k]).toBeNull();
  });

  it("the dashes come with their reason, and an ordinary comparison without one", () => {
    mount("reason", 300);
    expect(strip().liveMetrics?.twr).toEqual(expect.any(Number));
    expect(screen.queryByTestId("scenario-no-comparison-note")).not.toBeInTheDocument();
    expect(screen.queryByTestId("scenario-comparison-gap-note")).not.toBeInTheDocument();
    setWindow(DAYS[200], DAYS[399]);
    expect(screen.getByTestId("scenario-no-comparison-note")).toHaveTextContent(
      "No comparison with your current allocation: one of its keys has no returns for part of this period.",
    );
  });

  it("a key that holds money but has no returns yet is named as missing from the comparison", () => {
    const base = winUnits([{ id: BOOK_KEY, dates: DAYS }, { id: LATE, dates: DAYS }]);
    render(
      <ScenarioComposer
        payload={makePayload({
          ...base,
          perKeyReturnsByApiKeyId: { [BOOK_KEY]: wild },
          contributingApiKeyIds: [BOOK_KEY],
          allocatorEligibleApiKeyIds: [BOOK_KEY, LATE],
          apiKeys: [winApiKey(BOOK_KEY), winApiKey(LATE)],
        })}
        allocatorId={`${ALLOCATOR_A}-one-period-unread`}
        allocatorMandate={null}
      />,
    );
    expect(strip().liveMetrics?.twr).toEqual(expect.any(Number));
    expect(strip().liveMetrics?.twr).toBe(strip().scenarioMetrics?.twr);
    expect(screen.getByTestId("scenario-comparison-gap-note")).toHaveTextContent(
      "Compared without 1 key of your current allocation that has no returns yet.",
    );
  });

  // U29: without a common window the days cover every selected leg, one with no weight included.
  it("strategies without a common period get no year-to-date, no 12-month drawdown and no comparison", () => {
    render(
      <ScenarioComposer
        payload={makePayload({
          ...winUnits([{ id: BOOK_KEY, dates: DAYS.slice(0, 150) }, { id: LATE, dates: DAYS.slice(200) }]),
          apiKeys: [winApiKey(BOOK_KEY), winApiKey(LATE)],
        })}
        allocatorId={`${ALLOCATOR_A}-one-period-disjoint`}
        allocatorMandate={null}
      />,
    );
    const { scenarioMetrics, liveMetrics } = strip();
    expect(scenarioMetrics?.twr).toEqual(expect.any(Number));
    expect(scenarioMetrics?.ytd_twr).toBeNull();
    expect(scenarioMetrics?.max_drawdown_12m).toBeNull();
    expect(scenarioMetrics?.portfolio_daily_returns).toBeUndefined();
    expect(liveMetrics?.twr).toBeNull();
    expect(screen.getByTestId("scenario-no-comparison-note")).toHaveTextContent(
      "the selected strategies share no common period",
    );
  });
});

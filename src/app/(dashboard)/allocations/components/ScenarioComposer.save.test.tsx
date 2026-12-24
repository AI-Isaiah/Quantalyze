/**
 * Phase 23 / Plan 04 / Task 2 — RED tests for the Save/Update toolbar +
 * loadedScenarioId + codec-trichotomy Open handling on ScenarioComposer.
 *
 * PERSIST-02. The composer gains:
 *   - a Save/Update toolbar in the existing header row (NO modal):
 *       · no scenario open (loadedScenarioId null) → primary "Save scenario"
 *         → reveals an inline "Name this scenario" input + confirm → POST →
 *         on success set loadedScenarioId to the returned id;
 *       · a saved scenario open (loadedScenarioId set) → primary "Update
 *         scenario" (PUT that row) + secondary "Save as new scenario" (POST a
 *         new row → set the new id);
 *   - Open(savedRow): decode row.draft through scenarioDraftCodec —
 *       · ok → hydrateFromSaved + set loadedScenarioId;
 *       · readonly (newer version) → hydrate + set loadedScenarioId + render
 *         the read-only notice + block edits;
 *       · reset (older/invalid) → do NOT hydrate, render the honest "older
 *         format" notice (NEVER a silent empty composer);
 *   - reset() clears loadedScenarioId;
 *   - a drifted (fingerprint-mismatch) reopen surfaces the EXISTING banner;
 *   - a hard save/open failure routes the canonical error copy.
 *
 * The Open path is driven via the `onRegisterOpen` prop — the composer hands the
 * parent (the saved-scenarios list, a later plan) its imperative Open handler.
 * The test grabs it the same way.
 *
 * Mock + fixture conventions mirror ScenarioComposer.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, waitFor } from "@testing-library/react";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import {
  computeHoldingsFingerprint,
  MAX_MEMBER_KEY_IDS,
  scenarioStorageKey,
  SCENARIO_SCHEMA_VERSION,
  type ScenarioDraft,
} from "../lib/scenario-state";
import { MAX_LEVERAGE } from "@/lib/leverage";

// --- next/navigation mock -------------------------------------------------

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/allocations",
  useSearchParams: () => new URLSearchParams(),
}));

// --- Component / module mocks (inert spies; prop wiring is the UUT) --------

vi.mock("../widgets/performance/EquityChart", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../widgets/performance/EquityChart")
  >();
  return { ...actual, EquityChart: vi.fn(() => <div data-testid="equity-chart-mock" />) };
});
vi.mock("../widgets/performance/DrawdownChart", () => {
  const Mock = vi.fn(() => <div data-testid="drawdown-chart-mock" />);
  return { default: Mock, deriveSnapshotDrawdowns: vi.fn(() => []) };
});
vi.mock("./KpiStrip", () => ({ KpiStrip: vi.fn(() => <div data-testid="kpi-strip-mock" />) }));
vi.mock("./StrategyBrowseDrawer", () => ({
  StrategyBrowseDrawer: vi.fn(
    ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div data-testid="browse-drawer-mock" /> : null),
  ),
}));
vi.mock("./BridgeDrawer", () => ({
  BridgeDrawer: vi.fn(
    ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div data-testid="bridge-drawer-mock" /> : null),
  ),
}));
vi.mock("./ScenarioCommitDrawer", () => ({
  ScenarioCommitDrawer: vi.fn(
    ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div data-testid="commit-drawer-mock" /> : null),
  ),
}));
vi.mock("../ScenarioFlaggedHoldingsList", () => ({
  ScenarioFlaggedHoldingsList: vi.fn(() => <div data-testid="flagged-list-mock" />),
}));
// SFH-2 — a corrupt persisted leverage (T_LEV_LOAD3's 999) now emits a Sentry
// warning on rehydrate-sanitize. Stub the helper so the suite stays hermetic
// (no real @sentry import) — the coercion signal itself is asserted in
// src/lib/leverage.test.ts.
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: vi.fn() }));
// ENGINE-01 (Phase 63): the composer builds its series-space engine set from the
// REAL per-key + added constructions, so this suite keeps them genuine via
// importOriginal. The windowed-save (review-CR-01) tests drive their two-strategy
// unequal-span book through the real per-key path (book+gate payload fixtures).
vi.mock("../lib/scenario-adapter", async (importOriginal) => {
  const actualAdapter =
    await importOriginal<typeof import("../lib/scenario-adapter")>();
  // ENGINE-01 (Phase 63): the composer builds its series-space engine set from
  // the REAL per-key + added constructions, so keep them genuine. The former
  // holdings-snapshot builder was removed from the composer — nothing to stub.
  return { ...actualAdapter };
});

// --- Imports after mocks --------------------------------------------------

import { ScenarioComposer, type SavedScenarioRow } from "./ScenarioComposer";
// SP-C1 — read the committed `scenarioAum` off the mocked drawer's props (the
// established cross-suite oracle for "what the draft actually holds").
import { ScenarioCommitDrawer } from "./ScenarioCommitDrawer";

// --- localStorage mock ----------------------------------------------------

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
// Phase 140.5-01 / SEAMPROSE-04 — installed PER TEST, not at module scope.
// `vitest.config.ts` sets `unstubGlobals: true`, which restores stubbed globals
// before every test, so a stub applied once at import time is gone by the time
// the first test runs. Re-applying it here also removes a real leak: a stub set
// at module scope is never undone, so it reaches every later file in the same
// worker (DEF-16-1).
beforeEach(() => {
  vi.stubGlobal("localStorage", localStorageMock);
});

// --- Fixtures -------------------------------------------------------------

const ALLOCATOR_A = "allocator-a-uuid";
const SAVED_ID = "11111111-1111-1111-1111-111111111111";
const NEW_ID = "22222222-2222-2222-2222-222222222222";

const HOLDING_BTC = {
  symbol: "BTC",
  venue: "binance",
  holding_type: "spot" as const,
  value_usd: 60_000,
  quantity: 1,
  mark_price_usd: 60_000,
  api_key_id: "key-binance",
  side: null as "long" | "short" | "flat" | null,
  entry_price: null as number | null,
  unrealized_pnl_usd: null as number | null,
};
const HOLDING_ETH = {
  symbol: "ETH",
  venue: "binance",
  holding_type: "spot" as const,
  value_usd: 40_000,
  quantity: 10,
  mark_price_usd: 4_000,
  api_key_id: "key-binance",
  side: null as "long" | "short" | "flat" | null,
  entry_price: null as number | null,
  unrealized_pnl_usd: null as number | null,
};

const REF_BTC = "holding:binance:BTC:spot";
const REF_ETH = "holding:binance:ETH:spot";

const HOLDINGS = [HOLDING_BTC, HOLDING_ETH];
const CURRENT_FP = computeHoldingsFingerprint(HOLDINGS);

/** A saved draft that matches the current holdings (codec → "ok"). */
function okDraft(): ScenarioDraft {
  return {
    schema_version: SCENARIO_SCHEMA_VERSION,
    init_holdings_fingerprint: CURRENT_FP,
    toggleByScopeRef: { [REF_BTC]: true, [REF_ETH]: true },
    addedStrategies: [],
    weightOverrides: { [REF_BTC]: 0.6, [REF_ETH]: 0.4 },
    memberKeyIds: [],
    lastEditedAt: "2026-06-01T00:00:00.000Z",
  };
}

/** Matches the holdings shape but drifted fingerprint (codec → "ok", banner). */
function driftedDraft(): ScenarioDraft {
  return { ...okDraft(), init_holdings_fingerprint: "stale-fingerprint-other-book" };
}

let registeredOpen: ((row: SavedScenarioRow) => void) | null = null;

function makePayload(
  overrides: Partial<MyAllocationDashboardPayload> = {},
): MyAllocationDashboardPayload {
  const base = {
    portfolio: null,
    analytics: null,
    strategies: [],
    apiKeys: [],
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    outcomes: [],
    holdingsSummary: HOLDINGS,
    snapshotCount: 60,
    allKeysStale: false,
    lastSyncAt: null,
    hasSyncing: false,
    equityDailyPoints: [
      { date: "2026-01-01", value: 100_000 },
      { date: "2026-01-02", value: 101_000 },
    ],
    activeVenues: ["Binance"],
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
    // Phase 37 / DSRC-01 — per-key channel additive fields (no per-key coverage
    // here; the per-source control stays hidden — gate false).
    perKeyReturnsByApiKeyId: {},
    perKeyDailiesGateSatisfied: false,
    eligibleApiKeyIds: [],
    apiKeysCount: 1,
    mandateIsSet: false,
    ...overrides,
  } as MyAllocationDashboardPayload;

  // Phase 151 / AUM-04 — LEGACY-EQUIVALENT defaults for the split book-entry
  // gate. This builder casts its literal, so 151-02's three additive fields were
  // never forced onto it by the typechecker and arrive `undefined` — which the
  // composer's `?? false` reads as "no reachable book", silently dropping every
  // gate-true fixture in this file into blank mode. In a pre-split world every
  // eligible key is an allocator key and the all-or-nothing gate is true iff
  // they all contribute, so this mapping reproduces the old behaviour exactly.
  // An explicit override always wins (`??` falls through on undefined only).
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

function renderComposer() {
  return render(
    <ScenarioComposer
      payload={makePayload()}
      allocatorId={ALLOCATOR_A}
      allocatorMandate={null}
      onRegisterOpen={(open) => {
        registeredOpen = open;
      }}
    />,
  );
}

function openRow(row: SavedScenarioRow) {
  expect(registeredOpen).not.toBeNull();
  act(() => {
    registeredOpen!(row);
  });
}

// BENCH-01 — the composer now fires a benign GET /api/benchmark/btc/prices on mount.
// These tests assert the SAVE/UPDATE request specifically, so filter the global
// fetch mock to the scenario-save endpoint (the benchmark fetch is unrelated
// transport and must not pollute the save-request assertions).
const SAVE_URL_RE = /\/api\/allocator\/scenario\/saved/;
function saveCalls(
  fetchMock: ReturnType<typeof vi.fn>,
): Array<[string, RequestInit | undefined]> {
  return fetchMock.mock.calls.filter((c) =>
    SAVE_URL_RE.test(String(c[0])),
  ) as Array<[string, RequestInit | undefined]>;
}

// A fetch mock that answers the BTC closes route with an empty closes body (so
// the composer has no benchmark — irrelevant to the save flow; Phase 169.4 D-67)
// and routes every other URL to `saveResponse`.
function makeFetchMock(
  saveResponse: () => { ok: boolean; status: number; json: () => Promise<unknown> },
): ReturnType<typeof vi.fn> {
  return vi.fn(async (url: string) => {
    if (String(url).startsWith("/api/benchmark/btc/prices")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ prices: [], dropped: [], through: null }),
      };
    }
    return saveResponse();
  });
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe("ScenarioComposer — Save/Update toolbar + codec Open (Phase 23 Plan 04)", () => {
  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    registeredOpen = null;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  // -------------------------------------------------------------------------
  // T_SAVE1 — no scenario open → "Save scenario"; inline name input (no modal)
  // -------------------------------------------------------------------------
  it("T_SAVE1 no scenario open → primary 'Save scenario'; click reveals an inline name input (no modal)", () => {
    renderComposer();

    // 201 D-18 / U-19: the composed surface's h2 names a scenario draft, never a portfolio.
    expect(
      screen.getByRole("heading", { level: 2, name: "Scenario draft" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Scenario portfolio")).not.toBeInTheDocument();

    const saveBtn = screen.getByRole("button", { name: /^Save scenario$/i });
    expect(saveBtn).toBeInTheDocument();
    // Update / Save-as-new are NOT present yet (no scenario open).
    expect(
      screen.queryByRole("button", { name: /Update scenario/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Save as new scenario/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(saveBtn);
    // Inline input appears (NOT a modal — no dialog role).
    expect(
      screen.getByPlaceholderText(/Name this scenario/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SAVE2 — name validation: empty → copy; >120 → copy
  // -------------------------------------------------------------------------
  it("T_SAVE2 inline name validation: empty → 'Enter a name…'; over 120 chars → limit copy; no POST fired", () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "x" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));

    const input = screen.getByPlaceholderText(/Name this scenario/i);
    const confirm = screen.getByRole("button", { name: /^Save$/i });

    // Empty submit.
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(confirm);
    expect(
      screen.getByText(/Enter a name to save this scenario\./i),
    ).toBeInTheDocument();
    // No SAVE request fired (the benchmark GET is unrelated transport).
    expect(saveCalls(fetchMock)).toHaveLength(0);

    // Over-length submit.
    fireEvent.change(input, { target: { value: "x".repeat(121) } });
    fireEvent.click(confirm);
    expect(
      screen.getByText(/Scenario names are limited to 120 characters\./i),
    ).toBeInTheDocument();
    expect(saveCalls(fetchMock)).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // T_SAVE3 — valid name → POST → on success loadedScenarioId set → toolbar
  //           flips to Update + Save-as-new
  // -------------------------------------------------------------------------
  it("T_SAVE3 valid name → POST /api/allocator/scenario/saved → on success toolbar flips to 'Update scenario' + 'Save as new scenario'", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "My scenario" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "My scenario" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe("/api/allocator/scenario/saved");
    expect((init as RequestInit).method).toBe("POST");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.name).toBe("My scenario");
    expect(body.draft).toBeDefined();
    expect(body.draft.schema_version).toBe(SCENARIO_SCHEMA_VERSION);

    // After success, loadedScenarioId is set → toolbar flips.
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Update scenario/i }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: /Save as new scenario/i }),
    ).toBeInTheDocument();
  });

  // 311 D-15: Enter did nothing, so a named scenario looked saved and was not. It is the
  // Save button's own handler under the button's own disabled state, so a second Enter
  // while the first save is in flight must not create a second scenario.
  it("T_SAVE3b Enter in the name box saves once; Enter again while saving does nothing", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: () => new Promise(() => {}), // the save never settles: it stays in flight
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    const input = screen.getByPlaceholderText(/Name this scenario/i);
    fireEvent.change(input, { target: { value: "My scenario" } });
    fireEvent.keyDown(input, { key: "a" });
    expect(saveCalls(fetchMock)).toHaveLength(0);

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(saveCalls(fetchMock)).toHaveLength(1));
    expect(screen.getByRole("button", { name: /^Save$/i })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(saveCalls(fetchMock)).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // T_SAVE4 — Open(ok row) → hydrate + loadedScenarioId set → Update visible;
  //           then Update → PUT that row's id
  // -------------------------------------------------------------------------
  it("T_SAVE4 Open(ok row) → toolbar shows 'Update scenario'; Update → PUT /api/allocator/scenario/saved/{id}", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Saved" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    openRow({ id: SAVED_ID, name: "Saved", draft: okDraft() });

    const updateBtn = await screen.findByRole("button", { name: /Update scenario/i });
    expect(updateBtn).toBeInTheDocument();

    fireEvent.click(updateBtn);
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe(`/api/allocator/scenario/saved/${SAVED_ID}`);
    expect((init as RequestInit).method).toBe("PUT");
  });

  // -------------------------------------------------------------------------
  // T_SAVE5 — Save as new (a scenario is open) → POST a NEW row → new id
  // -------------------------------------------------------------------------
  it("T_SAVE5 with a scenario open, 'Save as new scenario' → POST (new row) and adopts the new id", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "Copy" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    openRow({ id: SAVED_ID, name: "Saved", draft: okDraft() });

    const saveAsNew = await screen.findByRole("button", { name: /Save as new scenario/i });
    fireEvent.click(saveAsNew);
    // Inline name input for the new copy.
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Copy" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe("/api/allocator/scenario/saved");
    expect((init as RequestInit).method).toBe("POST");
  });

  // -------------------------------------------------------------------------
  // T_SAVE6 — Open(reset/older row) → honest notice + NO hydrate (NOT empty)
  // -------------------------------------------------------------------------
  it("T_SAVE6 Open(reset row, older incompatible schema) → renders the relabeled 'older format' notice and does NOT hydrate (codec trichotomy non-regression; never a silent empty composer)", () => {
    renderComposer();

    // A schema_version BELOW the non-destructive-upgrade window is a
    // genuinely-incompatible legacy shape → codec returns "reset". v1.6
    // MEMBER-01's DOUBLE bump (SCENARIO_SCHEMA_VERSION 3→4, PREV 2→3) added a
    // SECOND non-destructive branch keyed on the LITERAL version 2 (the v2-chain
    // branch), so BOTH v2 and v3 (=PREV) now upgrade to "ok". The floor of the
    // upgrade window is therefore the literal 2; a truly-old shape must be < 2
    // (i.e. v1, the original destructive-reset version) to still reset. Pinned
    // to the literal 1 (was PREV - 1, which now equals 2 and would upgrade — the
    // Pitfall-2 rebase). A "reset" must NEVER silently load the saved draft (no
    // hydrate). We plant a DISTINCTIVE added strategy in the reset draft: if the
    // reset branch wrongly hydrated, that strategy's name would render in the
    // composition list. Its ABSENCE is the non-vacuous proof that
    // hydrateFromSaved was NOT called on the reset branch (Task 3 acceptance:
    // trichotomy preserved, reset does not hydrate).
    const olderRow: SavedScenarioRow = {
      id: SAVED_ID,
      name: "Ancient",
      draft: {
        ...okDraft(),
        schema_version: 1,
        addedStrategies: [
          {
            id: "reset-marker-strat",
            name: "RESET_MARKER_STRATEGY",
            markets: ["binance"],
            strategy_types: ["momentum"],
          },
        ],
      } as unknown as ScenarioDraft,
    };
    openRow(olderRow);

    // The relabeled 'older format' notice is shown.
    expect(
      screen.getByText(
        /This saved scenario uses an older format and can't be reopened\./i,
      ),
    ).toBeInTheDocument();
    // NON-VACUOUS no-hydrate proof: the reset draft's distinctive added strategy
    // is NOT in the composer (a hydrate would have rendered it).
    expect(screen.queryByText(/RESET_MARKER_STRATEGY/i)).not.toBeInTheDocument();
    // NOT hydrated → loadedScenarioId stays null → still "Save scenario", NOT
    // "Update scenario" (an empty composer silently adopting the id would be a
    // dishonest default).
    expect(
      screen.getByRole("button", { name: /^Save scenario$/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Update scenario/i }),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SAVE7 — Open(readonly/newer row) → read-only notice + hydrate + block
  // -------------------------------------------------------------------------
  it("T_SAVE7 Open(readonly row, newer schema_version) → renders the read-only notice, sets loadedScenarioId, blocks edits", () => {
    renderComposer();

    const newerRow: SavedScenarioRow = {
      id: SAVED_ID,
      name: "From the future",
      draft: {
        ...okDraft(),
        schema_version: SCENARIO_SCHEMA_VERSION + 1,
      } as unknown as ScenarioDraft,
    };
    openRow(newerRow);

    expect(
      screen.getByText(
        /This scenario was saved by a newer version and is read-only here\./i,
      ),
    ).toBeInTheDocument();
    // Hydrated read-only → loadedScenarioId IS set (the row is open), but edits
    // are blocked: the Update primary is not offered as an editable save (the
    // read-only notice is shown instead). "Save as new scenario" remains so the
    // user can fork it into an editable copy.
    expect(
      screen.getByRole("button", { name: /Save as new scenario/i }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SAVE8 — Open(drifted ok row) → EXISTING fingerprint-mismatch banner
  // -------------------------------------------------------------------------
  it("T_SAVE8 Open(ok row whose fingerprint drifted from current holdings) → surfaces the EXISTING fingerprint-mismatch banner verbatim", () => {
    renderComposer();
    openRow({ id: SAVED_ID, name: "Drifted", draft: driftedDraft() });

    expect(
      screen.getByText(
        /Your live holdings have changed since you last edited the scenario/i,
      ),
    ).toBeInTheDocument();
    // It's the existing banner element (reused verbatim, not re-styled).
    expect(
      document.getElementById("scenario-fingerprint-mismatch-banner"),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SAVE9 — hard save failure → canonical error copy
  // -------------------------------------------------------------------------
  it("T_SAVE9 a hard save failure (500) routes the canonical 'Couldn't save this scenario' copy", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({
        error: "Save failed",
        message: "Couldn't save this scenario. Check your connection and try again.",
      }),
    })) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Doomed" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Couldn't save this scenario\./i),
      ).toBeInTheDocument();
    });
    // Failure → loadedScenarioId NOT adopted (still "Save scenario").
    expect(
      screen.getByRole("button", { name: /^Save scenario$/i }),
    ).toBeInTheDocument();
  });

  it("a save without a session says so and does not blame the connection (Phase 315)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })) as unknown as typeof fetch,
    );
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Signed out" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));
    expect(await screen.findByText(/You are signed out/)).toBeInTheDocument();
    expect(screen.queryByText(/Check your connection/)).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_SAVE9b (CF-02) — an OVER-CAP save (400 with a memberKeyIds/too_big issue)
  //                    renders the HONEST ceiling copy naming MAX_MEMBER_KEY_IDS,
  //                    NOT the misleading connection message. Fails-without-fix:
  //                    the pre-change code showed the generic copy for all !res.ok.
  // -------------------------------------------------------------------------
  it("T_SAVE9b an over-cap save (400 memberKeyIds/too_big) shows the honest ceiling copy naming MAX_MEMBER_KEY_IDS, never 'Check your connection'", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        error: "Invalid request body",
        issues: [
          { code: "too_big", path: ["draft", "memberKeyIds"], maximum: MAX_MEMBER_KEY_IDS },
        ],
      }),
    })) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Too many books" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      // Honest copy names the real ceiling (interpolated from the const) and
      // the correct remediation — disconnecting an exchange connection, since
      // memberKeyIds is gate-derived, not user-selected in the composer (IN-9).
      expect(
        screen.getByText(
          new RegExp(
            `more than ${String(MAX_MEMBER_KEY_IDS)} connected exchange keys`,
            "i",
          ),
        ),
      ).toBeInTheDocument();
    });
    // The misleading connection copy is NOT shown for this over-cap 400.
    expect(
      screen.queryByText(/Check your connection/i),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SAVE9c (CF-02 scope) — a 400 whose issues do NOT touch memberKeyIds still
  //                    renders the generic copy (the helper only special-cases the
  //                    over-cap shape — no scope creep to other validation errors).
  // -------------------------------------------------------------------------
  it("T_SAVE9c a 400 whose issues do NOT touch memberKeyIds still shows the generic copy (no scope creep)", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        error: "Invalid request body",
        issues: [{ code: "invalid_type", path: ["name"] }],
      }),
    })) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Bad name shape" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Couldn't save this scenario\./i),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByText(/connected exchange keys/i),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SAVE9d (IN-5) — a 400 whose res.json() THROWS (non-JSON body: proxy error
  //                    page, truncated stream) must fall back to the generic
  //                    copy via readSaveIssues' catch — never the ceiling copy,
  //                    and never an unhandled rejection that crashes the save.
  // -------------------------------------------------------------------------
  it("T_SAVE9d a 400 whose res.json() throws (SyntaxError) renders the generic copy, never the ceiling copy, and does not crash", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => {
        throw new SyntaxError("Unexpected token < in JSON at position 0");
      },
    })) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Non-JSON 400 body" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Couldn't save this scenario\./i),
      ).toBeInTheDocument();
    });
    // The over-cap ceiling copy must NOT appear — we could not parse issues, so
    // the honest fallback is the generic copy, not a fabricated cap message.
    expect(
      screen.queryByText(/connected exchange keys/i),
    ).not.toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SAVE10 — hard Update(PUT) failure → canonical error copy (the Update path
  //            is a distinct branch from the POST tested in T_SAVE9), and the
  //            open scenario is NOT silently dropped on failure.
  // -------------------------------------------------------------------------
  it("T_SAVE10 a hard Update(PUT) failure (500) routes the canonical error and keeps the scenario open", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: false,
      status: 500,
      json: async () => ({
        error: "Update failed",
        message:
          "Couldn't save this scenario. Check your connection and try again.",
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    openRow({ id: SAVED_ID, name: "Saved", draft: okDraft() });

    const updateBtn = await screen.findByRole("button", {
      name: /Update scenario/i,
    });
    fireEvent.click(updateBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/Couldn't save this scenario\./i),
      ).toBeInTheDocument();
    });
    // It was the PUT (Update) path, not a POST.
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe(`/api/allocator/scenario/saved/${SAVED_ID}`);
    expect((init as RequestInit).method).toBe("PUT");
    // The row stays open — a failed update must not silently drop back to the
    // unopened "Save scenario" state (that would imply the update succeeded).
    expect(
      screen.getByRole("button", { name: /Update scenario/i }),
    ).toBeInTheDocument();
  });
});

// ===========================================================================
// Phase 59 review CR-01 (PERSIST-01 write path) — the composer's APPLIED
// coverage window must be persisted inside the SAVED draft.
//
// Every pre-existing Phase-59 test exercised externally-crafted windowed
// fixtures and stopped at the route boundary; none drove "apply a window →
// Save → the POSTed draft carries it". These tests drive the REAL gesture →
// save path:
//   • a preset click (applyWindow write-through) → POST body draft.window
//     equals EXACTLY the applied window;
//   • a never-touched window (only the WINDOW-01 intersection auto-default
//     seeded) → the POSTed draft carries NO window key (the default is
//     re-derived on reopen, never force-persisted);
//   • Update (PUT) of a reopened v3-with-window row round-trips the saved
//     window verbatim.
//
// The adapter mock is pointed at a two-strategy unequal-span book (A:
// 2026-01-01…01-12, B: 2026-01-01…01-06) so windowBounds is non-null (the
// control mounts), the auto-default intersection is [01-01, 01-06], and the
// Full-range preset target is the DISTINCT union [01-01, 01-12] — proving the
// saved value is the applied window, not the default.
// ===========================================================================
describe("ScenarioComposer — review CR-01: the applied coverage window is persisted in the save payload", () => {
  const WIN_DATES = Array.from({ length: 12 }, (_, i) =>
    `2026-01-${String(i + 1).padStart(2, "0")}`,
  );

  function mkWinStrat(id: string, dates: string[]) {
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

  /** ENGINE-01 (Phase 63) repoint: deliver the unequal-span two-strategy book as
   *  REAL book+gate per-key sources (unit id === api_key_id, series verbatim from
   *  mkWinStrat) so the coverage-window control mounts on the genuine series-space
   *  engine. The former holdings-snapshot mock injection is gone. */
  function unequalSpanBook(): Partial<MyAllocationDashboardPayload> {
    return {
      holdingsSummary: [
        { ...HOLDING_BTC, symbol: "BTC", api_key_id: "strat-window-A", value_usd: 50_000 },
        { ...HOLDING_BTC, symbol: "ETH", api_key_id: "strat-window-B", value_usd: 50_000 },
      ],
      perKeyReturnsByApiKeyId: {
        "strat-window-A": mkWinStrat("strat-window-A", WIN_DATES).daily_returns,
        "strat-window-B": mkWinStrat("strat-window-B", WIN_DATES.slice(0, 6))
          .daily_returns,
      },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: ["strat-window-A", "strat-window-B"],
    };
  }

  // WINDOW-06 flake lesson (72dc23a4): the 150ms draft-autosave debounce can
  // leak a pending write across tests sharing an allocator key — every test in
  // this describe renders with its OWN allocator id.
  function renderWindowedComposer(allocatorId: string) {
    return render(
      <ScenarioComposer
        payload={makePayload(unequalSpanBook())}
        allocatorId={allocatorId}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open;
        }}
      />,
    );
  }

  it("T_WIN_SAVE1 applying a window (Full-range preset) then Save → the POSTed draft carries EXACTLY the applied window", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "Windowed" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderWindowedComposer(`${ALLOCATOR_A}-cr01-post-window`);

    // Sanity: the control mounted and the auto-default seeded the intersection.
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");

    // REAL gesture: the Full-range preset applies the union [01-01, 01-12] — a
    // value the intersection default can never produce.
    fireEvent.click(
      screen.getByRole("button", { name: /Full range \(some drop out\)/i }),
    );
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a012,\u00a02026");

    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Windowed" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe("/api/allocator/scenario/saved");
    expect((init as RequestInit).method).toBe("POST");
    const body = JSON.parse((init as RequestInit).body as string);
    // THE CR-01 pin: the persisted draft carries the applied window verbatim.
    expect(body.draft.window).toEqual({
      start: "2026-01-01",
      end: "2026-01-12",
    });
  });

  it("T_WIN_SAVE2 a never-touched window saves a WINDOWLESS draft — the intersection auto-default is NOT force-persisted", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "Untouched" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderWindowedComposer(`${ALLOCATOR_A}-cr01-post-windowless`);

    // The auto-default IS showing (the user sees the intersection) …
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");

    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Untouched" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [, init] = saveCalls(fetchMock)[0];
    const body = JSON.parse((init as RequestInit).body as string);
    // … but the DRAFT stays windowless: reopen re-derives the default, so a
    // windowless save never freezes today's intersection against future
    // coverage growth.
    expect("window" in body.draft).toBe(false);
  });

  it("T_WIN_SAVE3 Update (PUT) of a reopened v3-with-window row round-trips the saved window verbatim", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Saved windowed" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderWindowedComposer(`${ALLOCATOR_A}-cr01-put-window`);
    const savedWindow = { start: "2026-01-02", end: "2026-01-05" };
    openRow({
      id: SAVED_ID,
      name: "Saved windowed",
      draft: { ...okDraft(), window: savedWindow },
    });

    // The reopened window is applied to the view …
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a02,\u00a02026 – Jan\u00a05,\u00a02026");

    const updateBtn = await screen.findByRole("button", {
      name: /Update scenario/i,
    });
    fireEvent.click(updateBtn);

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe(`/api/allocator/scenario/saved/${SAVED_ID}`);
    expect((init as RequestInit).method).toBe("PUT");
    const body = JSON.parse((init as RequestInit).body as string);
    // … and the PUT body's draft still carries it (no silent window drop on
    // the update boundary).
    expect(body.draft.window).toEqual(savedWindow);
  });

  // ---------------------------------------------------------------------------
  // Re-review WR-01 — displayed window must never diverge from the window a
  // save would persist. Two reachable divergence states are pinned:
  //   • T_WIN_SAVE4: a DRIFTED (fingerprint-mismatched) reopen must NOT seed
  //     the owner's saved window — the working draft is the windowless default
  //     (the saved draft is not applied), so displaying/computing at the
  //     owner's window while "Update scenario" PUTs the windowless default
  //     would save something other than what is shown.
  //   • T_WIN_SAVE5: adopting a cross-tab WINDOWLESS draft (tab B reset +
  //     edit) must invalidate this tab's stale local window seed — otherwise
  //     coverageWindow falls back to a window no save would persist.
  // ---------------------------------------------------------------------------

  it("T_WIN_SAVE4 (re-review WR-01) a DRIFTED reopen of a v3-with-window row does NOT display the owner's window — the working draft is the default, the display stays on the intersection default, and Update persists exactly what is shown (windowless)", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Drifted windowed" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderWindowedComposer(`${ALLOCATOR_A}-wr01-drifted-window`);

    // Mount sanity: the auto-default seeded the intersection.
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");

    // Reopen a v3 row that carries a window ONLY the saved draft can produce
    // ([01-02, 01-05], strictly inside the intersection) but whose fingerprint
    // drifted — the hook's working draft falls back to the windowless default.
    openRow({
      id: SAVED_ID,
      name: "Drifted windowed",
      draft: {
        ...driftedDraft(),
        window: { start: "2026-01-02", end: "2026-01-05" },
      },
    });

    // The drift banner is up (the saved draft was NOT applied) …
    expect(
      document.getElementById("scenario-fingerprint-mismatch-banner"),
    ).toBeInTheDocument();
    // … so the owner's window must NOT be displayed/computed: the readout
    // stays on the working draft's intersection default. (Pre-fix, the seed
    // showed 01-02 → 01-05 while the draft was windowless — the divergence.)
    const readout = screen.getByTestId(
      "scenario-coverage-window-value",
    ).textContent;
    expect(readout).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");
    expect(readout).not.toContain("Jan\u00a02,\u00a02026 – Jan\u00a05,\u00a02026");

    // "Update scenario" (deliberately ungated on drift) persists EXACTLY what
    // is shown: the windowless default draft. The intersection default is
    // never force-persisted (T_WIN_SAVE2 contract) — reopen re-derives it.
    const updateBtn = await screen.findByRole("button", {
      name: /Update scenario/i,
    });
    fireEvent.click(updateBtn);
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe(`/api/allocator/scenario/saved/${SAVED_ID}`);
    expect((init as RequestInit).method).toBe("PUT");
    const body = JSON.parse((init as RequestInit).body as string);
    expect("window" in body.draft).toBe(false);
  });

  it("T_WIN_SAVE5 (re-review WR-01) adopting a cross-tab WINDOWLESS draft invalidates the stale local window seed — the display falls back to the intersection default, never a window no save would persist", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({}),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const allocatorId = `${ALLOCATOR_A}-wr01-crosstab-window`;
    renderWindowedComposer(allocatorId);

    // Apply the union window via the REAL preset gesture (seed + draft
    // write-through) — a value the intersection default can never produce.
    fireEvent.click(
      screen.getByRole("button", { name: /Full range \(some drop out\)/i }),
    );
    expect(
      screen.getByTestId("scenario-coverage-window-value").textContent,
    ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a012,\u00a02026");

    // Let the 150ms autosave debounce settle BEFORE dispatching the foreign
    // event: the primitive's flush-before-adopt would otherwise cement OUR
    // pending write and ignore the foreign value (that race is its own tested
    // contract; this test targets the adoption path).
    const key = scenarioStorageKey(allocatorId);
    await waitFor(() => {
      expect(lsStore.get(key) ?? "").toContain("2026-01-12");
    });

    // Tab B reset + edited: its autosave persisted a WINDOWLESS
    // fingerprint-current draft; the storage event syncs it into this tab.
    // (A bare reset's removeItem is a null-newValue clear the primitive
    // ignores — the divergence arises on the follow-up windowless write.)
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key,
          newValue: JSON.stringify(okDraft()),
        }),
      );
    });

    // The adopted draft carries NO window → the stale union seed must not
    // survive as the displayed window (a save here would persist windowless).
    // The invalidation hands the window back to the WINDOW-01 auto-default,
    // which re-seeds the intersection in the same commit — like a reset.
    await waitFor(() => {
      expect(
        screen.getByTestId("scenario-coverage-window-value").textContent,
      ).toContain("Jan\u00a01,\u00a02026 – Jan\u00a06,\u00a02026");
    });
  });
});

// ===========================================================================
// LEV-02 (Phase 90.5 Plan 04, D3/D4/D5) — per-strategy leverage survives a
// Save/load round-trip on a saved scenario. Leverage is a what-if OVERLAY:
// stamped into the saved draft at POST/PUT (the setMemberKeyIds fold twin),
// rehydrated-REPLACE on every open (closing the latent session-bleed bug),
// sanitize-on-read clamped (D3, no schema refine), and NEVER a commit-diff
// input. These mirror the T_SAVE / T_WIN_SAVE round-trip harness.
//
// Read-only-tokens model (Phase 63): weight + leverage inputs live ONLY on
// ADDED-STRATEGY rows, and a row's leverage input is enabled purely by its
// toggle state (`toggleByScopeRef[a.id] !== false`), NOT by loaded returns —
// so a draft-hydrated added strategy yields an editable leverage input with no
// lazy-fetch dance. Every case opens a saved row carrying one added strategy.
// ===========================================================================
describe("ScenarioComposer — LEV-02: per-strategy leverage round-trips through Save/load", () => {
  const STRAT_LEV = "strat-lev-a";

  /** One added strategy so its leverage input (`leverage-${id}`) renders. */
  function stratLevRow() {
    return {
      id: STRAT_LEV,
      name: "Lev Strat",
      markets: ["binance"],
      strategy_types: ["momentum"],
    };
  }

  /** okDraft + one added strategy; `over` seeds leverageOverrides etc. The
   *  added-strategy `id` is a branded StrategyForBuilderId at compile time but a
   *  plain string at runtime (the codec re-parses row.draft), so the cast is the
   *  same `as unknown as` convention scenario-state's codec + T_SAVE6 use. */
  function okDraftWithStrat(over: Partial<ScenarioDraft> = {}): ScenarioDraft {
    return {
      ...okDraft(),
      addedStrategies: [stratLevRow()] as unknown as ScenarioDraft["addedStrategies"],
      ...over,
    };
  }

  function leverageInput(): HTMLInputElement {
    const el = document.getElementById(`leverage-${STRAT_LEV}`);
    expect(el).not.toBeNull();
    return el as HTMLInputElement;
  }

  /** The footer's diff-count chip (the FIRST span in the summary region) —
   *  the mandate diff count, distinct from the projection delta summary. */
  function diffCountLabel(): string {
    const region = screen.getByRole("region", {
      name: /Scenario draft summary and actions/i,
    });
    return region.querySelector("span")?.textContent ?? "";
  }

  it("T_LEV_SAVE1 (POST round-trip) a leverage edit stamps draft.leverageOverrides into the POSTed body (Save as new)", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "Levered copy" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    openRow({ id: SAVED_ID, name: "Base", draft: okDraftWithStrat() });

    // The added-strategy leverage input is enabled (toggle-derived) → set 2×.
    act(() => {
      fireEvent.change(leverageInput(), { target: { value: "2" } });
    });
    expect(leverageInput().value).toBe("2");

    fireEvent.click(
      await screen.findByRole("button", { name: /Save as new scenario/i }),
    );
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Levered copy" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe("/api/allocator/scenario/saved");
    expect((init as RequestInit).method).toBe("POST");
    const body = JSON.parse((init as RequestInit).body as string);
    // The POST fold (setLeverageOverrides(setMemberKeyIds(...))) stamped it.
    expect(body.draft.leverageOverrides).toEqual({ [STRAT_LEV]: 2 });
  });

  it("T_LEV_SAVE2 (PUT round-trip) a leverage edit stamps draft.leverageOverrides into the Update (PUT) body", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Base" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    openRow({ id: SAVED_ID, name: "Base", draft: okDraftWithStrat() });

    act(() => {
      fireEvent.change(leverageInput(), { target: { value: "2" } });
    });

    fireEvent.click(
      await screen.findByRole("button", { name: /Update scenario/i }),
    );
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe(`/api/allocator/scenario/saved/${SAVED_ID}`);
    expect((init as RequestInit).method).toBe("PUT");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.draft.leverageOverrides).toEqual({ [STRAT_LEV]: 2 });
  });

  it("T_LEV_LOAD1 (rehydrate) opening a saved draft carrying leverageOverrides seeds the leverage input", () => {
    renderComposer();
    openRow({
      id: SAVED_ID,
      name: "Saved levered",
      draft: okDraftWithStrat({ leverageOverrides: { [STRAT_LEV]: 2.5 } }),
    });
    // Rehydrate-REPLACE seeded leverageByRef from the saved draft.
    expect(leverageInput().value).toBe("2.5");
  });

  it("T_LEV_LOAD2 (session-bleed fix) opening a saved draft with NO leverageOverrides RESETS a prior session's leverage — replace, not merge", () => {
    renderComposer();

    // First open + a live leverage edit sets session state {STRAT_LEV: 3}.
    openRow({ id: SAVED_ID, name: "First", draft: okDraftWithStrat() });
    act(() => {
      fireEvent.change(leverageInput(), { target: { value: "3" } });
    });
    expect(leverageInput().value).toBe("3");

    // Open a DIFFERENT saved scenario whose draft carries NO leverageOverrides.
    openRow({ id: NEW_ID, name: "Second", draft: okDraftWithStrat() });

    // The pre-existing bleed: leverageByRef was never reset on open, so it
    // retained {STRAT_LEV: 3}. Rehydrate-REPLACE clears it → default 1×.
    expect(leverageInput().value).toBe("1");
  });

  it("T_LEV_DRIFT1 (M-1) a DRIFTED open of a leverage-carrying scenario does NOT seed the refused draft's leverage — a later Update POSTs leverageOverrides {}", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Drifted levered" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    // A drifted fingerprint means the saved draft is NOT applied (the working
    // draft falls back to the default live book); its leverage must NOT seed
    // leverageByRef. Key the leverage to a LIVE HOLDINGS leg (BTC) so, without
    // the fix, it would both project 3× onto the fresh default's BTC leg AND
    // persist on the next Update — the M-1 bug in full.
    openRow({
      id: SAVED_ID,
      name: "Drifted levered",
      draft: { ...driftedDraft(), leverageOverrides: { [REF_BTC]: 3 } },
    });

    // Update the (loaded, editable) scenario and inspect the POST body.
    fireEvent.click(
      await screen.findByRole("button", { name: /Update scenario/i }),
    );
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [, init] = saveCalls(fetchMock)[0];
    const body = JSON.parse((init as RequestInit).body as string);
    // With the drift-branch fix leverageByRef seeded {} → Update persists {}.
    // Without it, the refused draft's {REF_BTC:3} seeded and would persist here.
    expect(body.draft.leverageOverrides).toEqual({});
  });

  it("T_LEV_LOAD3 (clamp-on-read) an out-of-range persisted leverage rehydrates CLAMPED to MAX (999 → 10) — sanitizeLeverageMap, D3 sanitize-on-read", () => {
    renderComposer();
    openRow({
      id: SAVED_ID,
      name: "Tampered",
      draft: okDraftWithStrat({ leverageOverrides: { [STRAT_LEV]: 999 } }),
    });
    // Garbage jsonb clamps to the ceiling on read — never reaches the input raw.
    expect(leverageInput().value).toBe(String(MAX_LEVERAGE));
  });

  it("T_LEV_REMOVE1 (M-2) removing a leg drops its leverage — the next Save POSTs leverageOverrides without that ref (no strand/re-apply)", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "After remove" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    openRow({
      id: SAVED_ID,
      name: "Levered",
      draft: okDraftWithStrat({ leverageOverrides: { [STRAT_LEV]: 3 } }),
    });
    expect(leverageInput().value).toBe("3");

    // Remove the added leg (the single remove seam, handleRemoveAdded).
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Remove from scenario/i }),
      );
    });
    // Its leverage input is gone (the leg is out of the draft).
    expect(document.getElementById(`leverage-${STRAT_LEV}`)).toBeNull();

    // Save-as-new → the removed leg's 3× must NOT fold into the persisted draft.
    fireEvent.click(
      await screen.findByRole("button", { name: /Save as new scenario/i }),
    );
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "After remove" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [, init] = saveCalls(fetchMock)[0];
    const body = JSON.parse((init as RequestInit).body as string);
    // Without the fix (handleRemoveAdded purge + Save-fold prune) this POSTs
    // {STRAT_LEV:3} into a scenario that no longer contains the leg.
    expect(body.draft.leverageOverrides).not.toHaveProperty(STRAT_LEV);
    expect(body.draft.leverageOverrides).toEqual({});
  });

  it("T_LEV_COMMIT1 (mandate untouched) changing leverage does NOT change the commit diff count — leverage is a what-if overlay, never a mandate input", () => {
    renderComposer();
    openRow({ id: SAVED_ID, name: "Base", draft: okDraftWithStrat() });

    // Non-vacuous baseline: the one added strategy is a real diff ("1 change").
    const before = diffCountLabel();
    expect(before).toMatch(/change/i);

    act(() => {
      fireEvent.change(leverageInput(), { target: { value: "4" } });
    });

    // Leverage never enters diffCount/handleCommit — the chip is unchanged.
    expect(diffCountLabel()).toBe(before);
  });

  // HIGH-1 (Phase 90.5 review) — handleReset MUST drop the leverage overlay.
  // leverageByRef was reset at the two scenario-OPEN seams but NOT in handleReset
  // (banner Reset / reset-modal confirm / commit-success). A stale multiplier
  // surviving a reset both (a) re-levers any matching leg in the fresh draft's
  // projection — projectionState.leverage[id] = leverageByRef[id] ?? 1, so an
  // empty map ⇒ every leg at 1× — AND (b) folds into a BRAND-NEW scenario at the
  // next Save, a leverage the user never set on it. The POST body is the
  // load-bearing observable: it reads the SAME leverageByRef map the projection
  // consumes, and it distinguishes the fix (the projection needs loaded series
  // the fixture omits, and the reset removes the added row regardless of the fix).
  it("T_LEV_RESET1 (HIGH-1) reset drops the leverage overlay → the fresh draft's next Save POSTs leverageOverrides {} (no bleed)", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "Fresh book" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    // Open a saved scenario carrying a live 3× overlay on its added strategy.
    openRow({
      id: SAVED_ID,
      name: "Levered book",
      draft: okDraftWithStrat({ leverageOverrides: { [STRAT_LEV]: 3 } }),
    });
    // Precondition (non-vacuous): the overlay is genuinely live — the input reads 3×.
    expect(leverageInput().value).toBe("3");

    // Invoke the reset path: footer "Reset scenario draft" → confirm "Discard
    // draft" (both route through handleReset).
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Reset scenario draft/i }),
      );
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Discard draft/i }));
    });

    // A subsequent Save (no scenario open → "Save scenario") POSTs an EMPTY
    // leverage map — the projection input is back to 1× on every leg AND the 3×
    // never bleeds into the brand-new scenario's persisted draft. Without the fix
    // leverageByRef retains {STRAT_LEV:3} and this POSTs {STRAT_LEV:3}.
    fireEvent.click(
      await screen.findByRole("button", { name: /Save scenario/i }),
    );
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Fresh book" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe("/api/allocator/scenario/saved");
    expect((init as RequestInit).method).toBe("POST");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.draft.leverageOverrides).toEqual({});
  });
});

// ===========================================================================
// Phase 112 · Plan 00 (Wave 0 RED scaffold) — WEIGHTS-02 per-key leverage at
// Save.
//
// Pitfall 1: a leverage-only edit on an INCLUDED per-key ref (an api_key_id that
// is not added, carries no toggle entry, and no weight entry) is DROPPED at Save
// by pruneLeverageToDraftRefs (ScenarioComposer.tsx:724-728, current set =
// addedStrategies ∪ toggleByScopeRef-keys ∪ weightOverrides-keys). Plan 02
// extends the prune-current set with the eligible per-key api_key_ids so the
// leverage survives. Until the per-key leverage INPUT lands (also Plan 02), the
// leverageByRef state is driven through the hydrate channel the harness already
// uses (open a saved draft carrying leverageOverrides) — the assertion is on the
// SAVE PAYLOAD, not the widget.
//
// Test (a) is RED (the per-key ref is pruned). Test (b) is a GREEN sanitize-on-
// read pin for api_key_id refs (T_LEV_LOAD3's extension) — a hostile persisted
// per-key leverage clamps on read and the draft never resets (T-112-01/02).
// ===========================================================================
describe("ScenarioComposer — Phase 112 per-key leverage at Save (RED scaffold)", () => {
  const PK = "pk-lev-112-a"; // an INCLUDED per-key ref (api_key_id)
  const PK_LO = "pk-lev-112-b"; // a second per-key ref (for the -3 clamp case)
  const STRAT_LEV = "strat-lev-112"; // an added ref (survives prune — the control)

  const PK_HOLDING = {
    ...HOLDING_BTC,
    symbol: "BTC",
    api_key_id: PK,
    value_usd: 100_000,
  };
  const PK_HOLDINGS = [PK_HOLDING];
  const PK_FP = computeHoldingsFingerprint(PK_HOLDINGS);
  const PK_SERIES = Array.from({ length: 14 }, (_, i) => ({
    date: `2026-03-${String(i + 1).padStart(2, "0")}`,
    value: [0.002, 0.0015, 0.0025, 0.001][i % 4],
  }));
  const PK_APIKEY = {
    id: PK,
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

  /** A book+gate payload whose single eligible per-key source is PK, so PK is an
   *  INCLUDED per-key ref. */
  function makePerKeyBookPayload(): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [PK_APIKEY],
      holdingsSummary: PK_HOLDINGS,
      perKeyReturnsByApiKeyId: { [PK]: PK_SERIES },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: [PK],
    });
  }

  function renderPerKeyBook() {
    return render(
      <ScenarioComposer
        payload={makePerKeyBookPayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open;
        }}
      />,
    );
  }

  function stratLevRow() {
    return {
      id: STRAT_LEV,
      name: "Lev Strat 112",
      markets: ["binance"],
      strategy_types: ["momentum"],
    };
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    registeredOpen = null;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  // (a) RED — a leverage-only edit on an INCLUDED per-key ref is pruned at Save.
  // The saved draft carries leverage for BOTH an added ref (STRAT_LEV — survives
  // prune, the control) and a per-key ref (PK — no toggle/weight/added entry, so
  // dropped). The fingerprint MATCHES the live book so the open is NOT drifted:
  // leverageByRef genuinely seeds {STRAT_LEV:3, PK:2} (the added input reading 3×
  // proves the map hydrated, i.e. PK:2 was really present). At Save the per-key
  // ref is pruned, so the PUT body lacks PK — the Pitfall-1 symptom.
  it("(a) RED — a per-key-ref leverage survives Save (dropped today by pruneLeverageToDraftRefs)", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Per-key levered" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderPerKeyBook();
    openRow({
      id: SAVED_ID,
      name: "Per-key levered",
      draft: {
        schema_version: SCENARIO_SCHEMA_VERSION,
        init_holdings_fingerprint: PK_FP,
        toggleByScopeRef: { [STRAT_LEV]: true },
        addedStrategies: [
          stratLevRow(),
        ] as unknown as ScenarioDraft["addedStrategies"],
        weightOverrides: { [STRAT_LEV]: 1 },
        memberKeyIds: [],
        leverageOverrides: { [STRAT_LEV]: 3, [PK]: 2 },
        lastEditedAt: "2026-06-01T00:00:00.000Z",
      } as ScenarioDraft,
    });

    // Non-vacuous: the added-ref leverage input reads 3× → the saved
    // leverageOverrides genuinely seeded leverageByRef (so PK:2 is live too).
    const added = document.getElementById(
      `leverage-${STRAT_LEV}`,
    ) as HTMLInputElement | null;
    expect(added).not.toBeNull();
    expect(added!.value).toBe("3");

    fireEvent.click(
      await screen.findByRole("button", { name: /Update scenario/i }),
    );
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe(`/api/allocator/scenario/saved/${SAVED_ID}`);
    expect((init as RequestInit).method).toBe("PUT");
    const body = JSON.parse((init as RequestInit).body as string);

    // Control: the added ref's leverage survives prune (proves the fold ran).
    expect(body.draft.leverageOverrides).toHaveProperty(STRAT_LEV, 3);
    // THE Pitfall-1 RED: the INCLUDED per-key ref's leverage must survive too —
    // today it is pruned (absent from addedStrategies ∪ toggle ∪ weight).
    expect(body.draft.leverageOverrides).toHaveProperty(PK, 2);
  });

  // (b) GREEN — sanitize-on-read for api_key_id refs (T_LEV_LOAD3 extension).
  // A hostile persisted per-key leverage clamps on read (999 → MAX_LEVERAGE;
  // -3 → 1) and the draft LOADS (never a zod-refine reset — T-112-02). Both
  // per-key refs carry a weightOverrides entry so they survive prune, letting the
  // Save payload directly observe the sanitized values.
  it("(b) GREEN — a hostile persisted per-key leverage clamps on read and the draft loads (never resets)", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Hostile per-key" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderPerKeyBook();
    openRow({
      id: SAVED_ID,
      name: "Hostile per-key",
      draft: {
        schema_version: SCENARIO_SCHEMA_VERSION,
        init_holdings_fingerprint: PK_FP,
        toggleByScopeRef: {},
        addedStrategies: [],
        // Both per-key refs carry weight so they survive the Save prune.
        weightOverrides: { [PK]: 0.5, [PK_LO]: 0.5 },
        memberKeyIds: [],
        leverageOverrides: { [PK]: 999, [PK_LO]: -3 },
        lastEditedAt: "2026-06-01T00:00:00.000Z",
      } as ScenarioDraft,
    });

    // (i) The draft LOADED (not reset/deleted) — the row opened → Update primary.
    const updateBtn = await screen.findByRole("button", {
      name: /Update scenario/i,
    });
    expect(updateBtn).toBeInTheDocument();

    fireEvent.click(updateBtn);
    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [, init] = saveCalls(fetchMock)[0];
    const body = JSON.parse((init as RequestInit).body as string);
    // (ii) hostile-in → clamped-out: 999 → MAX_LEVERAGE, -3 → 1.
    expect(body.draft.leverageOverrides).toEqual({
      [PK]: MAX_LEVERAGE,
      [PK_LO]: 1,
    });
  });

  // (c) POST-site prune (RT-03, Phase 112 red team) — the POST/new-scenario path
  // must preserve an eligible per-key leverage-only edit exactly as the PUT path
  // (test (a)) does. Test (a) covers the Update (PUT) prune site; postNewScenario
  // is correct-by-reading but was untested ("test the wiring, not just the
  // helper"). Here a FRESH (unopened) per-key book takes a leverage-only edit on
  // the INCLUDED per-key ref PK, then a first Save → POST. PK carries no
  // toggle/weight/added entry, so it survives the prune ONLY because
  // postNewScenario threads `eligiblePerKeyIds` into pruneLeverageToDraftRefs —
  // drop that arg and PK is pruned and this assertion fails (the RED-proof of the
  // POST-site wiring).
  it("(c) POST-site prune — a per-key leverage-only edit survives the POST (new scenario) prune (eligiblePerKeyIds threaded)", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "New per-key levered" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderPerKeyBook();

    // A leverage-only edit on the INCLUDED per-key ref — no toggle/weight/added
    // entry for PK, so it is prune-eligible only via `eligiblePerKeyIds`.
    const lev = document.getElementById(
      `leverage-${PK}`,
    ) as HTMLInputElement | null;
    expect(lev).not.toBeNull();
    expect(lev!.disabled).toBe(false);
    act(() => {
      fireEvent.change(lev!, { target: { value: "2" } });
    });
    expect(lev!.value).toBe("2");

    // First Save → POST a new row (never opened → primary is "Save scenario").
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "New per-key levered" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe("/api/allocator/scenario/saved");
    expect((init as RequestInit).method).toBe("POST");
    const body = JSON.parse((init as RequestInit).body as string);
    // The eligible per-key ref's leverage survives the POST prune.
    expect(body.draft.leverageOverrides).toHaveProperty(PK, 2);
  });
});

// ===========================================================================
// 151 UAT / specialist SP-C1 — the AUM seed gate is released on the REOPEN seam.
//
// `aumTouchedRef` is the seeded-once gate on the Portfolio AUM field. It was
// released only in `handleReset`, never in `openSavedScenario` — which re-seeds
// every OTHER per-open twin (leverage via resetAllTransientState, the window via
// resetWindowToDefaultOnReopen). `hydrateFromSaved` REPLACES the draft, so after
// typing an AUM and then opening a saved scenario the field kept DISPLAYING the
// typed number while `scenarioAum` (and every dollar figure derived from it)
// came from the reopened draft — exactly the "the field can never display a
// number the draft does not hold" invariant `commitAumInput` claims to uphold.
//
// Worse, a bare focus→blur then WROTE the stale figure: the WR-04 blur-is-not-an-
// edit guard compares the typed text against the COMMITTED text, and after a
// reopen those differ, so `setManualAum(staleValue)` fired and "Update scenario"
// persisted a number the user never associated with that scenario.
//
// Falsify: delete `aumTouchedRef.current = false` from `resetAllTransientState`
// and (a) fails — the field still reads "1000000".
// ===========================================================================
describe("ScenarioComposer — SP-C1 AUM seed released on saved-scenario reopen", () => {
  const SAVED_AUM = 250_000;

  function renderForOpen() {
    return render(
      <ScenarioComposer
        payload={makePayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
        onRegisterOpen={(open) => {
          registeredOpen = open;
        }}
      />,
    );
  }

  function aumInput(): HTMLInputElement {
    return screen.getByTestId("scenario-aum-input") as HTMLInputElement;
  }

  /** The scenarioAum every downstream consumer reads, at its commit-boundary
   *  consumer (the established oracle across the composer suites). */
  function drawerAum(): number | undefined {
    return vi.mocked(ScenarioCommitDrawer).mock.calls.at(-1)?.[0]?.scenarioAum;
  }

  function savedRowWithAum(): SavedScenarioRow {
    return {
      id: SAVED_ID,
      name: "Sized portfolio",
      draft: { ...okDraft(), manualAumUsd: SAVED_AUM } as ScenarioDraft,
    };
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    registeredOpen = null;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("(a) after typing an AUM, opening a saved scenario shows the SAVED scenario's AUM — never the number typed against the previous draft", () => {
    renderForOpen();

    // Type an AUM against the CURRENT (unsaved) draft. This sets the touched
    // gate — the defect's precondition.
    const el = aumInput();
    fireEvent.change(el, { target: { value: "1000000" } });
    fireEvent.blur(el);
    expect(aumInput().value).toBe("1000000");
    expect(drawerAum()).toBe(1_000_000);

    // Open a DIFFERENT saved portfolio whose persisted draft carries its own AUM.
    openRow(savedRowWithAum());

    // The one invariant: what the field shows IS what the draft holds.
    expect(drawerAum()).toBe(SAVED_AUM);
    expect(aumInput().value).toBe(String(SAVED_AUM));
  });

  it("(b) a bare focus→blur after the reopen is a NO-OP — it can never write the previous draft's AUM onto the reopened scenario", () => {
    renderForOpen();

    const typed = aumInput();
    fireEvent.change(typed, { target: { value: "1000000" } });
    fireEvent.blur(typed);

    openRow(savedRowWithAum());

    // The WR-04 gesture: focus and tab out, touching nothing.
    const reopened = aumInput();
    fireEvent.focus(reopened);
    fireEvent.blur(reopened);

    expect(drawerAum()).toBe(SAVED_AUM);
    expect(aumInput().value).toBe(String(SAVED_AUM));
  });
});

// ===========================================================================
// Phase 113 · Plan 00 (Wave 0 RED scaffold) — WEIGHTS-03/04 solved-L persistence.
//
// A SOLVED leverage (from Target-max-DD mode) is just a leverage value with a
// derived provenance: it must ride the IDENTICAL setLeverageOverrides fold +
// pruneLeverageToDraftRefs(... eligiblePerKeyIds) keep-signal as a TYPED L
// (provenance-independent persistence — 113-RESEARCH Landmine §). Mode + target
// are TRANSIENT UI state (founder lock): only the solved L persists, and there
// is NO SCENARIO_SCHEMA_VERSION bump (a solved L is a new value in an existing
// map). RED on the current tree: the mode toggle testid does not exist, so the
// mode-flip query fails by assertion before any Save runs.
// ===========================================================================
describe("ScenarioComposer — Phase 113 solved-L persists at Save (RED scaffold)", () => {
  const PK = "pk-113-save-a"; // an INCLUDED per-key ref (api_key_id)

  const PK_HOLDING = {
    ...HOLDING_BTC,
    symbol: "BTC",
    api_key_id: PK,
    value_usd: 100_000,
  };
  const PK_HOLDINGS = [PK_HOLDING];
  // One −5% day among zeros → sleeve base max-DD 5% → a 20% target solves to ≈4×.
  const PK_SERIES = Array.from({ length: 14 }, (_, i) => ({
    date: `2026-05-${String(i + 1).padStart(2, "0")}`,
    value: i === 6 ? -0.05 : 0,
  }));
  const PK_APIKEY = {
    id: PK,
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

  function makePerKeyBookPayload(): MyAllocationDashboardPayload {
    return makePayload({
      apiKeys: [PK_APIKEY],
      holdingsSummary: PK_HOLDINGS,
      perKeyReturnsByApiKeyId: { [PK]: PK_SERIES },
      perKeyDailiesGateSatisfied: true,
      eligibleApiKeyIds: [PK],
    });
  }

  function renderPerKeyBook() {
    return render(
      <ScenarioComposer
        payload={makePerKeyBookPayload()}
        allocatorId={ALLOCATOR_A}
        allocatorMandate={null}
      />,
    );
  }

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  // (a) RED — flip the per-key row to Target mode, commit a reachable target
  // (producing a solved L), then Save → POST. Assert (1) the POST body's
  // leverageOverrides[PK] equals the solved L shown in the row's leverage input
  // (persists exactly like a typed L via the SAME prune keep-signal); (2) the
  // payload schema_version equals the CURRENT imported SCENARIO_SCHEMA_VERSION (no
  // bump); (3) the stringified payload carries NO transient mode/target field.
  // RED: the mode-toggle testid does not exist → the flip query fails by assertion.
  it("(a) RED — a solved L persists in the POST payload's leverageOverrides; no schema bump; no transient mode/target", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "Solved-L per-key" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderPerKeyBook();

    // Flip the PK row to Target mode via the per-row mode toggle.
    const row = document.querySelector(
      `[data-scope-ref="${PK}"]`,
    ) as HTMLElement | null;
    expect(row).not.toBeNull();
    const toggle = row!.querySelector(
      '[data-testid="scenario-leverage-mode-toggle"]',
    );
    expect(toggle).not.toBeNull(); // RED — the mode toggle does not exist yet.
    act(() => {
      fireEvent.click(toggle as Element);
    });

    // Commit a reachable sleeve target (5% base → 20% ≈ 4×).
    const target = document.getElementById(
      `target-dd-${PK}`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(target, { target: { value: "20" } });
      fireEvent.blur(target);
    });
    const solvedL = parseFloat(
      (document.getElementById(`leverage-${PK}`) as HTMLInputElement).value,
    );
    expect(solvedL).toBeGreaterThan(1);

    // First Save → POST a new row.
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Solved-L per-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [url, init] = saveCalls(fetchMock)[0];
    expect(url).toBe("/api/allocator/scenario/saved");
    expect((init as RequestInit).method).toBe("POST");
    const body = JSON.parse((init as RequestInit).body as string);

    // (1) the SOLVED L persists exactly like a typed L (same prune keep-signal).
    expect(body.draft.leverageOverrides[PK]).toBe(solvedL);
    // (2) no schema bump — single source of truth (imported constant).
    expect(body.draft.schema_version).toBe(SCENARIO_SCHEMA_VERSION);
    // (3) mode + target are transient UI state — never serialized.
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("targetMaxDD");
    expect(serialized).not.toContain("rowMode");
  });
});

// ---------------------------------------------------------------------------
// Phase 213 plan 09, decision (d), UI-SPEC 4.4 — save and update persist no
// figure.
//
// A scenario's figures (Sharpe, Sortino, volatility) are annualized on the blend
// basis, which is provisional while any leg's asset-class probe is open. Nothing
// the composer sends to the saved-scenarios endpoint may carry one, so a number
// computed on an interim basis can never be written down and re-read later as if
// it were final. The two request bodies are `{ name, draft }` and nothing else;
// a figure key entering either one (a top-level addition, or a stamped field
// inside the draft) goes RED here.
// ---------------------------------------------------------------------------
describe("ScenarioComposer — Phase 213 decision (d): save and update persist no figure", () => {
  const FIGURE_KEYS = ["sharpe", "sortino", "volatility"];

  /** Every key at any depth of a parsed JSON value. */
  function allKeys(value: unknown, out: string[] = []): string[] {
    if (Array.isArray(value)) {
      for (const v of value) allKeys(v, out);
    } else if (value !== null && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        out.push(k);
        allKeys(v, out);
      }
    }
    return out;
  }
  /** The figure keys found anywhere in a body, matched case-insensitively on substring. */
  const figureKeysIn = (body: unknown) =>
    allKeys(body).filter((k) =>
      FIGURE_KEYS.some((f) => k.toLowerCase().includes(f)),
    );

  beforeEach(() => {
    lsStore.clear();
    vi.clearAllMocks();
    registeredOpen = null;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", localStorageMock);
  });

  it("the key walk itself bites: it finds a figure key nested at depth and ignores unrelated keys", () => {
    expect(figureKeysIn({ name: "n", draft: { schema_version: 1 } })).toEqual([]);
    expect(figureKeysIn({ name: "n", draft: { a: [{ metrics: { sharpe: 1 } }] } })).toEqual([
      "sharpe",
    ]);
    expect(figureKeysIn({ name: "n", sortino_365d: 2, draft: {} })).toEqual(["sortino_365d"]);
  });

  it("the POST body of a save has exactly the keys name and draft, and no figure key at any depth", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: NEW_ID, name: "Pinned" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: /^Save scenario$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Name this scenario/i), {
      target: { value: "Pinned" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [, init] = saveCalls(fetchMock)[0];
    expect((init as RequestInit).method).toBe("POST");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(Object.keys(body).sort()).toEqual(["draft", "name"]);
    expect(figureKeysIn(body)).toEqual([]);
  });

  it("the PUT body of an update has exactly the keys name and draft, and no figure key at any depth", async () => {
    const fetchMock = makeFetchMock(() => ({
      ok: true,
      status: 200,
      json: async () => ({ id: SAVED_ID, name: "Saved" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderComposer();
    openRow({ id: SAVED_ID, name: "Saved", draft: okDraft() });
    fireEvent.click(await screen.findByRole("button", { name: /Update scenario/i }));

    await waitFor(() => {
      expect(saveCalls(fetchMock)).toHaveLength(1);
    });
    const [, init] = saveCalls(fetchMock)[0];
    expect((init as RequestInit).method).toBe("PUT");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(Object.keys(body).sort()).toEqual(["draft", "name"]);
    expect(figureKeysIn(body)).toEqual([]);
  });
});

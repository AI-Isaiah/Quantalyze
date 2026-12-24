/**
 * Regression test for UAT 2026-05-17 — "UC244 FXDaily (CSV-provided)
 * strategy shows Exchange API Keys panel".
 *
 * Pre-fix, the edit page rendered `<ApiKeyManager>` AND `<CsvUpload>`
 * unconditionally. A CSV-uploaded strategy (source = 'csv') therefore
 * saw an Exchange API Keys side panel with an "Add Key" button — the
 * manager had never connected an exchange. Confusing for managers,
 * and an invitation to mis-connect a key to a CSV strategy.
 *
 * Post-fix, the page branches on `strategy.source`:
 *   - source === 'csv' → render <CsvUpload>; hide <ApiKeyManager> + <KeyPermissionBadge>
 *   - anything else    → render <ApiKeyManager> + <KeyPermissionBadge>; hide <CsvUpload>
 *
 * A regression that drops the source branch (or flips the conditional)
 * would surface ApiKeyManager on a CSV strategy and fail
 * the "CSV strategy does NOT show ApiKeyManager" assertion below.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

vi.mock("server-only", () => ({}));
// 167.2-REVIEW-SFH H-2: an unreadable shape is captured, not only logged.
const captureToSentryMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: captureToSentryMock }));

const {
  getUserMock,
  strategyDataMock,
  memberCountMock,
  memberCountReadMock,
  apiKeyManagerPropsMock,
  nameBlockPropsMock,
  strategyFormPropsMock,
  strategySelectMock,
  readViewerAumMock,
} = vi.hoisted(() => ({
    // Phase 297: the props the page handed to <StrategyForm> (the owner's AUM
    // arrives on `strategy.aum` from the gated read, never from the table read).
    strategyFormPropsMock: vi.fn<(props: Record<string, unknown>) => void>(),
    // Phase 297: the literal select text of the page's `strategies` read.
    strategySelectMock: vi.fn<(columns: string) => void>(),
    // Phase 297: the shared signed-in reader of the gated dollar function.
    readViewerAumMock: vi.fn<
      (client: unknown, ids: readonly string[]) => Promise<Map<string, number | null> | null>
    >(),
    // Phase 200 / D-09: the props the page handed to <StrategyNameBlock>.
    nameBlockPropsMock: vi.fn<(props: Record<string, unknown>) => void>(),
    getUserMock: vi.fn<() => Promise<{ data: { user: unknown } }>>(),
    strategyDataMock: vi.fn<
      () => Promise<{ data: unknown; error?: { code: string; message: string } }>
    >(),
    // Phase 167.2 / KCS-23: the `strategy_keys` head-count answer the page's
    // `countCompositeMembers` read receives. Default (set in beforeEach) is
    // zero members, a single-key strategy.
    memberCountMock: vi.fn<() => { count: number | null; error: { message: string } | null }>(),
    // Records every `strategy_keys` read with the strategy id it was scoped to.
    memberCountReadMock: vi.fn<(strategyId: unknown) => void>(),
    // The props the page handed to <ApiKeyManager>, one call per render.
    apiKeyManagerPropsMock: vi.fn<(props: Record<string, unknown>) => void>(),
}));
// 167.2-REVIEW-SFH M-7: the owner-scoped job RPC the page asks, only for a
// zero-member strategy with no linked key, whether a stitch is on record.
const rpcMock = vi.hoisted(() =>
  vi.fn<(name: string, args: Record<string, unknown>) => { data: unknown; error: unknown }>(
    () => ({ data: [], error: null }),
  ),
);

// Extended DELIBERATELY for KCS-23 (dispatch on the table name): `strategies`
// keeps its original chain, `strategy_keys` answers the queued head count, and
// any other table throws so a read the page was never meant to make fails loud.
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: getUserMock },
    rpc: (name: string, args: Record<string, unknown>) => Promise.resolve(rpcMock(name, args)),
    from: (table: string) => {
      if (table === "strategies") {
        return {
          select: (columns: string) => {
            strategySelectMock(columns);
            return {
              eq: () => ({
                eq: () => ({
                  maybeSingle: () => strategyDataMock(),
                }),
              }),
            };
          },
        };
      }
      if (table === "strategy_keys") {
        // 167.2-REVIEW CR-02 (lineage): this double used to REFUSE anything but
        // a head count ("must be head-counted, never read"). The composite
        // card now lists only its members, so the page reads the member KEY
        // IDS (one column, RLS `strategy_keys_owner`) and derives the count
        // from them. `memberCountMock` still names the count; the double turns
        // it into that many synthetic member ids. Any other projection throws.
        return {
          select: (cols: string) => {
            if (cols !== "api_key_id") {
              throw new Error(`strategy_keys must be read as api_key_id only, got: ${cols}`);
            }
            return {
              eq: (_col: string, strategyId: unknown) => {
                memberCountReadMock(strategyId);
                const { count, error } = memberCountMock();
                return Promise.resolve(
                  error
                    ? { data: null, error }
                    : {
                        data:
                          count === null
                            ? null
                            : Array.from({ length: count }, (_, i) => ({
                                api_key_id: `key-member-${i + 1}`,
                              })),
                        error: null,
                      },
                );
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  })),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

// Stub all sub-components with data-testid-bearing divs so we can assert
// which were rendered without dragging in their full implementations.
vi.mock("@/components/layout/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) =>
    React.createElement("h1", { "data-testid": "page-header" }, title),
}));
vi.mock("@/components/layout/Breadcrumb", () => ({
  Breadcrumb: () => React.createElement("nav", { "data-testid": "breadcrumb" }),
}));
vi.mock("@/components/strategy/StrategyForm", () => ({
  StrategyForm: (props: Record<string, unknown>) => {
    strategyFormPropsMock(props);
    return React.createElement("form", { "data-testid": "strategy-form" });
  },
}));
// Phase 297: the page reads the owner's own AUM through the gated function, so the
// reader is the seam. Its own behaviour is pinned in src/lib/dollar-figures.test.ts.
vi.mock("@/lib/dollar-figures", () => ({ readViewerAum: readViewerAumMock }));
vi.mock("@/components/strategy/StrategyNameBlock", () => ({
  StrategyNameBlock: (props: Record<string, unknown>) => {
    nameBlockPropsMock(props);
    return React.createElement("div", { "data-testid": "strategy-name-block" });
  },
}));
vi.mock("@/components/strategy/ApiKeyManager", () => ({
  ApiKeyManager: (props: Record<string, unknown>) => {
    apiKeyManagerPropsMock(props);
    return React.createElement("div", { "data-testid": "api-key-manager" });
  },
}));
// Issue #12 (v0.24.5.22): the legacy `CsvUpload` component was deleted —
// it mislabeled `daily_return` as "PnL" and wrote synthetic trade rows
// with enum values (`exchange='csv_import'`, `order_type='daily_pnl'`)
// that don't exist in the trades schema, causing a PostgREST
// schema-cache error on every upload attempt. CSV-source strategies now
// render an informational `<CsvStrategyEditNote>` instead. The page's
// source-branch contract (CSV → no `<ApiKeyManager>` / no
// `<KeyPermissionBadge>`) is unchanged.
vi.mock("@/components/strategy/CsvStrategyEditNote", () => ({
  CsvStrategyEditNote: () =>
    React.createElement("div", { "data-testid": "csv-edit-note" }),
}));
vi.mock("@/components/connect/KeyPermissionBadge", () => ({
  KeyPermissionBadge: () =>
    React.createElement("div", { "data-testid": "key-permission-badge" }),
}));

import { STRATEGY_PUBLIC_COLUMNS } from "@/lib/constants";
import EditStrategyPage from "./page";

const STRATEGY_ID = "13f7b07f-1234-4000-8000-000000000001";

beforeEach(() => {
  vi.clearAllMocks();
  getUserMock.mockResolvedValue({
    data: { user: { id: "u-owner-1" } },
  });
  memberCountMock.mockReturnValue({ count: 0, error: null });
  rpcMock.mockImplementation(() => ({ data: [], error: null }));
  // Default: the gated read answers the owner's own id with a stated figure.
  readViewerAumMock.mockImplementation(async (_client, ids) => new Map(ids.map((id) => [id, 1_250_000])));
});

async function renderEditPage() {
  // Server component: render returns a Promise<JSX>, render it as a child
  // by awaiting the function and then handing the returned JSX to RTL.
  const page = await EditStrategyPage({
    params: Promise.resolve({ id: STRATEGY_ID }),
  });
  return render(page as React.ReactElement);
}

describe("EditStrategyPage source-conditional panels (UAT 2026-05-17)", () => {
  it("CSV-sourced strategy renders <CsvStrategyEditNote> and HIDES <ApiKeyManager> + <KeyPermissionBadge>", async () => {
    strategyDataMock.mockResolvedValue({
      data: {
        id: STRATEGY_ID,
        name: "UC244 FXDaily (UAT)",
        source: "csv",
        api_key_id: null,
        supported_exchanges: [],
      },
    });
    await renderEditPage();

    expect(screen.getByTestId("csv-edit-note")).toBeInTheDocument();
    expect(screen.queryByTestId("api-key-manager")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("key-permission-badge"),
    ).not.toBeInTheDocument();
  });

  it.each([
    "legacy",
    "wizard",
    "admin_import",
    "allocator_connected",
    "okx",
    "binance",
    "bybit",
  ])(
    "non-CSV source '%s' renders <ApiKeyManager> and HIDES <CsvUpload>",
    async (source) => {
      strategyDataMock.mockResolvedValue({
        data: {
          id: STRATEGY_ID,
          name: "Alpha Centauri",
          source,
          api_key_id: null,
          supported_exchanges: ["OKX"],
        },
      });
      await renderEditPage();

      expect(screen.getByTestId("api-key-manager")).toBeInTheDocument();
      expect(screen.queryByTestId("csv-edit-note")).not.toBeInTheDocument();
    },
  );

  it("non-CSV source with an api_key_id ALSO renders <KeyPermissionBadge>", async () => {
    strategyDataMock.mockResolvedValue({
      data: {
        id: STRATEGY_ID,
        name: "Alpha Centauri",
        source: "okx",
        api_key_id: "key-abc-1",
        supported_exchanges: ["OKX"],
      },
    });
    await renderEditPage();

    expect(screen.getByTestId("api-key-manager")).toBeInTheDocument();
    expect(screen.getByTestId("key-permission-badge")).toBeInTheDocument();
    expect(screen.queryByTestId("csv-edit-note")).not.toBeInTheDocument();
  });

  it("CSV-sourced strategy with a lingering api_key_id STILL hides ApiKeyManager + KeyPermissionBadge", async () => {
    // Defensive: if a strategy was migrated from API → CSV and the old
    // api_key_id wasn't cleared, we still want the CSV-only UI.
    strategyDataMock.mockResolvedValue({
      data: {
        id: STRATEGY_ID,
        name: "UC244 FXDaily (UAT)",
        source: "csv",
        api_key_id: "stale-key-id",
        supported_exchanges: [],
      },
    });
    await renderEditPage();

    expect(screen.getByTestId("csv-edit-note")).toBeInTheDocument();
    expect(screen.queryByTestId("api-key-manager")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("key-permission-badge"),
    ).not.toBeInTheDocument();
  });
});

/**
 * Phase 167.2 / KCS-23: the page tells the key card whether the strategy is a
 * composite. On a composite the card offers no control that rewrites
 * `strategies.api_key_id` (that write would silently make it a single-key
 * strategy); when the member count cannot be read the card gets "unknown" and
 * fails closed on those controls, while the PAGE still renders, because the
 * card's `Update password` and `Delete` are the remedy the /strategies
 * "Sign-in failed" pill sends the owner here for.
 */
describe("EditStrategyPage composite shape (KCS-23)", () => {
  const apiStrategy = {
    id: STRATEGY_ID,
    name: "Synthetic Composite",
    source: "wizard",
    api_key_id: null,
    supported_exchanges: ["OKX"],
  };

  function lastKeyShape() {
    const calls = apiKeyManagerPropsMock.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    return calls[calls.length - 1][0].keyShape;
  }

  it("COMPOSITE-PROP: two strategy_keys members pass keyShape \"composite\" to the key card", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({ count: 2, error: null });
    await renderEditPage();

    expect(memberCountReadMock).toHaveBeenCalledWith(STRATEGY_ID);
    expect(screen.getByTestId("api-key-manager")).toBeInTheDocument();
    expect(lastKeyShape()).toBe("composite");
    // 167.2-REVIEW CR-02: the card is told WHICH keys are members, so it can
    // list only those beneath KCS23-COMPOSITE.
    expect(apiKeyManagerPropsMock.mock.calls.at(-1)![0].compositeMemberKeyIds).toEqual([
      "key-member-1",
      "key-member-2",
    ]);
  });

  it("SINGLE-PROP: zero strategy_keys members pass keyShape \"single\"", async () => {
    strategyDataMock.mockResolvedValue({
      data: { ...apiStrategy, api_key_id: "key-synthetic-1" },
    });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    await renderEditPage();

    expect(memberCountReadMock).toHaveBeenCalledWith(STRATEGY_ID);
    expect(lastKeyShape()).toBe("single");
  });

  it("NAME-PROP (200-06, D-04): the page hands the key card the strategy's name, which the re-point confirm says out loud", async () => {
    strategyDataMock.mockResolvedValue({
      data: { ...apiStrategy, api_key_id: "key-synthetic-1" },
    });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    await renderEditPage();

    expect(apiKeyManagerPropsMock.mock.calls.at(-1)![0].strategyName).toBe("Synthetic Composite");
  });

  it("COUNT-FAILS: an unreadable member count renders the page with keyShape \"unknown\" and logs the strategy id server-side", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({
      count: null,
      error: { message: "synthetic permission denied" },
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await renderEditPage();

      expect(screen.getByTestId("api-key-manager")).toBeInTheDocument();
      expect(lastKeyShape()).toBe("unknown");
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining("composite member count failed"),
        expect.objectContaining({
          id: STRATEGY_ID,
          message: expect.stringContaining("synthetic permission denied"),
        }),
      );
      // 167.2-REVIEW-SFH H-2: captured like the owner factsheet's identical
      // read (`stage: "strategy-shape"`), not only logged.
      expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
        tags: { route: "strategies/edit/page", stage: "strategy-shape" },
      });
      // The error text reaches the server log only, never the card's props.
      const props = apiKeyManagerPropsMock.mock.calls.at(-1)![0];
      expect(JSON.stringify(props)).not.toContain("synthetic permission denied");
    } finally {
      consoleError.mockRestore();
    }
  });

  // 167.2-REVIEW-SFH M-7: a zero member count is a claim RLS can fabricate
  // (a denied SELECT filters rows; it does not error). With no linked key the
  // page asks the SECURITY DEFINER job RPC whether a composite ran here.
  it("M7-STITCH-HISTORY: zero members, no linked key, a stitch on record -> \"unknown\", never \"single\"", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    rpcMock.mockImplementation(() => ({
      data: [{ kind: "stitch_composite", status: "done", created_at: "2026-09-01T00:00:00.000Z" }],
      error: null,
    }));
    await renderEditPage();

    expect(rpcMock).toHaveBeenCalledWith("get_user_compute_jobs", {
      p_strategy_id: STRATEGY_ID,
      p_limit: 100,
    });
    expect(lastKeyShape()).toBe("unknown");
  });

  it("M7-HISTORY-UNREADABLE: zero members, no linked key, the job read fails -> \"unknown\" (fail closed)", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    rpcMock.mockImplementation(() => ({ data: null, error: { message: "synthetic rpc failure" } }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await renderEditPage();
      expect(lastKeyShape()).toBe("unknown");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("M7-NO-HISTORY: zero members, no linked key, no stitch on record -> \"single\" (a genuinely unlinked strategy keeps Add Key)", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    rpcMock.mockImplementation(() => ({
      data: [{ kind: "process_key_long", status: "failed_final", created_at: "2026-09-01T00:00:00.000Z" }],
      error: null,
    }));
    await renderEditPage();
    expect(lastKeyShape()).toBe("single");
  });

  // 167.2-REVIEW-R2 CR-01 / SFH-R2 R2-H1 (round 2): a mature single-key
  // strategy whose key was deleted (api_key_id -> null by the FK) has 100+ job
  // rows, a chain row among the newest 100 and no stitch anywhere. The history
  // read must re-ask at the RPC cap and answer "single" (Add Key stays), not
  // read the non-exhaustive first window as "unreadable" -> "unknown".
  function jobRows(n: number, kind: string) {
    return Array.from({ length: n }, (_, i) => ({
      kind,
      status: "done",
      created_at: `2026-09-01T00:00:${String(i % 60).padStart(2, "0")}.000Z`,
    }));
  }

  it("R2-CR01-100-ROW-HISTORY: zero members, no linked key, a 100-row window with a chain row and no stitch -> re-asks at the cap and stays \"single\"", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    rpcMock.mockImplementation((_name, args) =>
      args.p_limit === 1000
        ? { data: [...jobRows(1, "sync_trades"), ...jobRows(149, "reconcile_strategy")], error: null }
        : { data: [...jobRows(1, "sync_trades"), ...jobRows(99, "reconcile_strategy")], error: null },
    );
    await renderEditPage();

    expect(rpcMock).toHaveBeenCalledWith("get_user_compute_jobs", {
      p_strategy_id: STRATEGY_ID,
      p_limit: 1000,
    });
    expect(lastKeyShape()).toBe("single");
    expect(captureToSentryMock).not.toHaveBeenCalled();
  });

  it("R2-CR01-CAP-FULL: the history is still full at the RPC cap with no stitch -> \"unknown\", logged and captured (stage composite-history)", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    rpcMock.mockImplementation((_name, args) => ({
      data: [...jobRows(1, "sync_trades"), ...jobRows(Number(args.p_limit) - 1, "reconcile_strategy")],
      error: null,
    }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await renderEditPage();
      expect(lastKeyShape()).toBe("unknown");
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining("composite history"),
        expect.objectContaining({ id: STRATEGY_ID, history: "unreadable" }),
      );
      expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
        tags: { route: "strategies/edit/page", stage: "composite-history" },
      });
    } finally {
      consoleError.mockRestore();
    }
  });

  it("R2-M2-CAPTURE: every path that resolves the shape to \"unknown\" from the history is captured (seen, read failed, read threw)", async () => {
    strategyDataMock.mockResolvedValue({ data: apiStrategy });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const answers: Array<() => { data: unknown; error: unknown }> = [
      () => ({ data: [{ kind: "stitch_composite", status: "done" }], error: null }),
      () => ({ data: null, error: { message: "synthetic rpc failure" } }),
      () => {
        throw new Error("synthetic rpc throw");
      },
    ];
    try {
      for (const answer of answers) {
        captureToSentryMock.mockClear();
        rpcMock.mockImplementation(answer);
        await renderEditPage();
        expect(lastKeyShape()).toBe("unknown");
        expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
          tags: { route: "strategies/edit/page", stage: "composite-history" },
        });
        // Tags only: the strategy id stays in the server log.
        expect(JSON.stringify(captureToSentryMock.mock.calls)).not.toContain(STRATEGY_ID);
      }
    } finally {
      consoleError.mockRestore();
    }
  });

  it("M7-LINKED-NO-READ: a linked key with zero members is single and asks the job RPC nothing", async () => {
    strategyDataMock.mockResolvedValue({ data: { ...apiStrategy, api_key_id: "key-synthetic-1" } });
    memberCountMock.mockReturnValue({ count: 0, error: null });
    await renderEditPage();
    expect(lastKeyShape()).toBe("single");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("CSV-NO-COUNT: a CSV strategy performs no strategy_keys read", async () => {
    strategyDataMock.mockResolvedValue({
      data: {
        id: STRATEGY_ID,
        name: "Synthetic CSV",
        source: "csv",
        api_key_id: null,
        supported_exchanges: [],
      },
    });
    await renderEditPage();

    expect(screen.getByTestId("csv-edit-note")).toBeInTheDocument();
    expect(memberCountReadMock).not.toHaveBeenCalled();
    expect(apiKeyManagerPropsMock).not.toHaveBeenCalled();
  });
});

/**
 * Phase 200 / D-09, D-10, D-11: the edit page mounts the one rename place with
 * the loaded row's status (the block gates Rename on it) and a public-name
 * preview computed on the server by `publicNamePreview`.
 */
describe("EditStrategyPage name block (Phase 200)", () => {
  it("mounts <StrategyNameBlock> with the row's id, name, status and the computed preview", async () => {
    strategyDataMock.mockResolvedValue({
      data: {
        id: STRATEGY_ID,
        name: "Helios alpha sleeve",
        codename: "Orion",
        disclosure_tier: "exploratory",
        status: "published",
        source: "okx",
        api_key_id: null,
        supported_exchanges: ["OKX"],
      },
    });
    await renderEditPage();

    expect(screen.getByTestId("strategy-name-block")).toBeInTheDocument();
    expect(nameBlockPropsMock).toHaveBeenCalledWith({
      strategyId: STRATEGY_ID,
      name: "Helios alpha sleeve",
      status: "published",
      preview: { factsheet: "Helios alpha sleeve", discovery: "Helios alpha sleeve" },
    });
  });

  it("an exploratory row with no codename previews the same real name in both legs (Phase 201 D-09)", async () => {
    strategyDataMock.mockResolvedValue({
      data: {
        id: STRATEGY_ID,
        name: "Alpha Centauri",
        codename: null,
        disclosure_tier: "exploratory",
        status: "private",
        source: "okx",
        api_key_id: null,
        supported_exchanges: ["OKX"],
      },
    });
    await renderEditPage();

    expect(nameBlockPropsMock.mock.calls.at(-1)![0].preview).toEqual({
      factsheet: "Alpha Centauri",
      discovery: "Alpha Centauri",
    });
  });
});

/**
 * Phase 297 DOLLARREAD (DOLLAR-01): the owner's edit page names no `aum` in its table read and
 * gets the owner's own figure through the gated function. A figure the read did not fill must
 * never reach the form, because the form's save writes `aum: null` for an empty field.
 */
describe("EditStrategyPage owner AUM read (Phase 297)", () => {
  const ownerRow = {
    id: STRATEGY_ID,
    name: "Alpha Centauri",
    source: "okx",
    status: "published",
    api_key_id: "key-abc-1",
    supported_exchanges: ["OKX"],
  };

  function lastFormStrategy() {
    const calls = strategyFormPropsMock.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    return calls[calls.length - 1][0].strategy as Record<string, unknown>;
  }

  it("the strategies read names no aum and no wildcard item, opens with the public projection and names api_key_id", async () => {
    strategyDataMock.mockResolvedValue({ data: ownerRow });
    await renderEditPage();

    expect(strategySelectMock).toHaveBeenCalledTimes(1);
    const columns = strategySelectMock.mock.calls[0][0];
    const items = columns.split(",").map((c) => c.trim());
    expect(items).not.toContain("aum");
    expect(items).not.toContain("*");
    expect(columns.startsWith(STRATEGY_PUBLIC_COLUMNS)).toBe(true);
    expect(items).toContain("api_key_id");
    // Phase 305: the form never used it, so the page does not read it.
    expect(items).not.toContain("review_note");
  });

  it("the gated read answering the owner's id with a figure hands that figure to <StrategyForm>", async () => {
    strategyDataMock.mockResolvedValue({ data: ownerRow });
    readViewerAumMock.mockResolvedValue(new Map([[STRATEGY_ID, 4_200_000]]));
    await renderEditPage();

    expect(readViewerAumMock).toHaveBeenCalledTimes(1);
    expect(readViewerAumMock.mock.calls[0][1]).toEqual([STRATEGY_ID]);
    expect(lastFormStrategy().aum).toBe(4_200_000);
  });

  it("a stored null figure the owner may see reaches <StrategyForm> as null (stated empty, not a failed read)", async () => {
    strategyDataMock.mockResolvedValue({ data: ownerRow });
    readViewerAumMock.mockResolvedValue(new Map([[STRATEGY_ID, null]]));
    await renderEditPage();

    expect(strategyFormPropsMock).toHaveBeenCalled();
    expect(lastFormStrategy().aum).toBeNull();
  });

  it("a failed gated read (null) throws and never renders <StrategyForm>", async () => {
    strategyDataMock.mockResolvedValue({ data: ownerRow });
    readViewerAumMock.mockResolvedValue(null);

    await expect(renderEditPage()).rejects.toThrow(/could not be read/);
    expect(strategyFormPropsMock).not.toHaveBeenCalled();
  });

  it("an answer without the owner's id throws and never renders <StrategyForm>", async () => {
    strategyDataMock.mockResolvedValue({ data: ownerRow });
    readViewerAumMock.mockResolvedValue(new Map());

    await expect(renderEditPage()).rejects.toThrow(/could not be read/);
    expect(strategyFormPropsMock).not.toHaveBeenCalled();
  });

  // Phase 315: a failed read said "Strategy not found." with no way back.
  it("a failed read is an error, a missing strategy is a page with a way back", async () => {
    strategyDataMock.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    await expect(renderEditPage()).rejects.toThrow(/timeout/);

    strategyDataMock.mockResolvedValue({ data: null });
    await renderEditPage();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Strategy not found");
    expect(screen.getByRole("link", { name: "Back to strategies" })).toHaveAttribute("href", "/strategies");
  });

  it("a strategy that is not found makes no gated read", async () => {
    strategyDataMock.mockResolvedValue({ data: null });
    await renderEditPage();

    expect(readViewerAumMock).not.toHaveBeenCalled();
    expect(strategyFormPropsMock).not.toHaveBeenCalled();
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AdminTabs,
  type IntroRequestRow,
  type PendingStrategyRow,
  type PendingProfileRow,
  type PendingManagerRow,
} from "./AdminTabs";

/**
 * H-0353 — typed-row render coverage for the admin dashboard tabs.
 *
 * AdminTabs previously typed every prop row as `Array<Record<string, unknown>>`
 * and re-cast each field with `as string` / `as Record<string,string>`. The fix
 * replaces those with the four exported row interfaces (matching admin/page.tsx's
 * SELECT columns) so a column rename is a compile error rather than a silently
 * blank tab. These render tests pin the typed field-access paths for each tab
 * (profile display_name/company, strategy name/strategy_types, allocator/manager
 * identity) so a future refactor that breaks them fails loudly.
 *
 * The compile-time type guard itself is enforced by the frontend-typecheck CI
 * job (AdminTabs.tsx + admin/page.tsx with the new interfaces + .returns<>).
 */

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));

// jsdom does not implement HTMLDialogElement.showModal()/close(); the reject
// flow renders a <Modal> (native <dialog>) whose useEffect calls them when
// `open` flips. Stub them so opening the reject modal doesn't throw.
if (typeof HTMLDialogElement !== "undefined") {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
      (this as unknown as { open: boolean }).open = true;
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
      (this as unknown as { open: boolean }).open = false;
    };
  }
}

const INTRO: IntroRequestRow = {
  id: "ir-1",
  status: "pending",
  message: "Please connect us",
  admin_note: null,
  created_at: "2025-01-01T00:00:00Z",
  allocator_id: "al-1",
  strategy_id: "st-1",
  profiles: { display_name: "Acme Capital", company: "Acme LLC" },
  strategies: {
    id: "st-1",
    name: "Alpha Strat",
    codename: null,
    disclosure_tier: "institutional",
    status: "published",
  },
};

// Extra `email` is assignable to today's `{ display_name }` row and required
// once the embed selects it. A fresh literal inside STRAT would trip the
// excess-property check before that type lands.
const quantBob = { display_name: "Quant Bob", email: "owner-bob@example.test" };

const STRAT: PendingStrategyRow = {
  id: "st-2",
  name: "Beta Strat",
  status: "pending_review",
  source: "wizard",
  strategy_types: ["Long-Only"],
  created_at: "2025-01-02T00:00:00Z",
  user_id: "u-1",
  review_version: "version-shown",
  profiles: quantBob,
  strategy_analytics: [
    {
      cagr: 0.2,
      sharpe: 1.5,
      max_drawdown: -0.1,
      computation_status: "complete",
      computed_at: "2025-01-02T00:00:00Z",
    },
  ],
};

const ALLOC: PendingProfileRow = {
  id: "al-2",
  display_name: "Carol Allocator",
  company: "Carol Co",
  email: "carol@example.test",
  role: "allocator",
  allocator_status: "pending",
  created_at: "2025-01-03T00:00:00Z",
};

const MGR: PendingManagerRow = {
  id: "mg-1",
  display_name: "Dave Manager",
  company: "Dave Co",
  email: "dave@example.test",
  role: "manager",
  manager_status: "pending",
  created_at: "2025-01-04T00:00:00Z",
};

function renderTabs() {
  return render(
    <AdminTabs
      introRequests={[INTRO]}
      pendingStrategies={[STRAT]}
      pendingAllocators={[ALLOC]}
      pendingManagers={[MGR]}
    />,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AdminTabs — typed-row render paths (H-0353)", () => {
  it("Intro Requests tab renders the joined profile display_name + company + strategy name", () => {
    renderTabs();
    // profile.display_name and (company) — the join shape that the typed
    // IntroRequestRow.profiles now pins (was an `as Record<string,string>` cast).
    expect(screen.getByText(/Acme Capital/)).toBeTruthy();
    expect(screen.getByText(/Acme LLC/)).toBeTruthy();
    // strategies embed flows through displayStrategyName: an institutional-tier
    // strategy renders its name. Pins the `as DisplayableStrategy` narrowing
    // wiring (the one remaining cast) at the admin call site.
    expect(screen.getByText(/Alpha Strat/)).toBeTruthy();
  });

  it("Intro Requests tab does NOT leak an exploratory-tier strategy name (privacy branch wiring)", () => {
    // displayStrategyName returns the synthetic "Strategy #<id8>" for a
    // non-institutional, codename-less strategy — never the raw name. Pins that
    // AdminTabs feeds the strategies embed through displayStrategyName (not the
    // raw s.name) so the admin queue can't leak an exploratory founder's name.
    const exploratory: IntroRequestRow = {
      ...INTRO,
      id: "ir-2",
      strategies: {
        id: "explor01-secret-id",
        name: "Top Secret Strat",
        codename: null,
        disclosure_tier: "exploratory",
        status: "draft",
      },
    };
    render(
      <AdminTabs
        introRequests={[exploratory]}
        pendingStrategies={[]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    expect(screen.getByText(/Strategy #explor01/)).toBeTruthy();
    expect(screen.queryByText(/Top Secret Strat/)).toBeNull();
  });

  // Phase 201 / D-17 - an admin is a viewer like any other: discovery shows an
  // admin only published strategies, so the strategy's `status` (not the admin
  // gate, `isAdminUser` in `admin/page.tsx`) decides whether its name is printed.
  describe("Intro Requests tab names a strategy only when it is published (D-17)", () => {
    const withStatus = (status: string): IntroRequestRow => ({
      ...INTRO,
      id: `ir-${status}`,
      strategies: {
        id: "st-ghost-0001",
        name: "Fibonacci Ghost",
        codename: "Ghost-7",
        disclosure_tier: "exploratory",
        status,
      },
    });

    it("a published strategy prints its name, not its codename", () => {
      render(
        <AdminTabs
          introRequests={[withStatus("published")]}
          pendingStrategies={[]}
          pendingAllocators={[]}
          pendingManagers={[]}
        />,
      );
      expect(screen.getByText(/Fibonacci Ghost/)).toBeTruthy();
      expect(screen.queryByText(/Ghost-7/)).toBeNull();
    });

    for (const status of ["draft", "private", "pending_review", "archived"]) {
      it(`a ${status} strategy keeps its codename and never prints its name`, () => {
        render(
          <AdminTabs
            introRequests={[withStatus(status)]}
            pendingStrategies={[]}
            pendingAllocators={[]}
            pendingManagers={[]}
          />,
        );
        expect(screen.getByText(/Ghost-7/)).toBeTruthy();
        expect(screen.queryByText(/Fibonacci Ghost/)).toBeNull();
      });
    }
  });

  // Radix Tabs triggers activate on the pointerdown/keyboard sequence that
  // `@testing-library/user-event` dispatches — bare `fireEvent.click` does not
  // flip the active panel (50-RESEARCH driver note; same mechanical test-port as
  // the Tabs primitive spec). The tab-switching clicks below therefore use
  // `await user.click(...)`. The test INTENT (clicking a tab reveals its panel
  // content) is unchanged. The trigger text ("Strategy Review", etc.) still
  // resolves the trigger via getByText/getByRole.
  it("Strategy Review tab renders strategy name + strategy_types + author", async () => {
    const user = userEvent.setup();
    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    expect(screen.getByText("Beta Strat")).toBeTruthy(); // s.name
    expect(screen.getByText("Long-Only")).toBeTruthy(); // s.strategy_types[]
    expect(screen.getByText(/Quant Bob/)).toBeTruthy(); // s.profiles.display_name
  });

  it("Strategy Review tab's factsheet link carries from=admin so its back link reads Back to Admin (Phase 196 D-01)", async () => {
    const user = userEvent.setup();
    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    const link = screen.getByRole("link", { name: /View factsheet/ });
    expect(link.getAttribute("href")).toBe("/factsheet/st-2?from=admin");
  });

  it("Allocators tab renders display_name, company and email", async () => {
    const user = userEvent.setup();
    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Allocators/ }));
    expect(screen.getByText("Carol Allocator")).toBeTruthy();
    expect(screen.getByText(/Carol Co/)).toBeTruthy();
    expect(screen.getByText(/carol@example\.test/)).toBeTruthy();
  });

  it("Managers tab renders display_name and email", async () => {
    const user = userEvent.setup();
    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Managers/ }));
    expect(screen.getByText("Dave Manager")).toBeTruthy();
    expect(screen.getByText(/dave@example\.test/)).toBeTruthy();
  });
});

// M-0378 — reject() must surface the server's rejection-specific reason (the
// same error-body read approve() already does), not a generic "Rejection
// failed." string. The reject path is fail-loud either way, but discarding the
// server message hid actionable detail (e.g. a missing review note).
describe("AdminTabs — Strategy Review reject surfaces the server error (M-0378)", () => {
  it("renders the server-supplied rejection reason in the alert, not the generic fallback", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Review note is required." }),
    } as unknown as Response);

    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    // The card's ghost "Reject" (first in DOM) opens the modal + sets rejectId.
    fireEvent.click(screen.getAllByText("Reject")[0]);
    // The modal's danger "Reject" (last in DOM) confirms → reject() → fetch.
    const rejects = screen.getAllByText("Reject");
    fireEvent.click(rejects[rejects.length - 1]);

    // Server reason renders (was the generic "Rejection failed." before the fix).
    expect(await screen.findByText("Review note is required.")).toBeTruthy();
    expect(screen.queryByText("Rejection failed.")).toBeNull();
    fetchMock.mockRestore();
  });

  // Phase 315: a cancelled note stayed in the window and could be sent to the
  // manager of the next strategy, and the window did not say which one it was about.
  it.each([
    ["Cancel", () => fireEvent.click(screen.getAllByText("Cancel").at(-1)!)],
    ["the X", () => fireEvent.click(within(document.querySelector<HTMLElement>("dialog[open]")!).getByLabelText("Close"))],
    // The browser closes the dialog on Escape and fires `close`.
    ["Escape", () => fireEvent(document.querySelector("dialog[open]")!, new Event("close"))],
  ])("names the strategy and its manager, and drops the note when the window closes with %s", async (_label, leave) => {
    const user = userEvent.setup();
    render(
      <AdminTabs
        introRequests={[]}
        pendingStrategies={[
          { ...STRAT, profiles: quantBob },
          { ...STRAT, id: "st-3", name: "Gamma Strat", profiles: { display_name: "Quant Eve", email: "owner-eve@example.test" } },
        ]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    const dialogText = () => document.querySelector("dialog[open]")!.textContent;

    fireEvent.click(screen.getAllByText("Reject")[0]);
    expect(dialogText()).toContain(
      "You are sending back Beta Strat. Quant Bob (owner-bob@example.test) will see this note",
    );
    fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "About Beta" } });
    leave();

    fireEvent.click(screen.getAllByText("Reject")[1]);
    expect(dialogText()).toContain(
      "You are sending back Gamma Strat. Quant Eve (owner-eve@example.test) will see this note",
    );
    expect(screen.getByLabelText("Review note")).toHaveValue("");
  });
});

describe("AdminTabs — an approval names the content the page showed (Phase 305)", () => {
  it("sends the row's review_version, and shows the refusal when the strategy changed", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Reload the page and review it again." }),
    } as unknown as Response);
    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    await user.click(screen.getAllByRole("button", { name: /^Approve/ })[0]);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      id: "st-2",
      action: "approve",
      review_version: "version-shown",
      figures_computed_at: "2025-01-02T00:00:00Z",
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Reload the page and review it again.");
    fetchMock.mockRestore();
  });

  it("a rejection sends the version shown when the window opened, and shows the refusal", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Reload the page and review it again." }),
    } as unknown as Response);
    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    fireEvent.click(screen.getAllByText("Reject")[0]);
    const rejects = screen.getAllByText("Reject");
    fireEvent.click(rejects[rejects.length - 1]);
    expect(await screen.findByText("Reload the page and review it again.")).toBeInTheDocument();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      action: "reject",
      review_version: "version-shown",
    });
    fetchMock.mockRestore();
  });
});

/**
 * R169-(c) / R169-(d) (170-06, AD-08). Two owners who share a display name
 * must read differently, by email, with no short id. The count uses the
 * same word as the Intro made filter.
 */
describe("AdminTabs — owner line and intro-made count (170-06)", () => {
  function row(
    id: string,
    name: string,
    profiles: PendingStrategyRow["profiles"] | { display_name: string; email: string },
  ): PendingStrategyRow {
    return {
      ...STRAT,
      id,
      name,
      user_id: `${id}-user-not-rendered`,
      profiles: profiles as PendingStrategyRow["profiles"],
    };
  }

  it("disambiguates two owners who share a display name by email, and says Computed", async () => {
    const user = userEvent.setup();
    const ownerA = { display_name: "Shared Owner", email: "owner-a@example.test" };
    const ownerB = { display_name: "Shared Owner", email: "owner-b@example.test" };
    const emailOnly = { display_name: "", email: "owner-only@example.test" };
    render(
      <AdminTabs
        introRequests={[]}
        pendingStrategies={[
          row("st-a", "Strat A", ownerA),
          row("st-b", "Strat B", ownerB),
          row("st-c", "Strat C", emailOnly),
          row("st-d", "Strat D", null),
        ]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));

    const lineA = screen.getByText("owner-a@example.test").closest("p");
    const lineB = screen.getByText("owner-b@example.test").closest("p");
    expect(lineA?.textContent).toMatch(/^by Shared Owner · owner-a@example\.test · Computed /);
    expect(lineB?.textContent).toMatch(/^by Shared Owner · owner-b@example\.test · Computed /);
    expect(lineA?.textContent).not.toBe(lineB?.textContent);

    const emailSpan = screen.getByText("owner-a@example.test");
    expect(emailSpan.tagName).toBe("SPAN");
    expect(emailSpan.className.split(/\s+/)).toContain("text-text-muted");
    expect(emailSpan.className.split(/\s+/)).toContain("[overflow-wrap:anywhere]");

    const emailOnlyLine = screen.getByText("owner-only@example.test").closest("p");
    expect(emailOnlyLine?.textContent).toMatch(/^by owner-only@example\.test · Computed /);
    expect(emailOnlyLine?.textContent).not.toMatch(/Unknown/);

    const unknown = screen.getByText(/^by Unknown/);
    expect(unknown.textContent).toMatch(/^by Unknown · Computed /);
    expect(unknown.textContent).not.toMatch(/@/);

    for (const line of [lineA, lineB, emailOnlyLine, unknown]) {
      expect(line?.textContent).not.toMatch(/Synced/);
      expect(line?.textContent).not.toMatch(/\b[0-9a-f]{8}\b/i);
    }
  });

  it("311: a note refused because the request changed says so in the dialog and loads the new state", async () => {
    refresh.mockClear();
    const message = "Request already resolved elsewhere. Refresh to see the latest status.";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: message }, { status: 409 })));
    render(
      <AdminTabs introRequests={[INTRO]} pendingStrategies={[]} pendingAllocators={[]} pendingManagers={[]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /note/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect((await screen.findByText(message)).closest("dialog")).not.toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("counts intro_made rows as intro made, not in progress", () => {
    const made: IntroRequestRow = { ...INTRO, id: "ir-made", status: "intro_made" };
    render(
      <AdminTabs
        introRequests={[INTRO, made]}
        pendingStrategies={[]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    const count = screen.getByText("1 intro made");
    expect(count.className).toContain("text-accent");
    expect(count.className).toContain("font-medium");
    expect(screen.queryByText(/in progress/)).toBeNull();
    expect(screen.getByText("1 pending")).toBeTruthy();
  });
});

/**
 * Phase 166.5 / SFH-3(a) — "Computed <recency>" is a claim about a real compute.
 *
 * A strategy's FIRST `strategy_analytics` row can be inserted by the status
 * bridge while a counting job is in flight (status `computing`, no metrics), and
 * it takes the column default `computed_at = now()`. Read raw, that date made
 * the review card say "Computed just now" for a strategy nothing had computed.
 * The runner stamps the date on its success write only, so a row that has never
 * held figures has no honest compute time to name.
 *
 * Neuter to redden: render `formatRecency(analytics?.computed_at ?? null)`
 * unconditionally (the pre-fix line in `StrategyReviewTab`).
 */
describe("AdminTabs — a never-computed row is not 'Computed <just now>' (166.5 SFH-3a)", () => {
  async function ownerLineFor(analytics: PendingStrategyRow["strategy_analytics"]) {
    const user = userEvent.setup();
    render(
      <AdminTabs
        introRequests={[]}
        pendingStrategies={[
          {
            ...STRAT,
            profiles: { display_name: "Quant Bob", email: "owner-bob@example.test" },
            strategy_analytics: analytics,
          },
        ]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    return screen.getByText(/^by Quant Bob/).textContent ?? "";
  }

  const JUST_NOW = new Date().toISOString();

  it("first-ever computing row with the default date and no figures names no compute time", async () => {
    const line = await ownerLineFor([
      { cagr: null, sharpe: null, max_drawdown: null, computation_status: "computing", computed_at: JUST_NOW },
    ]);
    expect(line).toMatch(/· Computed —$/);
  });

  it("a failed first-ever row with no figures names no compute time either", async () => {
    const line = await ownerLineFor([
      { cagr: null, sharpe: null, max_drawdown: null, computation_status: "failed", computed_at: JUST_NOW },
    ]);
    expect(line).toMatch(/· Computed —$/);
  });

  it("CONTROL: a terminal-success row still names its compute time", async () => {
    const line = await ownerLineFor([
      { cagr: 0.2, sharpe: 1.5, max_drawdown: -0.1, computation_status: "complete", computed_at: JUST_NOW },
    ]);
    expect(line).not.toMatch(/Computed —$/);
    expect(line).toMatch(/Computed /);
  });

  it("CONTROL: a row recomputing over real figures keeps the date of its last good compute", async () => {
    const line = await ownerLineFor([
      { cagr: 0.2, sharpe: 1.5, max_drawdown: -0.1, computation_status: "computing", computed_at: "2025-01-02T00:00:00Z" },
    ]);
    expect(line).not.toMatch(/Computed —$/);
  });

  // Phase 238 / NEVERCOMPUTED (FACT-03, UI-SPEC Test Contract 9, D6): since the backfill a
  // never-computed row carries `computed_at` NULL instead of the insert-time default the cases
  // above pin. A missing compute time must read as the dash, never as a date.
  it.each(["computing", "failed", "pending"] as const)(
    "NEVERCOMPUTED: a %s first-ever row with computed_at NULL and no figures reads 'Computed —', not a date",
    async (status) => {
      const line = await ownerLineFor([
        { cagr: null, sharpe: null, max_drawdown: null, computation_status: status, computed_at: null },
      ]);
      expect(line).toMatch(/· Computed —$/);
    },
  );

  it("NEVERCOMPUTED: even a row that holds figures reads 'Computed —' when computed_at is NULL (the date arm stands alone)", async () => {
    // Defence in depth: the ever-computed gate says "computed", so only the date arm can keep a
    // missing date from being printed as one ("just now", "Jan 1, 1970").
    const line = await ownerLineFor([
      { cagr: 0.2, sharpe: 1.5, max_drawdown: -0.1, computation_status: "complete", computed_at: null },
    ]);
    expect(line).toMatch(/· Computed —$/);
    expect(line).not.toMatch(/just now|1970/);
  });
});

/**
 * Phase 170.1.2 / plan 08 (D-01) — the strategy source badge, the analytics
 * status line and the intro-made wording read as words, not stored values.
 * Expected strings are hand-typed so a label edit in display-labels.ts has to
 * be mirrored here on purpose.
 *
 * Neuter to redden: render `Analytics: {analytics.computation_status}` (the
 * pre-170.1.2 line) and the "Analytics computing" case fails.
 */
describe("AdminTabs — labels, not stored values (170.1.2-08)", () => {
  async function openStrategyTab(strategy: PendingStrategyRow) {
    const user = userEvent.setup();
    render(
      <AdminTabs
        introRequests={[]}
        pendingStrategies={[strategy]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
  }

  it.each([
    ["okx", "OKX"],
    ["admin_import", "Import"],
    ["wizard", "Wizard"],
    ["not_a_source", "Other source"],
  ])("source %s reads %s on the badge", async (source, label) => {
    await openStrategyTab({ ...STRAT, source });
    expect(screen.getByTestId("admin-source-badge").textContent).toBe(label);
  });

  it("an absent source keeps today's Legacy default", async () => {
    await openStrategyTab({ ...STRAT, source: undefined as unknown as string });
    expect(screen.getByTestId("admin-source-badge").textContent).toBe("Legacy");
  });

  it.each([
    ["computing", "Analytics computing"],
    ["pending", "Analytics pending"],
    ["failed", "Analytics failed"],
    ["something_else", "Analytics status unknown"],
  ])("computation_status %s reads %s", async (status, line) => {
    await openStrategyTab({
      ...STRAT,
      strategy_analytics: [
        { cagr: null, sharpe: null, max_drawdown: null, computation_status: status, computed_at: "2025-01-02T00:00:00Z" },
      ],
    });
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(/^Analytics: /)).toBeNull();
  });

  it("a complete analytics row renders no analytics line", async () => {
    await openStrategyTab(STRAT);
    expect(screen.queryByText(/^Analytics /)).toBeNull();
  });

  it("the intro filter option and the pending-row action read 'Intro made'", () => {
    renderTabs();
    // filter option + the pending row's action button
    // (accessible-name string matching is exact and case-sensitive)
    expect(screen.getAllByRole("button", { name: "Intro made" })).toHaveLength(2);
  });
});

/**
 * Phase 194.1 B12a (194 D-12 / D-15) - the review card judges CAGR and Sharpe on THAT
 * strategy's total record. Titles are typed by hand, not built from the gate's own
 * helpers, so a reworded sentence in `figure-gate.ts` fails here instead of agreeing
 * with itself. Dates come from `endAfter` (start plus `days - 1`, D-20).
 *
 * Neuter to redden: render the Sharpe cell as the bare `formatNumber(analytics?.sharpe)`
 * in `StrategyReviewTab` (dropping `annualizedCell` too: that cell prints `—` for a
 * withheld state whatever text it is handed, so removing `gatedValue` alone stays green);
 * the 40-day case then finds `2.10` and no withheld title.
 */
describe("AdminTabs - Strategy Review cards withhold by the strategy's total record (194.1 B12a)", () => {
  const START = "2025-01-01";

  function endAfter(days: number): string {
    const d = new Date(`${START}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days - 1);
    return d.toISOString().slice(0, 10);
  }

  async function renderCard(
    assetClass: string | null | undefined,
    aliases: Record<string, unknown>,
  ) {
    const user = userEvent.setup();
    const { container } = render(
      <AdminTabs
        introRequests={[]}
        pendingStrategies={[
          {
            ...STRAT,
            asset_class: assetClass,
            strategy_analytics: [
              {
                cagr: 0.5,
                sharpe: 2.1,
                max_drawdown: -0.1,
                computation_status: "complete",
                computed_at: new Date().toISOString(),
                ...aliases,
              },
            ],
          },
        ]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    return container;
  }

  /** The value `<p>` that follows the label `<p>` of one metric cell. */
  function cell(label: string): HTMLElement {
    const labelEl = screen.getByText(label, { selector: "p" });
    return labelEl.nextElementSibling as HTMLElement;
  }

  function aliasesFor(days: number, observations: number | null = days) {
    return {
      series_start: START,
      series_end: endAfter(days),
      headline_since: null,
      record_observations: observations,
    };
  }

  it("a 40-day crypto record withholds CAGR and Sharpe and still prints Max DD", async () => {
    await renderCard("crypto", aliasesFor(40));
    for (const label of ["CAGR", "Sharpe"]) {
      const c = cell(label);
      expect(c.textContent).toContain("—");
      expect(c.textContent).not.toContain("50.0");
      expect(c.textContent).not.toContain("2.10");
      expect(
        c.querySelector(
          '[title="Withheld until the record reaches 90 days (40 days so far)."]',
        ),
      ).not.toBeNull();
    }
    expect(cell("Max DD").textContent).toContain("-10.0");
  });

  it("a 200-day record prints the figures with the <1y marker and its reason", async () => {
    await renderCard("crypto", aliasesFor(200));
    for (const [label, figure] of [
      ["CAGR", "50.0"],
      ["Sharpe", "2.10"],
    ] as const) {
      const c = cell(label);
      expect(c.textContent).toContain(figure);
      expect(c.textContent).toContain("<1y");
      expect(
        c.querySelector('[title="Annualized from 200 days of record, under one year."]'),
      ).not.toBeNull();
    }
  });

  it("a 400-day record reads exactly as today", async () => {
    await renderCard("crypto", aliasesFor(400));
    expect(cell("CAGR").textContent).toBe("+50.0%");
    expect(cell("Sharpe").textContent).toBe("2.10");
  });

  it("a row with no aliases at all reads exactly as today (unknown record, never withheld)", async () => {
    await renderCard("crypto", {});
    expect(cell("CAGR").textContent).toBe("+50.0%");
    expect(cell("Sharpe").textContent).toBe("2.10");
  });

  it("a traditional record with 59 observations is withheld on the 60-trading-day basis", async () => {
    await renderCard("traditional", aliasesFor(120, 59));
    const c = cell("Sharpe");
    expect(c.textContent).toContain("—");
    expect(
      c.querySelector(
        '[title="Withheld until the record reaches 60 trading days (59 so far)."]',
      ),
    ).not.toBeNull();
  });

  it("withholding does not make a computed row read as never computed", async () => {
    await renderCard("crypto", aliasesFor(40));
    // computeRecency reads the RAW stored figures: a withheld Sharpe must not blank it.
    expect(screen.getByText(/^by Quant Bob/).textContent).toMatch(/Computed/);
  });
});

/**
 * Phase 201 plan 20 (D-11) - an intro request's date prints through `formatDay`, in UTC, so
 * 2025-01-01T00:00:00Z reads "Jan 1, 2025" for staff in any time zone.
 */
describe("AdminTabs - intro request date (D-11)", () => {
  it("prints the request date as 'Jan 1, 2025', not a locale string", () => {
    renderTabs();
    expect(screen.getByText("Jan 1, 2025")).toBeTruthy();
  });
});

// Phase 311 D-09: no mail goes out, so the admin is the only one who can tell
// the person. The refresh removes the row, so the note must outlive it.
describe("AdminTabs - an action that sent no mail says so (311 D-09)", () => {
  function mountAndAnswer(body: Record<string, unknown>) {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify(body), { status: 200 }),
    );
    return renderTabs();
  }

  /** What router.refresh() leaves once the last pending row is gone. */
  const EMPTY = (
    <AdminTabs introRequests={[]} pendingStrategies={[]} pendingAllocators={[]} pendingManagers={[]} />
  );

  it.each([
    ["Allocators", "Account approved. No email went out, so tell Carol Allocator (carol@example.test) yourself."],
    ["Managers", "Account approved. No email went out, so tell Dave Manager (dave@example.test) yourself."],
    ["Strategy Review", "Beta Strat approved. No email went out, so tell Quant Bob (owner-bob@example.test) yourself."],
  ])("%s: approving names who to tell, and the note stays when the row goes", async (tab, note) => {
    const user = userEvent.setup();
    const { rerender } = mountAndAnswer({ success: true, email_warning: "x" });
    await user.click(screen.getByRole("tab", { name: new RegExp(tab) }));
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect((await screen.findByRole("status")).textContent).toBe(note);
    rerender(EMPTY);
    expect(screen.getByText(/All caught up/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(note);
  });

  it("the note survives switching tab while the approval is in flight", async () => {
    const user = userEvent.setup();
    let answer: (res: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch").mockReturnValue(
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
    );
    renderTabs();
    await user.click(screen.getByRole("tab", { name: /Allocators/ }));
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("tab", { name: /Managers/ }));
    answer(new Response(JSON.stringify({ success: true, email_warning: "x" }), { status: 200 }));
    expect((await screen.findByRole("status")).textContent).toBe(
      "Account approved. No email went out, so tell Carol Allocator (carol@example.test) yourself.",
    );
  });

  it("a rejected strategy names the manager to tell", async () => {
    const user = userEvent.setup();
    mountAndAnswer({ success: true, email_warning: "x" });
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
    fireEvent.click(screen.getAllByText("Reject")[0]);
    const rejects = screen.getAllByText("Reject");
    fireEvent.click(rejects[rejects.length - 1]);
    expect((await screen.findByRole("status")).textContent).toBe(
      "Beta Strat sent back. No email went out, so tell Quant Bob (owner-bob@example.test) yourself.",
    );
  });

  it.each([
    ["Intro made", "Intro made"],
    ["Decline", "Intro declined"],
  ])("intro action %s names the allocator to tell", async (button, done) => {
    const user = userEvent.setup();
    mountAndAnswer({ success: true, email_warning: "x" });
    const action = screen
      .getAllByRole("button", { name: button })
      .at(-1) as HTMLElement;
    await user.click(action);
    expect((await screen.findByRole("status")).textContent).toBe(
      `${done}. No email went out, so tell Acme Capital yourself.`,
    );
  });

  it("CONTROL: no note when the answer carries no warning", async () => {
    const user = userEvent.setup();
    mountAndAnswer({ success: true });
    await user.click(screen.getByRole("tab", { name: /Allocators/ }));
    const approve = screen.getByRole("button", { name: "Approve" });
    await user.click(approve);
    await vi.waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("AdminTabs — the same exchange account under another user (D-54)", () => {
  async function openReview(account_note?: PendingStrategyRow["account_note"]) {
    const user = userEvent.setup();
    render(
      <AdminTabs
        introRequests={[]}
        pendingStrategies={[{ ...STRAT, account_note }]}
        pendingAllocators={[]}
        pendingManagers={[]}
      />,
    );
    await user.click(screen.getByRole("tab", { name: /Strategy Review/ }));
  }

  it("names the other users, neutrally, and leaves Approve open", async () => {
    await openReview({
      others: ["Second Login", null],
      unknown: false,
    });
    expect(
      screen.getByText(
        /The same exchange account is also connected by Second Login, a user without a name\s*\. One person can have several logins\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("says when the check failed, and leaves Approve open", async () => {
    await openReview(null);
    expect(screen.getByText(/We could not check whether another user has connected this exchange account/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("says when the account is not on record", async () => {
    await openReview({ others: [], unknown: true });
    expect(screen.getByText(/The exchange account of a key is not on record/)).toBeInTheDocument();
  });

  it("says nothing when nobody else has the account", async () => {
    await openReview({ others: [], unknown: false });
    expect(screen.queryByText(/exchange account/)).not.toBeInTheDocument();
  });
});

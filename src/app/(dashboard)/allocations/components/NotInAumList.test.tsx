import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// queries.ts is server-only; the mount arms below render the dashboard, which imports it.
vi.mock("server-only", () => ({}));

import { AllocationDashboardV2 } from "../AllocationDashboardV2";
import {
  NotInAumList,
  notInAumLines,
  S3_AWAITING_RULING,
  S3_REASON_TABLES,
  type NotInAumInput,
  type NotInAumKey,
} from "./NotInAumList";
import {
  DUST_NAV_FLOOR_USD,
  KEY_OMISSION_REASONS,
  readKeyTerminals,
  type KeyOmission,
  type NoCapitalExitedKey,
} from "@/lib/aum-breakdown";
import { degradePlainText } from "@/lib/degrade-warnings";
import { formatDay } from "@/lib/utils";
import type { MyAllocationDashboardPayload } from "@/lib/queries";

// ---------------------------------------------------------------------------
// Phase 289 plan 08 (BAUM-03, EXPO-02; 288 S3 "Not in AUM"). Every key the allocation does
// not count is named once with its reason, in 288's own sentences, through the degrade
// registry. Day strings are built with `formatDay` (it joins its parts with U+00A0).
// ---------------------------------------------------------------------------

vi.mock("./AlertBanner", () => ({
  AlertBanner: () => <div data-testid="mock-alert-banner" />,
}));
vi.mock("../widgets/performance/EquityChart", () => ({
  default: () => <div data-testid="mock-equity-chart" />,
}));
vi.mock("@/app/factsheet/[id]/v2/factsheet-context", () => ({
  FactsheetProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/app/factsheet/[id]/v2/FactsheetView", () => ({
  FactsheetBody: () => <div data-testid="mock-factsheet-body" />,
}));
vi.mock("@/lib/factsheet/allocator-portfolio-payload", () => ({
  buildAllocatorPortfolioFactsheetPayload: () => null,
}));

// The 288 action sentences, written out once here as independent literals.
const ACT_WAIT_SYNC =
  "Wait for the next sync, or reconnect the key on the Exchanges page if this persists.";
const ACT_CHECK_IT = "Check it on the Exchanges page.";
const ACT_CONTACT = "Use the contact form to have it checked.";
const ACT_READD = "Re-add a read-only key from your exchange.";
const ACT_CREDENTIALS = "Update this account's credentials \u2014 they may have changed.";
const ACT_RECONNECT_TO_COUNT = "Reconnect it on the Exchanges page to count it again.";
const ACT_READD_TO_COUNT = "Add the key again on the Exchanges page to count it again.";
const ACT_INCLUDE_IF_DIFFERENT =
  "Include its history on the Exchanges page if it was a different account.";
const ACT_INCLUDE_HISTORY = "Include its history again on the Exchanges page.";

const key = (id: string, over: Partial<NotInAumKey> = {}): NotInAumKey => ({
  id,
  exchange: "bybit",
  label: id,
  is_active: true,
  sync_status: "ok",
  disconnected_at: null,
  ...over,
});

const input = (over: Partial<NotInAumInput> = {}): NotInAumInput => ({
  apiKeys: [],
  inAumKeyIds: new Set(),
  keyOmissions: [],
  noCapitalExitedKeys: [],
  failingKeyExits: [],
  unpricedNativeAccounts: [],
  perKeyReturnsByApiKeyId: {},
  ...over,
});

const omit = (apiKeyId: string, reason: KeyOmission["reason"]): KeyOmission => ({ apiKeyId, reason });
const textOf = (lines: ReturnType<typeof notInAumLines>) =>
  lines.map((l) => degradePlainText(l.segments));

describe("289-08 S3: Not in AUM (BAUM-03)", () => {
  afterEach(() => cleanup());

  it("a new account with under two return days is named as not counted yet (293 D1)", () => {
    const { container } = render(
      <NotInAumList
        {...input({
          apiKeys: [key("k2", { label: "Desk" })],
          keyOmissions: [omit("k2", "too_short")],
        })}
      />,
    );
    expect(container.querySelector("p[data-degrade-id]")?.textContent).toBe(
      `Bybit — Desk: not counted yet, because it has fewer than two days of returns. ${ACT_WAIT_SYNC}`,
    );
  });

  it("tracer: a key whose balance read failed is named, with the eyebrow, one muted <p> and no role", () => {
    const { container } = render(
      <NotInAumList
        {...input({
          apiKeys: [key("k2", { label: "Desk" })],
          keyOmissions: [omit("k2", "balance_error")],
        })}
      />,
    );
    const section = screen.getByTestId("aum-not-in-aum");
    expect(section.textContent).toMatch(/^Not in AUM/);
    const lines = container.querySelectorAll("p[data-degrade-id]");
    expect(lines).toHaveLength(1);
    const p = lines[0];
    expect(p.getAttribute("data-degrade-id")).toBe("allocation.not-in-aum.balance-failed");
    expect(p.textContent).toBe(
      `Bybit — Desk: its latest balance read failed, so its capital is not known. ${ACT_WAIT_SYNC}`,
    );
    expect(p.getAttribute("role")).toBeNull();
    expect(section.getAttribute("role")).toBeNull();
    expect(p.className).toContain("max-w-prose");
    // The label is the registry's semibold key label.
    const label = p.querySelector("span.font-semibold");
    expect(label?.textContent).toBe("Bybit — Desk");
    // The action is a link to the Exchanges page.
    expect(p.querySelector('a[href="/profile?tab=exchanges"]')?.textContent).toBe("Exchanges page");
  });

  it("empty: no omission, no exit, no departed or revoked key renders nothing at all", () => {
    const { container } = render(<NotInAumList {...input({ apiKeys: [key("a"), key("b")] })} />);
    expect(container.innerHTML).toBe("");
    expect(screen.queryByText("Not in AUM")).toBeNull();
  });

  it("many fold into one line that says how many; inside, one <p> per key, ordered by key label", () => {
    const apiKeys = [key("z", { label: "Zed" }), key("a", { label: "Alpha" }), key("m", { label: "Mid" })];
    const keyOmissions = [omit("z", "balance_error"), omit("a", "nonfinite"), omit("m", "balance_error")];
    const { container } = render(<NotInAumList {...input({ apiKeys, keyOmissions })} />);
    const ps = Array.from(container.querySelectorAll("p[data-degrade-id]"));
    expect(ps.map((p) => p.querySelector("span.font-semibold")?.textContent)).toEqual([
      "Bybit — Alpha",
      "Bybit — Mid",
      "Bybit — Zed",
    ]);
    expect(container.querySelector("summary")?.textContent).toBe("Not in AUM: 3 accounts");
    expect(container.querySelector("details")?.open).toBe(false);
    cleanup();
    // Without the table above it the reasons are all there is to read, so they stand open.
    const alone = render(<NotInAumList ownBox {...input({ apiKeys, keyOmissions })} />);
    expect(alone.container.querySelector("details")?.open).toBe(true);
    cleanup();
    const one = render(<NotInAumList {...input({ apiKeys, keyOmissions: [omit("a", "nonfinite")] })} />);
    expect(one.container.querySelectorAll("p[data-degrade-id]")).toHaveLength(1);
    expect(one.container.querySelector("details")).toBeNull();
  });

  describe("each reason prints 288's sentence, verbatim, with its one action", () => {
    const base = { apiKeys: [key("k", { label: "Desk" })] };
    const L = "Bybit — Desk";
    const one = (over: Partial<NotInAumInput>) => textOf(notInAumLines(input({ ...base, ...over })));

    it("disconnected, history counted (a distinct account)", () => {
      const out = notInAumLines(
        input({
          apiKeys: [
            key("k", { label: "Desk", disconnected_at: "2026-03-05T10:00:00Z", venue_account_id: "L1" }),
          ],
          perKeyReturnsByApiKeyId: { k: [{ date: "2026-01-02" }, { date: "2026-03-01" }] },
        }),
      );
      expect(out).toHaveLength(1);
      expect(out[0].id).toBe("allocation.not-in-aum.disconnected");
      expect(degradePlainText(out[0].segments)).toBe(
        `${L}: disconnected ${formatDay("2026-03-05")}. Its history through that day stays in your allocation's performance. ${ACT_RECONNECT_TO_COUNT}`,
      );
    });

    it("history unknown (no account identity), owner excluded, same account", () => {
      const departed = { disconnected_at: "2026-03-05T10:00:00Z" };
      const returns = { k: [{ date: "2026-01-02" }, { date: "2026-03-01" }] };
      const unknown = notInAumLines(
        input({ apiKeys: [key("k", { label: "Desk", ...departed })], perKeyReturnsByApiKeyId: returns }),
      );
      expect(unknown[0].id).toBe("allocation.not-in-aum.history-unknown");
      expect(degradePlainText(unknown[0].segments)).toBe(
        `${L}: disconnected ${formatDay("2026-03-05")}. Its history is not included, because we cannot tell whether it read the same exchange account as a key you still have connected. ${ACT_INCLUDE_IF_DIFFERENT}`,
      );
      const excluded = notInAumLines(
        input({
          apiKeys: [key("k", { label: "Desk", ...departed, history_inclusion: "exclude" })],
          perKeyReturnsByApiKeyId: returns,
        }),
      );
      expect(excluded[0].id).toBe("allocation.not-in-aum.history-owner-excluded");
      expect(degradePlainText(excluded[0].segments)).toBe(
        `${L}: disconnected ${formatDay("2026-03-05")}. You excluded its history. ${ACT_INCLUDE_HISTORY}`,
      );
      const same = notInAumLines(
        input({
          apiKeys: [
            key("k", { label: "Desk", ...departed, venue_account_id: "L1" }),
            key("live", { venue_account_id: "L1" }),
          ],
          perKeyReturnsByApiKeyId: { ...returns, live: [{ date: "2026-02-10" }, { date: "2026-03-20" }] },
        }),
      );
      expect(same).toHaveLength(1);
      expect(same[0].id).toBe("allocation.not-in-aum.history-same-account");
      expect(degradePlainText(same[0].segments)).toBe(
        `${L}: disconnected ${formatDay("2026-03-05")}. Its history is not included over the days another key read the same exchange account. ${ACT_CHECK_IT}`,
      );
    });

    it("q1-copy (founder 2026-12-21): no_returns and same_account_as_connected_key_pending print the ruled lines, each with A-CHECK-IT", () => {
      const departed = { disconnected_at: "2026-03-05T10:00:00Z" };
      const noReturns = notInAumLines(
        input({ apiKeys: [key("k", { label: "Desk", ...departed })], perKeyReturnsByApiKeyId: {} }),
      );
      expect(noReturns).toHaveLength(1);
      expect(noReturns[0].id).toBe("allocation.not-in-aum.history-no-returns");
      expect(degradePlainText(noReturns[0].segments)).toBe(
        `${L}: disconnected ${formatDay("2026-03-05")}. Its history is not included, because it has no daily returns to add. ${ACT_CHECK_IT}`,
      );
      const pending = notInAumLines(
        input({
          apiKeys: [
            key("k", { label: "Desk", ...departed, venue_account_id: "L1" }),
            key("live", { venue_account_id: "L1" }),
          ],
          perKeyReturnsByApiKeyId: {
            k: [{ date: "2026-01-02" }, { date: "2026-03-01" }],
          },
        }),
      );
      // `live` has no returns, so the departed key's decision is the pending one.
      const own = pending.filter((l) => l.apiKeyId === "k");
      expect(own).toHaveLength(1);
      expect(own[0].id).toBe("allocation.not-in-aum.history-same-account-pending");
      expect(degradePlainText(own[0].segments)).toBe(
        `${L}: disconnected ${formatDay("2026-03-05")}. Its history is not included yet, while we check whether it read the same exchange account as a key you still have connected. ${ACT_CHECK_IT}`,
      );
      const action = own[0].segments.find((s) => typeof s === "object" && s !== null && "action" in s);
      expect(action).toEqual({ action: "A-CHECK-IT" });
    });

    it("revoked and sign-in failed", () => {
      expect(one({ apiKeys: [key("k", { label: "Desk", sync_status: "revoked" })] })).toEqual([
        `${L}: the exchange no longer accepts this key, so its capital is not counted. ${ACT_READD}`,
      ]);
      expect(one({ apiKeys: [key("k", { label: "Desk", sync_status: "sign_in_failed" })] })).toEqual([
        `${L}: the exchange refused its credentials, so its capital is not counted. ${ACT_CREDENTIALS}`,
      ]);
    });

    // A deleted key keeps both stamps and has no Reconnect button, so "Reconnect it" would be advice nobody can follow.
    it("deleted, history counted: says deleted on the deletion day and asks to add the key again", () => {
      const gone = key("k", {
        label: "Desk",
        disconnected_at: "2026-03-05T10:00:00Z",
        deleted_at: "2026-03-07T10:00:00Z",
        venue_account_id: "L1",
      });
      const returns = { k: [{ date: "2026-01-02" }, { date: "2026-03-01" }] };
      expect(one({ apiKeys: [gone], perKeyReturnsByApiKeyId: returns })).toEqual([
        `${L}: deleted ${formatDay("2026-03-07")}, and its credentials are removed. Its history through that day stays in your allocation's performance. ${ACT_READD_TO_COUNT}`,
      ]);
      expect(one({ apiKeys: [{ ...gone, history_inclusion: "exclude" }], perKeyReturnsByApiKeyId: returns })).toEqual([
        `${L}: deleted ${formatDay("2026-03-07")}. You excluded its history. ${ACT_INCLUDE_HISTORY}`,
      ]);
    });

    it("dust prints its threshold from the constant, never typed into copy", () => {
      expect(DUST_NAV_FLOOR_USD).toBe(100);
      expect(one({ keyOmissions: [omit("k", "dust")] })).toEqual([
        `${L}: holds $100 or less, so it is left out as dust. ${ACT_CHECK_IT}`,
      ]);
    });

    it("no capital, from a no_capital_exited_keys entry with its day", () => {
      const exit: NoCapitalExitedKey = { apiKeyId: "k", reason: "nonpositive", day: "2026-03-09" };
      expect(one({ noCapitalExitedKeys: [exit] })).toEqual([
        `${L}: no capital since ${formatDay("2026-03-09")}: the account's equity is zero or below. ${ACT_CHECK_IT}`,
      ]);
    });

    it("a nonpositive key_omissions entry prints the same line with its own day (302)", () => {
      expect(one({ keyOmissions: [{ apiKeyId: "k", reason: "nonpositive", day: "2026-03-09" }] })).toEqual([
        `${L}: no capital since ${formatDay("2026-03-09")}: the account's equity is zero or below. ${ACT_CHECK_IT}`,
      ]);
    });

    // The compose writes null when the key's own row does not prove the day. The key stays named, and
    // the line says the day is not known (founder ruling 2026-12-30), never a dash or a guessed day.
    it("a nonpositive entry whose day is not known says so, never a day or a dash", () => {
      for (const day of [null, undefined]) {
        const keyOmissions = [{ apiKeyId: "k", reason: "nonpositive" as const, day }];
        expect(one({ keyOmissions })).toEqual([
          `${L}: No capital. We don't know since when. ${ACT_CHECK_IT}`,
        ]);
        expect(notInAumLines(input({ apiKeys: [key("k")], keyOmissions })).map((l) => l.id)).toEqual([
          "allocation.not-in-aum.no-capital-undated",
        ]);
      }
    });

    // A dust exit still holds up to $100, so "zero or below" would be false for it.
    it("a dust no_capital_exited_keys entry prints the dust line, never 'zero or below'", () => {
      expect(one({ noCapitalExitedKeys: [{ apiKeyId: "k", reason: "dust", day: "2026-03-09" }] })).toEqual([
        `${L}: holds $100 or less, so it is left out as dust. ${ACT_CHECK_IT}`,
      ]);
    });

    it("a unit that cannot be priced prints the key's own account currency", () => {
      expect(
        one({
          apiKeys: [key("k", { label: "Desk", account_currency: "EUR" })],
          keyOmissions: [omit("k", "native_unit")],
        }),
      ).toEqual([`${L}: its account is in EUR, which we cannot price in USD. ${ACT_CONTACT}`]);
    });

    it("a unit the key list does not carry reads the not-computable line, never a blank unit", () => {
      expect(one({ keyOmissions: [omit("k", "native_unit")] })).toEqual([
        `${L}: its capital could not be computed from its latest read. ${ACT_CONTACT}`,
      ]);
    });

    it("capital not computable: nonfinite and flow_drop", () => {
      for (const reason of ["nonfinite", "flow_drop"] as const) {
        expect(one({ keyOmissions: [omit("k", reason)] })).toEqual([
          `${L}: its capital could not be computed from its latest read. ${ACT_CONTACT}`,
        ]);
      }
    });

    it("nothing could be priced at all: the shipped whole-unpriced line, one label, `also` false", () => {
      const expected = `The total leaves out ${L} entirely: it cannot be priced in USD right now. ${ACT_CONTACT}`;
      const viaOmission = notInAumLines(input({ ...base, keyOmissions: [omit("k", "native_unpriced")] }));
      expect(viaOmission[0].id).toBe("allocation.unpriced-whole");
      expect(degradePlainText(viaOmission[0].segments)).toBe(expected);
      const viaList = notInAumLines(
        input({
          ...base,
          unpricedNativeAccounts: [{ apiKeyId: "k", label: "Desk", kind: "whole", day: null }],
        }),
      );
      expect(degradePlainText(viaList[0].segments)).toBe(expected);
    });

    it("the failing-key exits: the shipped sentences, one label and the day", () => {
      const run = (reason: "sync_failing" | "read_incomplete", day: string | null) =>
        notInAumLines(
          input({ ...base, failingKeyExits: [{ apiKeyId: "k", label: "Desk", reason, day }] }),
        );
      expect(degradePlainText(run("sync_failing", "2026-06-03")[0].segments)).toBe(
        `The total counts ${L} through ${formatDay("2026-06-03")}: its exchange key is failing to sync, so its capital is no longer counted after that day. Reconnect the key on the Exchanges page.`,
      );
      expect(degradePlainText(run("read_incomplete", "2026-06-03")[0].segments)).toBe(
        `The total counts ${L} through ${formatDay("2026-06-03")}: the latest read of its exchange history came back incomplete, so the total holds its last complete day. ${ACT_WAIT_SYNC}`,
      );
      expect(run("sync_failing", null)[0].id).toBe("allocation.failing-key-undated");
      expect(run("read_incomplete", null)[0].id).toBe("allocation.failing-key-undated");
    });
  });

  describe("the day of a departed key is the UTC day of its stamp", () => {
    const run = (stamp: string) =>
      textOf(
        notInAumLines(
          input({
            apiKeys: [key("k", { label: "Desk", disconnected_at: stamp, history_inclusion: "exclude" })],
            perKeyReturnsByApiKeyId: { k: [{ date: "2026-01-02" }, { date: "2026-03-01" }] },
          }),
        ),
      )[0];
    it("a late-evening UTC stamp is that day", () => {
      expect(run("2026-03-05T23:30:00Z")).toContain(`disconnected ${formatDay("2026-03-05")}.`);
    });
    it("an offset stamp is read in UTC", () => {
      expect(run("2026-03-05T23:30:00-05:00")).toContain(`disconnected ${formatDay("2026-03-06")}.`);
    });
  });

  describe("precedence: one line per key, and a key in AUM has none (BAUM-03 adjacency, ruling (f))", () => {
    it("a key holding a terminal has no line, even when it is departed, revoked and in every list", () => {
      const out = notInAumLines(
        input({
          apiKeys: [
            key("k", { disconnected_at: "2026-03-15T00:00:00Z", sync_status: "revoked", history_inclusion: "exclude" }),
          ],
          inAumKeyIds: new Set(["k"]),
          keyOmissions: [omit("k", "balance_error")],
          noCapitalExitedKeys: [{ apiKeyId: "k", reason: "dust", day: "2026-03-15" }],
          failingKeyExits: [{ apiKeyId: "k", label: "k", reason: "read_incomplete", day: "2026-03-15" }],
          perKeyReturnsByApiKeyId: { k: [{ date: "2026-01-02" }, { date: "2026-03-15" }] },
        }),
      );
      expect(out).toEqual([]);
    });

    it("a departed key that is also in key_omissions gets only its departed line", () => {
      const out = notInAumLines(
        input({
          apiKeys: [key("k", { disconnected_at: "2026-03-05T10:00:00Z", history_inclusion: "exclude" })],
          keyOmissions: [omit("k", "balance_error")],
          perKeyReturnsByApiKeyId: { k: [{ date: "2026-01-02" }, { date: "2026-03-01" }] },
        }),
      );
      expect(out.map((l) => l.id)).toEqual(["allocation.not-in-aum.history-owner-excluded"]);
    });

    it("a revoked key that is not disconnected gets the revoked line, ahead of its omission", () => {
      const out = notInAumLines(
        input({ apiKeys: [key("k", { sync_status: "revoked" })], keyOmissions: [omit("k", "dust")] }),
      );
      expect(out.map((l) => l.id)).toEqual(["allocation.not-in-aum.revoked"]);
    });

    it("a sign-in-failed key that is also a failing exit gets the sign-in-failed line only", () => {
      const out = notInAumLines(
        input({
          apiKeys: [key("k", { sync_status: "sign_in_failed" })],
          failingKeyExits: [{ apiKeyId: "k", label: "k", reason: "sync_failing", day: "2026-06-03" }],
        }),
      );
      expect(out.map((l) => l.id)).toEqual(["allocation.not-in-aum.sign-in-failed"]);
    });

    it("the compose's record: a failing exit beats a no-capital exit beats a whole-unpriced key beats an omission", () => {
      const k = key("k");
      const exit = { apiKeyId: "k", label: "k", reason: "sync_failing" as const, day: "2026-06-03" };
      const noCap: NoCapitalExitedKey = { apiKeyId: "k", reason: "nonpositive", day: "2026-03-09" };
      const whole = { apiKeyId: "k", label: "k", kind: "whole" as const, day: null };
      const ids = (over: Partial<NotInAumInput>) =>
        notInAumLines(input({ apiKeys: [k], keyOmissions: [omit("k", "balance_error")], ...over })).map((l) => l.id);
      expect(ids({ failingKeyExits: [exit], noCapitalExitedKeys: [noCap], unpricedNativeAccounts: [whole] })).toEqual([
        "allocation.failing-key-sync-failing",
      ]);
      expect(ids({ noCapitalExitedKeys: [noCap], unpricedNativeAccounts: [whole] })).toEqual([
        "allocation.not-in-aum.no-capital",
      ]);
      expect(ids({ unpricedNativeAccounts: [whole] })).toEqual(["allocation.unpriced-whole"]);
      expect(ids({})).toEqual(["allocation.not-in-aum.balance-failed"]);
    });

    // 302 (founder ruling 2026-12-30). An account that reached zero on the curve's last day, or is the
    // only one, still has its $0 row in the table above, which explains the figure. It is named too.
    it("a nonpositive exit is named although its $0 row is in the table; a dust exit is not", () => {
      const ids = (reason: "nonpositive" | "dust") =>
        notInAumLines(
          input({
            apiKeys: [key("k")],
            inAumKeyIds: new Set(["k"]),
            noCapitalExitedKeys: [{ apiKeyId: "k", reason, day: "2026-03-09" }],
          }),
        ).map((l) => l.id);
      expect(ids("nonpositive")).toEqual(["allocation.not-in-aum.no-capital"]);
      expect(ids("dust")).toEqual([]);
    });

    it("a key the list cannot label is skipped, never named by its raw id", () => {
      const out = notInAumLines(input({ keyOmissions: [omit("ghost", "dust")] }));
      expect(out).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------
// The enumeration (T-289-19): every reason a reachable decision or omission can carry maps to a
// registry line or to the named awaiting set. The two lists are read RAW from their sources and
// compared with independent literals, so neither side can drift alone.
// ---------------------------------------------------------------------------

const root = process.cwd();
function readRaw(...parts: string[]): string {
  const path = join(root, ...parts);
  expect(existsSync(path), `${path} must exist`).toBe(true);
  const text = readFileSync(path, "utf8");
  expect(text.length).toBeGreaterThan(0);
  return text;
}

const PINNED_DEPARTED_REASONS = [
  "distinct_account",
  "latest_key_on_account",
  "owner_included",
  "account_unknown",
  "owner_excluded",
  "same_account_as_connected_key",
  "same_account_as_later_key",
  "same_account_as_earlier_key",
  "same_account_as_connected_key_pending",
  "no_returns",
];
/** 293: why a new account could not be valued, with what the page says. */
const NOT_VALUED_WORDS: Record<string, string> = {
  wallet_basis_mismatch: "not counted, because it holds coins our figures do not count.",
  wallet_unpriced: "not counted, because we have no price for a coin it holds.",
  option_value_unverified: "not counted, because it holds options we cannot value.",
  account_mode_unsupported: "not counted, because we could not confirm that it is a Bybit Unified Trading Account 2.0.",
  isolated_margin_unsupported: "not counted, because it uses isolated margin, which we cannot value.",
  borrow_present: "not counted, because it has borrowed funds, which we cannot value.",
  uta_wallet_mismatch: "not counted, because the total Bybit reports differs from our own count of its coins.",
  positions_unreadable: "not counted yet, because we could not read its open positions.",
  upnl_unreadable: "not counted yet, because we could not read its open profit.",
  option_value_unreadable: "not counted yet, because we could not read its options.",
  uta_totals_unreadable: "not counted yet, because we could not read its totals.",
  balance_unread: "not counted yet, because we could not read its balance.",
};
const PINNED_NOT_VALUED = Object.keys(NOT_VALUED_WORDS);
const PINNED_OMISSION_REASONS = [
  "dust",
  "too_short",
  "nonpositive",
  "balance_error",
  "nonfinite",
  "flow_drop",
  "native_unit",
  "native_unpriced",
  ...PINNED_NOT_VALUED,
];

/** The tokens of a Python `frozenset({...})` literal, resolving a bare module constant to its string. */
function pythonSetTokens(source: string, name: string): string[] {
  const block = new RegExp(`${name}[^=]*=\\s*frozenset\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`).exec(source);
  expect(block, `no \`${name} = frozenset({...})\` in the Python source`).not.toBeNull();
  const tokens: string[] = [];
  for (const raw of block![1].split(",")) {
    const token = raw.replace(/#.*$/gm, "").trim();
    if (token === "") continue;
    if (token.startsWith('"')) {
      tokens.push(token.replace(/"/g, ""));
      continue;
    }
    const constant = new RegExp(`^${token}\\s*=\\s*"([a-z_]+)"`, "m").exec(source);
    expect(constant, `cannot resolve the constant ${token}`).not.toBeNull();
    tokens.push(constant![1]);
  }
  return tokens;
}

describe("289-08 S3: every reachable reason is a registry line or a named awaiting reason (T-289-19, N8-A)", () => {
  const compose = readRaw("analytics-service", "services", "allocator_equity_compose.py");
  const departedSource = readRaw("src", "lib", "departed-history.ts");

  it("the Python omission set resolves to the pinned tokens, and the TS tuple and the table are the same set", () => {
    const python = pythonSetTokens(compose, "KEY_OMISSION_REASONS");
    expect([...python].sort()).toEqual([...PINNED_OMISSION_REASONS].sort());
    expect([...KEY_OMISSION_REASONS].sort()).toEqual([...PINNED_OMISSION_REASONS].sort());
    expect(Object.keys(S3_REASON_TABLES.omission).sort()).toEqual([...PINNED_OMISSION_REASONS].sort());
    expect(pythonSetTokens(compose, "NOT_VALUED_REASONS").sort()).toEqual([...PINNED_NOT_VALUED].sort());
  });

  it.each(Object.entries(NOT_VALUED_WORDS))("a new account that could not be valued says why: %s", (reason, words) => {
    const { container } = render(
      <NotInAumList
        {...input({
          apiKeys: [key("k2", { label: "Desk" })],
          keyOmissions: [omit("k2", reason as KeyOmission["reason"])],
        })}
      />,
    );
    expect(container.querySelector("p[data-degrade-id]")?.textContent).toContain(`Bybit — Desk: ${words}`);
    cleanup();
  });

  it("the TS DepartedHistoryReason union is the ten pinned reasons, and the table is the same set", () => {
    const union = /export type DepartedHistoryReason =([\s\S]*?);/.exec(departedSource);
    expect(union, "no DepartedHistoryReason union in departed-history.ts").not.toBeNull();
    const members = [...union![1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    expect([...members].sort()).toEqual([...PINNED_DEPARTED_REASONS].sort());
    expect(Object.keys(S3_REASON_TABLES.departed).sort()).toEqual([...PINNED_DEPARTED_REASONS].sort());
  });

  it("the failing-exit reasons are the Python closed set, and each prints a registry line", () => {
    const python = pythonSetTokens(compose, "FAILING_KEY_EXIT_REASONS");
    expect([...python].sort()).toEqual(["read_incomplete", "sync_failing"]);
    for (const reason of python as Array<"sync_failing" | "read_incomplete">) {
      const out = notInAumLines(
        input({
          apiKeys: [key("k")],
          failingKeyExits: [{ apiKeyId: "k", label: "k", reason, day: "2026-06-03" }],
        }),
      );
      expect(out, reason).toHaveLength(1);
      expect(out[0].id).toMatch(/^allocation\.failing-key-/);
    }
  });

  it("test_every_reachable_reason_is_mapped_or_awaiting: nothing awaits (q1-copy ruled the two departed reasons; Phase 302 writes the day q2-backend waited for)", () => {
    expect([...S3_AWAITING_RULING.departed]).toEqual([]);
    expect([...S3_AWAITING_RULING.omission]).toEqual([]);
    for (const reason of PINNED_DEPARTED_REASONS) {
      const target = (S3_REASON_TABLES.departed as Record<string, string>)[reason];
      expect(target === "awaiting" || target.startsWith("allocation."), reason).toBe(true);
    }
    for (const reason of PINNED_OMISSION_REASONS) {
      const target = (S3_REASON_TABLES.omission as Record<string, string>)[reason];
      expect(target === "awaiting" || target.startsWith("allocation."), reason).toBe(true);
    }
  });

  it("every omission reason outside the awaiting set prints a line when run end to end (a map entry alone could be dead)", () => {
    for (const reason of PINNED_OMISSION_REASONS) {
      const out = notInAumLines(
        input({
          apiKeys: [key("k", { account_currency: "EUR" })],
          keyOmissions: [omit("k", reason as KeyOmission["reason"])],
        }),
      );
      expect(out.length, reason).toBe(S3_AWAITING_RULING.omission.includes(reason as never) ? 0 : 1);
    }
  });

  describe("every departed reason, driven through the real decision with real-shaped rows", () => {
    const D = { disconnected_at: "2026-03-05T10:00:00Z" };
    const own = { k: [{ date: "2026-01-02" }, { date: "2026-03-01" }] };
    const run = (apiKeys: NotInAumKey[], perKey: Record<string, Array<{ date: string }>>) =>
      notInAumLines(input({ apiKeys, perKeyReturnsByApiKeyId: perKey })).filter((l) => l.apiKeyId === "k");

    it("distinct_account, owner_included: the disconnected line", () => {
      for (const keys of [
        [key("k", { ...D, venue_account_id: "L1" }), key("other", { venue_account_id: "L2" })],
        [key("k", { ...D, history_inclusion: "include" })],
      ]) {
        expect(run(keys, own).map((l) => l.id)).toEqual(["allocation.not-in-aum.disconnected"]);
      }
    });

    it("latest_key_on_account: a later departed key on the same account; the earlier is covered, the later is the latest", () => {
      const out = run(
        [
          key("k", { ...D, venue_account_id: "L1" }),
          key("earlier", { disconnected_at: "2026-01-20T00:00:00Z", venue_account_id: "L1" }),
        ],
        { ...own, earlier: [{ date: "2025-12-01" }, { date: "2026-01-19" }] },
      );
      expect(out.map((l) => l.id)).toEqual(["allocation.not-in-aum.disconnected"]);
    });

    it("account_unknown: no identity and no owner choice", () => {
      expect(run([key("k", D)], own).map((l) => l.id)).toEqual(["allocation.not-in-aum.history-unknown"]);
    });

    it("owner_excluded", () => {
      expect(run([key("k", { ...D, history_inclusion: "exclude" })], own).map((l) => l.id)).toEqual([
        "allocation.not-in-aum.history-owner-excluded",
      ]);
    });

    it("same_account_as_connected_key, _later_key and _earlier_key: the same-account line", () => {
      const connected = run(
        [key("k", { ...D, venue_account_id: "L1" }), key("live", { venue_account_id: "L1" })],
        { ...own, live: [{ date: "2026-02-10" }, { date: "2026-03-20" }] },
      );
      const later = run(
        [
          key("k", { ...D, venue_account_id: "L1" }),
          key("later", { disconnected_at: "2026-06-01T00:00:00Z", venue_account_id: "L1" }),
        ],
        { ...own, later: [{ date: "2026-02-15" }, { date: "2026-05-30" }] },
      );
      const earlier = run(
        [
          key("k", { disconnected_at: "2026-01-20T00:00:00Z", venue_account_id: "L1" }),
          key("early", { disconnected_at: "2026-06-01T00:00:00Z", venue_account_id: "L1" }),
        ],
        { k: [{ date: "2026-01-02" }, { date: "2026-01-19" }], early: [{ date: "2025-12-01" }, { date: "2026-05-30" }] },
      );
      for (const out of [connected, later, earlier]) {
        expect(out.map((l) => l.id)).toEqual(["allocation.not-in-aum.history-same-account"]);
      }
    });

    it("no_returns and same_account_as_connected_key_pending: each prints its ruled line (q1-copy), never a blank", () => {
      expect(run([key("k", D)], {}).map((l) => l.id)).toEqual(["allocation.not-in-aum.history-no-returns"]);
      expect(
        run(
          [key("k", { ...D, venue_account_id: "L1" }), key("live", { venue_account_id: "L1" })],
          own,
        ).map((l) => l.id),
      ).toEqual(["allocation.not-in-aum.history-same-account-pending"]);
    });
  });
});

// ---------------------------------------------------------------------------
// The mount: S3 sits under S2 (or under the glance when S2 is not rendered).
// ---------------------------------------------------------------------------

function mountPayload(over: Partial<MyAllocationDashboardPayload> = {}): MyAllocationDashboardPayload {
  return {
    portfolio: {
      id: "p1",
      user_id: "u1",
      name: "Test Portfolio",
      description: null,
      created_at: "2023-01-01T00:00:00Z",
      is_test: false,
    },
    strategies: [],
    analytics: { total_aum: 100_000 } as never,
    apiKeys: [
      { id: "k-okx", exchange: "okx", label: "Main", is_active: true, sync_status: "ok", disconnected_at: null },
      { id: "k2", exchange: "bybit", label: "Desk", is_active: true, sync_status: "ok", disconnected_at: null },
    ] as never,
    holdingsSummary: [],
    flaggedHoldings: [],
    equityDailyPoints: [
      { date: "2027-03-14", value: 1_200_000 },
      { date: "2027-03-15", value: 1_250_000 },
    ],
    activeVenues: [],
    snapshotCount: 0,
    allocator_id: "alloc-1",
    alertCount: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    allKeysStale: false,
    lastSyncAt: "2026-05-28T11:00:00Z",
    hasSyncing: false,
    hasConnectedKeys: true,
    equityHistoryState: "ready",
    liveBaselineMetrics: {
      aum: 999_999_999,
      ytdTwr: 0.0421,
      sharpe: 1.37,
      maxDd: -0.068,
      avgRho: 0.2,
      equity: [],
      drawdown: [],
    },
    derivedCurveComputedAt: "2027-03-16T01:52:00Z",
    keyTerminals: [
      {
        apiKeyId: "k-okx",
        levelUsd: 1_250_000,
        pricedThrough: "2027-03-15",
        readingDay: "2027-03-15",
        basis: "account_equity",
      },
    ] as never,
    keyOmissions: [{ apiKeyId: "k2", reason: "balance_error" }],
    ...over,
  } as unknown as MyAllocationDashboardPayload;
}

describe("289-08 S3: the mount under S2 (BAUM-03)", () => {
  afterEach(() => cleanup());

  it("tracer: the line stands under the rows, in the same box, and the key is in no row", () => {
    render(<AllocationDashboardV2 {...mountPayload()} />);
    const s2 = screen.getByTestId("aum-by-strategy");
    const s3 = screen.getByTestId("aum-not-in-aum");
    expect(s2.contains(s3)).toBe(true);
    expect(
      screen.getByRole("table", { name: "AUM by strategy" }).compareDocumentPosition(s3) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(s3.textContent).toContain("Bybit — Desk: its latest balance read failed");
    for (const r of screen.getAllByTestId("aum-strategy-row")) expect(r.textContent).not.toContain("Desk");
  });

  it("a refused book still names its omissions: S3 sits under the missing-data message when S2 is not rendered", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({ equityHistoryState: "rebuilding", equityDailyPoints: [], keyTerminals: null })}
      />,
    );
    expect(screen.queryByTestId("aum-by-strategy")).toBeNull();
    const s3 = screen.getByTestId("aum-not-in-aum");
    expect(s3.textContent).toContain("Bybit — Desk: its latest balance read failed");
    expect(s3.previousElementSibling?.tagName).toBe("SECTION");
  });

  it("renders nothing when no key is out of AUM", () => {
    render(<AllocationDashboardV2 {...mountPayload({ keyOmissions: [] })} />);
    expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
    expect(screen.queryByText("Not in AUM")).toBeNull();
  });

  it("a key in key_terminals and also in an exit list renders in S2 and not in S3 (review WR-01)", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({
          keyOmissions: [],
          noCapitalExitedKeys: [{ apiKeyId: "k-okx", reason: "dust", day: "2027-03-15" }],
          failingKeyExits: [{ apiKeyId: "k-okx", label: "Main", reason: "read_incomplete", day: "2027-03-15" }],
        })}
      />,
    );
    expect(screen.getByTestId("aum-by-strategy").textContent).toContain("OKX");
    expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
  });

  it("a key with a S2 row because it is not priced on the latest day has no S3 line, whatever else is said of it", () => {
    render(
      <AllocationDashboardV2
        {...mountPayload({
          keyOmissions: [],
          unpricedNativeAccounts: [{ apiKeyId: "k2", label: "Desk", kind: "dated", day: "2027-03-15", input: "btc_close" }],
          apiKeys: [
            { id: "k-okx", exchange: "okx", label: "Main", is_active: true, sync_status: "ok", disconnected_at: null },
            { id: "k2", exchange: "bybit", label: "Desk", is_active: true, sync_status: "sign_in_failed", disconnected_at: null },
          ] as never,
        })}
      />,
    );
    expect(screen.getByTestId("aum-by-strategy").textContent).toContain("Desk");
    expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
  });

  // Round 2 (R2-WR-01 / SR2-01): the terminal list is all-or-nothing, so one unreadable entry
  // leaves `inAumKeyIds` empty while S1 still prints the Total those keys sit in.
  describe("round 2: AUM shown, terminal membership unknown (R2-WR-01 / SR2-01)", () => {
    const apiKeys = [
      { id: "k-a", exchange: "okx", label: "Main", is_active: true, sync_status: "ok", disconnected_at: null },
      { id: "k-b", exchange: "bybit", label: "Desk", is_active: true, sync_status: "sign_in_failed", disconnected_at: null },
    ];
    const term = (api_key_id: string, level_usd: number) => ({
      api_key_id,
      level_usd,
      priced_through: "2027-03-15",
      reading_day: "2027-03-15",
      basis: "account_equity",
    });
    // The WR-01 trigger: the owner hard-deleted key C, so its terminal names an unowned id.
    const unreadable = () =>
      readKeyTerminals(
        {
          version: 2,
          is_trustworthy: true,
          key_terminals: [term("k-a", 1_000_000), term("k-b", 250_000), term("k-deleted", 10)],
        },
        apiKeys,
      );

    it("PROOF-01 the unreadable list really reads null while the AUM figure is shown", () => {
      expect(unreadable()).toBeNull();
    });

    it("a sign_in_failed key that holds a terminal gets no 'its capital is not counted' line when the list is unreadable", () => {
      render(
        <AllocationDashboardV2
          {...mountPayload({ apiKeys: apiKeys as never, keyTerminals: unreadable(), keyOmissions: [] })}
        />,
      );
      expect(screen.queryByTestId("aum-by-strategy")).toBeNull();
      expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
      expect(screen.queryByText(/its capital is not counted/)).toBeNull();
    });

    it("a key_omissions line still renders under the unreadable list, beside the silenced status line", () => {
      render(
        <AllocationDashboardV2
          {...mountPayload({
            apiKeys: [
              ...apiKeys,
              { id: "k-c", exchange: "binance", label: "Spare", is_active: true, sync_status: "ok", disconnected_at: null },
            ] as never,
            keyTerminals: unreadable(),
            keyOmissions: [{ apiKeyId: "k-c", reason: "balance_error" }],
          })}
        />,
      );
      const s3 = screen.getByTestId("aum-not-in-aum");
      expect(s3.textContent).toContain("Binance — Spare: its latest balance read failed");
      expect(s3.textContent).not.toContain("Desk");
    });

    it("unchanged when AUM is not shown: a refused book with no terminals still names its sign_in_failed key", () => {
      render(
        <AllocationDashboardV2
          {...mountPayload({
            apiKeys: apiKeys as never,
            keyTerminals: null,
            keyOmissions: [],
            equityHistoryState: "rebuilding",
            equityDailyPoints: [],
          })}
        />,
      );
      expect(screen.getByTestId("aum-not-in-aum").textContent).toContain("its capital is not counted");
    });

    // Task 4: the pre-289 shape (a ready book, a shown AUM, no terminal list) and the dashboard
    // mount of the same-row proofs. `mountPayload`'s curve ends on 2027-03-15.
    describe("a ready pre-289 book (keyTerminals null): the stored row proves some keys out of AUM", () => {
      const keys = [
        { id: "k-a", exchange: "okx", label: "Main", is_active: true, sync_status: "ok", disconnected_at: null },
        { id: "k-f", exchange: "bybit", label: "Desk", is_active: true, sync_status: "ok", disconnected_at: null },
      ];
      const exit = (reason: "sync_failing" | "read_incomplete", day: string | null) => ({
        apiKeyId: "k-f",
        label: "Bybit \u2014 Desk",
        reason,
        day,
      });
      const mount = (over: Record<string, unknown>) =>
        render(
          <AllocationDashboardV2
            {...mountPayload({ apiKeys: keys as never, keyTerminals: null, keyOmissions: [], ...over } as never)}
          />,
        );

      it("a sync_failing exit before the curve's last day prints the shipped failing-key sentence", () => {
        mount({ failingKeyExits: [exit("sync_failing", "2027-03-14")] });
        const s3 = screen.getByTestId("aum-not-in-aum");
        expect(s3.querySelector('[data-degrade-id="allocation.failing-key-sync-failing"]')).not.toBeNull();
        expect(s3.textContent).toContain("The total counts Bybit \u2014 Desk through");
      });

      it("a dated read_incomplete exit on that earlier day prints nothing (the compose carries it, so it may hold a terminal)", () => {
        mount({ failingKeyExits: [exit("read_incomplete", "2027-03-14")] });
        expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
      });

      it("a sync_failing exit ON the curve's last day prints nothing", () => {
        mount({ failingKeyExits: [exit("sync_failing", "2027-03-15")] });
        expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
      });

      it("an undated exit prints its sentence (an undated key has no returns, so no terminal)", () => {
        mount({ failingKeyExits: [exit("read_incomplete", null)] });
        expect(
          screen.getByTestId("aum-not-in-aum").querySelector('[data-degrade-id="allocation.failing-key-undated"]'),
        ).not.toBeNull();
      });

      it("a revoked key that is also in key_omissions renders (the omission proves it holds no terminal)", () => {
        mount({
          apiKeys: [
            keys[0],
            { ...keys[1], sync_status: "revoked" },
          ] as never,
          keyOmissions: [{ apiKeyId: "k-f", reason: "balance_error" }],
        });
        expect(screen.getByTestId("aum-not-in-aum").textContent).toContain(
          "the exchange no longer accepts this key, so its capital is not counted",
        );
      });

      it("a revoked key with no same-row proof prints nothing (it may hold a terminal)", () => {
        mount({ apiKeys: [keys[0], { ...keys[1], sync_status: "revoked" }] as never });
        expect(screen.queryByTestId("aum-not-in-aum")).toBeNull();
      });
    });

    it("omits only the lines whose keys the stored row cannot rule out of the terminals (Task 4: R3-WR-01, SR3-M1, SR3-M2)", () => {
      const LAST = "2027-03-15";
      const BEFORE = "2027-03-10";
      const base = {
        apiKeys: [
          key("signin", { sync_status: "sign_in_failed" }),
          key("revoked", { sync_status: "revoked" }),
          key("gone-incl", { disconnected_at: "2027-03-15T00:00:00Z", history_inclusion: "include" }),
          key("gone-excl", { disconnected_at: "2027-03-15T00:00:00Z", history_inclusion: "exclude" }),
          key("fail-before"),
          key("fail-undated"),
          key("fail-last"),
          key("incomplete-before"),
          key("nocap-before"),
          key("nocap-last"),
          key("omitted"),
          key("whole"),
          key("revoked-omitted", { sync_status: "revoked" }),
        ],
        failingKeyExits: [
          { apiKeyId: "fail-before", label: "fail-before", reason: "sync_failing" as const, day: BEFORE },
          { apiKeyId: "fail-undated", label: "fail-undated", reason: "read_incomplete" as const, day: null },
          { apiKeyId: "fail-last", label: "fail-last", reason: "sync_failing" as const, day: LAST },
          { apiKeyId: "incomplete-before", label: "incomplete-before", reason: "read_incomplete" as const, day: BEFORE },
        ],
        noCapitalExitedKeys: [
          { apiKeyId: "nocap-before", reason: "dust" as const, day: BEFORE },
          { apiKeyId: "nocap-last", reason: "dust" as const, day: LAST },
        ],
        keyOmissions: [omit("omitted", "balance_error"), omit("revoked-omitted", "balance_error")],
        unpricedNativeAccounts: [{ apiKeyId: "whole", label: "whole", kind: "whole" as const, day: null }],
        perKeyReturnsByApiKeyId: {
          "gone-incl": [{ date: "2027-01-02" }, { date: LAST }],
          "gone-excl": [{ date: "2027-01-02" }, { date: LAST }],
        },
      };
      // Known membership (no flag): every candidate prints.
      expect(notInAumLines(input({ ...base })).map((l) => l.apiKeyId).sort()).toEqual([
        "fail-before",
        "fail-last",
        "fail-undated",
        "gone-excl",
        "gone-incl",
        "incomplete-before",
        "nocap-before",
        "nocap-last",
        "omitted",
        "revoked",
        "revoked-omitted",
        "signin",
        "whole",
      ]);
      // Unknown membership: only a key the SAME stored row proves holds no terminal prints.
      // Silenced: a revoked / sign-in-failed key with no proof, a dated read_incomplete exit
      // (the compose carries it), an exit or no-capital exit ON the curve's last day, and a
      // departed key whose history the decision INCLUDES (its end can be the last day).
      expect(
        notInAumLines(input({ ...base, membershipUnknownAsOf: LAST })).map((l) => l.apiKeyId).sort(),
      ).toEqual([
        "fail-before",
        "fail-undated",
        "gone-excl",
        "nocap-before",
        "omitted",
        "revoked-omitted",
        "whole",
      ]);
    });

    it("the day compare is on the curve's last day: an exit dated after it cannot be proven out, one on it is silenced", () => {
      const out = (day: string) =>
        notInAumLines(
          input({
            apiKeys: [key("k")],
            failingKeyExits: [{ apiKeyId: "k", label: "k", reason: "sync_failing", day }],
            membershipUnknownAsOf: "2027-03-15",
          }),
        ).length;
      expect(out("2027-03-14")).toBe(1);
      expect(out("2027-03-15")).toBe(0);
      expect(out("2027-03-16")).toBe(0);
    });
  });
});

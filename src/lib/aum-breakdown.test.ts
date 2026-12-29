import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const captureToSentry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry }));

import {
  allocationAum,
  buildStrategyRows,
  readKeyTerminals,
  returnYtd,
  type KeyTerminal,
} from "./aum-breakdown";

// ---------------------------------------------------------------------------
// Phase 289 plan 05 (BAUM-01, BAUM-03; T-289-11, T-289-12). The reader's job is
// to keep only what a trustworthy payload says about keys the owner holds. The
// JSONB is worker-written and untrusted here, so every defence is its own arm.
// ---------------------------------------------------------------------------

const KEYS = [{ id: "key-b" }, { id: "key-a" }];

function entry(over: Record<string, unknown> = {}) {
  return {
    api_key_id: "key-a",
    level_usd: 100_000.5,
    priced_through: "2027-03-15",
    reading_day: "2027-03-15",
    basis: "account_equity",
    ...over,
  };
}

function payload(terminals: unknown, over: Record<string, unknown> = {}) {
  return { version: 2, is_trustworthy: true, key_terminals: terminals, ...over };
}

describe("readKeyTerminals", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    captureToSentry.mockClear();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  it("reads a clean list, sorted by key id, and reports nothing", () => {
    const out = readKeyTerminals(
      payload([entry({ api_key_id: "key-b", basis: "wallet_only" }), entry()]),
      KEYS,
    );
    expect(out).toEqual<KeyTerminal[]>([
      {
        apiKeyId: "key-a",
        levelUsd: 100_000.5,
        pricedThrough: "2027-03-15",
        readingDay: "2027-03-15",
        basis: "account_equity",
      },
      {
        apiKeyId: "key-b",
        levelUsd: 100_000.5,
        pricedThrough: "2027-03-15",
        readingDay: "2027-03-15",
        basis: "wallet_only",
      },
    ]);
    expect(captureToSentry).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("an absent field is null (a row written before 289), never an empty list", () => {
    expect(readKeyTerminals({ version: 2, is_trustworthy: true }, KEYS)).toBeNull();
    expect(readKeyTerminals(payload("not-a-list"), KEYS)).toBeNull();
    expect(captureToSentry).not.toHaveBeenCalled();
  });

  it("an empty list is null (pending), never []: an empty list has no strategy to show and no row to explain the AUM (SF-02)", () => {
    expect(readKeyTerminals(payload([]), KEYS)).toBeNull();
  });

  it("is null for a payload that is not an object", () => {
    expect(readKeyTerminals(null, KEYS)).toBeNull();
    expect(readKeyTerminals("x", KEYS)).toBeNull();
    expect(readKeyTerminals(undefined, KEYS)).toBeNull();
  });

  it("is null for a version other than 2", () => {
    expect(readKeyTerminals(payload([entry()], { version: 1 }), KEYS)).toBeNull();
  });

  it("is null for an untrustworthy payload (the figures are not the owner's to see)", () => {
    expect(readKeyTerminals(payload([entry()], { is_trustworthy: false }), KEYS)).toBeNull();
    expect(readKeyTerminals(payload([entry()], { is_trustworthy: "true" }), KEYS)).toBeNull();
  });

  it.each([
    ["a key the owner does not hold", { api_key_id: "key-foreign" }],
    ["a non-string id", { api_key_id: 7 }],
    ["a string level", { level_usd: "100" }],
    ["a boolean level", { level_usd: true }],
    ["a NaN level", { level_usd: Number.NaN }],
    ["an infinite level", { level_usd: Number.POSITIVE_INFINITY }],
    ["a calendar-invalid priced_through", { priced_through: "2026-02-31" }],
    ["a null priced_through", { priced_through: null }],
    ["a calendar-invalid reading_day", { reading_day: "2026-02-31" }],
    ["a basis outside the closed set", { basis: "equity" }],
  ])("reads the whole list as null for an entry with %s, counts it once, and reports counts only (WR-01)", (_name, over) => {
    const out = readKeyTerminals(payload([entry(), entry({ api_key_id: "key-b", ...over })]), KEYS);
    // All-or-nothing: a partly-read list would leave the key inside the AUM but out of S2,
    // so the rows would not add up to the Total. `key-b` carries the defect.
    expect(out).toBeNull();
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    const [err, opts] = captureToSentry.mock.calls[0];
    expect(opts).toEqual({ tags: { op: "readKeyTerminals" }, level: "warning" });
    const message = (err as Error).message;
    expect(message).toContain("received 2, kept 1");
    // T-289-12: no id, label, day or amount in the report.
    expect(message).not.toMatch(/key-|2026|2027|100000|100,000|equity/);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0][0])).not.toMatch(/key-|2026|2027|100000/);
  });

  it("reads a list that repeats a key id as null (it would double a row and collide the React key) and reports counts only", () => {
    const out = readKeyTerminals(payload([entry(), entry()]), KEYS);
    expect(out).toBeNull();
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    const message = (captureToSentry.mock.calls[0][0] as Error).message;
    expect(message).toContain("received 2, kept 2");
    expect(message).not.toMatch(/key-|2027|100000/);
  });

  it("keeps a null reading_day and a null basis (the writer's honest absent)", () => {
    const out = readKeyTerminals(payload([entry({ reading_day: null, basis: null })]), KEYS);
    expect(out).toHaveLength(1);
    expect(out![0].readingDay).toBeNull();
    expect(out![0].basis).toBeNull();
  });

  it("a basis without its reading day reads as basis null and reading day null (289-06: a basis never travels without its day)", () => {
    const out = readKeyTerminals(
      payload([entry({ reading_day: null, basis: "wallet_only" })]),
      KEYS,
    );
    expect(out).toHaveLength(1);
    expect(out![0].basis).toBeNull();
    expect(out![0].readingDay).toBeNull();
  });

  it("a reading day without a basis keeps the day (an OKX option-value refusal carries no basis on purpose)", () => {
    const out = readKeyTerminals(payload([entry({ basis: null })]), KEYS);
    expect(out![0].basis).toBeNull();
    expect(out![0].readingDay).toBe("2027-03-15");
  });
});

// ---------------------------------------------------------------------------
// Phase 291 plan 14 (FX-02; UI-SPEC S2 Reads). The four native fields plan 291-11 writes on a
// terminal. They are kept only when they reproduce the dollar level, so the caption built on
// them can never disagree with the Capital beside it; a bad part is dropped alone.
// ---------------------------------------------------------------------------

describe("readKeyTerminals: the native part of a terminal (291-14)", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    captureToSentry.mockClear();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  const EUR = { level_usd: 440_000, native_unit: "EUR", native_level: 400_000, rate_usd: 1.1, rate_day: "2027-03-15" };

  it.each([
    [
      "BTC",
      { level_usd: 50_000, native_unit: "BTC", native_level: 0.5, rate_usd: 100_000, rate_day: "2027-03-14" },
      { unit: "BTC", level: 0.5, rateUsd: 100_000, rateDay: "2027-03-14" },
    ],
    ["EUR", EUR, { unit: "EUR", level: 400_000, rateUsd: 1.1, rateDay: "2027-03-15" }],
  ])("reads a valid %s part", (_unit, over, native) => {
    expect(readKeyTerminals(payload([entry(over)]), KEYS)![0].native).toEqual(native);
    expect(captureToSentry).not.toHaveBeenCalled();
  });

  it("a terminal without the four fields has no native key at all, and nothing is reported", () => {
    expect(readKeyTerminals(payload([entry()]), KEYS)![0]).not.toHaveProperty("native");
    expect(captureToSentry).not.toHaveBeenCalled();
  });

  it.each([
    ["does not reproduce the dollar level", { rate_usd: 1.09 }],
    ["lacks the rate", { rate_usd: undefined }],
    ["names a unit outside the closed set", { native_unit: "GBP" }],
    ["has a rate of zero", { level_usd: 0, rate_usd: 0 }],
    ["has a string level", { native_level: "400000" }],
    ["has a rate day that is no calendar day", { rate_day: "2027-02-31" }],
  ])("a part that %s is dropped alone: the list stays whole and one counts-only line is logged", (_name, over) => {
    const out = readKeyTerminals(
      payload([entry({ ...EUR, ...over }), entry({ api_key_id: "key-b", ...EUR })]),
      KEYS,
    )!;
    expect(out.map((t) => t.apiKeyId)).toEqual(["key-a", "key-b"]);
    expect(out[0]).not.toHaveProperty("native");
    expect(out[1].native?.level).toBe(400_000);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(captureToSentry).toHaveBeenCalledTimes(1);
    const [err, opts] = captureToSentry.mock.calls[0];
    expect(opts).toEqual({ tags: { op: "readKeyTerminals" }, level: "warning" });
    // T-291-49: counts only, no id, unit, day or amount.
    expect((err as Error).message).toContain("dropped 1 of 2");
    expect((err as Error).message).not.toMatch(/key-|EUR|GBP|2027|400|440|1\.\d/);
  });
});

// ---------------------------------------------------------------------------
// Phase 289 plan 06 (BAUM-03; 288 S2 Return YTD). A key's own time-weighted return from
// Jan 1 of the As-of day's UTC year, compounded from its daily returns.
// ---------------------------------------------------------------------------

describe("returnYtd", () => {
  const pts = (rows: Array<[string, number]>) => rows.map(([date, value]) => ({ date, value }));

  it("compounds the window: 0.01, -0.02, 0.03 is +1.9494%, captioned from its first day Jan 2", () => {
    const out = returnYtd(
      pts([
        ["2027-01-02", 0.01],
        ["2027-01-03", -0.02],
        ["2027-01-04", 0.03],
      ]),
      "2027-03-15",
    );
    expect(out).not.toBeNull();
    expect(out!.value).toBeCloseTo(1.01 * 0.98 * 1.03 - 1, 12);
    expect(out!.fromDay).toBe("2027-01-02");
  });

  it("a series that starts in the year before has no from-day caption, and only this year's days compound", () => {
    const out = returnYtd(
      pts([
        ["2026-12-31", 0.5],
        ["2027-01-01", 0.01],
        ["2027-01-02", 0.02],
      ]),
      "2027-03-15",
    );
    expect(out!.fromDay).toBeNull();
    expect(out!.value).toBeCloseTo(1.01 * 1.02 - 1, 12);
  });

  it("a series that starts on Jan 1 itself has no caption", () => {
    const out = returnYtd(pts([["2027-01-01", 0.01]]), "2027-03-15");
    expect(out!.fromDay).toBeNull();
  });

  it("a key whose first point is later in the year carries its first day", () => {
    const out = returnYtd(pts([["2027-02-01", 0.01]]), "2027-03-15");
    expect(out!.fromDay).toBe("2027-02-01");
  });

  it("ignores points after the as-of day", () => {
    const out = returnYtd(
      pts([
        ["2027-03-14", 0.01],
        ["2027-03-16", 0.9],
      ]),
      "2027-03-15",
    );
    expect(out!.value).toBeCloseTo(0.01, 12);
  });

  it("a window holding a non-finite return is null, never read as zero (N6-D)", () => {
    expect(
      returnYtd(
        pts([
          ["2027-01-02", 0.01],
          ["2027-01-03", Number.NaN],
        ]),
        "2027-03-15",
      ),
    ).toBeNull();
    expect(returnYtd(pts([["2027-01-02", Number.POSITIVE_INFINITY]]), "2027-03-15")).toBeNull();
  });

  it("is null with no points, or none inside the year up to the as-of day", () => {
    expect(returnYtd([], "2027-03-15")).toBeNull();
    expect(returnYtd(pts([["2026-12-30", 0.01]]), "2027-03-15")).toBeNull();
    expect(returnYtd(pts([["2027-04-01", 0.01]]), "2027-03-15")).toBeNull();
  });
});

describe("allocationAum", () => {
  const points = [
    { date: "2027-03-14", value: 1_200_000 },
    { date: "2027-03-15", value: 1_250_000 },
  ];
  it("is the last point of a ready curve", () => {
    expect(allocationAum("ready", points)).toEqual({ usd: 1_250_000, asOfDay: "2027-03-15" });
  });
  it("is null while rebuilding, with no curve, or on a non-finite point", () => {
    expect(allocationAum("rebuilding", points)).toBeNull();
    expect(allocationAum(undefined, points)).toBeNull();
    expect(allocationAum("ready", [])).toBeNull();
    expect(allocationAum("ready", undefined)).toBeNull();
    expect(allocationAum("ready", [{ date: "2027-03-15", value: Number.NaN }])).toBeNull();
  });
});

describe("buildStrategyRows", () => {
  const labels = new Map([
    ["key-a", "OKX — A"],
    ["key-b", "Binance — B"],
    ["key-c", "Bybit — C"],
    ["key-d", "Deribit — D"],
  ]);
  const t = (apiKeyId: string, levelUsd: number): KeyTerminal => ({
    apiKeyId,
    levelUsd,
    pricedThrough: "2027-03-15",
    readingDay: null,
    basis: null,
  });

  it("is null when the terminals are not known", () => {
    expect(buildStrategyRows(null, [], labels)).toBeNull();
  });

  it("sorts by capital descending, with no-capital rows last by label", () => {
    const rows = buildStrategyRows(
      [t("key-a", 10), t("key-b", 300)],
      [
        { apiKeyId: "key-d", kind: "dated", day: "2027-03-15" },
        { apiKeyId: "key-c", kind: "dated", day: "2027-03-14" },
      ],
      labels,
    )!;
    expect(rows.map((r) => r.label)).toEqual([
      "Binance — B",
      "OKX — A",
      "Bybit — C",
      "Deribit — D",
    ]);
    expect(rows.slice(2).map((r) => [r.capitalUsd, r.incompleteDay])).toEqual([
      [null, "2027-03-14"],
      [null, "2027-03-15"],
    ]);
  });

  it("never adds a dated row for a key that holds a terminal, nor a whole or history entry", () => {
    const rows = buildStrategyRows(
      [t("key-a", 10)],
      [
        { apiKeyId: "key-a", kind: "dated", day: "2027-03-15" },
        { apiKeyId: "key-b", kind: "whole", day: null },
        { apiKeyId: "key-c", kind: "history", day: null },
      ],
      labels,
    )!;
    expect(rows).toHaveLength(1);
    expect(rows[0].incompleteDay).toBeNull();
  });

  it("copies a terminal's native part onto its row, and a dated euro key keeps its row with none (291-14)", () => {
    const native = { unit: "BTC", level: 0.5, rateUsd: 100_000, rateDay: "2027-03-15" } as const;
    const rows = buildStrategyRows(
      [{ ...t("key-a", 50_000), native }],
      [{ apiKeyId: "key-b", kind: "dated", day: "2027-03-15" }],
      labels,
    )!;
    expect(rows[0].native).toEqual(native);
    expect(rows[1]).toMatchObject({ apiKeyId: "key-b", capitalUsd: null, incompleteDay: "2027-03-15" });
    expect(rows[1].native).toBeUndefined();
  });

  it("never names a key by its raw id when the label map does not hold it", () => {
    const rows = buildStrategyRows([t("key-zzz", 10)], [], labels)!;
    expect(rows).toEqual([]);
  });
});

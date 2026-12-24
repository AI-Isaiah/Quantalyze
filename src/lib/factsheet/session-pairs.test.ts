import { describe, expect, it } from "vitest";
import { alignCoveredReturns, COMPARATOR_CALENDARS, pairedLeg } from "./align";
import { buildFactsheetPayload } from "./build-payload";
import { SPX_DAILY } from "./benchmarks";
import { jointSessionsNote } from "./joint";

/**
 * Phase 308 (founder 2026-12-24): a comparison with a market that closes at weekends takes one
 * observation per trading session, with the strategy's returns since the session before compounded
 * in, annualized with 252. The old rule dropped each Monday and holiday and annualized the rest as
 * 365 days, so an alpha read about twice its size.
 *
 * The oracle is by construction: the strategy trades every day, and each session's compounded return
 * is exactly 2 x the S&P's move + EDGE. So beta is 2, correlation 1 and alpha 252 x EDGE.
 */
const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const FROM = "2026-01-05"; // a Monday
const TO = "2026-04-26"; // a Sunday: its weekend waits for the next session
const EDGE = 0.001;
const close = new Map(SPX_DAILY.map((p) => [p.date, p.close]));
const sessions = SPX_DAILY.filter((p) => p.date >= FROM && p.date <= TO).map((p) => p.date);
const dates = Array.from({ length: (Date.parse(TO) - Date.parse(FROM)) / DAY + 1 }, (_, i) => addDays(FROM, i));

/** Every day without a close returns 1%; the session's own day makes up the rest. */
const strategy = (rows: string[] = dates) => {
  let last = SPX_DAILY.filter((p) => p.date < FROM).at(-1)!.close;
  let grown = 1;
  return rows.map((date) => {
    const c = close.get(date);
    if (c === undefined) {
      grown *= 1.01;
      return { date, value: 0.01 };
    }
    const value = (1 + 2 * (c / last - 1) + EDGE) / grown - 1;
    [last, grown] = [c, 1];
    return { date, value };
  });
};
const build = (rows: { date: string; value: number }[], opts?: Parameters<typeof buildFactsheetPayload>[2]) =>
  buildFactsheetPayload(
    { id: "s", name: "s", types: ["quant"], markets: ["crypto"], computedAt: "2026-04-27T00:00:00Z", trustTier: null, assetClass: "crypto", ingestSource: "csv" } as unknown as Parameters<typeof buildFactsheetPayload>[0],
    rows,
    opts,
  )!;

describe("S&P 500 figures: one observation per trading session", () => {
  it("counts every session once, weekend returns included, and annualizes with 252", () => {
    const spx = build(strategy()).comparators.spx;
    expect(sessions.length).toBeGreaterThan(70);
    expect(spx.jointSessions).toEqual({ count: sessions.length, from: sessions[0], through: sessions.at(-1) });
    expect(spx.joint!.beta).toBeCloseTo(2, 9);
    expect(spx.joint!.corr).toBeCloseTo(1, 9);
    expect(spx.joint!.alpha).toBeCloseTo(252 * EDGE, 9);
    expect(spx.rollingBeta!.filter((v) => v != null).at(-1)).toBeCloseTo(2, 9);
    expect(jointSessionsNote(spx)!.replace(/\u00a0/g, " ")).toBe(`SPX compared over ${sessions.length} trading sessions, Jan 5, 2026 – Apr 24, 2026.`);
  });

  it("the correlation list and the matrix show the joint's correlation", () => {
    const p = build(strategy());
    const row = p.correlations.find((r) => r.name === "S&P 500")!;
    expect(row).toMatchObject({ paired: sessions.length, sessions: true });
    expect(row.rho).toBeCloseTo(p.comparators.spx.joint!.corr, 12);
    const { labels, matrix } = p.correlationMatrix;
    expect(matrix[0][labels.indexOf("SPX")]).toBeCloseTo(row.rho, 12);
    expect(matrix[labels.indexOf("SPX")][0]).toBeCloseTo(row.rho, 12);
  });

  it("a session without a strategy row joins the next one", () => {
    const missing = "2026-02-11"; // a Wednesday
    const spx = build(strategy(dates.filter((d) => d !== missing))).comparators.spx;
    expect(close.has(missing)).toBe(true);
    expect(spx.jointSessions!.count).toBe(sessions.length - 1);
    expect(spx.joint!.beta).toBeCloseTo(2, 9);
  });

  it("a session with a left-out day is not an observation", () => {
    const gone = "2026-02-14"; // a Saturday: the Friday-to-Tuesday session (Monday was a holiday) holds it
    const rows = strategy().filter((r) => r.date !== gone);
    const spx = build(rows, { dataQuality: { tinyBaseDays: [gone] } } as unknown as Parameters<typeof buildFactsheetPayload>[2]).comparators.spx;
    expect(spx.jointSessions!.count).toBe(sessions.length - 1);
    expect(spx.joint!.beta).toBeCloseTo(2, 9);
  });

  it("a constant daily yield still has no beta and no correlation", () => {
    const p = build(dates.map((date) => ({ date, value: 0.0005 })));
    expect(p.comparators.spx.flatLeg).toBe(true);
    expect(p.comparators.spx.joint!.alpha).toBeNaN();
    expect(p.correlations.find((r) => r.name === "S&P 500")!.rho).toBeNaN();
  });

  it("Bitcoin keeps the strategy's own days", () => {
    const p = build(strategy());
    expect(p.comparators.btc.jointSessions).toBeUndefined();
    expect(jointSessionsNote(p.comparators.btc)).toBeNull();
    expect(p.correlations.find((r) => r.name === "BTC")!.paired).toBe(dates.length);
  });

  it("the strategy leg starts at its first day, also on a weekend", () => {
    const d = ["2026-01-10", "2026-01-11", "2026-01-12", "2026-01-13"]; // Saturday to Tuesday
    const a = alignCoveredReturns(SPX_DAILY, [], d, COMPARATOR_CALENDARS.spx);
    expect(a.paired).toEqual([false, false, true, true]);
    expect(a.returns[2]).toBeCloseTo(close.get("2026-01-12")! / close.get("2026-01-09")! - 1, 12);
    expect(pairedLeg([0.1, 0.2, 0.3, 0.05], a.obsFrom, [2, 3]).map((x) => +x.toFixed(12))).toEqual([0.716, 0.05]);
  });
});

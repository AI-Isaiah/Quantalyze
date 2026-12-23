#!/usr/bin/env node
/**
 * Extends the committed factsheet price files (src/lib/factsheet/data) through the last
 * complete UTC day, from the source they were built from: Yahoo Finance daily `close`.
 *
 *   node scripts/refresh-factsheet-prices.mjs            # eth, gld and ief
 *   node scripts/refresh-factsheet-prices.mjs spx        # only when named: it moves a
 *                                                        # comparator on MT5 factsheets,
 *                                                        # frozen until Phase 155.2 passes
 *
 * It only appends. If Yahoo no longer agrees with a stored close (a split, a restated
 * price), it writes nothing and names the days, so the difference is explained first.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SYMBOLS = { eth: "ETH-USD", spx: "^GSPC", gld: "GLD", ief: "IEF" };
// The first files rounded an exact half the other way (ETH 2024-06-13, 2025-01-21).
const TIE = 0.00011;
const DEFAULT = ["eth", "gld", "ief"];
const START = Date.parse("2023-04-26T00:00:00Z") / 1000;

/** Yahoo's chart answer as `{date, close}` rows dated before `today`, 4 decimals. */
export function parseChart(body, today) {
  const { timestamp, indicators, meta } = body.chart.result[0];
  const closes = indicators.quote[0].close;
  return timestamp
    .map((t, i) => ({
      date: new Date((t + meta.gmtoffset) * 1000).toISOString().slice(0, 10),
      close: closes[i] === null ? null : Number(closes[i].toFixed(4)),
    }))
    .filter((row) => row.close !== null && row.date < today);
}

/** `stored` followed by the fetched days after it. Throws when the overlap disagrees. */
export function extend(stored, fetched) {
  const first = stored[0].date;
  const last = stored[stored.length - 1].date;
  const now = new Map(fetched.map((r) => [r.date, r.close]));
  const was = new Map(stored.map((r) => [r.date, r.close]));
  const differing = [
    ...stored.filter((r) => !(Math.abs(now.get(r.date) - r.close) < TIE)).map((r) => `${r.date}: stored ${r.close}, Yahoo ${now.get(r.date)}`),
    ...fetched
      .filter((r) => r.date >= first && r.date <= last && !was.has(r.date))
      .map((r) => `${r.date}: not stored, Yahoo ${r.close}`),
  ];
  if (differing.length > 0) {
    throw new Error(`${differing.length} overlapping day(s) differ:\n${differing.slice(0, 20).join("\n")}`);
  }
  return [...stored, ...fetched.filter((r) => r.date > last)];
}

async function main(names) {
  const today = new Date().toISOString().slice(0, 10);
  for (const name of names.length > 0 ? names : DEFAULT) {
    if (!Object.hasOwn(SYMBOLS, name)) throw new Error(`unknown file "${name}"`);
    const file = join(import.meta.dirname, "../src/lib/factsheet/data", `${name}-daily.json`);
    const url =
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(SYMBOLS[name])}` +
      `?period1=${START}&period2=${Math.floor(Date.now() / 1000)}&interval=1d`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!res.ok) throw new Error(`${name}: Yahoo answered ${res.status}`);
    const stored = JSON.parse(readFileSync(file, "utf8"));
    const next = extend(stored, parseChart(await res.json(), today));
    writeFileSync(file, JSON.stringify(next));
    console.log(`${name}: ${stored.length} days checked, ${next.length - stored.length} added, through ${next[next.length - 1].date}`);
  }
}

if (process.argv[1] === import.meta.filename) await main(process.argv.slice(2));

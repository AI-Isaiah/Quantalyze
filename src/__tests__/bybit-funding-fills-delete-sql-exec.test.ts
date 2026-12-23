/**
 * Phase 308: the migration that removes Bybit funding settlements stored as trades, and its
 * rollback, EXECUTED on a throwaway local PostgreSQL cluster against the baseline's own `trades` and
 * `funding_fees` tables. It deletes rows on PROD on merge, so this proves three things: it takes
 * exactly those rows, it takes none it has not saved first, and the rollback restores every column.
 *
 * Same mechanism as `oneaccountonce-delete-sql-exec.test.ts`: `scripts/pg-lane/run.sh --print-pgbin`
 * names the binaries, the cluster is socket-only, and no database URL is read from the environment.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO = process.cwd();
const MIGRATION = join(REPO, "supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql");
const ROLLBACK = join(REPO, "supabase/migrations/down/20261224020000-rollback.sql");
const BASELINE = readFileSync(join(REPO, "supabase/schema/baseline.sql"), "utf8");

let pgbin = "";
let root = "";
let started = false;
// libpq must not pick up a PGHOST / PGDATABASE from the developer's shell.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("PG")),
) as NodeJS.ProcessEnv;

function pg(tool: string, args: string[], input?: string): string {
  const res = spawnSync(join(pgbin, tool), args, { encoding: "utf8", env, input });
  if (res.status !== 0) throw new Error(`${tool} exited ${res.status}: ${res.stderr || res.stdout}`);
  return res.stdout;
}
const psql = (sql: string) =>
  pg("psql", ["-h", root, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q", "-X", "--single-transaction", "-f", "-"], sql);

beforeAll(() => {
  const sel = spawnSync("bash", [join(REPO, "scripts/pg-lane/run.sh"), "--print-pgbin"], { encoding: "utf8" });
  if (sel.status !== 0 || sel.stdout.trim() === "") throw new Error(`no PostgreSQL server binaries: ${sel.stderr}`);
  pgbin = sel.stdout.trim();
  // /tmp, not os.tmpdir(): the socket path must stay under the ~104-byte sun_path limit.
  root = mkdtempSync("/tmp/bffd-");
  const data = join(root, "pgd");
  pg("initdb", ["-D", data, "-A", "trust", "-U", "postgres", "-E", "UTF8", "--locale=C"]);
  writeFileSync(
    join(data, "postgresql.conf"),
    `${readFileSync(join(data, "postgresql.conf"), "utf8")}\nlisten_addresses = ''\nunix_socket_directories = '${root}'\nfsync = off\n`,
  );
  started = true;
  spawnSync(join(pgbin, "pg_ctl"), ["-D", data, "-l", join(root, "pg.log"), "-w", "-t", "30", "start"], { env, stdio: "ignore" });
  for (const table of ["trades", "funding_fees"]) {
    const ddl = BASELINE.match(new RegExp(`CREATE TABLE IF NOT EXISTS "public"\\."${table}" \\([\\s\\S]*?\\n\\);`));
    if (!ddl) throw new Error(`the baseline has no ${table} table`);
    psql(ddl[0]);
  }
  const dedup = BASELINE.match(/CREATE UNIQUE INDEX "trades_dedup_fill" [^;]*;/);
  if (!dedup) throw new Error("the baseline has no trades_dedup_fill index");
  psql(dedup[0]);
}, 120000);

afterAll(() => {
  if (started) spawnSync(join(pgbin, "pg_ctl"), ["-D", join(root, "pgd"), "-m", "immediate", "-w", "stop"], { env });
  if (root) rmSync(root, { recursive: true, force: true });
});

const ids = () => psql(`SELECT exchange_fill_id FROM public.trades ORDER BY 1;`).trim().split("\n");

/** Every column of every row of both tables, as text. */
const contents = () =>
  psql(`SELECT 't', t::text FROM public.trades t UNION ALL SELECT 'f', f::text FROM public.funding_fees f ORDER BY 1, 2;`);

it("moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column", () => {
  const S = "00000000-0000-4000-8000-000000000001";
  const fill = (id: string, exchange: string, symbol: string, isFill: boolean, raw: string) =>
    `('${S}', '${exchange}', '${symbol}', 'sell', 0.55628, 5184.0, -0.14418777, 'USDT', '2026-05-14T20:00:00.123456Z',
      'fill', 'order-1', '${id}', ${isFill}, false, 2883.75552, ${raw})`;
  const fee = (symbol: string, amount: string, at = "2026-05-14T20:00:00.123456Z") =>
    `('${S}', 'bybit', '${symbol}', ${amount}, 'USDT', '${at}', '${symbol}', '{"type":"SETTLEMENT"}')`;
  psql(`INSERT INTO public.trades (strategy_id, exchange, symbol, side, price, quantity, fee, fee_currency, timestamp,
      order_type, exchange_order_id, exchange_fill_id, is_fill, is_maker, cost, raw_data) VALUES
    ${[
      fill("bybit-funding", "bybit", "AUSDT", true, `'{"execType":"Funding"}'`),
      fill("bybit-funding-no-settlement", "bybit", "BUSDT", true, `'{"execType":"Funding"}'`),
      fill("bybit-funding-other-amount", "bybit", "CUSDT", true, `'{"execType":"Funding"}'`),
      fill("bybit-funding-other-time", "bybit", "DUSDT", true, `'{"execType":"Funding"}'`),
      fill("bybit-trade", "bybit", "AUSDT", true, `'{"execType":"Trade"}'`),
      fill("bybit-delivery", "bybit", "AUSDT", true, `'{"execType":"Delivery"}'`),
      fill("bybit-no-type", "bybit", "AUSDT", true, `'{}'`),
      fill("bybit-no-raw", "bybit", "AUSDT", true, "NULL"),
      fill("bybit-daily-row", "bybit", "AUSDT", false, `'{"execType":"Funding"}'`),
      fill("okx-funding", "okx", "AUSDT", true, `'{"execType":"Funding"}'`),
    ].join(",\n    ")};
    INSERT INTO public.funding_fees (strategy_id, exchange, symbol, amount, currency, timestamp, match_key, raw_data) VALUES
    ${[fee("AUSDT", "0.14418777"), fee("CUSDT", "0.2"), fee("DUSDT", "0.14418777", "2026-05-14T21:00:00Z")].join(",\n    ")};`);
  const before = contents();
  const kept = ids().filter((id) => id !== "bybit-funding");

  psql(readFileSync(MIGRATION, "utf8"));
  expect(ids()).toEqual(kept);
  const after = contents();
  psql(readFileSync(MIGRATION, "utf8"));
  expect(contents()).toBe(after);

  psql(readFileSync(ROLLBACK, "utf8"));
  expect(contents()).toBe(before);
  psql(readFileSync(ROLLBACK, "utf8"));
  expect(contents()).toBe(before);
});

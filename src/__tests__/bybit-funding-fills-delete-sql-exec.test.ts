/**
 * Phase 308: the migration that deletes Bybit funding settlements stored as trades, EXECUTED on a
 * throwaway local PostgreSQL cluster against the baseline's own `trades` table. It is a permanent
 * delete that applies to PROD on merge, so this proves the predicate takes exactly those rows and
 * leaves every other fill (a Trade, a Delivery, another venue, a daily row) in place.
 *
 * Same mechanism as `oneaccountonce-delete-sql-exec.test.ts`: `scripts/pg-lane/run.sh --print-pgbin`
 * names the binaries, the cluster is socket-only, and no database URL is read from the environment.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO = process.cwd();
const MIGRATION = join(REPO, "supabase/migrations/20261223030000_drop_bybit_funding_rows_stored_as_fills.sql");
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
  const ddl = BASELINE.match(/CREATE TABLE IF NOT EXISTS "public"\."trades" \([\s\S]*?\n\);/);
  if (!ddl) throw new Error("the baseline has no trades table");
  psql(ddl[0]);
}, 120000);

afterAll(() => {
  if (started) spawnSync(join(pgbin, "pg_ctl"), ["-D", join(root, "pgd"), "-m", "immediate", "-w", "stop"], { env });
  if (root) rmSync(root, { recursive: true, force: true });
});

const ids = () => psql(`SELECT exchange_fill_id FROM public.trades ORDER BY 1;`).trim().split("\n");

it("deletes exactly the Bybit fills whose execType is Funding, and re-running deletes nothing", () => {
  const row = (id: string, exchange: string, isFill: boolean, raw: string) =>
    `('00000000-0000-4000-8000-000000000001', '${exchange}', 'BTCUSDT', 'buy', 1, 1, now(), '${id}', ${isFill}, ${raw})`;
  psql(`INSERT INTO public.trades (strategy_id, exchange, symbol, side, price, quantity, timestamp, exchange_fill_id, is_fill, raw_data) VALUES
    ${[
      row("bybit-funding", "bybit", true, `'{"execType":"Funding"}'`),
      row("bybit-trade", "bybit", true, `'{"execType":"Trade"}'`),
      row("bybit-delivery", "bybit", true, `'{"execType":"Delivery"}'`),
      row("bybit-no-type", "bybit", true, `'{}'`),
      row("bybit-no-raw", "bybit", true, "NULL"),
      row("bybit-daily-row", "bybit", false, `'{"execType":"Funding"}'`),
      row("okx-funding", "okx", true, `'{"execType":"Funding"}'`),
    ].join(",\n    ")};`);
  const kept = ["bybit-daily-row", "bybit-delivery", "bybit-no-raw", "bybit-no-type", "bybit-trade", "okx-funding"];

  psql(readFileSync(MIGRATION, "utf8"));
  expect(ids()).toEqual(kept);
  psql(readFileSync(MIGRATION, "utf8"));
  expect(ids()).toEqual(kept);
});

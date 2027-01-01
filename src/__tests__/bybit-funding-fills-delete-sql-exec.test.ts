/**
 * Phase 308: the migration that removes Bybit funding settlements stored as trades, and its
 * rollback, EXECUTED on a throwaway local PostgreSQL cluster against the baseline's own `trades` and
 * `funding_fees` tables. It deletes rows on PROD on merge, so this proves that it takes exactly those
 * rows and refuses as a whole when one of them has no copy, and that the rollback restores every
 * column. The saved copies are personal data, so it also proves that the migration refuses to run
 * while `sanitize_user` would leave them behind, and that the rollback restores nothing of an erased
 * user. What an erasure clears is `test_sanitize_user_personal_text.sql`'s (E-FUNDING, E-FILL).
 *
 * Same mechanism as `oneaccountonce-delete-sql-exec.test.ts`: `scripts/pg-lane/run.sh --print-pgbin`
 * names the binaries, the cluster is socket-only, and no database URL is read from the environment.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO = process.cwd();
const MIGRATION = join(REPO, "supabase/migrations/20261224059000_drop_bybit_funding_rows_stored_as_fills.sql");
const ROLLBACK = join(REPO, "supabase/migrations/down/20261224059000-rollback.sql");
/** The function as it is live, and in it the statement the migration asks for. */
const SANITIZE_USER = readFileSync(join(REPO, "supabase/schema/functions/sanitize_user.sql"), "utf8");
const CLEARS = SANITIZE_USER.match(/ *UPDATE funding_fees SET raw_data = NULL[^;]*;/)![0];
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
  psql(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.strategies (id uuid PRIMARY KEY, user_id uuid);
    CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, banned_until timestamptz);`);
}, 120000);

afterAll(() => {
  if (started) spawnSync(join(pgbin, "pg_ctl"), ["-D", join(root, "pgd"), "-m", "immediate", "-w", "stop"], { env });
  if (root) rmSync(root, { recursive: true, force: true });
});

const ids = () => psql(`SELECT exchange_fill_id FROM public.trades ORDER BY 1;`).trim().split("\n");

/** Every column of every row of both tables, as text. */
const contents = () =>
  psql(`SELECT 't', t::text FROM public.trades t UNION ALL SELECT 'f', f::text FROM public.funding_fees f ORDER BY 1, 2;`);

const S = "00000000-0000-4000-8000-000000000001";
const fill = (id: string, exchange: string, symbol: string, isFill: boolean, raw: string, strategy = S) =>
  `('${strategy}', '${exchange}', '${symbol}', 'sell', 0.55628, 5184.0, -0.14418777, 'USDT', '2026-05-14T20:00:00.123456Z',
    'fill', 'order-1', '${id}', ${isFill}, false, 2883.75552, ${raw})`;
const fee = (symbol: string, amount: string, at = "2026-05-14T20:00:00.123456Z", strategy = S, raw = `'{"type":"SETTLEMENT"}'`) =>
  `('${strategy}', 'bybit', '${symbol}', ${amount}, 'USDT', '${at}', '${symbol}', ${raw})`;
const store = (fills: string[], fees: string[]) =>
  psql(`INSERT INTO public.trades (strategy_id, exchange, symbol, side, price, quantity, fee, fee_currency, timestamp,
      order_type, exchange_order_id, exchange_fill_id, is_fill, is_maker, cost, raw_data) VALUES ${fills.join(",\n")};
    INSERT INTO public.funding_fees (strategy_id, exchange, symbol, amount, currency, timestamp, match_key, raw_data)
      VALUES ${fees.join(",\n")};`);

const migrate = () => psql(readFileSync(MIGRATION, "utf8"));

it("refuses to run while sanitize_user would leave the saved copies behind, and runs with the live one", () => {
  store([fill("guarded", "bybit", "AUSDT", true, `'{"execType":"Funding"}'`)], [fee("AUSDT", "0.14418777")]);
  const before = contents();
  const refuses = () => {
    expect(migrate).toThrow(/sanitize_user does not clear funding_fees\.raw_data[\s\S]*Apply 20261224058000 first/);
    expect(contents()).toBe(before);
  };
  const live = (statement: string) => {
    expect(SANITIZE_USER.split(CLEARS)).toHaveLength(2);
    psql(SANITIZE_USER.replace(CLEARS, () => statement));
  };
  refuses(); // no such function
  live("");
  refuses();
  live(CLEARS.replace("funding_fees", "trades"));
  refuses();
  live(CLEARS.replace(/^/gm, "-- "));
  refuses();
  live(`/* ${CLEARS} */`);
  refuses();
  live(CLEARS.replace(";", " AND amount > 0;"));
  refuses();
  live(CLEARS);
  migrate();
  expect(ids()).toEqual([""]);
  psql("TRUNCATE public.trades, public.funding_fees;");
});

const funding = `'{"execType":"Funding"}'`;
const others = [
  fill("bybit-trade", "bybit", "AUSDT", true, `'{"execType":"Trade"}'`),
  fill("bybit-delivery", "bybit", "AUSDT", true, `'{"execType":"Delivery"}'`),
  fill("bybit-no-type", "bybit", "AUSDT", true, `'{}'`),
  fill("bybit-no-raw", "bybit", "AUSDT", true, "NULL"),
  fill("bybit-daily-row", "bybit", "AUSDT", false, funding),
  fill("okx-funding", "okx", "AUSDT", true, funding),
];

it("moves exactly the Bybit funding rows into their funding_fees row, and the rollback restores every column", () => {
  migrate(); // empty tables, as on the shared test database
  store(
    [fill("bybit-funding", "bybit", "AUSDT", true, funding), fill("bybit-funding-2", "bybit", "BUSDT", true, funding), ...others],
    [fee("AUSDT", "0.14418777"), fee("BUSDT", "0.14418777"), fee("CUSDT", "0.2")],
  );
  const before = contents();
  const kept = ids().filter((id) => !id.startsWith("bybit-funding"));

  migrate();
  expect(ids()).toEqual(kept);
  const after = contents();
  migrate();
  expect(contents()).toBe(after);

  psql(readFileSync(ROLLBACK, "utf8"));
  expect(contents()).toBe(before);
  psql(readFileSync(ROLLBACK, "utf8"));
  expect(contents()).toBe(before);
});

const later = "2026-05-14T21:00:00Z";
it.each([
  ["no settlement", [], [2, 1, 1]],
  ["a settlement of another amount", [fee("BUSDT", "0.2")], [2, 1, 1]],
  ["a settlement at another time", [fee("BUSDT", "0.14418777", later)], [2, 1, 1]],
  ["a settlement whose payload an erasure has cleared", [fee("BUSDT", "0.14418777", undefined, S, "NULL")], [2, 1, 1]],
])("changes nothing when one of the rows has %s", (_what, fees, [found, copied, removed]) => {
  psql("TRUNCATE public.trades, public.funding_fees;");
  store([fill("one", "bybit", "AUSDT", true, funding), fill("two", "bybit", "BUSDT", true, funding)], [fee("AUSDT", "0.14418777"), ...fees]);
  const before = contents();
  expect(migrate).toThrow(
    `Migration 20261224059000: ${found} Bybit funding rows are stored as trades, ${copied} were copied and ${removed} removed.`,
  );
  expect(contents()).toBe(before);
});

it("changes nothing when two of the rows share one settlement", () => {
  psql("TRUNCATE public.trades, public.funding_fees;");
  store([fill("one", "bybit", "AUSDT", true, funding), fill("two", "bybit", "AUSDT", true, funding)], [fee("AUSDT", "0.14418777")]);
  const before = contents();
  expect(migrate).toThrow("2 Bybit funding rows are stored as trades, 1 were copied and 1 removed.");
  expect(contents()).toBe(before);
});

it("the rollback restores nothing of an erased user and removes a copy that is still there", () => {
  const [gone, live] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2"];
  psql(`TRUNCATE public.trades, public.funding_fees;
    INSERT INTO auth.users VALUES ('${gone}', '9999-12-31 00:00:00+00'), ('${live}', NULL);
    INSERT INTO public.strategies VALUES ('${gone}', '${gone}'), ('${live}', '${live}');`);
  store(
    [fill("gone", "bybit", "AUSDT", true, funding, gone), fill("live", "bybit", "AUSDT", true, funding, live)],
    [fee("AUSDT", "0.14418777", undefined, gone), fee("AUSDT", "0.14418777", undefined, live)],
  );
  psql(readFileSync(MIGRATION, "utf8"));
  expect(ids()).toEqual([""]);

  psql(readFileSync(ROLLBACK, "utf8"));
  expect(ids()).toEqual(["live"]);
  expect(psql(`SELECT count(*) FROM public.funding_fees WHERE raw_data ? 'stored_as_fill';`).trim()).toBe("0");
});

it("a rollback that cannot restore a row keeps every copy, also when it is run statement by statement", () => {
  psql("TRUNCATE public.trades, public.funding_fees;");
  store([fill("one", "bybit", "AUSDT", true, funding)], [fee("AUSDT", "0.14418777")]);
  migrate();
  psql(`UPDATE public.funding_fees SET raw_data = jsonb_set(raw_data, '{stored_as_fill,price}', 'null');`);
  const before = contents();
  // No ON_ERROR_STOP and no --single-transaction: psql goes on after the failed INSERT.
  const res = spawnSync(join(pgbin, "psql"), ["-h", root, "-U", "postgres", "-d", "postgres", "-X", "-f", ROLLBACK], { encoding: "utf8", env });
  expect(res.stderr).toContain('null value in column "price"');
  expect(contents()).toBe(before);
});

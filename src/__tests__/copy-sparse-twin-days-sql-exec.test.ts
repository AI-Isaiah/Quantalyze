/**
 * Phase 308 TRUEPANELS: the one-off copy of 64 missing daily returns from a strategy to its twin,
 * and its rollback, EXECUTED on a throwaway local PostgreSQL cluster.
 *
 * Why this matters: the migration applies to PROD on merge with no human stop, and it writes return
 * rows, which are what every headline figure is computed from. It must write exactly the measured
 * days or nothing at all.
 *
 * The values here are invented. The migration pins the PROD values by two md5 fingerprints, so the
 * test replaces those two with the fingerprints of its own rows, computed here in JavaScript: the
 * SQL and this file must agree on what is hashed, and everything else runs as shipped.
 *
 * Same cluster mechanism as `nevercomputed-backfill-sql-exec.test.ts`: a socket-only cluster of its
 * own, no database URL from the environment, never TEST, never PROD.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const FILE = readdirSync(MIGRATIONS).find((f) => f.endsWith("_copy_sparse_twin_days.sql"))!;
const SHIPPED = readFileSync(join(MIGRATIONS, FILE), "utf8");
const ROLLBACK = readFileSync(join(MIGRATIONS, "down", `${FILE.slice(0, 14)}-rollback.sql`), "utf8");

const TWIN = "13f7b07f-0000-4000-8000-000000000001";
const TARGET = "ec722557-0000-4000-8000-000000000002";

const DAYS = Array.from({ length: 90 }, (_, i) =>
  new Date(Date.UTC(2026, 1, 23) + i * 86_400_000).toISOString().slice(0, 10),
);
/** The target holds the first day, the last day and every fourth between them; 66 are missing. */
const held = (i: number) => i === 0 || i === 89 || i % 4 === 0;
const twin = DAYS.map((date, i) => ({ date, value: Math.sin(i) / 1e5 }));
const target = twin.filter((_, i) => held(i)).map((r) => ({ ...r, value: r.value * 1.02 }));
const missing = twin.filter((_, i) => !held(i));

const fingerprint = (rows: { date: string; value: number }[]) => {
  const hex = (v: number) => {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(v);
    return b.toString("hex");
  };
  return createHash("md5").update(rows.map((r) => `${r.date}:${hex(r.value)}`).join(",")).digest("hex");
};

const pins: string[] = SHIPPED.match(/'[0-9a-f]{32}'/g) ?? [];
const MIGRATION = SHIPPED.replace(pins[0], `'${fingerprint(missing)}'`).replace(pins[1], `'${fingerprint(target)}'`);

const values = (id: string, rows: { date: string; value: number }[]) =>
  rows.map((r) => `('${id}', '${r.date}', ${r.value})`).join(",");
const SEED = `
  CREATE TABLE public.strategies (id uuid PRIMARY KEY);
  CREATE TABLE public.csv_daily_returns (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    strategy_id uuid, date date NOT NULL, daily_return double precision NOT NULL,
    UNIQUE (strategy_id, date));
  INSERT INTO public.strategies VALUES ('${TWIN}'), ('${TARGET}');
  INSERT INTO public.csv_daily_returns (strategy_id, date, daily_return)
  VALUES ${values(TWIN, twin)}, ${values(TARGET, target)};`;

describe("the copy of the missing twin days, executed", () => {
  let root = "";
  let pgbin = "";
  let started = false;
  let seq = 0;
  const env = { PATH: process.env.PATH, LANG: "C", LC_ALL: "C", PGTZ: "UTC" } as unknown as NodeJS.ProcessEnv;

  const run = (tool: string, args: string[], input?: string) => {
    const res = spawnSync(join(pgbin, tool), args, { encoding: "utf8", env, input });
    if (res.status !== 0) throw new Error(`${tool} exited ${res.status}: ${res.stderr || res.stdout}`);
    return res.stdout;
  };
  const psql = (db: string, sql: string) =>
    run("psql", ["-h", root, "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-AtqX", "-f", "-"], sql);
  const fresh = (extra = "") => {
    const db = `t${++seq}`;
    psql("postgres", `CREATE DATABASE ${db};`);
    psql(db, SEED + extra);
    return db;
  };
  const rowsOf = (db: string, id: string) =>
    psql(db, `SELECT to_char(date, 'YYYY-MM-DD') || ' ' || encode(float8send(daily_return), 'hex')
                FROM public.csv_daily_returns WHERE strategy_id = '${id}' ORDER BY date;`)
      .trim()
      .split("\n")
      .filter(Boolean);

  beforeAll(() => {
    const bin = spawnSync("bash", ["scripts/pg-lane/run.sh", "--print-pgbin"], { encoding: "utf8" });
    if (bin.status !== 0) throw new Error(`no PostgreSQL server binaries: ${bin.stderr}`);
    pgbin = bin.stdout.trim();
    root = mkdtempSync("/tmp/q308-");
    run("initdb", ["-D", join(root, "pgd"), "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
    run("pg_ctl", ["-D", join(root, "pgd"), "-w", "-l", join(root, "log"), "-o", `-k ${root} -c listen_addresses=''`, "start"]);
    started = true;
  }, 60_000);

  afterAll(() => {
    if (started) spawnSync(join(pgbin, "pg_ctl"), ["-D", join(root, "pgd"), "-m", "immediate", "stop"], { env });
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("carries exactly two fingerprints, which this test replaces", () => {
    expect(pins).toHaveLength(2);
    expect(pins[0]).not.toBe(pins[1]);
  });

  it("copies every missing day byte for byte, leaves every stored row alone, and does nothing twice", () => {
    const db = fresh();
    const [twinBefore, targetBefore] = [rowsOf(db, TWIN), rowsOf(db, TARGET)];
    psql(db, `SET DateStyle = 'German';\n${MIGRATION}`);
    const after = rowsOf(db, TARGET);
    const copied = twinBefore.filter((_, i) => !held(i));
    expect(after).toEqual([...targetBefore, ...copied].sort());
    expect(rowsOf(db, TWIN)).toEqual(twinBefore);
    psql(db, MIGRATION);
    expect(rowsOf(db, TARGET)).toEqual(after);
  });

  it.each([
    ["a twin value differs", `UPDATE public.csv_daily_returns SET daily_return = 0.5 WHERE strategy_id = '${TWIN}' AND date = '${missing[0].date}';`],
    ["a stored target value differs", `UPDATE public.csv_daily_returns SET daily_return = 0.5 WHERE strategy_id = '${TARGET}' AND date = '${DAYS[4]}';`],
    ["one of the days is already stored", `INSERT INTO public.csv_daily_returns (strategy_id, date, daily_return) VALUES ('${TARGET}', '${missing[0].date}', 0);`],
    ["the twin does not exist", `DELETE FROM public.csv_daily_returns WHERE strategy_id = '${TWIN}'; DELETE FROM public.strategies WHERE id = '${TWIN}';`],
    ["the database is empty", "TRUNCATE public.csv_daily_returns, public.strategies;"],
  ])("writes nothing, and does not fail, when %s", (_label, change) => {
    const db = fresh(change);
    const before = rowsOf(db, TARGET);
    psql(db, MIGRATION);
    expect(rowsOf(db, TARGET)).toEqual(before);
  });

  it("the rollback removes the copied rows and keeps one that was rewritten since", () => {
    const db = fresh();
    const before = rowsOf(db, TARGET);
    psql(db, MIGRATION);
    psql(db, `UPDATE public.csv_daily_returns SET daily_return = 0.5 WHERE strategy_id = '${TARGET}' AND date = '${missing[1].date}';`);
    psql(db, ROLLBACK);
    const after = rowsOf(db, TARGET);
    expect(after).toHaveLength(before.length + 1);
    expect(after.filter((r) => !before.includes(r))[0]).toContain(missing[1].date);
  });
});

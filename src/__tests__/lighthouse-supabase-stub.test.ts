/**
 * Phase 310 CISTABLE: the lighthouse-mobile job measures the public pages with their
 * Supabase reads answered at once.
 *
 * WHY. `/` and `/browse` waited 7 s for a host that does not resolve, so ordinary runner
 * variation decided a red. These arms run the REAL supabase-js client in a child with
 * the preload active, because the preload's one job is to sit under that client.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const STUB = join(ROOT, "scripts", "lighthouse-supabase-stub.cjs");

function withStub(reads: string): { out: unknown; elapsed: number; check: ReturnType<typeof spawnSync> } {
  const dir = mkdtempSync(join(tmpdir(), "lh-stub-"));
  const log = join(dir, "stub.log");
  try {
    const started = Date.now();
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { createClient } from "@supabase/supabase-js";
         const db = createClient("https://placeholder.supabase.co", "placeholder", { auth: { persistSession: false } });
         console.log(JSON.stringify(${reads}));
         process.exit(0);`,
      ],
      {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, NODE_OPTIONS: `--require=${STUB}`, LIGHTHOUSE_STUB_LOG: log },
      },
    );
    expect(run.status, run.stderr).toBe(0);
    const check = spawnSync(process.execPath, [STUB, "--check", log], { encoding: "utf8" });
    return { out: JSON.parse(run.stdout), elapsed: Date.now() - started, check };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `text` from `anchor` on; a missing anchor throws, so a pin can never read the wrong text. */
function from(text: string, anchor: string): string {
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error(`anchor not found: ${anchor}`);
  return text.slice(at);
}

describe("the Lighthouse Supabase stub", () => {
  it("answers the landing page's three reads and /browse's one, and --check passes", () => {
    const { out, check } = withStub(`await (async () => {
      const [s, i, a, end, b] = await Promise.all([
        db.from("strategies").select("id", { count: "exact", head: true }).eq("status", "published"),
        db.from("contact_requests").select("*", { count: "exact", head: true }),
        db.from("strategies").select("id, aum").not("aum", "is", null).order("id").limit(1000),
        db.from("strategies").select("id, aum").gt("id", "x").order("id").limit(1000),
        db.from("strategies").select("id, discovery_categories!inner(slug)").order("id").limit(1000),
      ]);
      return { counts: [s.count, i.count], aum: a.data.length, end: end.data, slugs: b.data.map((r) => r.discovery_categories.slug) };
    })()`);
    // Two categories: with one, /browse redirects and another page would be measured.
    expect(out).toEqual({ counts: [2, 3], aum: 2, end: [], slugs: ["crypto-sma", "cfd"] });
    expect(check.status, String(check.stderr)).toBe(0);
  });

  it("a read it does not know fails at once and turns the check red, naming it", () => {
    const { out, check } = withStub(`(await db.from("profiles").select("id")).error !== null`);
    expect(out).toBe(true);
    expect(check.status).toBe(1);
    expect(String(check.stderr)).toContain("GET /rest/v1/profiles");
  });

  it("a run in which no read reached the stub is red", () => {
    expect(withStub("null").check.status).toBe(1);
  });

  it("the job preloads the stub for lhci only, and then checks its log", () => {
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    const job = from(ci, "\n  lighthouse-mobile:\n");
    const preload = job.indexOf("NODE_OPTIONS: --require=${{ github.workspace }}/scripts/lighthouse-supabase-stub.cjs");
    const checkAt = job.indexOf("run: node scripts/lighthouse-supabase-stub.cjs --check");
    expect(job.indexOf("npx lhci autorun")).toBeGreaterThan(-1);
    expect(preload).toBeGreaterThan(job.indexOf("npx lhci autorun"));
    expect(checkAt).toBeGreaterThan(preload);
    expect(job.match(/NODE_OPTIONS:/g)).toHaveLength(1);
  });
});

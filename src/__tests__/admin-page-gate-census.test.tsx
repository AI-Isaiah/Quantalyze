/**
 * 311 D-05: every page under /admin gates on `isAdminUser` itself.
 *
 * WHY. Two admin pages opened for every signed-in user, because they were client
 * components whose layout carried only a title. No layout gates the /admin tree and
 * the proxy's check is a filter, not a grant (src/lib/admin.ts), so a page without
 * its own gate is open. The population is read from disk: a new page is covered the
 * day it is added, and there is no allow-list to widen.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { stripCommentsPreserveLines } from "@/lib/source-scan";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  useRouter: () => ({ push: () => {} }),
}));
const state = vi.hoisted(() => ({ user: null as { id: string } | null, admin: false }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));
vi.mock("@/lib/admin", () => ({
  isAdminUser: async (_client: unknown, user: unknown) => user !== null && state.admin,
}));

import PartnerImportPage from "@/app/(dashboard)/admin/partner-import/page";
import PartnerRoiPage from "@/app/(dashboard)/admin/partner-roi/page";
import { PartnerImportForm } from "@/app/(dashboard)/admin/partner-import/PartnerImportForm";
import { PartnerRoiSimulator } from "@/app/(dashboard)/admin/partner-roi/PartnerRoiSimulator";

const APP = join(process.cwd(), "src", "app");

function adminPages(): string[] {
  return (readdirSync(APP, { recursive: true }) as string[])
    .filter((rel) => /(^|\/)admin\/(.*\/)?page\.tsx$/.test(rel))
    .sort();
}

/** What is wrong with this page's gate, or null. */
function gateProblem(source: string): string | null {
  const code = stripCommentsPreserveLines(source);
  if (/^\s*["']use client["']/.test(code)) return "a client component cannot gate";
  const start = code.indexOf("export default async function");
  if (start === -1) return "no async server default export";
  const body = code.slice(start);
  const gate = body.search(/if \(!\(await isAdminUser\(supabase, user\)\)\) redirect\(/);
  if (gate === -1) return "the page body never redirects a non-admin";
  // The whole file, one top-level declaration at a time: `generateMetadata` and helpers too.
  for (const part of code.split(/^(?=export |async function |function |const )/m)) {
    const serviceRole = part.search(/createAdminClient\(/);
    const check = part.search(/if \((!user \|\| )?!\(await isAdminUser\(supabase, user\)\)\)/);
    if (serviceRole !== -1 && (check === -1 || serviceRole < check)) return "service-role client before the gate";
  }
  return null;
}

describe("every /admin page gates on isAdminUser", () => {
  it("finds the admin pages", () => {
    expect(adminPages().length).toBeGreaterThanOrEqual(15);
  });

  it("no page is without its gate", () => {
    const open = adminPages().flatMap((rel) => {
      const problem = gateProblem(readFileSync(join(APP, rel), "utf8"));
      return problem ? [`${relative(process.cwd(), join(APP, rel))}: ${problem}`] : [];
    });
    expect(open).toEqual([]);
  });

  it("the scan can fail: a client page, a commented-out gate and a late gate (metadata included) are each reported", () => {
    expect(gateProblem(`"use client";\nexport default function P() {}`)).not.toBeNull();
    expect(
      gateProblem(
        `export default async function P() {\n  // if (!(await isAdminUser(supabase, user))) redirect("/home");\n  return null;\n}`,
      ),
    ).not.toBeNull();
    expect(
      gateProblem(
        `export default async function P() {\n  const a = createAdminClient();\n  if (!(await isAdminUser(supabase, user))) redirect("/home");\n}`,
      ),
    ).not.toBeNull();
    const page = `export default async function P() {\n  if (!(await isAdminUser(supabase, user))) redirect("/home");\n}`;
    expect(gateProblem(page)).toBeNull();
    expect(
      gateProblem(`export async function generateMetadata() {\n  return createAdminClient().from("x");\n}\n${page}`),
    ).not.toBeNull();
  });
});

describe.each([
  ["partner-import", PartnerImportPage, PartnerImportForm],
  ["partner-roi", PartnerRoiPage, PartnerRoiSimulator],
] as const)("/admin/%s", (_name, Page, Client) => {
  beforeEach(() => {
    state.user = { id: "u-1" };
    state.admin = false;
  });

  it("sends a signed-in non-admin home", async () => {
    await expect(Page()).rejects.toThrow("REDIRECT /home");
  });

  it("sends a visitor to sign-in", async () => {
    state.user = null;
    await expect(Page()).rejects.toThrow("REDIRECT /login");
  });

  it("renders for an admin", async () => {
    state.admin = true;
    expect((await Page()).type).toBe(Client);
  });
});

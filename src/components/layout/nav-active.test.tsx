/** Phase 312 S14: the navigation marks the page the reader is on, and only that one. */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Sidebar } from "./Sidebar";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

function markedOn(path: string): (string | null)[] {
  pathname.current = path;
  const { unmount } = render(<Sidebar populatedSlugs={["crypto-sma"]} isAdmin isAllocator isManager />);
  const marked = screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent);
  unmount();
  return marked;
}

/** Every admin page a menu can link to: `[id]` pages are reached from their list. */
const ADMIN_DIR = join(process.cwd(), "src/app/(dashboard)/admin");
const adminPages = readdirSync(ADMIN_DIR, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith("page.tsx") && !file.includes("["))
  .map((file) => `/admin/${file}`.replace(/\/?page\.tsx$/, ""));

describe("sidebar active entry", () => {
  it.each(adminPages)("%s has an entry, and it is the only one marked", (path) => {
    expect(markedOn(path)).toHaveLength(1);
    pathname.current = path;
    render(<Sidebar populatedSlugs={[]} isAdmin />);
    const current = screen.getAllByRole("link").find((a) => a.getAttribute("aria-current") === "page");
    expect(current).toHaveAttribute("href", path);
  });

  it.each([
    ["/admin/users/42", ["Users"]],
    ["/strategies/new/wizard", ["Strategies"]],
    ["/admin/partner-pilot/acme", []],
  ])("%s marks %j", (path, expected) => {
    expect(markedOn(path)).toEqual(expected);
  });
});

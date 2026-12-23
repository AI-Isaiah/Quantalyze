/**
 * Phase 170.1.2 plan 02 (D-01) — /admin/compute-jobs shows job kinds, statuses,
 * errors and targets as words and names, never as raw column values or id
 * fragments. Harness copied from src/app/(dashboard)/admin/page.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";

const state = vi.hoisted(() => ({
  jobs: [] as Record<string, unknown>[],
  jobsError: null as { code: string; message: string } | null,
  fills: [] as unknown,
  metricsFailed: 0,
  metricsError: null as { message: string } | null,
  selects: [] as { table: string; columns: string }[],
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`unexpected redirect to ${to}`);
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "admin-1" } }, error: null }),
    },
  })),
}));

vi.mock("@/lib/admin", () => ({
  isAdminUser: vi.fn(async () => true),
}));

// The page awaits two different terminal calls: `.limit()` on the jobs read and
// `.eq()` on the head-only analytics count. Each resolves its own result.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: () => Promise.resolve({ data: state.fills, error: null }),
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      builder.select = (columns: string) => {
        state.selects.push({ table, columns });
        return builder;
      };
      builder.order = () => builder;
      builder.limit = () =>
        Promise.resolve(
          state.jobsError
            ? { data: null, error: state.jobsError }
            : { data: state.jobs, error: null },
        );
      builder.eq = () =>
        Promise.resolve(
          state.metricsError
            ? { count: null, error: state.metricsError }
            : { count: state.metricsFailed, error: null },
        );
      return builder;
    },
  }),
}));

// Phase 315: the page has no table of its own any more. The one table is a client component with
// its own suite (labels, targets, ids, errors).
vi.mock("@/components/admin/ComputeJobsTable", () => ({
  ComputeJobsTable: () => <div data-testid="jobs-table" />,
}));

import ComputeJobsPage from "./page";

const NOW = "2026-10-20T12:00:00.000Z";

function job(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "9f8e7d6c-0000-4000-8000-000000000001",
    strategy_id: null,
    portfolio_id: null,
    strategy_name: null,
    portfolio_name: null,
    kind: "sync_trades",
    status: "done",
    attempts: 1,
    max_attempts: 3,
    last_error: null,
    error_kind: null,
    exchange: null,
    trade_count: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

async function renderPage() {
  render(await ComputeJobsPage());
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  state.jobs = [];
  state.jobsError = null;
  state.fills = [];
  state.metricsFailed = 0;
  state.metricsError = null;
  state.selects = [];
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe("/admin/compute-jobs — labels (D-01)", () => {
  it("describes Recent jobs as '{status label}: {count}' joined by commas", async () => {
    state.jobs = [
      job({ id: "00000000-0000-4000-8000-0000000000a1", status: "done" }),
      job({ id: "00000000-0000-4000-8000-0000000000a2", status: "done" }),
      job({ id: "00000000-0000-4000-8000-0000000000a3", status: "done" }),
      job({ id: "00000000-0000-4000-8000-0000000000a4", status: "failed_retry" }),
    ];
    await renderPage();

    expect(screen.getByText("Done: 3, Retrying: 1")).toBeTruthy();
  });

  it("reads the card copy without internal text: no flag name, no N/A", async () => {
    state.fills = null; // RPC unavailable -> unknown count
    await renderPage();

    expect(
      screen.getByText("Analytics rows whose position metrics did not compute"),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("position_metrics_failed");
    expect(document.body.textContent).not.toContain("N/A");
    // The unknown fills count is an em dash, not a fabricated number.
    const card = screen.getByText("Strategies missing fills").parentElement as HTMLElement;
    expect(within(card).getByText("—")).toBeTruthy();
  });
});

describe("/admin/compute-jobs — the read", () => {
  it("reads only the statuses from the compute_jobs_admin view, and mounts the one jobs table", async () => {
    await renderPage();

    const read = state.selects.find((s) => s.table === "compute_jobs_admin");
    expect(read, "the jobs read targets the compute_jobs_admin view").toBeTruthy();
    expect(read!.columns).toBe("status");
    expect(screen.getByTestId("jobs-table")).toBeTruthy();
  });

  it("a healthy count is neutral, a count that needs someone is amber, a failed count is a dash", async () => {
    const tile = () =>
      screen.getByText("Position metrics failed").nextElementSibling as HTMLElement;
    const first = render(await ComputeJobsPage());
    expect(tile().textContent).toBe("0");
    expect(tile().className).not.toMatch(/positive|warning/);
    first.unmount();

    state.metricsFailed = 2;
    const second = render(await ComputeJobsPage());
    expect(tile().className).toContain("text-warning");
    second.unmount();

    // It used to read 0, in a green box.
    state.metricsError = { message: "timeout" };
    render(await ComputeJobsPage());
    expect(tile().textContent).toBe("—");
  });

  it("throws, and logs the query name, when the jobs read fails (an error is not an empty queue)", async () => {
    state.jobsError = { code: "PGRST200", message: "view not found" };
    await expect(ComputeJobsPage()).rejects.toThrow(/jobs query failed/);
    expect(errorSpy).toHaveBeenCalledWith(
      "[admin/compute-jobs] jobs query failed",
      state.jobsError,
    );
  });
});

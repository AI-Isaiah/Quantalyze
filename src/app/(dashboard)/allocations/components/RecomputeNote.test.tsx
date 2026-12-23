import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import { RecomputeNote } from "./RecomputeNote";
import type { RecomputeNoteLine } from "@/lib/recompute-state";

/**
 * Phase 294 KEYREMOVAL (KEY-01, UI-SPEC S8.4). The note that says when the new figures
 * appear after a key removal or reconnect. Each arm fails if the sentence drifts from the
 * approved copy, if the note turns into an alert or a spinner (DESIGN.md: role=alert is for
 * blocking errors), if it reorders the changes, or if it shows with nothing pending.
 */

const line = (extra: Partial<RecomputeNoteLine> = {}): RecomputeNoteLine => ({
  keyId: "k1",
  keyLabel: "OKX Main",
  action: "disconnected",
  changedAt: "2026-10-01T11:00:00+00:00",
  state: "pending",
  figuresComputedAt: "2026-09-30T00:45:00+00:00",
  scheduleTimeUtc: "00:40",
  nextRunDay: "2026-10-03",
  ...extra,
});

// Hand-typed from 294-UI-SPEC.md S8.4, never read back from the registry.
const PENDING =
  "Recomputing your allocation's equity curve and factsheet since Oct\u00a01,\u00a02026, 11:00\u00a0UTC, after OKX Main was disconnected. The last recompute that finished is from Sep\u00a030,\u00a02026, 00:45\u00a0UTC and does not fully include that change. Both show new figures when the recompute finishes, and at the latest after the daily recompute that starts at 00:40 UTC on Oct\u00a03,\u00a02026. Reload this page to see the latest status.";
const FAILED =
  "The recompute of your allocation's equity curve and factsheet after Bybit Alt was deleted on Oct\u00a02,\u00a02026, 09:30\u00a0UTC did not finish. The last recompute that finished is from Sep\u00a030,\u00a02026, 00:45\u00a0UTC. The daily recompute at 00:40 UTC on Oct\u00a03,\u00a02026 computes both again. Use the contact form to have it checked.";

const failed = line({
  keyId: "k2",
  keyLabel: "Bybit Alt",
  action: "deleted",
  changedAt: "2026-10-02T09:30:00+00:00",
  state: "failed",
});

const texts = () =>
  [...screen.getByTestId("recompute-note").querySelectorAll("[data-degrade-id]")].map((el) => [
    el.getAttribute("data-degrade-id"),
    el.textContent,
  ]);

describe("RecomputeNote (UI-SPEC S8.4)", () => {
  it("a pending line reads the approved sentence", () => {
    render(<RecomputeNote lines={[line()]} />);
    expect(texts()).toEqual([["allocation.recompute.pending", PENDING]]);
  });

  it("a failed line reads the approved failed sentence, with the contact link", () => {
    render(<RecomputeNote lines={[failed]} />);
    expect(texts()).toEqual([["allocation.recompute.failed", FAILED]]);
    expect(screen.getByRole("link", { name: "contact form" })).toBeTruthy();
  });

  it("several changes read one line each, in the order given", () => {
    render(<RecomputeNote lines={[line(), failed]} />);
    expect(texts()).toEqual([
      ["allocation.recompute.pending", PENDING],
      ["allocation.recompute.failed", FAILED],
    ]);
  });

  it("with no next daily run the sentence drops the daily-run clause and promises none", () => {
    render(<RecomputeNote lines={[line({ nextRunDay: null })]} />);
    expect(texts()).toEqual([
      [
        "allocation.recompute.pending",
        PENDING.replace(
          ", and at the latest after the daily recompute that starts at 00:40 UTC on Oct\u00a03,\u00a02026",
          "",
        ),
      ],
    ]);
    expect(screen.getByTestId("recompute-note").textContent).not.toContain("daily recompute");
  });

  it.each([
    ["null", null],
    ["an empty list", []],
  ])("renders nothing for %s", (_, lines) => {
    const { container } = render(<RecomputeNote lines={lines} />);
    expect(container.innerHTML).toBe("");
  });

  it("is one muted polite status: never an alert, never a progress bar or a spinner", () => {
    const { container } = render(<RecomputeNote lines={[line(), failed]} />);
    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toBe(screen.getByTestId("recompute-note"));
    expect(statuses[0].getAttribute("aria-live")).toBe("polite");
    expect(statuses[0].className.split(/\s+/)).toContain("text-text-secondary");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(container.innerHTML).not.toContain("animate-");
  });
});

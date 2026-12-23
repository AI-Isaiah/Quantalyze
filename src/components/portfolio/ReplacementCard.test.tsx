import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplacementCard } from "./ReplacementCard";
import type { BridgeCandidate } from "@/lib/types";
import { BridgeResponseSchema } from "@/lib/analytics-schemas";

const { captureToSentryMock } = vi.hoisted(() => ({ captureToSentryMock: vi.fn() }));
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: captureToSentryMock }));

// 194.2: the attest step mounts AccreditedInvestorGate, which reads the app router.
const { refreshMock } = vi.hoisted(() => ({ refreshMock: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

// jsdom ships HTMLDialogElement without showModal/close; the Modal primitive calls both.
if (typeof HTMLDialogElement !== "undefined") {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
    (this as unknown as { open: boolean }).open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
    (this as unknown as { open: boolean }).open = false;
  };
}

/**
 * H-1077 (audit-2026-05-07) — ReplacementCard had zero component tests.
 *
 * Load-bearing behaviors:
 *   - fit_label badge picks the right color class (Strong/Good → positive,
 *     Moderate → warning, Weak → badge-other).
 *   - delta sign → color (H-1065): the backend orients ALL deltas so
 *     positive = improvement, making every axis "higher-better". A positive
 *     Sharpe, MaxDD (shallower drawdown), or Corr (reduced correlation) delta
 *     paints green; negative paints red. Asserted directly so a future sign
 *     regression on any axis is caught.
 *   - intro flow: POST /api/intro, 409 treated as success ("done"), non-409
 *     error surfaces "Retry Intro", button disabled while loading.
 */

function buildCandidate(partial: Partial<BridgeCandidate> = {}): BridgeCandidate {
  return {
    strategy_id: "s-1",
    strategy_name: "Replacement Alpha",
    sharpe_delta: 0.25,
    dd_delta: 0.04,
    corr_delta: 0.1,
    composite_score: 0.82,
    fit_label: "Strong fit",
    ...partial,
  };
}

function mockFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  // stubGlobal, not `globalThis.fetch = …` — only a stub is undone by
  // `unstubGlobals: true` (vitest.config.ts). A direct assignment leaks this
  // mock to every later file in the worker.
  vi.stubGlobal("fetch", vi.fn(impl) as unknown as typeof fetch);
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("<ReplacementCard> — H-1077", () => {
  it("renders the strategy name and the Strong fit badge with the positive color class", () => {
    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    expect(screen.getByText("Replacement Alpha")).toBeInTheDocument();
    const badge = screen.getByText("Strong fit");
    expect(badge.className).toContain("text-positive");
  });

  it("renders the Moderate fit badge with the warning color class", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ fit_label: "Moderate fit" })}
        replacementFor="old-1"
      />,
    );
    expect(screen.getByText("Moderate fit").className).toContain("text-warning");
  });

  it("renders the Weak fit badge with the badge-other color class", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ fit_label: "Weak fit" })}
        replacementFor="old-1"
      />,
    );
    expect(screen.getByText("Weak fit").className).toContain("bg-badge-other/10");
  });

  it("colors a POSITIVE Sharpe delta green (positive = improvement)", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ sharpe_delta: 0.25 })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("+0.25 Sharpe");
    expect(chip.className).toContain("text-positive");
  });

  it("colors a NEGATIVE Sharpe delta red", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ sharpe_delta: -0.25 })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("-0.25 Sharpe");
    expect(chip.className).toContain("text-negative");
  });

  it("colors a POSITIVE MaxDD delta green (H-1065: positive = shallower drawdown = improvement)", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ dd_delta: 0.04 })}
        replacementFor="old-1"
      />,
    );
    // +0.04 → "+4.0% MaxDD"
    const chip = screen.getByText("+4.0% MaxDD");
    expect(chip.className).toContain("text-positive");
  });

  it("colors a NEGATIVE MaxDD delta red (deeper drawdown is worse)", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ dd_delta: -0.04 })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("-4.0% MaxDD");
    expect(chip.className).toContain("text-negative");
  });

  it("colors a POSITIVE Corr delta green (H-1065: positive = correlation reduced = improvement)", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ corr_delta: 0.1 })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("+10.0% Corr");
    expect(chip.className).toContain("text-positive");
  });

  it("colors a NEGATIVE Corr delta red (higher correlation is worse)", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ corr_delta: -0.1 })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("-10.0% Corr");
    expect(chip.className).toContain("text-negative");
  });

  // 166.1 D7 (founder 2026-09-26) / round-1 SFH HIGH-2: a flat incumbent or
  // candidate gives the bridge a delta that does not exist. It arrived as 0.0
  // and rendered "+0.00 Sharpe" / "+0.0% Corr" in green, read as "unchanged".
  it("renders a null delta as a colorless dash, never +0", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ sharpe_delta: null, corr_delta: null, dd_delta: 0.04 })}
        replacementFor="old-1"
      />,
    );
    for (const label of ["Sharpe", "Corr"]) {
      const chip = screen.getByText(`— ${label}`);
      expect(chip.className).toContain("text-text-muted");
      expect(chip.className).not.toContain("text-positive");
      expect(chip.className).not.toContain("text-negative");
    }
    expect(screen.queryByText(/\+0\.00 Sharpe|\+0\.0% Corr/)).toBeNull();
    expect(screen.getByText("+4.0% MaxDD").className).toContain("text-positive");
  });

  it("POSTs to /api/intro with the candidate id, source=bridge, and replacement_for", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    mockFetch(fetchSpy);

    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/intro");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body.strategy_id).toBe("s-1");
    expect(body.source).toBe("bridge");
    expect(body.replacement_for).toBe("old-1");
  });

  it("transitions to the done state ('Intro Requested') after a successful intro", async () => {
    mockFetch(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

    await waitFor(() =>
      expect(screen.getByText("Intro Requested")).toBeInTheDocument(),
    );
    // The button is replaced by the done text.
    expect(screen.queryByRole("button", { name: /Request Intro|Retry Intro/ })).toBeNull();
  });

  it("treats a 409 from /api/intro as success (intro already requested → done)", async () => {
    mockFetch(async () =>
      new Response(JSON.stringify({ error: "already requested" }), { status: 409 }),
    );

    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

    await waitFor(() =>
      expect(screen.getByText("Intro Requested")).toBeInTheDocument(),
    );
    // Must NOT show the error retry affordance for a 409.
    expect(screen.queryByRole("button", { name: "Retry Intro" })).toBeNull();
  });

  it("shows 'Retry Intro' on a non-409 error response", async () => {
    mockFetch(async () =>
      new Response(JSON.stringify({ error: "server error" }), { status: 500 }),
    );

    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry Intro" })).toBeInTheDocument(),
    );
    expect(screen.queryByText("Intro Requested")).toBeNull();
  });

  it("shows 'Retry Intro' when the fetch rejects (network error)", async () => {
    mockFetch(async () => {
      throw new Error("network down");
    });

    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry Intro" })).toBeInTheDocument(),
    );
  });

  // H-1067 (loud-fail discipline) — a failed intro must NOT collapse into a
  // single opaque "Retry Intro": the user needs a distinct, actionable message
  // AND the failure must be observable in the console (no empty swallow). These
  // assertions fail on the pre-fix `catch {}`/bare-throw code, which logged
  // nothing and rendered no message.
  describe("H-1067 — distinct, observable intro failures", () => {
    it("renders a 'too many requests' message and logs on a 429", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockFetch(async () =>
        new Response(JSON.stringify({ error: "Too many requests" }), { status: 429 }),
      );

      render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);
      fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(/try again in a minute/i),
      );
      // Still retryable from the same affordance.
      expect(screen.getByRole("button", { name: "Retry Intro" })).toBeInTheDocument();
      // The swallowed branch must be observable.
      expect(errSpy).toHaveBeenCalled();
      expect(errSpy.mock.calls[0]?.[0]).toContain("[bridge.intro]");
    });

    it("renders a distinct 'permission' message on a 403 (not a generic network error)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockFetch(async () =>
        new Response(JSON.stringify({ error: "Only allocators can request introductions" }), {
          status: 403,
        }),
      );

      render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);
      fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(/don't have permission/i),
      );
      // A 403 must NOT read like a transient server outage.
      expect(screen.queryByText(/couldn't reach the server/i)).toBeNull();
    });

    it("renders a server-unreachable message and logs the thrown error on a network failure", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const thrown = new Error("network down");
      mockFetch(async () => {
        throw thrown;
      });

      render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);
      fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(/couldn't reach the server/i),
      );
      // The thrown error itself must be logged, not silently dropped.
      expect(errSpy).toHaveBeenCalled();
      expect(errSpy.mock.calls.flat()).toContain(thrown);
    });
  });

  it("disables the button and shows 'Requesting...' while the intro request is in flight", async () => {
    // A fetch that never resolves keeps the card in the loading state.
    mockFetch(() => new Promise<Response>(() => {}));

    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Request Intro" }));

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: "Requesting..." });
      expect(btn).toBeDisabled();
    });
  });
});

/**
 * 194.1 plan 05 (D-11 as superseded by D-15) — the Sharpe delta chip prints the producer's
 * verdict on the two records it compares. Every expected string is hand-typed.
 */
describe("<ReplacementCard> — 194.1 Sharpe delta verdict", () => {
  const FAILING_50 = { span_days: 50, observations: 50, crypto: true };

  it("withheld: the Sharpe chip is a toneless dash carrying the reason in its title", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({
          sharpe_delta: 0.4,
          sharpe_delta_state: "withheld",
          sharpe_delta_span_days: 50,
          sharpe_delta_failing_record: FAILING_50,
        })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("— Sharpe");
    expect(chip.className).toContain("text-text-muted");
    expect(chip.className).not.toContain("text-positive");
    expect(chip.getAttribute("title")).toBe(
      "Changes in annualized figures appear once both records reach 90 days. The shorter covers 50 days.",
    );
    expect(screen.queryByText("+0.40 Sharpe")).toBeNull();
    // MaxDD and Corr are not gated.
    expect(screen.getByText("+4.0% MaxDD")).toBeInTheDocument();
    expect(screen.getByText("+10.0% Corr")).toBeInTheDocument();
  });

  it("short: the delta prints with the <1y marker and its hand-typed title", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({
          sharpe_delta: 0.4,
          sharpe_delta_state: "short",
          sharpe_delta_span_days: 120,
          sharpe_delta_failing_record: null,
        })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("+0.40 Sharpe");
    expect(chip.className).toContain("text-positive");
    const marker = screen.getByText("<1y", { selector: "span[title]" });
    expect(marker.getAttribute("title")).toBe("Annualized from 120 days of record, under one year.");
    expect(chip.textContent).toContain("+0.40 Sharpe<1y");
  });

  it("short with an unreadable span prints the delta without a marker", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ sharpe_delta_state: "short", sharpe_delta_span_days: "x" })}
        replacementFor="old-1"
      />,
    );
    expect(screen.getByText("+0.25 Sharpe")).toBeInTheDocument();
    expect(screen.queryByText("<1y")).toBeNull();
  });

  it("full: the chip is as today, with no title and no marker", () => {
    render(
      <ReplacementCard
        candidate={buildCandidate({ sharpe_delta_state: "full", sharpe_delta_span_days: 400 })}
        replacementFor="old-1"
      />,
    );
    const chip = screen.getByText("+0.25 Sharpe");
    expect(chip.hasAttribute("title")).toBe(false);
    expect(chip.children).toHaveLength(0);
  });
});

describe("<ReplacementCard> — 194.1 closed-set read, legacy response, report once", () => {
  const WIRE_BASE = {
    strategy_id: "s-1",
    strategy_name: "Replacement Alpha",
    sharpe_delta: 0.4,
    dd_delta: 0.04,
    corr_delta: 0.1,
    composite_score: 0.82,
    fit_label: "Strong fit",
  };

  /** The candidate exactly as the route hands it to the card: through the wire parse. */
  function viaWire(extra: Record<string, unknown>): BridgeCandidate {
    return BridgeResponseSchema.parse({ candidates: [{ ...WIRE_BASE, ...extra }] })
      .candidates[0] as BridgeCandidate;
  }

  it("a response with none of the three keys renders the chip row as before", () => {
    const { container } = render(
      <ReplacementCard candidate={viaWire({})} replacementFor="old-1" />,
    );
    const row = container.querySelector(".flex.items-center.gap-4.mb-3");
    expect(row?.innerHTML).toBe(
      '<span class="font-metric text-caption tabular-nums text-positive">+0.40 Sharpe</span>' +
        '<span class="font-metric text-caption tabular-nums text-positive">+4.0% MaxDD</span>' +
        '<span class="font-metric text-caption tabular-nums text-positive">+10.0% Corr</span>',
    );
    expect(captureToSentryMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a bogus string", "bogus"],
    ["a number", 5],
  ])("state %s: the parse survives, the Sharpe chip is the dash, one report across re-renders", (_n, state) => {
    const candidate = viaWire({ sharpe_delta_state: state });
    const { rerender } = render(<ReplacementCard candidate={candidate} replacementFor="old-1" />);
    rerender(<ReplacementCard candidate={candidate} replacementFor="old-1" />);
    rerender(<ReplacementCard candidate={{ ...candidate }} replacementFor="old-1" />);

    const chip = screen.getByText("— Sharpe");
    expect(chip.className).toContain("text-text-muted");
    expect(screen.queryByText("+0.40 Sharpe")).toBeNull();
    expect(screen.getByText("+4.0% MaxDD")).toBeInTheDocument();
    expect(screen.getByText("+10.0% Corr")).toBeInTheDocument();
    expect(screen.getByText("Strong fit")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request Intro" })).toBeInTheDocument();
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    expect(captureToSentryMock.mock.calls[0][1]).toMatchObject({
      tags: { component: "ReplacementCard", stage: "delta-state-unrecognised" },
      extra: { state: String(state) },
    });
  });

  it("withheld with an unreadable failing record: the dash, no restated sentence, reported once", () => {
    const candidate = viaWire({
      sharpe_delta_state: "withheld",
      sharpe_delta_failing_record: { span_days: "x" },
    });
    const { container, rerender } = render(
      <ReplacementCard candidate={candidate} replacementFor="old-1" />,
    );
    rerender(<ReplacementCard candidate={candidate} replacementFor="old-1" />);
    const chip = screen.getByText("— Sharpe");
    expect(chip.hasAttribute("title")).toBe(false);
    expect(container.querySelector(".sr-only")).toBeNull();
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    expect(captureToSentryMock.mock.calls[0][1]).toMatchObject({
      tags: { component: "ReplacementCard", stage: "delta-record-unreadable" },
    });
  });

  it("a readable withheld record is not reported", () => {
    render(
      <ReplacementCard
        candidate={viaWire({
          sharpe_delta_state: "withheld",
          sharpe_delta_failing_record: { span_days: 50, observations: 50, crypto: true },
        })}
        replacementFor="old-1"
      />,
    );
    expect(screen.getByText("— Sharpe")).toBeInTheDocument();
    expect(captureToSentryMock).not.toHaveBeenCalled();
  });

  it("state full: MaxDD and Corr chips, fit badge and intro button are as today", () => {
    render(
      <ReplacementCard
        candidate={viaWire({ sharpe_delta_state: "full", sharpe_delta_span_days: 400 })}
        replacementFor="old-1"
      />,
    );
    expect(screen.getByText("+0.40 Sharpe")).toBeInTheDocument();
    expect(screen.getByText("+4.0% MaxDD")).toBeInTheDocument();
    expect(screen.getByText("+10.0% Corr")).toBeInTheDocument();
    expect(screen.getByText("Strong fit")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request Intro" })).toBeInTheDocument();
    expect(captureToSentryMock).not.toHaveBeenCalled();
  });
});

/**
 * 194.2 D-03 / D-04 — an unattested allocator who clicks Request Intro is shown the attest step
 * instead of a dead button, and the click's original action completes in place.
 *
 * WHY: Phase 196 round 1 made /api/intro refuse an unattested caller, and the Bridge card had no
 * way to attest, so its button became a dead end (R2-02). Every expected string is hand-typed.
 */
describe("<ReplacementCard> — 194.2 attest step", () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });
  const REQUIRED = { error: "Accredited-investor attestation required", code: "attestation_required" };

  beforeEach(() => refreshMock.mockReset());

  function click(name: string) {
    fireEvent.click(screen.getByRole("button", { name }));
  }

  it("a 403 attestation_required opens the attest modal with no error line, and confirming re-fires the intro to Intro Requested", async () => {
    const calls: string[] = [];
    mockFetch(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url === "/api/attestation") return json(200, { ok: true });
      return calls.filter((u) => u === "/api/intro").length === 1
        ? json(403, REQUIRED)
        : json(200, { success: true });
    });
    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    click("Request Intro");

    expect(
      await screen.findByRole("heading", { name: "Attest to request introductions" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByText(/Before requesting an introduction, please confirm the following:/),
    ).toBeInTheDocument();
    // the card went back to idle, not a spinner or Retry
    expect(screen.getByRole("button", { name: "Request Intro" })).toBeEnabled();

    fireEvent.click(screen.getByRole("checkbox"));
    click("Confirm and send intro request");

    await waitFor(() => expect(screen.getByText("Intro Requested")).toBeInTheDocument());
    expect(calls).toEqual(["/api/intro", "/api/attestation", "/api/intro"]);
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Close without confirming leaves the card idle with no error line and sends nothing more", async () => {
    const fetchSpy = vi.fn(async () => json(403, REQUIRED));
    mockFetch(fetchSpy);
    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    click("Request Intro");
    await screen.findByRole("heading", { name: "Attest to request introductions" });
    click("Close without confirming");

    await waitFor(() =>
      expect(screen.queryByRole("checkbox")).toBeNull(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Request Intro" })).toBeEnabled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("a 500 attestation_check_failed shows the check-failed copy in the error line and the button reads Retry Intro, with no modal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(async () =>
      json(500, { error: "Could not check attestation", code: "attestation_check_failed" }),
    );
    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    click("Request Intro");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We could not check your attestation. Try again in a minute.",
    );
    expect(screen.getByRole("button", { name: "Retry Intro" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Attest to request introductions" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("a 401 says you are signed out and does not blame permissions", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(async () =>
      json(401, { error: "You are signed out. Sign in again.", code: "DASHBOARD_SIGNED_OUT" }),
    );
    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    click("Request Intro");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "You are signed out. Sign in again to request this intro.",
    );
    expect(alert).not.toHaveTextContent(/permission/i);
  });

  it("a 404 says the strategy is not available instead of blaming the connection", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(async () => json(404, { error: "This strategy is not available for an introduction." }));
    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    click("Request Intro");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This strategy is not available for an introduction.",
    );
  });

  it("a plain 403 (no attestation code) keeps the permission copy and opens no modal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(async () => json(403, { error: "Account pending approval" }));
    render(<ReplacementCard candidate={buildCandidate()} replacementFor="old-1" />);

    click("Request Intro");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You don't have permission to request this intro.",
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

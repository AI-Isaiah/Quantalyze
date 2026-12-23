/** @vitest-environment jsdom */
/**
 * Phase 95 Plan 04 — PROG-01/02/03 render pins (NEW SIBLING file).
 *
 * The three Phase-94 SC pins (`SyncPreviewStep.render.test.tsx`,
 * `SyncPreviewStep.composite.render.test.tsx`, `SyncPreviewStep.test.ts`) stay
 * FROZEN/byte-untouched (95-VALIDATION sign-off). All NEW render coverage for
 * the wizard progress surface lives here:
 *
 *   PROG-01 — the internal "Stitching composite…" string is gone from the user
 *     surface; the composite in-progress copy is user-facing and phase-aware
 *     (downloaded vs processed) keyed off the existing `computationStatus`.
 *   PROG-02 — a per-key progress panel (Key N: Successful / In process /
 *     Waiting / Degraded) fed by GET /api/strategies/[id]/sync-progress; the
 *     debug strategy_id/status/elapsed <pre> block + its expand toggle are gone.
 *     A "degraded" row carries NO reason text (decision 3 — the reason stays
 *     post-completion via the Phase-93 degradedMembers DQ channel).
 *   PROG-03 — route `stalled:true` renders a DISTINCT interrupted state + an
 *     idempotent retry CTA (re-POSTs /api/keys/sync; since #857 only once no
 *     read says a job is in flight). `stalled:false` NEVER
 *     renders it, regardless of elapsed time (RT-1 render half).
 *
 * Harness idioms (chainable pure-stub supabase, fetch mock, fake-timer act
 * flush) mirror the frozen `SyncPreviewStep.composite.render.test.tsx` — this
 * file re-declares its own minimal mock so it never imports/edits the frozen one.
 */
import { render, screen, act, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SyncPreviewStep } from "./SyncPreviewStep";
import type {
  SyncProgressResponse,
  MemberProgressEntry,
} from "@/lib/sync-progress";

// --- Supabase mock ----------------------------------------------------------

let currentClientFactory: () => unknown = () => ({
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      }),
    }),
  }),
});

// Phase 305: the poll reads through the sync-status route; its row still comes from the client double.
vi.mock("@/lib/sync-status", () => import("@/test/helpers/sync-status-double"));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => currentClientFactory(),
}));

vi.mock("@/lib/for-quants-analytics", () => ({
  trackForQuantsEventClient: vi.fn(),
}));

vi.mock("@/components/connect/KeyPermissionBadge", () => ({
  KeyPermissionBadge: () => null,
}));

// Count of status-poll reads so a test can prove the authoritative analytics
// poll keeps ticking after a progress fetch / retry (fail-open + RT-1).
let statusPollCount = 0;

/**
 * Minimal waiting-state supabase mock. The freshness probe resolves EMPTY
 * (`computation_status, computed_at` → null) so the mount effect falls through
 * to the /api/keys/sync kickoff POST (the composite discriminator comes from
 * the kickoff `composite` flag). The status poll returns `pollStatus` (a
 * non-terminal status keeps the component in `waiting_for_complete`).
 */
function installWaitingMock(pollStatus: string) {
  statusPollCount = 0;
  const client = {
    from: () => ({
      select: (cols: string) => {
        if (cols === "computation_status, computed_at") {
          return {
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          };
        }
        if (cols === "computation_status, computation_error") {
          return {
            eq: () => ({
              maybeSingle: () => {
                statusPollCount += 1;
                return Promise.resolve({
                  data: {
                    computation_status: pollStatus,
                    computation_error: null,
                  },
                  error: null,
                });
              },
            }),
          };
        }
        // Anything else (heavy reads never reached in the waiting state).
        return {
          eq: () => ({
            order: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        };
      },
    }),
  };
  currentClientFactory = () => client;
}

// --- fetch mock -------------------------------------------------------------

type ProgressOutcome =
  | { kind: "json"; body: SyncProgressResponse; status?: number }
  | { kind: "reject" };

let kickoffComposite = true;
let progressOutcome: ProgressOutcome = {
  kind: "json",
  body: { jobStatus: "running", stalled: false, memberProgress: [] },
};

function installFetchMock() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(
    async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/keys/sync")) {
        return new Response(
          JSON.stringify({
            ok: true,
            accepted: true,
            status: "syncing",
            composite: kickoffComposite,
          }),
          { status: 202 },
        );
      }
      if (url.includes("/sync-progress")) {
        if (progressOutcome.kind === "reject") {
          throw new Error("sync-progress network error");
        }
        return new Response(JSON.stringify(progressOutcome.body), {
          status: progressOutcome.status ?? 200,
        });
      }
      return new Response("{}", { status: 200 });
    },
  );
}

const baseProps = {
  strategyId: "composite-strat-1",
  apiKeyId: "11111111-1111-4111-8111-111111111111",
  wizardSessionId: "session-1",
  onComplete: vi.fn(),
  onTryAnotherKey: vi.fn(),
};

const MEMBERS_3: MemberProgressEntry[] = [
  { seq: 1, exchange: "deribit", label: "Key A", status: "successful" },
  { seq: 2, exchange: "bybit", label: null, status: "in_process" },
  { seq: 3, exchange: "okx", label: null, status: "waiting" },
];

// Drive the component into `waiting_for_complete` (composite) and let the first
// poll tick issue the piggybacked sync-progress fetch + settle its setState.
async function renderWaiting() {
  render(<SyncPreviewStep {...baseProps} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0); // mount + kickoff POST
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000); // first poll → sync-progress fetch
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0); // flush fire-and-forget setState
  });
}

describe("[95-04] SyncPreviewStep — progress surface (PROG-01/02/03)", () => {
  let fetchSpy: ReturnType<typeof installFetchMock>;

  beforeEach(() => {
    vi.useFakeTimers();
    baseProps.onComplete = vi.fn();
    baseProps.onTryAnotherKey = vi.fn();
    kickoffComposite = true;
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: false, memberProgress: [] },
    };
    fetchSpy = installFetchMock();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    currentClientFactory = () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      }),
    });
  });

  // PANEL — per-key rows with exact status labels + key identity.
  it("renders a per-key panel with exact status labels and key identity", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: false, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();

    const panel = screen.getByTestId("wizard-member-progress");
    expect(panel).toBeInTheDocument();

    const row1 = screen.getByTestId("member-progress-1");
    const row2 = screen.getByTestId("member-progress-2");
    const row3 = screen.getByTestId("member-progress-3");

    expect(within(row1).getByText("Successful")).toBeInTheDocument();
    expect(row1).toHaveTextContent("Key 1");
    expect(row1).toHaveTextContent("Key A");

    expect(within(row2).getByText("In process")).toBeInTheDocument();
    expect(row2).toHaveTextContent("Key 2");
    // No label → capitalized exchange.
    expect(row2).toHaveTextContent("Bybit");

    expect(within(row3).getByText("Waiting")).toBeInTheDocument();
    expect(row3).toHaveTextContent("Key 3");
    // No label → the shared venue display name, never a capitalised code
    // ("Okx"). 170.1.2 WR-01.
    expect(row3).toHaveTextContent("Key 3 — OKX");
  });

  // PANEL — a degraded row shows "Degraded" and NO reason text (decision 3).
  it("renders a degraded row with no reason text", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: {
        jobStatus: "running",
        stalled: false,
        memberProgress: [
          { seq: 1, exchange: "bybit", label: "Key A", status: "degraded" },
        ],
      },
    };
    await renderWaiting();

    const row1 = screen.getByTestId("member-progress-1");
    expect(within(row1).getByText("Degraded")).toBeInTheDocument();
    // The degrade REASON stays post-completion (Phase-93 DQ channel) — never live.
    expect(
      screen.queryByText(/reconstruction|excluded|reason|geo-blocked/i),
    ).not.toBeInTheDocument();
  });

  // PANEL EMPTY — no invented rows.
  it("renders no panel when memberProgress is empty", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: false, memberProgress: [] },
    };
    await renderWaiting();

    expect(screen.queryByTestId("wizard-member-progress")).not.toBeInTheDocument();
  });

  // PROG-01 COPY — internal string gone; phase-aware user-facing copy.
  it("shows 'Trades are being downloaded…' before computing and hides the internal string", async () => {
    installWaitingMock("pending"); // non-computing → downloaded copy
    await renderWaiting();

    expect(screen.getByText("Trades are being downloaded…")).toBeInTheDocument();
    // The internal "Stitching composite…" literal must be absent from the DOM.
    expect(screen.queryByText("Stitching composite…")).not.toBeInTheDocument();
  });

  it("shows 'Trades are being processed…' once computing", async () => {
    installWaitingMock("computing");
    await renderWaiting();

    expect(screen.getByText("Trades are being processed…")).toBeInTheDocument();
    expect(screen.queryByText("Stitching composite…")).not.toBeInTheDocument();
  });

  // DEBUG GONE — no expand toggle, no strategy_id leak, at any elapsed.
  it("never renders the debug expand toggle or the strategy_id block", async () => {
    installWaitingMock("computing");
    await renderWaiting();
    // Advance past the old WARN (60s) threshold that used to reveal the toggle.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });

    expect(screen.queryByTestId("wizard-sync-expand-log")).not.toBeInTheDocument();
    expect(screen.queryByText(/strategy_id=/)).not.toBeInTheDocument();
  });

  // PROG-03 INTERRUPTED — stalled:true renders the distinct state; the retry CTA
  // comes only once no read says a job is in flight.
  //
  // 2026-10-05 — `jobStatus: "running"` is the ONLY status a real stalled read
  // carries (`isStitchStalled` requires `status === "running"`). Since #857
  // ("Retry only when needed") a live read saying a job is in flight withholds
  // the Retry, because the server's resync guard would refuse it. This case
  // used to assert the Retry straight after the read and passed only because
  // no 1 s tick had yet mirrored the evidence into the render; vitest 5's
  // timer order runs that tick. So the live half now asserts the #857 answer,
  // and the CTA is driven the way #857 drove its backstop cases: the channel
  // goes dark, the last-known stalled read is kept (SF-3), and the in-flight
  // evidence ages past its 60 s TTL.
  it("renders the interrupted state on stalled:true and an idempotent retry CTA once the channel goes dark", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: true, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();
    // Run the 1 s tick explicitly so the live half does not depend on timer
    // order in either direction.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    // Live channel, stalled stitch: banner up, no Retry the server would refuse.
    expect(screen.getByTestId("wizard-sync-interrupted")).toBeInTheDocument();
    expect(screen.getByTestId("wizard-sync-maybe-stuck")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /retry sync/i }),
    ).not.toBeInTheDocument();

    // The channel goes dark past IN_FLIGHT_EVIDENCE_TTL_MS (60 s) since the last
    // real read.
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    progressOutcome = { kind: "reject" };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(70_000);
    });

    expect(screen.getByTestId("wizard-sync-interrupted")).toBeInTheDocument();
    expect(screen.queryByTestId("wizard-sync-maybe-stuck")).not.toBeInTheDocument();
    const retry = screen.getByRole("button", { name: /retry sync/i });
    expect(retry).toBeInTheDocument();

    const postsBefore = fetchSpy.mock.calls.filter(
      (c) =>
        String(c[0]).includes("/api/keys/sync") &&
        (c[1] as RequestInit | undefined)?.method === "POST",
    ).length;
    const pollsBefore = statusPollCount;

    await act(async () => {
      fireEvent.click(retry);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const postsAfter = fetchSpy.mock.calls.filter(
      (c) =>
        String(c[0]).includes("/api/keys/sync") &&
        (c[1] as RequestInit | undefined)?.method === "POST",
    );
    // Exactly ONE new POST /api/keys/sync, carrying { strategy_id }.
    expect(postsAfter.length - postsBefore).toBe(1);
    const lastPost = postsAfter[postsAfter.length - 1];
    expect(String((lastPost[1] as RequestInit).body)).toContain(
      "composite-strat-1",
    );

    // Polling CONTINUES — the authoritative analytics poll keeps ticking.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(statusPollCount).toBeGreaterThan(pollsBefore);
    warnSpy.mockRestore();
  });

  // SF-2a — the interrupted/taking-longer state uses NEUTRAL, always-true copy.
  it("renders neutral copy with no 'interrupted'/'worker restarted' assertion", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: true, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();

    const banner = screen.getByTestId("wizard-sync-interrupted");
    // Neutral, always-true statement — honest for an OOM, a healthy long crawl,
    // AND a write-outage alike (the old copy falsely asserted a worker restart).
    expect(
      within(banner).getByText(/taking longer than expected/i),
    ).toBeInTheDocument();
    // The factually-false assertions must be gone.
    expect(banner).not.toHaveTextContent(/worker restarted/i);
    expect(banner).not.toHaveTextContent(/interrupted/i);
  });

  // SF-3 — a degraded/empty read must NOT wipe a populated panel or flip stalled.
  it("keeps last-known progress when a degraded/empty read arrives mid-flight", async () => {
    installWaitingMock("computing");
    // First read: populated members + stalled → panel + interrupted both show.
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: true, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();
    expect(screen.getByTestId("wizard-member-progress")).toBeInTheDocument();
    expect(screen.getByTestId("wizard-sync-interrupted")).toBeInTheDocument();

    // Next read is a couldn't-read blip: degraded:true, empty panel,
    // stalled:false. The client must KEEP last-known state, not overwrite it.
    progressOutcome = {
      kind: "json",
      body: {
        jobStatus: null,
        stalled: false,
        memberProgress: [],
        degraded: true,
      },
    };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000); // second poll → degraded fetch
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0); // flush the fire-and-forget setState
    });

    // Panel + interrupted STILL present — the degraded read did NOT clear the
    // populated panel or flip `stalled` to false (RED without the SF-3 guard:
    // the empty degrade body would overwrite and both would disappear).
    const panel = screen.getByTestId("wizard-member-progress");
    expect(panel).toBeInTheDocument();
    expect(
      within(screen.getByTestId("member-progress-1")).getByText("Successful"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("wizard-sync-interrupted")).toBeInTheDocument();
  });

  // NOT-STALLED, PRE-BACKSTOP — a healthy stalled:false read does NOT prematurely
  // show the taking-longer state before the 15-min backstop patience (route
  // truth, not naive elapsed time). The backstop itself is covered below.
  it("does not render the interrupted state on stalled:false before the backstop patience", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: false, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();
    // Advance to just UNDER RETRY_THRESHOLD_MS (15 min) — status unchanged but
    // the patience budget has not elapsed, so no exit affordance yet.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14 * 60_000);
    });

    expect(screen.queryByTestId("wizard-sync-interrupted")).not.toBeInTheDocument();
  });

  // SF-1 BACKSTOP — a genuinely stuck job whose sync-progress channel is DEAD
  // still surfaces the retry affordance after the 15-min patience. Without the
  // backstop this spins "Trades are being downloaded…" forever (only the
  // cosmetic stalled channel drove the exit, and here it is suppressed).
  it("surfaces the retry affordance after 15-min patience when the channel is suppressed", async () => {
    installWaitingMock("running"); // stuck, non-terminal; status never advances
    progressOutcome = { kind: "reject" }; // sync-progress channel dead
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderWaiting();

    // Not yet — the backstop has not elapsed and stalled is unknowable.
    expect(
      screen.queryByTestId("wizard-sync-interrupted"),
    ).not.toBeInTheDocument();

    // Advance past RETRY_THRESHOLD_MS (15 min) with the status frozen.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16 * 60_000);
    });

    const banner = screen.getByTestId("wizard-sync-interrupted");
    expect(banner).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /retry sync/i }),
    ).toBeInTheDocument();
    // Neutral copy applies to the backstop path too.
    expect(
      within(banner).getByText(/taking longer than expected/i),
    ).toBeInTheDocument();
    warnSpy.mockRestore();
  });

  // F-3 — during a `failed_retry` backoff the queue auto-retries; the manual
  // Retry is SUPPRESSED (a re-POST would insert a duplicate stitch — the
  // idempotency index excludes failed_retry) and the copy relabels honestly.
  //
  // 2026-09-24 — a LIVE channel reporting failed_retry is the server saying a
  // job is still in flight, so no banner renders at all (the Retry is
  // suppressed more strongly than before). The relabel still applies when the
  // banner comes up because the channel went dark after reporting failed_retry,
  // which the second half of this test drives.
  it("suppresses the manual Retry during a failed_retry backoff", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: {
        jobStatus: "failed_retry",
        stalled: false,
        memberProgress: MEMBERS_3,
      },
    };
    await renderWaiting();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16 * 60_000);
    });

    // Live channel, job in flight: no banner, no Retry, however long.
    expect(
      screen.queryByTestId("wizard-sync-interrupted"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /retry sync/i }),
    ).not.toBeInTheDocument();

    // The channel goes dark. The last known status is still failed_retry, and
    // with no in-flight evidence the backstop comes up after its patience.
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    progressOutcome = { kind: "reject" };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16 * 60_000);
    });

    // The banner is up, but relabeled to the auto-retry copy …
    expect(screen.getByTestId("wizard-sync-interrupted")).toBeInTheDocument();
    expect(
      screen.getByTestId("wizard-sync-auto-retrying"),
    ).toBeInTheDocument();
    // … and the manual Retry CTA is GONE (RED without F-3 — the enabled button
    // would let a click insert a SECOND in-flight stitch).
    expect(
      screen.queryByRole("button", { name: /retry sync/i }),
    ).not.toBeInTheDocument();

    // No retry re-POST is even possible — only the single mount kickoff exists.
    const posts = fetchSpy.mock.calls.filter(
      (c) =>
        String(c[0]).includes("/api/keys/sync") &&
        (c[1] as RequestInit | undefined)?.method === "POST",
    );
    expect(posts).toHaveLength(1);
    warnSpy.mockRestore();
  });

  // F-2 — a 2xx retry drops the banner, KEEPS the live per-key panel, and does
  // not immediately re-fire the backstop on the deduped `computing` status.
  it("clears the backstop on retry without wiping the panel", async () => {
    installWaitingMock("computing");
    // stalled:false + populated members, so the panel is populated. The
    // channel then goes dark (2026-09-24: while it says a job is running the
    // backstop does not fire at all), so the banner fires via the SF-1
    // backstop (status unchanged, no in-flight evidence).
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: false, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();
    expect(screen.getByTestId("wizard-member-progress")).toBeInTheDocument();
    expect(
      screen.queryByTestId("wizard-sync-interrupted"),
    ).not.toBeInTheDocument();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    progressOutcome = { kind: "reject" };

    // Past 15min → the backstop fires.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16 * 60_000);
    });
    const retry = screen.getByRole("button", { name: /retry sync/i });
    expect(retry).toBeInTheDocument();

    // Click retry (2xx).
    await act(async () => {
      fireEvent.click(retry);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // Banner GONE (clock reset + stallBackstop cleared) …
    expect(
      screen.queryByTestId("wizard-sync-interrupted"),
    ).not.toBeInTheDocument();
    // F-2b — the retry must ALSO reset the MOUNT patience clock, not just the
    // SF-1 backstop clock. Without that reset, `elapsedMs` is still past
    // RETRY_THRESHOLD_MS, so as the amber banner drops the red Error-severity
    // "taking much longer / leave this page" block instantly re-appears (and
    // persists on the deduped `computing` status) — replacing the reassuring
    // retry with the scariest copy in the flow. It must be absent post-retry.
    expect(
      screen.queryByText(/you can leave this page and come back/i),
    ).not.toBeInTheDocument();
    // … the live per-key panel is NOT wiped …
    expect(screen.getByTestId("wizard-member-progress")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("member-progress-1")).getByText("Successful"),
    ).toBeInTheDocument();

    // … and the backstop does NOT immediately re-fire on the deduped `computing`
    // status shortly after (the 15-min window restarted).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(
      screen.queryByTestId("wizard-sync-interrupted"),
    ).not.toBeInTheDocument();
    warnSpy.mockRestore();
  });

  // F-1 — a stuck composite at >=15min shows EXACTLY the amber recoverable
  // banner, never ALSO the red Error-severity "much longer / leave this page"
  // block (contradicting severity stacked in one viewport).
  it("suppresses the red 'leave this page' block when the amber banner is up", async () => {
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: true, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();
    // Past RETRY_THRESHOLD_MS — both the red showRetry block and the amber
    // banner would otherwise fire (both keyed on 15 min).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16 * 60_000);
    });

    // The amber recoverable banner is up …
    expect(screen.getByTestId("wizard-sync-interrupted")).toBeInTheDocument();
    // … and the red "leave this page" Error block is suppressed (RED without
    // the F-1 suppression: both render, two contradicting banners).
    expect(
      screen.queryByText(/you can leave this page and come back/i),
    ).not.toBeInTheDocument();
  });

  // SF-1 / RT-1 — the backstop keys off computation_status UNCHANGED, not raw
  // elapsed: a genuine status change (e.g. a re-stitch resetting analytics)
  // RESETS the stall clock, so the backstop does not fire on a still-progressing
  // job even well past 15 minutes of total elapsed time.
  it("does not fire the backstop when computation_status keeps advancing", async () => {
    let dynamicStatus = "pending";
    statusPollCount = 0;
    currentClientFactory = () => ({
      from: () => ({
        select: (cols: string) => {
          if (cols === "computation_status, computed_at") {
            return {
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({ data: null, error: null }),
              }),
            };
          }
          if (cols === "computation_status, computation_error") {
            return {
              eq: () => ({
                maybeSingle: () => {
                  statusPollCount += 1;
                  return Promise.resolve({
                    data: {
                      computation_status: dynamicStatus,
                      computation_error: null,
                    },
                    error: null,
                  });
                },
              }),
            };
          }
          return {
            eq: () => ({
              order: () => ({
                maybeSingle: () =>
                  Promise.resolve({ data: null, error: null }),
              }),
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          };
        },
      }),
    });
    progressOutcome = { kind: "reject" }; // channel dead → only the backstop could fire
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderWaiting();

    // Hold "pending" for ~14 min (under the patience).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14 * 60_000);
    });
    expect(
      screen.queryByTestId("wizard-sync-interrupted"),
    ).not.toBeInTheDocument();

    // The job ADVANCES to "computing" — this resets the stall clock.
    dynamicStatus = "computing";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000); // let a poll pick up the change
    });

    // Another ~14 min elapses (total ~28 min), but the status has only been
    // unchanged for ~14 min since the advance → the backstop must NOT fire.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14 * 60_000);
    });
    expect(
      screen.queryByTestId("wizard-sync-interrupted"),
    ).not.toBeInTheDocument();
    warnSpy.mockRestore();
  });

  // FAIL-OPEN — a rejecting/500 sync-progress fetch never crashes or interrupts.
  it("fails open when the sync-progress fetch rejects (no crash, no interrupted, no panel)", async () => {
    installWaitingMock("computing");
    progressOutcome = { kind: "reject" };
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderWaiting();

    // Component still in the waiting state.
    expect(
      screen.getByRole("heading", {
        name: /stitching your composite track record/i,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("wizard-sync-interrupted")).not.toBeInTheDocument();
    expect(screen.queryByTestId("wizard-member-progress")).not.toBeInTheDocument();

    // Analytics polling is unaffected.
    const before = statusPollCount;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(statusPollCount).toBeGreaterThan(before);
    warnSpy.mockRestore();
  });

  // SINGLE-KEY — PREMISE CHANGED BY 154-08 (TWIN-5), NOT WEAKENED.
  //
  // ⚠️ This case used to assert `progressFetches).toHaveLength(0)` under the
  // title "SINGLE-KEY NEUTRALITY … no new traffic on the single-key path". It
  // was pinning the third of the three `isComposite` gates that, together, left
  // a single-key user with ZERO exits from `waiting_for_complete` — the M1 half
  // of the 2026-08-04 stall (154-INVESTIGATION.md). 154-04 widened
  // `sync-progress/route.ts` so a single-key job reports its status; this
  // client gate is why that widened answer reached no screen. "No new traffic"
  // was the cost being paid, and what it bought was a screen the user could not
  // leave.
  //
  // What is UNCHANGED and asserted here as the other half: the per-key panel
  // stays composite-only. A single-key strategy has no members, the route
  // returns `memberProgress: []` for every non-stitch job, and the render gate
  // is still `isComposite && …` — so widening the FETCH did not widen the
  // PANEL, and a rogue body carrying member rows cannot paint one.
  it("issues the sync-progress fetch on a single-key kickoff, surfaces the interrupted state, and still renders no per-key panel", async () => {
    kickoffComposite = false;
    installWaitingMock("computing");
    progressOutcome = {
      kind: "json",
      body: { jobStatus: "running", stalled: true, memberProgress: MEMBERS_3 },
    };
    await renderWaiting();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });

    const progressFetches = fetchSpy.mock.calls.filter((c) =>
      String(c[0]).includes("/sync-progress"),
    );
    expect(
      progressFetches.length,
      "The single-key arm still never asks for the in-flight datum. Widening " +
        "the route (154-04) changes no screen while this gate stands: the " +
        "client does not ask, so the answer does not exist as far as the user " +
        "is concerned.",
    ).toBeGreaterThan(0);

    // The interrupted state the composite arm always had, now reaching the
    // user class that had no other one.
    expect(screen.getByTestId("wizard-sync-interrupted")).toBeInTheDocument();
    // Round-2 review (founder rule: Retry only when the server would act on
    // it). The read says a job is RUNNING, so the resync guard would refuse a
    // Retry; the banner says it may be stuck and renders no Retry control.
    expect(screen.getByTestId("wizard-sync-maybe-stuck")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /retry sync/i }),
    ).not.toBeInTheDocument();

    // …and the per-key panel stays composite-only even though this body carries
    // three member rows.
    expect(screen.queryByTestId("wizard-member-progress")).not.toBeInTheDocument();
  });
});

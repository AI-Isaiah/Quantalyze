/** @vitest-environment jsdom */
/**
 * CHARACTERIZATION — pins the pre-#46 poll-loop behavior.
 * Plan 95-05 (useStrategySyncPoller extraction) must keep this file GREEN WITH
 * ZERO EDITS. Do not update these pins to match new behavior; new behavior is a
 * regression.
 *
 * Scope: the `SyncProgress` status poll loop that `SyncProgress.test.ts` does
 * NOT cover. That sibling pins ONLY the pure `toSyncStatus` mapping; the loop
 * itself — 3s cadence (`setInterval(pollStatus, 3000)`), the 120s cap
 * (`POLL_MAX_ATTEMPTS = 40`), the 30s missing-row grace
 * (`MISSING_ROW_GRACE_POLLS = 10`), the counter reset on re-activation
 * (`pollAttemptsRef.current = 0`), the `onStatusChange` forwarding filter, and
 * the NO-consecutive-error-escalation asymmetry — had ZERO coverage. This file
 * is the Wave-0 blocker that makes 95-05's zero-edit green-diff parity provable.
 *
 * These assertions characterize what the code CURRENTLY does (SyncProgress.tsx),
 * not what it ideally should. They must pass against the UNMODIFIED component.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import {
  SyncProgress,
  type ComputationStatus,
  type EvidenceBaseline,
  type SyncStatus,
} from "./SyncProgress";

// ---------------------------------------------------------------------------
// Supabase client mock.
//
// `SyncProgress` issues two distinct `.from(table).select(...).eq(...).single()`
// chains: `strategies` and `api_keys` (the exchange-name fetch effect). The mock
// dispatches on table name. The poll reads through `readSyncStatus` (Phase 305),
// mocked below: it answers a MUTABLE `analyticsResult` the test drives per-poll
// and bumps a counter so the cadence pins can count poll ticks precisely.
// ---------------------------------------------------------------------------
const mockState = vi.hoisted(() => ({
  analyticsResult: { data: null, error: null } as {
    data: unknown;
    error: unknown;
  },
  analyticsSelectCount: 0,
  /**
   * Phase 167.2 / KCS-18: the answers `/api/strategies/[id]/sync-progress`
   * gives, one per request, in order. An empty queue answers a real read with
   * jobStatus `done`, so a success case that does not care about the job state
   * (PIN 5, PIN 5c) sees "nothing in flight".
   */
  jobAnswers: [] as Array<() => Promise<unknown>>,
  jobReadCount: 0,
}));

/** Phase 167.2 / KCS-18: a sync-progress answer with this body and HTTP status. */
function jobRead(body: unknown, status = 200) {
  return () =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    });
}

/** A real (not degraded) projection read naming this factsheet-chain job status. */
function jobState(jobStatus: string | null) {
  return jobRead({ jobStatus, stalled: false, memberProgress: [] });
}

const fetchMock = vi.fn((url: string) => {
  if (/^\/api\/strategies\/[^/]+\/sync-progress$/.test(url)) {
    mockState.jobReadCount += 1;
    const next = mockState.jobAnswers.shift() ?? jobState("done");
    return next();
  }
  return Promise.reject(new Error(`unexpected fetch ${url}`));
});

// 167.2-REVIEW-SFH M-6: an unreadable job state is captured once per attempt.
const captureToSentryMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: captureToSentryMock }));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          single: () => {
            if (table === "strategies") {
              return Promise.resolve({
                data: { api_key_id: "key-1" },
                error: null,
              });
            }
            if (table === "api_keys") {
              return Promise.resolve({
                data: { exchange: "deribit" },
                error: null,
              });
            }
            throw new Error(`unexpected single on ${table}`);
          },
        }),
      }),
    }),
  }),
}));

// Phase 305: the poll under characterization reads through `readSyncStatus`.
vi.mock("@/lib/sync-status", () => ({
  readSyncStatus: () => {
    mockState.analyticsSelectCount += 1;
    return Promise.resolve(mockState.analyticsResult);
  },
}));

// --- Helpers ---------------------------------------------------------------

/** A present, non-terminal-or-terminal analytics row keyed by DB status. */
function analyticsRow(
  status: string,
  computedAt: string | null = null,
  errorJobId: string | null = null,
) {
  return {
    data: {
      computation_status: status,
      computation_error: null,
      computed_at: computedAt,
      // Phase 166.3.1 / D-05 panel: the writer-stamped job id of the failure.
      computation_error_job_id: errorJobId,
    },
    error: null,
  };
}

/**
 * Phase 166.3.1 / D-05 panel: the pre-enqueue baseline the caller read. Every
 * field is explicit at the call site so a case states exactly which evidence
 * it leaves available.
 */
function baselineOf(
  computedAt: string | null,
  computationStatus: ComputationStatus | null,
  errorJobId: string | null = null,
): EvidenceBaseline {
  return { computedAt, computationStatus, errorJobId };
}

// Phase 167.2 / KCS-02: a synthetic server-written computed_at for a row this
// attempt's job wrote (it differs from a `{ computedAt: null }` baseline).
const T1 = "2026-04-19T12:03:00.000000+00:00";

const baseProps = {
  strategyId: "strat-1",
  lastSyncAt: null,
  syncError: null,
  onRetry: vi.fn(),
};

/**
 * Render the real `SyncProgress`. Returns the RTL `rerender` plus the
 * `onStatusChange` spy so pins can assert forwarded transitions.
 */
function renderPoller(
  syncStatus: SyncStatus,
  evidenceBaseline?: EvidenceBaseline,
  attemptEnqueuedNewJob?: boolean,
) {
  const onStatusChange = vi.fn();
  const { rerender } = render(
    <SyncProgress
      {...baseProps}
      syncStatus={syncStatus}
      onStatusChange={onStatusChange}
      evidenceBaseline={evidenceBaseline}
      attemptEnqueuedNewJob={attemptEnqueuedNewJob}
    />,
  );
  const rerenderStatus = (next: SyncStatus) =>
    rerender(
      <SyncProgress {...baseProps} syncStatus={next} onStatusChange={onStatusChange} />,
    );
  return { onStatusChange, rerenderStatus };
}

/** Advance fake timers inside act so poll promises + setState settle. */
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** How many times `onStatusChange` was called with a specific value. */
function callsWith(spy: ReturnType<typeof vi.fn>, value: string) {
  return spy.mock.calls.filter(([v]) => v === value).length;
}

const POLL_MS = 3000;

beforeEach(() => {
  vi.useFakeTimers();
  mockState.analyticsResult = { data: null, error: null };
  mockState.analyticsSelectCount = 0;
  mockState.jobAnswers = [];
  mockState.jobReadCount = 0;
  captureToSentryMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ===========================================================================
// Task 1 — timing pins (cadence, grace, cap, counter reset)
// ===========================================================================
describe("SyncProgress poll loop — timing (characterization)", () => {
  it("PIN 1 — CADENCE: one strategy_analytics select per 3s tick", async () => {
    renderPoller("computing");
    // Flush mount effects (exchange fetch); the poll interval has not fired yet.
    await tick(0);
    expect(mockState.analyticsSelectCount).toBe(0);

    await tick(POLL_MS);
    expect(mockState.analyticsSelectCount).toBe(1);

    await tick(POLL_MS * 2);
    expect(mockState.analyticsSelectCount).toBe(3);
  });

  it("PIN 2 — MISSING-ROW GRACE: 10 polls tolerated, 11th escalates once", async () => {
    // Moved by Phase 167.2 / KCS-22: a give-up ends the attempt as "no_result", not "error" (the timing is unchanged).
    // A clean read with no row (the expected 'row not yet created' case).
    mockState.analyticsResult = { data: null, error: null };
    const { onStatusChange } = renderPoller("computing");
    await tick(0);

    // Polls 1..10 (SyncProgress.tsx:244 — attempts > 10 is false): silent.
    await tick(POLL_MS * 10);
    expect(callsWith(onStatusChange, "no_result")).toBe(0);

    // Poll 11 (attempts = 11 > MISSING_ROW_GRACE_POLLS): escalates exactly once.
    await tick(POLL_MS);
    expect(callsWith(onStatusChange, "no_result")).toBe(1);
    // KCS-22: the grace give-up names its reason, so the card says "nothing
    // recorded yet" and not the poll-cap sentence.
    expect(onStatusChange.mock.calls).toEqual([["no_result", { stopReason: "missing_row" }]]);
  });

  it("PIN 3 — 120s CAP: 40 polls with a present row never error, 41st does", async () => {
    // Moved by Phase 167.2 / KCS-22: a give-up ends the attempt as "no_result", not "error" (the timing is unchanged).
    // A present, non-terminal row so the grace path (:243) never fires and the
    // ONLY escalation source is the outer cap (:216).
    mockState.analyticsResult = analyticsRow("computing");
    const { onStatusChange } = renderPoller("computing");
    await tick(0);

    // Polls 1..40 forward "computing" but never escalate (attempts !> 40).
    await tick(POLL_MS * 40);
    expect(callsWith(onStatusChange, "no_result")).toBe(0);
    expect(callsWith(onStatusChange, "computing")).toBe(40);

    // Poll 41 (attempts = 41 > POLL_MAX_ATTEMPTS): escalates before the query,
    // so the select counter does NOT advance on this tick.
    const beforeCount = mockState.analyticsSelectCount;
    await tick(POLL_MS);
    expect(callsWith(onStatusChange, "no_result")).toBe(1);
    expect(onStatusChange.mock.calls.at(-1)).toEqual(["no_result", { stopReason: "poll_cap" }]);
    expect(callsWith(onStatusChange, "error")).toBe(0);
    expect(mockState.analyticsSelectCount).toBe(beforeCount);
  });

  it("PIN 4 — COUNTER RESET: re-activation restarts the attempt counter (:272)", async () => {
    // Moved by Phase 167.2 / KCS-22: a give-up ends the attempt as "no_result", not "error" (the timing is unchanged).
    mockState.analyticsResult = { data: null, error: null };
    const { onStatusChange, rerenderStatus } = renderPoller("computing");
    await tick(0);

    // Drive 5 missing-row polls (attempts 1..5 — below the grace boundary).
    await tick(POLL_MS * 5);
    expect(callsWith(onStatusChange, "no_result")).toBe(0);

    // Go inactive (interval cleared), then active again (pollAttemptsRef = 0).
    rerenderStatus("complete");
    await tick(0);
    rerenderStatus("computing");
    await tick(0);

    // 10 more missing-row polls. If the counter had NOT reset, attempts would
    // run 6..15 and escalate at the 6th tick; a fresh 1..10 stays silent.
    await tick(POLL_MS * 10);
    expect(callsWith(onStatusChange, "no_result")).toBe(0);
  });
});

// ===========================================================================
// Task 2 — semantic pins (forwarding contract, asymmetry, inactivity)
// ===========================================================================
describe("SyncProgress poll loop — forwarding contract (characterization)", () => {
  // Moved by Phase 167.2 / KCS-02: a terminal is forwarded only with this
  // attempt's evidence. Lineage: this pin rendered with no baseline and a row
  // carrying computed_at null, and asserted every DB terminal was forwarded on
  // the first read. That is exactly the previous run's row the gate now drops
  // (PIN 5b). Each row now carries this attempt's evidence (b): a computed_at
  // that differs from a known `{ computedAt: null }` baseline. The mapping it
  // characterizes (toSyncStatus through the forward filter) is unchanged.
  it.each([
    ["computing", "computing"],
    ["complete", "complete"],
    ["complete_with_warnings", "complete_with_warnings"],
    ["failed", "error"],
  ])(
    "PIN 5 — FORWARDED: DB %s maps to onStatusChange(%s)",
    async (dbStatus, uiStatus) => {
      mockState.analyticsResult = analyticsRow(dbStatus, T1);
      const { onStatusChange } = renderPoller("computing", baselineOf(null, null));
      await tick(0);
      await tick(POLL_MS);
      expect(callsWith(onStatusChange, uiStatus)).toBe(1);
    },
  );

  it("PIN 5b — NO-EVIDENCE: with an unknown baseline and no computing read, a terminal is never forwarded (KCS-02)", async () => {
    // The previous run's `complete` row, as the poll reads it for the whole first
    // hop of a resync. Neither piece of evidence exists, so nothing is forwarded
    // and the loop keeps reading.
    mockState.analyticsResult = analyticsRow("complete", T1);
    const { onStatusChange } = renderPoller("computing");
    await tick(0);

    await tick(POLL_MS * 5);
    expect(mockState.analyticsSelectCount).toBe(5);
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("PIN 5c — COMPUTING-ADMITS: one computing read, then complete: computing forwarded, then complete forwarded once (KCS-02)", async () => {
    mockState.analyticsResult = analyticsRow("computing");
    const { onStatusChange } = renderPoller("computing");
    await tick(0);
    await tick(POLL_MS);
    expect(onStatusChange.mock.calls).toEqual([["computing"]]);

    mockState.analyticsResult = analyticsRow("complete");
    await tick(POLL_MS);
    expect(onStatusChange.mock.calls).toEqual([["computing"], ["complete"]]);
  });

  it("PIN 6 — NON-PROPAGATION: DB 'pending' (UI 'idle') is never forwarded", async () => {
    // toSyncStatus('pending') === 'idle', which is NOT in the forward filter
    // (SyncProgress.tsx:259-266) — the caller already primed 'computing'.
    mockState.analyticsResult = analyticsRow("pending");
    const { onStatusChange } = renderPoller("computing");
    await tick(0);

    await tick(POLL_MS * 5);
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("PIN 7 — NO CONSECUTIVE-ERROR ESCALATION: a failed read never escalates early, and runs to the cap", async () => {
    // Moved by Phase 167.2 / KCS-22: a give-up ends the attempt as "no_result", not "error".
    // Moved again by KCS-22: a failed read is not evidence that nothing was
    // recorded (UI-SPEC § State matrix, offline row), so it no longer consumes
    // the missing-row grace; it escalates once at the poll cap (poll 41) as
    // no_result / poll_cap. Lineage: this pin escalated at poll 11, the grace
    // boundary, with the title "consumes grace like a missing row".
    // Load-bearing asymmetry vs the wizard's MAX_CONSECUTIVE_POLL_ERRORS=3
    // (95-RESEARCH Pitfall 6): SyncProgress has NO consecutive-error counter.
    // A Supabase error with data:null reports no status — no immediate
    // escalation, no throw.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockState.analyticsResult = {
      data: null,
      error: { code: "500", message: "boom" },
    };
    const { onStatusChange } = renderPoller("computing");
    await tick(0);

    // 3 consecutive errors — where a =3 consecutive-error rule would trip.
    await tick(POLL_MS * 3);
    expect(onStatusChange).not.toHaveBeenCalled();

    // Still silent right up to the grace boundary (polls 4..10).
    await tick(POLL_MS * 7);
    expect(callsWith(onStatusChange, "no_result")).toBe(0);

    // Poll 11, the grace boundary: a failed read does not end the attempt.
    await tick(POLL_MS);
    expect(onStatusChange).not.toHaveBeenCalled();

    // Polls 12..40: still silent. Poll 41, the cap: escalates exactly once.
    // Moved by the 167.2 review fix round (SFH M-3, lineage): the reason was
    // `poll_cap`; with no clean read in the whole activation it is now
    // `unreadable`, whose copy says the panel could not read the status.
    await tick(POLL_MS * 29);
    expect(onStatusChange).not.toHaveBeenCalled();
    await tick(POLL_MS);
    expect(onStatusChange.mock.calls).toEqual([["no_result", { stopReason: "unreadable" }]]);
    errSpy.mockRestore();
  });

  it("PIN 8 — INACTIVE = NO POLLING: a terminal status never selects analytics", async () => {
    renderPoller("complete");
    await tick(0);
    await tick(30_000);
    expect(mockState.analyticsSelectCount).toBe(0);
  });

  // ═══════════════════════════════════════════════════════════════════════
  // PIN 9 (154-04) — SIBLING REGRESSION for the shared-hook edit.
  //
  // Plan 154-04 changes `useStrategySyncPoller`'s LADDER arm so a clean
  // `{data:null,error:null}` read stops becoming the fabricated status
  // "pending". That hook is shared: this component is its OTHER consumer
  // (interval arm), so the edit reaches here whether or not anyone looked.
  //
  // The shape matters. It is the EXACT shape the ladder fix is about (PIN 2 above
  // drove PGRST116 until Phase 305; the status read answers one shape now):
  // a SUCCESSFUL read (`error: null`) that found nothing. The interval arm has
  // always folded that into the same `if (!data)` grace gate, and it must still
  // do so: nothing forwarded through the grace window, escalation exactly once
  // at the boundary, and NO consecutive-error escalation on the way (the
  // asymmetry vs the wizard that PIN 7 pins for the error-valued shape).
  // ═══════════════════════════════════════════════════════════════════════
  it("PIN 9 — CLEAN ZERO-ROWS: {data:null,error:null} consumes grace unchanged (interval arm, 154-04)", async () => {
    // Moved by Phase 167.2 / KCS-22: a give-up ends the attempt as "no_result", not "error" (the timing is unchanged).
    // The no-row answer with NO error, not a throw.
    mockState.analyticsResult = { data: null, error: null };
    const { onStatusChange } = renderPoller("computing");
    await tick(0);

    // Polls 1..3 — where the wizard's =3 consecutive-error rule would trip if
    // the two facts (absent row vs failed read) were ever conflated.
    await tick(POLL_MS * 3);
    expect(onStatusChange).not.toHaveBeenCalled();

    // Polls 4..10 — still inside the grace window: no status, no escalation.
    await tick(POLL_MS * 7);
    expect(callsWith(onStatusChange, "no_result")).toBe(0);
    expect(onStatusChange).not.toHaveBeenCalled();

    // Poll 11 — the grace boundary, and the ONLY escalation source here.
    await tick(POLL_MS);
    expect(callsWith(onStatusChange, "no_result")).toBe(1);

    // The read DID happen on every tick — otherwise the absences above would be
    // satisfied by a loop that never ran.
    expect(mockState.analyticsSelectCount).toBe(11);
  });
});

// ===========================================================================
// Phase 166.3.1 / D-05 panel (founder, 2026-10-07, "Adapt the panel") —
// KCS-02 evidence (c).
//
// WHY. D-05 makes `computed_at` move ONLY on a successful write: the trigger
// holds it through `computing` and through `failed`. Evidence (b) was 167.2's
// answer to a fast failure (RESEARCH Q1: the bridge moves `computed_at` on the
// failure). Under D-05 that is no longer true, so a Retry whose job fails
// before any handler writes `computing` has neither (a) nor (b) and the panel
// spins to the ~120 s cap. Evidence (c) is the server-written status, or a new
// non-NULL error job id, moving from the pre-enqueue baseline.
//
// WHAT MUST STAY TRUE. KCS-02's reason for existing: the previous run's row
// must never be shown as this attempt's result. An unchanged baseline admits
// nothing, and the WR-03 / KCS-18 job-state checks still gate whatever is
// admitted.
// ===========================================================================
describe("SyncProgress — evidence (c): a changed status or error job id admits a terminal (Phase 166.3.1 / D-05)", () => {
  const T0 = "2026-04-19T11:58:00.000000+00:00";
  const J1 = "00000000-0000-4000-8000-000000000001";
  const J2 = "00000000-0000-4000-8000-000000000002";

  it("FAST-FAIL-FROM-COMPLETE: complete -> failed with computed_at HELD and no computing read is forwarded as Sync failed, long before the cap", async () => {
    // Why this matters (Rule 9): the owner clicked Retry on a green key, the
    // job failed in seconds, and the row says `failed`. D-05 holds computed_at
    // (T0 = T0), so (b) is blind; the panel never saw `computing` (the failure
    // landed between two 3 s polls), so (a) is blind. Without (c) the owner
    // watches a spinner for two minutes beside a database that already knows.
    mockState.analyticsResult = analyticsRow("failed", T0, J2);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "complete"));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(
      onStatusChange.mock.calls,
      "a fast failure under a held computed_at was not answered; the panel would run to the cap",
    ).toEqual([["error", { computationError: null }]]);
    expect(mockState.analyticsSelectCount).toBe(1);
  });

  it("FAST-FAIL-FROM-FAILED: failed -> failed with computed_at HELD and a NEW error job id is forwarded as Sync failed, long before the cap", async () => {
    // Why this matters (Rule 9): the owner retries a failed key and it fails
    // again. Status and computed_at are both unchanged; the ONLY server-written
    // fact that tells this attempt's failure from the old one's is the job id
    // the failing writer stamped (J2, not the baseline's J1).
    mockState.analyticsResult = analyticsRow("failed", T0, J2);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed", J1));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(
      onStatusChange.mock.calls,
      "a failed-to-failed Retry under a held computed_at was not answered; the panel would run to the cap",
    ).toEqual([["error", { computationError: null }]]);
    expect(mockState.analyticsSelectCount).toBe(1);
  });

  it("STATUS-ALONE-IS-EVIDENCE: complete -> failed with NO error job id (a bridge- or reaper-written failure) is still admitted by (c1)", async () => {
    // A failure path that stamps no job id (the pg_cron reaper, a dispatcher
    // level failure) leaves computation_error_job_id NULL. complete -> failed
    // is still a status change, so the fast answer survives; only failed ->
    // failed has nothing to compare (the recorded residue).
    mockState.analyticsResult = analyticsRow("failed", T0, null);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "complete"));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([["error", { computationError: null }]]);
  });

  it("UNCHANGED-BASELINE-HOLDS: failed with the baseline's own status, computed_at and error job id is never forwarded; the cap ends the attempt", async () => {
    // KCS-02's intent, the reason the gate exists: this is the PREVIOUS run's
    // failure, read for the whole first hop of a Retry. Showing it as this
    // attempt's result is the wrong-run bug. If (c) were loosened to "any
    // terminal with a job id" this case goes RED.
    mockState.analyticsResult = analyticsRow("failed", T0, J1);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed", J1));
    await tick(0);

    await tick(POLL_MS * 40);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(mockState.analyticsSelectCount).toBe(40);

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([["no_result", { stopReason: "poll_cap" }]]);
  });

  it("UNCHANGED-COMPLETE-HOLDS: complete with the baseline's own status and computed_at is never forwarded", async () => {
    mockState.analyticsResult = analyticsRow("complete", T0);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "complete"));
    await tick(0);

    await tick(POLL_MS * 5);
    expect(mockState.analyticsSelectCount).toBe(5);
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("NULL-JOB-ID-IS-NOT-EVIDENCE: failed -> failed whose error job id became NULL (the bridge cleared it) admits nothing", async () => {
    // (c2) needs a NON-NULL id that differs. The bridge NULLs the id unless a
    // writer stamped this job's, so a NULL is "no information", not "changed".
    // Treating null !== J1 as a change would show the previous failure as new.
    mockState.analyticsResult = analyticsRow("failed", T0, null);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed", J1));
    await tick(0);

    await tick(POLL_MS * 5);
    expect(mockState.analyticsSelectCount).toBe(5);
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("FIRST-ID-IS-EVIDENCE: failed with no baseline id -> failed with a non-NULL id is forwarded", async () => {
    // The previous failure was bridge-written (no id); this attempt's writer
    // stamped one. NULL -> non-NULL is a change by (c2).
    mockState.analyticsResult = analyticsRow("failed", T0, J2);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed", null));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([["error", { computationError: null }]]);
  });

  it("STATUS-CHANGE-TO-SUCCESS: failed -> complete with computed_at HELD is admitted by (c1), and still waits for the job queue (KCS-18)", async () => {
    mockState.analyticsResult = analyticsRow("complete", T0);
    mockState.jobAnswers = [jobState("pending"), jobState("done")];
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed", J1));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(mockState.jobReadCount).toBe(1);
    expect(onStatusChange).not.toHaveBeenCalled();

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([["complete"]]);
  });

  it("WR03-STILL-HOLDS-FOR-C: an (c)-admitted failure is NOT forwarded while the job route says pending, and is forwarded once it settles", async () => {
    // 167.2-REVIEW WR-03 is unchanged: while this attempt's job is pending the
    // failure cannot be its own (it may be another job's, landing between the
    // baseline read and the enqueue). Control: the next settled answer forwards,
    // so the hold is a hold and not a dead path.
    mockState.analyticsResult = analyticsRow("failed", T0, J2);
    mockState.jobAnswers = [jobState("pending"), jobState("done")];
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed", J1));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(mockState.jobReadCount).toBe(1);
    expect(onStatusChange).not.toHaveBeenCalled();

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([["error", { computationError: null }]]);
  });

  it("ABSENT-ROW-BASELINE: a baseline of an absent row (three NULLs) is a real baseline, so any later row is a change", async () => {
    // First-ever sync of a strategy: no analytics row at baseline time. A
    // fast failure then writes `failed` with computed_at still NULL (D-05
    // holds a NULL OLD value). Status NULL -> failed is the only evidence.
    mockState.analyticsResult = analyticsRow("failed", null, J2);
    const { onStatusChange } = renderPoller("computing", baselineOf(null, null));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([["error", { computationError: null }]]);
  });

  it("UNKNOWN-BASELINE-DISABLES-C: an unknown baseline admits no terminal on a status or job id change, only a computing read", async () => {
    mockState.analyticsResult = analyticsRow("failed", T0, J2);
    const { onStatusChange } = renderPoller("computing", "unknown");
    await tick(0);

    await tick(POLL_MS * 5);
    expect(mockState.analyticsSelectCount).toBe(5);
    expect(onStatusChange).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// Phase 167.2 / KCS-18 — the job-state check before a terminal SUCCESS.
//
// RESEARCH P1: the SQL status bridge keeps a `complete_with_warnings` row at
// that status while the chain's jobs run. When this was written the bridge also
// moved `computed_at` on every hop; since Phase 166.5 only the runner's success
// upsert does, one statement BEFORE its own job is marked `done`. Either way a
// warned strategy's resync can read `complete_with_warnings` with a NEW
// computed_at (KCS-02 evidence b) while a chain job is still `pending`/`running`.
// The analytics row cannot tell that apart from the finished run; the job
// queue can. A success is forwarded only on a readable "nothing in flight".
// ===========================================================================
describe("SyncProgress — a terminal success waits for the job queue (Phase 167.2 / KCS-18)", () => {
  const T0 = "2026-04-19T11:58:00.000000+00:00";

  it("WARNED-ROW-MID-CHAIN: a warned row re-stamped mid-chain is not forwarded while the chain job is pending, then forwarded once it is done", async () => {
    // Baseline: the previous run ended complete_with_warnings at T0. The poll
    // reads the same status at T1 (evidence b holds: the runner's stamp has
    // landed) with the chain job still pending.
    mockState.analyticsResult = analyticsRow("complete_with_warnings", T1);
    mockState.jobAnswers = [jobState("pending"), jobState("done")];
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "complete_with_warnings"));
    await tick(0);

    await tick(POLL_MS);
    expect(mockState.jobReadCount).toBe(1);
    expect(
      onStatusChange,
      "a mid-chain warned row was shown as this attempt's finished result",
    ).not.toHaveBeenCalled();

    // The poll keeps reading, and the next evidenced tick asks the queue again.
    await tick(POLL_MS);
    expect(mockState.analyticsSelectCount).toBe(2);
    expect(mockState.jobReadCount).toBe(2);
    expect(onStatusChange.mock.calls).toEqual([["complete_with_warnings"]]);
  });
});

// ===========================================================================
// Phase 167.2 / KCS-18 — the job-state check fails closed on the claim. Every
// answer that is not a readable "nothing in flight" keeps the panel computing
// (plan 04's poll cap still applies); none of them throws or piles up reads.
// ===========================================================================
describe("SyncProgress — the job-state check fails closed (Phase 167.2 / KCS-18)", () => {
  const T0 = "2026-04-19T11:58:00.000000+00:00";

  /** An evidenced `complete` (computed_at moved from the T0 baseline) under the poll. */
  function renderEvidencedComplete() {
    mockState.analyticsResult = analyticsRow("complete", T1);
    return renderPoller("computing", baselineOf(T0, "complete"));
  }

  function deferredAnswer() {
    let resolve!: (value: unknown) => void;
    const promise = new Promise<unknown>((r) => {
      resolve = r;
    });
    return { answer: () => promise, resolve };
  }

  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("DEGRADED-HOLDS: the route's degraded body (jobStatus null, degraded true) is not a success", async () => {
    // The DEGRADED body carries jobStatus null, which a real read would let
    // through; only `degraded: true` says the queue could not be read.
    const degraded = jobRead({ jobStatus: null, stalled: false, memberProgress: [], degraded: true });
    mockState.jobAnswers = [degraded, degraded, degraded];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS * 3);
    expect(mockState.analyticsSelectCount).toBe(3);
    expect(mockState.jobReadCount).toBe(3);
    expect(onStatusChange, "a degraded read was taken as nothing in flight").not.toHaveBeenCalled();
  });

  it.each([
    ["HTTP-429-HOLDS", 429],
    ["HTTP-500-HOLDS", 500],
  ])("%s: a %i answer is not a success, and the poll continues", async (_name, status) => {
    // A limiter or server answer can carry a JSON body shaped like a real read.
    const refused = jobRead({ jobStatus: "done", stalled: false, memberProgress: [] }, status);
    mockState.jobAnswers = [refused, refused];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS * 2);
    expect(mockState.jobReadCount).toBe(2);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("[SyncProgress]"),
      `HTTP ${status}`,
    );
  });

  it("NON-JSON-HOLDS: a body that fails to parse is not a success, and no throw escapes", async () => {
    const htmlPage = () =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token < in JSON");
        },
      });
    mockState.jobAnswers = [htmlPage, htmlPage];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS * 2);
    expect(mockState.jobReadCount).toBe(2);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an array", []],
    ["null", null],
    ["an object without jobStatus", { stalled: false, memberProgress: [] }],
  ])("NON-OBJECT-HOLDS: %s is not the projection, so it is not a success", async (_name, body) => {
    mockState.jobAnswers = [jobRead(body)];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS);
    expect(mockState.jobReadCount).toBe(1);
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("FETCH-REJECTS-HOLDS: a rejected fetch is not a success, no throw escapes, and it is logged once for the attempt", async () => {
    const rejects = () => Promise.reject(new TypeError("Failed to fetch"));
    mockState.jobAnswers = [rejects, rejects, rejects, rejects];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS * 4);
    expect(mockState.jobReadCount).toBe(4);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("strat-1"),
      "Failed to fetch",
    );
    // 167.2-REVIEW-SFH M-6: captured once for the attempt, tags only.
    expect(captureToSentryMock).toHaveBeenCalledTimes(1);
    expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
      level: "warning",
      tags: { component: "SyncProgress", stage: "job-state-unreadable" },
    });

    // CONTROL: the check was holding the success, not dead. A readable answer
    // on the next tick forwards it.
    await tick(POLL_MS);
    expect(onStatusChange.mock.calls).toEqual([["complete"]]);
  });

  it("NULL-JOB-FORWARDS: jobStatus null (no factsheet-chain job visible) forwards the success", async () => {
    mockState.jobAnswers = [jobState(null)];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS);
    expect(onStatusChange.mock.calls).toEqual([["complete"]]);
  });

  it("FINAL-FAILED-FORWARDS: jobStatus failed_final (the chain has finished) forwards the success", async () => {
    mockState.jobAnswers = [jobState("failed_final")];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS);
    expect(onStatusChange.mock.calls).toEqual([["complete"]]);
  });

  // `pending` is WARNED-ROW-MID-CHAIN's.
  it.each(["running", "failed_retry", "done_pending_children"])(
    "IN-FLIGHT-STATES: jobStatus %s holds the success",
    async (jobStatus) => {
      mockState.jobAnswers = [jobState(jobStatus), jobState(jobStatus)];
      const { onStatusChange } = renderEvidencedComplete();
      await tick(0);

      await tick(POLL_MS * 2);
      expect(mockState.jobReadCount).toBe(2);
      expect(onStatusChange).not.toHaveBeenCalled();
      // A job in flight is a readable answer, not a failure: nothing is logged.
      expect(warnSpy).not.toHaveBeenCalled();
    },
  );

  // Moved by the 167.2 review fix round (167.2-REVIEW WR-03, lineage): this
  // pin was "FAILED-NO-READ: an evidenced failed terminal is forwarded with no
  // sync-progress request", and it pinned the hole. A failure written by
  // ANOTHER job between the baseline read and this attempt's enqueue moves
  // `computed_at` too, so evidence (b) admitted it, and the card said "Sync
  // failed" with another job's reason while this attempt's job sat pending.
  // A failure is now forwarded only when no chain job is in flight: while
  // this attempt's job is pending, the failure cannot be its own.
  it("FAILED-SETTLED-FORWARDS: an evidenced failed terminal is forwarded once the job queue says no chain job is in flight", async () => {
    mockState.analyticsResult = analyticsRow("failed", T1);
    mockState.jobAnswers = [jobState("failed_final")];
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed"));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    // Moved by Phase 167.2 / KCS-22: the failure now carries the row's
    // computation_error (null here). Lineage: `[["error"]]`.
    expect(onStatusChange.mock.calls).toEqual([["error", { computationError: null }]]);
    expect(mockState.jobReadCount).toBe(1);
  });

  it("WR03-FAILED-WHILE-PENDING: a moved computed_at with failed is NOT forwarded while the job route says pending, and the poll continues", async () => {
    mockState.analyticsResult = analyticsRow("failed", T1);
    mockState.jobAnswers = [jobState("pending"), jobState("pending")];
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed"));
    await tick(0);

    await tick(POLL_MS * 2);
    await tick(0);
    expect(mockState.jobReadCount).toBe(2);
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it("WR03-FAILED-UNREADABLE: an unreadable job state holds the failure too (fail closed; the cap still ends the attempt)", async () => {
    mockState.analyticsResult = analyticsRow("failed", T1);
    mockState.jobAnswers = [jobRead({ error: "Too many requests" }, 429)];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed"));
    await tick(0);

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange).not.toHaveBeenCalledWith("error", expect.anything());
    warn.mockRestore();
  });

  it("FAILED-CARRIES-REASON: an evidenced failed row forwards its own computation_error (KCS-22)", async () => {
    mockState.analyticsResult = {
      data: {
        computation_status: "failed",
        computation_error: "Example curated reason.",
        computed_at: T1,
      },
      error: null,
    };
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "failed"));
    await tick(0);

    await tick(POLL_MS);
    // WR-03: forwarded after the job-state read (empty queue answers "done").
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([
      ["error", { computationError: "Example curated reason." }],
    ]);
  });

  it("ONE-IN-FLIGHT: while a sync-progress request has not answered, the next evidenced ticks make no second request", async () => {
    const held = deferredAnswer();
    mockState.jobAnswers = [held.answer];
    const { onStatusChange } = renderEvidencedComplete();
    await tick(0);

    await tick(POLL_MS * 3);
    expect(mockState.analyticsSelectCount).toBe(3);
    expect(mockState.jobReadCount).toBe(1);
    expect(onStatusChange).not.toHaveBeenCalled();

    // The one request answers "nothing in flight": the success goes out once.
    await act(async () => {
      held.resolve({
        ok: true,
        status: 200,
        json: async () => ({ jobStatus: "done", stalled: false, memberProgress: [] }),
      });
    });
    expect(onStatusChange.mock.calls).toEqual([["complete"]]);
  });

  it.each(["unmounts", "leaves computing"])(
    "LATE-RESULT: the panel %s before the request answers, and the answer forwards nothing",
    async (how) => {
      const held = deferredAnswer();
      mockState.jobAnswers = [held.answer];
      const { onStatusChange, rerenderStatus } = renderEvidencedComplete();
      await tick(0);
      await tick(POLL_MS);
      expect(mockState.jobReadCount).toBe(1);

      if (how === "unmounts") cleanup();
      else rerenderStatus("error");

      await act(async () => {
        held.resolve({
          ok: true,
          status: 200,
          json: async () => ({ jobStatus: "done", stalled: false, memberProgress: [] }),
        });
      });
      await tick(0);
      expect(callsWith(onStatusChange, "complete")).toBe(0);
    },
  );
});

describe("SyncProgress — the S2 live region (Phase 167.2 / KCS-03, UI-SPEC § Accessibility)", () => {
  it("LIVE-REGION: the status label is the panel's one polite, atomic live region; the elapsed counter is outside it; the same node persists from syncing to a terminal state", async () => {
    // `unconfirmed` and `no_result` arrive minutes after the click, unprompted,
    // so they must be announced. A region inserted with its text already
    // inside is generally not announced (the 167 IN-01 lesson), so the label
    // node must stay mounted and only its text may change.
    const props = { ...baseProps, onStatusChange: vi.fn() };
    const { container, rerender } = render(<SyncProgress {...props} syncStatus="syncing" />);
    await tick(0);

    const LIVE = '[role="status"], [aria-live]';
    expect(container.querySelectorAll(LIVE)).toHaveLength(1);
    const region = container.querySelector('[role="status"]');
    expect(region).not.toBeNull();
    expect(region?.getAttribute("aria-live")).toBe("polite");
    expect(region?.getAttribute("aria-atomic")).toBe("true");
    expect(region?.textContent).toMatch(/^Fetching trades/);

    // The elapsed counter ticks every second; it must not be read out.
    await tick(2_000);
    const counter = Array.from(container.querySelectorAll("span")).find(
      (el) => el.textContent === "2s",
    );
    expect(counter, "the elapsed counter did not render").toBeDefined();
    expect(region?.contains(counter ?? null)).toBe(false);

    rerender(<SyncProgress {...props} syncStatus="computing" />);
    expect(container.querySelector('[role="status"]')).toBe(region);
    expect(region?.textContent).toBe("Computing analytics...");

    rerender(<SyncProgress {...props} syncStatus="unconfirmed" stopReason="enqueue_bound" />);
    expect(container.querySelector('[role="status"]')).toBe(region);
    expect(region?.textContent).toBe("Sync not confirmed");
    expect(container.querySelectorAll(LIVE)).toHaveLength(1);
  });
});

describe("SyncProgress — the in-flight hints promise no duration (167.2-REVIEW WR-07)", () => {
  // WHY. RESEARCH P2 measured healthy first crawls far longer than this
  // panel's 120 s poll budget (`process_key_long` may run for 30 minutes). The
  // panel used to say "Usually takes 15–30 seconds" and, at 61 s, "Large
  // accounts can take up to 2 minutes": a promise the phase's own evidence
  // contradicts, in the component that then says "stopped checking after 2
  // minutes. The sync may still be running". Hand-typed from the UI-SPEC
  // review-fix row KCS-SLOW, never imported.
  const KCS_SLOW =
    "This panel checks for 2 minutes; the sync may still be running after that.";

  it("NO-DURATION-PROMISE: no estimate before 60 s, the KCS-SLOW line after it, and never a duration the sync is said to take", async () => {
    const { container } = render(
      <SyncProgress {...baseProps} syncStatus="syncing" onStatusChange={vi.fn()} />,
    );
    await tick(0);
    expect(container.textContent).not.toMatch(/Usually takes/);
    expect(container.textContent).not.toContain(KCS_SLOW);

    await tick(61_000);
    expect(container.textContent).toContain(KCS_SLOW);
    // The whole paragraph, not a substring: a sentence added in front of the
    // locked line (the retired "Large accounts can take longer.") must fail.
    const note = Array.from(container.querySelectorAll("p")).find((p) =>
      p.textContent?.includes(KCS_SLOW),
    );
    expect(note?.textContent).toBe(KCS_SLOW);
    expect(container.textContent).not.toContain("Large accounts");
    expect(container.textContent).not.toMatch(/up to 2 minutes/);
    expect(container.textContent).not.toMatch(/taking longer than usual/);
  });
});

describe("SyncProgress — the give-up asks the job queue once before it says \"may still be running\" (167.2-REVIEW-SFH M-3)", () => {
  // WHY. A give-up used to say "The sync may still be running" without asking
  // anything. With an unknown baseline only a `computing` read can admit a
  // terminal, so a job that failed before any handler wrote `computing`
  // reached the cap and was reported as possibly running while it was
  // `failed_final`. The give-up now reads the job state once: a finished
  // FAILED chain is forwarded as a failure; anything else keeps its reason.
  it("GIVEUP-FAILED-FINAL: the cap with the job queue saying failed_final forwards a failure, not no_result", async () => {
    mockState.analyticsResult = analyticsRow("computing");
    // 167.2-REVIEW-SFH-R2 R2-L2: the attempt enqueued a NEW job, so the
    // failed chain is its own.
    const { onStatusChange } = renderPoller("computing", undefined, true);
    await tick(0);
    await tick(POLL_MS * 40);
    mockState.jobAnswers = [jobState("failed_final")];
    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls.at(-1)).toEqual(["error", { computationError: null }]);
    expect(callsWith(onStatusChange, "no_result")).toBe(0);
  });

  it("R2-L2-NO-NEW-JOB: at the cap, a failed_final chain is NOT this attempt's when the enqueue queued nothing new (duplicate / queued:false): no_result, never Sync failed", async () => {
    mockState.analyticsResult = analyticsRow("computing");
    const { onStatusChange } = renderPoller("computing", undefined, false);
    await tick(0);
    await tick(POLL_MS * 40);
    mockState.jobAnswers = [jobState("failed_final")];
    await tick(POLL_MS);
    await tick(0);
    expect(callsWith(onStatusChange, "error")).toBe(0);
    expect(onStatusChange.mock.calls.at(-1)).toEqual(["no_result", { stopReason: "poll_cap" }]);
  });

  it("R2-L3-CAPTURE: a give-up with no clean read in the whole attempt is captured (tags only)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mockState.analyticsResult = { data: null, error: { message: "synthetic JWT expired" } };
      renderPoller("computing", undefined, true);
      await tick(0);
      await tick(POLL_MS * 41);
      await tick(0);
      expect(captureToSentryMock).toHaveBeenCalledWith(expect.any(Error), {
        level: "warning",
        tags: { component: "SyncProgress", stage: "poll-unreadable" },
      });
      expect(JSON.stringify(captureToSentryMock.mock.calls)).not.toContain("strat-1");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("GIVEUP-IN-FLIGHT: the cap with the job still running keeps no_result / poll_cap, once", async () => {
    mockState.analyticsResult = analyticsRow("computing");
    const { onStatusChange } = renderPoller("computing");
    await tick(0);
    await tick(POLL_MS * 40);
    mockState.jobAnswers = [jobState("running")];
    await tick(POLL_MS * 3);
    await tick(0);
    expect(callsWith(onStatusChange, "no_result")).toBe(1);
    expect(onStatusChange.mock.calls.at(-1)).toEqual(["no_result", { stopReason: "poll_cap" }]);
    // One give-up read, however many ticks fire while it is out.
    expect(mockState.jobReadCount).toBe(1);
  });
});

// ===========================================================================
// Phase 166.5 / SFH-4 — the panel's terminal evidence after the bridge stopped
// writing `computed_at`.
//
// THE PREMISE THESE PIN. Before 166.5 the status bridge re-stamped
// `computed_at` on a chain's last hop, which supplied evidence (b) for a Sync-now
// whose panel never read `computing`. Since 166.5 only the analytics runner
// moves the column, in the SAME upsert as the terminal status
// (`analytics_runner.py` `_mark_complete`, composite `headline_payload` in
// `job_worker.py`). A real finish of THIS sync therefore still carries (b):
//   * it is STATE, not an edge. The stamp stays on the row, so a finish that
//     lands between two 3 s polls is seen by the next one. Nothing here needs the
//     panel to have caught `computing`.
//   * a chain that reaches a terminal `complete` WITHOUT the runner's write (the
//     process_key_long tail enqueue blip, a side-only finish) is exactly a chain
//     that did not recompute; the panel must not call it "Up to date", and the
//     cap ends it as `no_result`.
// No replacement signal is needed, and none was added. Neuter to redden the
// first case: drop the `computed_at` comparison from `changed` in
// SyncProgress.tsx.
// ===========================================================================
describe("SyncProgress — the runner's computed_at stamp is the evidence of a real finish (Phase 166.5 / SFH-4)", () => {
  const T0 = "2026-04-19T11:58:00.000000+00:00";

  it("FINISH-BETWEEN-POLLS: a warned row whose status never changes is admitted by the runner's moved computed_at, with no computing read ever", async () => {
    // Poll 1 reads the previous run's row (nothing changed yet). The chain then
    // finishes between polls: the runner's single upsert moves computed_at and
    // leaves the status at complete_with_warnings. Poll 2 must forward it.
    mockState.analyticsResult = analyticsRow("complete_with_warnings", T0);
    const { onStatusChange } = renderPoller(
      "computing",
      baselineOf(T0, "complete_with_warnings"),
    );
    await tick(0);

    await tick(POLL_MS);
    expect(mockState.analyticsSelectCount).toBe(1);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(mockState.jobReadCount).toBe(0);

    mockState.analyticsResult = analyticsRow("complete_with_warnings", T1);
    await tick(POLL_MS);
    await tick(0);
    expect(mockState.analyticsSelectCount).toBe(2);
    expect(onStatusChange.mock.calls).toEqual([["complete_with_warnings"]]);
  });

  it("NO-RUNNER-WRITE-NO-TERMINAL: a complete row with an UNMOVED computed_at is never called this sync's result, even with the queue settled; the cap ends it as no_result", async () => {
    // The shape of a chain that ended without a recompute (e.g. a tail enqueue
    // that failed after process_key_long, or a side-only finish): the bridge may
    // resolve the row to `complete`, but no runner wrote metrics, so the date is
    // the previous run's. "Up to date" would be a claim nothing earned.
    mockState.analyticsResult = analyticsRow("complete", T0);
    const { onStatusChange } = renderPoller("computing", baselineOf(T0, "complete"));
    await tick(0);

    await tick(POLL_MS * 40);
    expect(mockState.analyticsSelectCount).toBe(40);
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(mockState.jobReadCount, "no evidence, so the queue is never even asked").toBe(0);

    await tick(POLL_MS);
    await tick(0);
    expect(onStatusChange.mock.calls).toEqual([["no_result", { stopReason: "poll_cap" }]]);
  });
});

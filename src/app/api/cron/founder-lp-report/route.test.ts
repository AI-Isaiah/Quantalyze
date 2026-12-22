import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * Phase 18 / LP-01 + LP-02 — Vitest test scaffold for the founder LP report cron.
 *
 * Coverage (10+ test cases per Adversarial revisions B1/B4/W1/W5/Grok-W4/Grok-W5):
 *
 *   1.  401 on missing Authorization (W5: auth FIRST, before any side effect)
 *   2.  401 on wrong CRON_SECRET
 *   3.  Happy path — fetches PDF with x-internal-token + AbortSignal,
 *       sends Resend email with PDF attachment (B4 + Grok W4)
 *   4.  Grok W5 — Supabase publication precheck short-circuits when status='active'
 *   5.  Every failure raises one `lp_report_failed` founder alert with a fixed
 *       reason and sends no mail (Phase 304)
 *   6.  W1 — 503 retry-once with Retry-After honor, then alert on 2nd 503
 *
 * The route module also expects to handle:
 *   - Vercel cron does NOT pass x-correlation-id → fresh UUID per tick (W2)
 *   - Native fetch() only (no axios per CLAUDE.md banned-packages)
 */

// getCorrelationId reads request-scoped state via the async next/server header
// helper, which is unavailable when invoking a route handler directly in tests.
// Mock the helper to return a deterministic UUID per test run.
vi.mock("@/lib/correlation-id", () => ({
  CORRELATION_HEADER: "x-correlation-id",
  getCorrelationId: vi.fn().mockResolvedValue("11111111-1111-1111-1111-111111111111"),
}));

// Sentry — the route must not capture on its own: the founder alert is the only
// report of a failure.
const captureExceptionMock = vi.fn();
vi.mock("@sentry/nextjs", () => ({
  captureException: captureExceptionMock,
}));

// The founder-alert helper. `true` is Sentry's 2xx.
const sendAlertMock = vi.fn<(alert: unknown) => Promise<boolean>>();
vi.mock("@/lib/founder-alert", () => ({
  sendFounderAlert: (alert: unknown) => sendAlertMock(alert),
}));

/** The mocked `getCorrelationId` value. */
const CID = "11111111-1111-1111-1111-111111111111";

// Resend SDK — the route instantiates `new Resend(KEY)` and calls `.emails.send`.
// `sendMock` is shared across all instantiations so each test can configure
// per-call resolutions. Uses a real class so `new Resend(...)` resolves.
const sendMock = vi.fn();
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

// Supabase admin — Grok W5 publication precheck.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));
import { createAdminClient } from "@/lib/supabase/admin";

const ENV_BACKUP = { ...process.env };

function buildAuthorizedRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/cron/founder-lp-report", {
    method: "GET",
    headers: { authorization: "Bearer test-secret" },
  });
}

function buildUnauthRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost:3000/api/cron/founder-lp-report", {
    method: "GET",
    headers,
  });
}

/** Mock Supabase chain returning a strategy at status='published' + analytics complete. */
function mockSupabasePublishedHappy() {
  const single = vi.fn().mockResolvedValue({
    data: {
      id: "00000000-0000-0000-0000-000000000001",
      status: "published",
      strategy_analytics: { computation_status: "complete" },
    },
    error: null,
  });
  const eq = vi.fn().mockReturnValue({ single });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });
  vi.mocked(createAdminClient).mockReturnValue({ from } as never);
  return { single, eq, select, from };
}

/** Mock Supabase chain returning a strategy still at status='active' (Grok W5). */
function mockSupabaseStillActive() {
  const single = vi.fn().mockResolvedValue({
    data: {
      id: "00000000-0000-0000-0000-000000000001",
      status: "active",
      strategy_analytics: { computation_status: "complete" },
    },
    error: null,
  });
  const eq = vi.fn().mockReturnValue({ single });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });
  vi.mocked(createAdminClient).mockReturnValue({ from } as never);
  return { single, eq, select, from };
}

/**
 * Helper: build a Response-like mock for the internal factsheet fetch.
 *
 * Phase 18 / R6 — body must clear the cron's MIN_PDF_BYTES (1024) guard
 * so the success-path tests don't trip the empty-PDF bailout.
 */
const HAPPY_PDF_BYTES = 4096;
function pdfResponseOk(): Response {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: new Headers(),
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(HAPPY_PDF_BYTES)),
  } as unknown as Response;
}

/** Phase 18 / R6 — under-1KB body to exercise the empty-PDF guard. */
function pdfResponseTooSmall(bytes = 512): Response {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: new Headers(),
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(bytes)),
  } as unknown as Response;
}

/** Phase 18 / R7 — over-25MB body to exercise the max-PDF guard. */
function pdfResponseTooLarge(bytes = 26_000_000): Response {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: new Headers(),
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(bytes)),
  } as unknown as Response;
}

function pdfResponseStatus(status: number, statusText = "Error", headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers: new Headers(headers),
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
  } as unknown as Response;
}

describe("GET /api/cron/founder-lp-report", () => {
  beforeEach(() => {
    captureExceptionMock.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: "msg_test" } });
    sendAlertMock.mockReset();
    sendAlertMock.mockResolvedValue(true);
    vi.mocked(createAdminClient).mockReset();

    process.env.CRON_SECRET = "test-secret";
    process.env.RESEND_API_KEY = "test-resend";
    process.env.FOUNDER_LP_STRATEGY_ID = "00000000-0000-0000-0000-000000000001";
    process.env.FOUNDER_LP_REPORT_TO = "founder@example.com";
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.PLATFORM_NAME = "Quantalyze";
    process.env.PLATFORM_EMAIL = "noreply@example.com";
    process.env.INTERNAL_API_TOKEN = "test-internal-token";

    // Default Supabase mock — happy path. Tests that need otherwise overwrite.
    mockSupabasePublishedHappy();

    // Default global fetch mock — replaced per-test as needed.
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    process.env = { ...ENV_BACKUP };
    vi.unstubAllGlobals();
  });

  it("returns 401 on missing Authorization header (W5: auth FIRST)", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    const res = await GET(buildUnauthRequest());
    expect(res.status).toBe(401);
    // Auth FIRST — no fetch, no Resend, no Supabase touched.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 401 on wrong CRON_SECRET", async () => {
    const { GET } = await import("./route");
    const req = new NextRequest("http://localhost:3000/api/cron/founder-lp-report", {
      method: "GET",
      headers: { authorization: "Bearer wrong" },
    });
    const res = await GET(req);
    expect(res.status).toBe(401);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("happy path: fetches PDF with x-internal-token + AbortSignal, sends Resend with PDF attachment (B4 + Grok W4)", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchSpy.mockResolvedValueOnce(pdfResponseOk());

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.correlation_id).toBe("11111111-1111-1111-1111-111111111111");
    expect(json.strategy_id).toBe("00000000-0000-0000-0000-000000000001");
    expect(json.pdf_bytes).toBe(HAPPY_PDF_BYTES);

    // fetch called with the correct URL + headers (B4: x-internal-token).
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledOptions] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe("http://localhost:3000/api/factsheet/00000000-0000-0000-0000-000000000001/pdf");
    const headers = calledOptions.headers as Record<string, string>;
    expect(headers["x-correlation-id"]).toBe("11111111-1111-1111-1111-111111111111");
    expect(headers["x-internal-token"]).toBe("test-internal-token");
    // Grok W4: AbortSignal present.
    expect(calledOptions.signal).toBeDefined();
    expect((calledOptions.signal as AbortSignal).constructor.name).toBe("AbortSignal");

    // Resend send: success email with attachment.
    expect(sendMock).toHaveBeenCalledTimes(1);
    const sendArgs = sendMock.mock.calls[0][0] as Record<string, unknown>;
    const attachments = sendArgs.attachments as Array<{ content: unknown; contentType: string }>;
    expect(attachments).toHaveLength(1);
    expect(attachments[0].contentType).toBe("application/pdf");
    expect(Buffer.isBuffer(attachments[0].content)).toBe(true);

    // No failure path triggered.
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("D-11: the success email's month label is the helper's `Oct 2026`, in the subject, the body and the PDF filename", async () => {
    // Only Date is faked: the route's withTimeout / retry timers must stay real.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-21T09:15:00Z"));
    try {
      const { GET } = await import("./route");
      const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
      fetchSpy.mockResolvedValueOnce(pdfResponseOk());

      const res = await GET(buildAuthorizedRequest());
      expect(res.status).toBe(200);

      expect(sendMock).toHaveBeenCalledTimes(1);
      const sendArgs = sendMock.mock.calls[0][0] as Record<string, unknown>;
      // Hand-typed expectations, never produced by formatMonth itself.
      expect(sendArgs.subject).toBe("Founder LP report \u2014 Oct\u00a02026");
      expect(String(sendArgs.html)).toContain("Oct\u00a02026");
      expect(String(sendArgs.html)).not.toContain("October 2026");
      const attachments = sendArgs.attachments as Array<{ filename: string }>;
      expect(attachments[0].filename).toBe("founder-lp-Oct-2026.pdf");
    } finally {
      vi.useRealTimers();
    }
  });

  it("Grok W5: Supabase precheck short-circuits when status='active' (no fetch, founder alert raised)", async () => {
    mockSupabaseStillActive();
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.ok).toBe(false);
    expect(json.error_class).toBe("StrategyNotReady");
    expect(String(json.error_message)).toContain("status='active'");

    // Precheck short-circuits BEFORE the factsheet fetch.
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(sendAlertMock).toHaveBeenCalledTimes(1);
    expect(sendMock).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------
  // Phase 304 — a failure is one founder alert and no mail
  // -------------------------------------------------------------------

  const stubFetch = (res: Response) =>
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(res);

  it.each([
    {
      name: "a config error",
      reason: "ConfigError",
      setup: () => {
        delete process.env.FOUNDER_LP_STRATEGY_ID;
      },
    },
    {
      name: "an unready strategy",
      reason: "StrategyNotReady",
      setup: () => {
        mockSupabaseStillActive();
      },
    },
    {
      name: "a failed fetch",
      reason: "UnknownError",
      setup: () => {
        stubFetch(pdfResponseStatus(404, "Not Found"));
      },
    },
    {
      name: "an empty PDF",
      reason: "PdfTooSmall",
      setup: () => {
        stubFetch(pdfResponseTooSmall());
      },
    },
    {
      name: "an outsize PDF",
      reason: "PdfTooLarge",
      setup: () => {
        stubFetch(pdfResponseTooLarge());
      },
    },
  ])(
    "$name raises lp_report_failed with the run's correlation id and $reason",
    async ({ reason, setup }) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      setup();
      const { GET } = await import("./route");

      const res = await GET(buildAuthorizedRequest());

      expect(res.status).toBe(500);
      expect(sendAlertMock.mock.calls).toStrictEqual([
        [{ kind: "lp_report_failed", correlation_id: CID, reason }],
      ]);
      expect(sendMock).not.toHaveBeenCalled();
      expect(captureExceptionMock).not.toHaveBeenCalled();
    },
  );

  it("a success send that hangs raises lp_report_failed with AlertTimeout", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      stubFetch(pdfResponseOk());
      sendMock.mockReturnValueOnce(new Promise(() => {}));
      const { GET } = await import("./route");

      const pending = GET(buildAuthorizedRequest());
      await vi.advanceTimersByTimeAsync(16_000);
      const res = await pending;

      expect(res.status).toBe(500);
      expect(sendAlertMock.mock.calls).toStrictEqual([
        [{ kind: "lp_report_failed", correlation_id: CID, reason: "AlertTimeout" }],
      ]);
      // The one send is the report itself.
      expect(sendMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an error class outside the fixed set is reported as UnknownError", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new TypeError("fetch failed"),
    );
    const { GET } = await import("./route");

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    // The response keeps the raw class; only the alert is narrowed.
    expect(json.error_class).toBe("TypeError");
    expect(sendAlertMock.mock.calls).toStrictEqual([
      [{ kind: "lp_report_failed", correlation_id: CID, reason: "UnknownError" }],
    ]);
  });

  it("a database message in the failure never reaches the alert", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "PLANTED-DB-MESSAGE permission denied for table x" },
    });
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    vi.mocked(createAdminClient).mockReturnValue({ from } as never);
    const { GET } = await import("./route");

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    // The response still carries it, so the plant did reach the route.
    expect(String(json.error_message)).toContain("PLANTED-DB-MESSAGE");
    expect(sendAlertMock.mock.calls).toStrictEqual([
      [
        {
          kind: "lp_report_failed",
          correlation_id: CID,
          reason: "StrategyNotReady",
        },
      ],
    ]);
  });

  it("an inbound correlation id that is not a uuid is replaced, in the response and the alert alike", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // `getCorrelationId` passes any well-formed inbound header through, and the
    // alert accepts a uuid only.
    const { getCorrelationId } = await import("@/lib/correlation-id");
    vi.mocked(getCorrelationId).mockResolvedValueOnce("manual:rerun-1");
    mockSupabaseStillActive();
    const { GET } = await import("./route");

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    const sent = sendAlertMock.mock.calls[0][0] as { correlation_id: string };
    expect(sent.correlation_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(json.correlation_id).toBe(sent.correlation_id);
  });

  it("a refused alert still answers 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendAlertMock.mockResolvedValue(false);
    mockSupabaseStillActive();
    const { GET } = await import("./route");

    const res = await GET(buildAuthorizedRequest());

    expect(res.status).toBe(500);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(false);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("W1: 503 retry — cron retries once with Retry-After honor, then alerts on 2nd 503", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    vi.useFakeTimers();
    try {
      fetchSpy.mockResolvedValueOnce(pdfResponseStatus(503, "Service Unavailable", { "retry-after": "1" }));
      fetchSpy.mockResolvedValueOnce(pdfResponseStatus(503, "Service Unavailable", { "retry-after": "1" }));

      const handlerPromise = GET(buildAuthorizedRequest());
      // Drive the retry-after=1 setTimeout virtually so the test stays sub-second.
      await vi.advanceTimersByTimeAsync(1500);
      const res = await handlerPromise;
      const json = (await res.json()) as Record<string, unknown>;

      expect(res.status).toBe(500);
      expect(json.ok).toBe(false);
      // W1: fetch called TWICE (initial + 1 retry).
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(sendAlertMock).toHaveBeenCalledTimes(1);
      expect(sendMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Pitfall 7: a success-send throw raises the alert and sends no second mail", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchSpy.mockResolvedValueOnce(pdfResponseOk());

    sendMock.mockReset();
    // Success email throws with a multi-KB body — pre-fix the unbounded
    // error_message would have flowed unbounded into the log AND the
    // NextResponse.json body. Round-2 R10 truncation pins error_message to 2KB
    // at the failure-site, so both sinks see the truncated value.
    const longLeak = "network down: " + "x".repeat(5000);
    sendMock.mockRejectedValueOnce(new Error(longLeak));

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.ok).toBe(false);
    // Round-2: error_class derived via err.constructor.name on a plain
    // Error throw — surfaces as 'Error' so the operator runbook sees the
    // exact label. (A future fix that tags Resend send failures as
    // 'ResendError' would land here.)
    expect(json.error_class).toBe("Error");
    // R10: response body's error_message is truncated.
    expect(String(json.error_message).length).toBeLessThanOrEqual(2100);
    expect(String(json.error_message)).toContain("...[truncated]");
    // The success attempt only.
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
  });

  it("ConfigError: missing FOUNDER_LP_STRATEGY_ID returns 500 with one founder alert", async () => {
    delete process.env.FOUNDER_LP_STRATEGY_ID;

    const { GET } = await import("./route");
    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.ok).toBe(false);
    expect(json.error_class).toBe("ConfigError");

    expect(sendAlertMock).toHaveBeenCalledTimes(1);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("D-12 ConfigError: PLATFORM_EMAIL unset reports PLATFORM_EMAIL=false, sends nothing, and raises the founder alert", async () => {
    delete process.env.PLATFORM_EMAIL;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.error_class).toBe("ConfigError");
    expect(String(json.error_message)).toContain("PLATFORM_EMAIL=false");
    // Never sent from an invented address: neither the report nor the alert.
    expect(sendMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    // The alert does not need a sender.
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it("D-12: with PLATFORM_EMAIL set the success send's from is '<name> <PLATFORM_EMAIL>' and the config gate reads PLATFORM_EMAIL=true on a config error", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchSpy.mockResolvedValueOnce(pdfResponseOk());
    const res = await GET(buildAuthorizedRequest());
    expect(res.status).toBe(200);
    const sendArgs = sendMock.mock.calls[0][0] as Record<string, unknown>;
    expect(sendArgs.from).toBe("Quantalyze <noreply@example.com>");

    sendMock.mockClear();
    delete process.env.FOUNDER_LP_STRATEGY_ID;
    const res2 = await GET(buildAuthorizedRequest());
    const json2 = (await res2.json()) as Record<string, unknown>;
    expect(String(json2.error_message)).toContain("PLATFORM_EMAIL=true");
  });

  // -------------------------------------------------------------------
  // Phase 18 / pre-landing review hardening (2026-05-07)
  // -------------------------------------------------------------------

  it("R6: under-1KB PDF body fails with PdfTooSmall — never emails empty PDF", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchSpy.mockResolvedValueOnce(pdfResponseTooSmall(512));

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.ok).toBe(false);
    expect(json.error_class).toBe("PdfTooSmall");
    // Success-email path NEVER fires.
    expect(sendMock).not.toHaveBeenCalled();
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
  });

  it("R7: over-25MB PDF body fails with PdfTooLarge — never emails outsize PDF", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchSpy.mockResolvedValueOnce(pdfResponseTooLarge(26_000_000));

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.ok).toBe(false);
    expect(json.error_class).toBe("PdfTooLarge");
    // Success-email path NEVER fires.
    expect(sendMock).not.toHaveBeenCalled();
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
  });

  it("R1: VERCEL_ENV='preview' short-circuits with 200 + skipped='non-production' (no fetch, no email)", async () => {
    process.env.VERCEL_ENV = "preview";
    vi.resetModules();
    // Round-2 (testing conf 7) — vi.resetModules() invalidates the module
    // cache; the freshly-imported route gets a NEW createAdminClient mock
    // instance. Re-stub it before the route runs so any future reach into
    // Supabase doesn't silently get an unmocked client returning undefined.
    mockSupabasePublishedHappy();
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(json.ok).toBe(false);
    expect(json.skipped).toBe("non-production");
    expect(json.vercel_env).toBe("preview");
    // No side effects on a non-production deploy.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendMock).not.toHaveBeenCalled();
    expect(captureExceptionMock).not.toHaveBeenCalled();
    expect(sendAlertMock).not.toHaveBeenCalled();
  });

  it("T3: Supabase select error branch (RLS denial / network) → StrategyNotReady + founder alert", async () => {
    // Mock the SELECT to error rather than returning a wrong status. Covers
    // the `error || !data` branch in checkFounderStrategyReadiness — without
    // this test, a regression that swallowed the error would land silently.
    const single = vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: "PGRST116 row level security" } });
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });
    vi.mocked(createAdminClient).mockReset();
    vi.mocked(createAdminClient).mockReturnValue({ from } as never);

    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.ok).toBe(false);
    expect(json.error_class).toBe("StrategyNotReady");
    expect(String(json.error_message)).toContain("PGRST116");
    // Network never touched — readiness short-circuit.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendAlertMock).toHaveBeenCalledTimes(1);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("R8 boundary: HTTP-date Retry-After header (parseInt → NaN) falls back to default cap, not infinite wait", async () => {
    vi.useFakeTimers();
    try {
      const { GET } = await import("./route");
      const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
      // Two 503s with HTTP-date Retry-After. parseInt of an HTTP-date is NaN —
      // the route's Number.isFinite gate must catch this and fall back to the
      // numeric default (10s), capped at MAX_RETRY_AFTER_S=20s.
      const httpDate = "Wed, 21 Oct 2026 07:28:00 GMT";
      fetchSpy.mockResolvedValueOnce(
        pdfResponseStatus(503, "Service Unavailable", { "retry-after": httpDate }),
      );
      fetchSpy.mockResolvedValueOnce(
        pdfResponseStatus(503, "Service Unavailable", { "retry-after": httpDate }),
      );

      const handlerPromise = GET(buildAuthorizedRequest());
      // Drive the retry's setTimeout(10s) virtually — no wall-clock wait.
      await vi.advanceTimersByTimeAsync(11_000);
      const res = await handlerPromise;
      const json = (await res.json()) as Record<string, unknown>;

      expect(res.status).toBe(500);
      expect(json.ok).toBe(false);
      // Both fetches happened — the retry path engaged with sane fallback,
      // NOT a NaN-derived setTimeout that would have hung the lambda.
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("R6 boundary: PDF exactly at MIN_PDF_BYTES-1 trips the empty guard; exactly at MIN_PDF_BYTES passes", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    // 1023 bytes — must trip the guard.
    fetchSpy.mockResolvedValueOnce(pdfResponseTooSmall(1023));
    const tooSmall = await GET(buildAuthorizedRequest());
    const tooSmallJson = (await tooSmall.json()) as Record<string, unknown>;
    expect(tooSmall.status).toBe(500);
    expect(tooSmallJson.error_class).toBe("PdfTooSmall");

    // Reset state for the second arm.
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: "msg_test" } });
    captureExceptionMock.mockReset();

    // Exactly 1024 bytes — must pass the guard. Use the full 4096 fixture
    // since `pdfBuffer.length < MIN_PDF_BYTES` is the predicate; >=1024
    // passes. Pin the documented 1024 boundary explicitly so a regression
    // that bumped MIN_PDF_BYTES (or zeroed it) would trip this test.
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      headers: new Headers(),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(1024)),
    } as unknown as Response);
    const ok = await GET(buildAuthorizedRequest());
    const okJson = (await ok.json()) as Record<string, unknown>;
    expect(ok.status).toBe(200);
    expect(okJson.pdf_bytes).toBe(1024);
  });

  it("ConfigError: NEXT_PUBLIC_APP_URL unset in production VERCEL_ENV is rejected early (silent-prod-misconfig)", async () => {
    process.env.VERCEL_ENV = "production";
    delete process.env.NEXT_PUBLIC_APP_URL;
    vi.resetModules();
    mockSupabasePublishedHappy();
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.error_class).toBe("ConfigError");
    expect(String(json.error_message)).toContain("NEXT_PUBLIC_APP_URL=false");
    // Never let a missing prod APP_URL silently fall through to localhost.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("D-06: production VERCEL_ENV with NEXT_PUBLIC_APP_URL on quantalyze.xyz is NOT a ConfigError (PROD's own origin)", async () => {
    // PROD's NEXT_PUBLIC_APP_URL is https://quantalyze.xyz. Before this
    // allow-list carried it, the cron reported APP_URL_ALLOWED=false on every
    // tick and never produced the founder LP report.
    process.env.VERCEL_ENV = "production";
    process.env.NEXT_PUBLIC_APP_URL = "https://quantalyze.xyz";
    vi.resetModules();
    mockSupabasePublishedHappy();
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchSpy.mockResolvedValueOnce(pdfResponseOk());

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(200);
    expect(json.error_class).toBeUndefined();
    expect(String(json.error_message ?? "")).not.toContain("APP_URL_ALLOWED=false");
    // The internal token is forwarded to the allow-listed host.
    const [calledUrl, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(String(calledUrl).startsWith("https://quantalyze.xyz/")).toBe(true);
    expect((init.headers as Record<string, string>)["x-internal-token"]).toBe(
      "test-internal-token",
    );
  });

  it("D-06: production VERCEL_ENV with NEXT_PUBLIC_APP_URL on the retired third-party .com host IS a ConfigError (APP_URL_ALLOWED=false)", async () => {
    // Host built from parts so no retired-domain literal appears in source.
    process.env.VERCEL_ENV = "production";
    process.env.NEXT_PUBLIC_APP_URL = `https://${["quantalyze", "com"].join(".")}`;
    vi.resetModules();
    mockSupabasePublishedHappy();
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;

    const res = await GET(buildAuthorizedRequest());
    const json = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(500);
    expect(json.error_class).toBe("ConfigError");
    expect(String(json.error_message)).toContain("APP_URL_ALLOWED=false");
    // Never forward the internal token to a host outside the allow-list.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("WR-02 cleanup: unhandledRejection listener count returns to baseline after handle() (no leak across invocations)", async () => {
    const { GET } = await import("./route");
    const fetchSpy = globalThis.fetch as ReturnType<typeof vi.fn>;

    const baseline = process.listenerCount("unhandledRejection");
    fetchSpy.mockResolvedValue(pdfResponseOk());

    // Run the handler several times — each invocation registers + removes
    // its own listener. Pre-fix this leaked one listener per invocation,
    // tripping Node's MaxListeners default at 10 and pasting
    // this log prefix across all unrelated unhandled rejections in
    // the same Node process.
    for (let i = 0; i < 5; i++) {
      const res = await GET(buildAuthorizedRequest());
      expect(res.status).toBe(200);
    }

    const after = process.listenerCount("unhandledRejection");
    expect(after).toBe(baseline);
  });
});

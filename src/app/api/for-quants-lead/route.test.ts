import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * `after()` from next/server requires a live Next.js request scope.
 * Vitest can't provide that, so we stub it to run the callback
 * immediately in a fire-and-forget promise. Tests that care whether
 * the side effects completed can `await` the microtask queue; tests
 * that only care about the response status ignore it.
 */
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>(
    "next/server",
  );
  return {
    ...actual,
    /**
     * Production `after()` runs the callback after the response is
     * sent and propagates errors to Vercel error monitoring + Sentry.
     * The route's own try/catch wrappers (route.ts:after callback)
     * are the contract under test — they MUST swallow side-effect
     * failures so the response is never poisoned. Pre-fix, this mock
     * wrapped cb() in its own try/catch, which was redundant AND
     * silenced the route's console.warn so tests couldn't observe
     * whether the inner try/catch ran. G9.B.13 — let exceptions
     * surface here so a regression in the route's resilience is
     * visible to tests instead of being masked by the mock.
     */
    after: (cb: () => void | Promise<void>) => {
      void Promise.resolve().then(() => cb());
    },
  };
});

/**
 * Unit tests for POST /api/for-quants-lead (Sprint 1 Task 1.1).
 *
 * The route is a public, unauthenticated endpoint that accepts Request-a-Call
 * lead submissions from the /for-quants landing page. Each layer is asserted
 * independently:
 *
 *   1. CSRF — rejects missing/invalid Origin headers.
 *   2. Zod validation — rejects missing/short/oversized fields.
 *   3. Service-role insert — happy path writes a row and returns { ok: true }.
 *   4. 429 rate-limit path — the limiter returns { success: false } and the
 *      handler emits a Retry-After header. We mock the limiter directly.
 *   5. 503 admin-init failure — the admin client factory throws and the
 *      handler returns a 503 with the support email.
 *   6. Fire-and-forget side effects — a refused founder alert does not poison
 *      the response.
 */

function makeRequest(
  body: unknown,
  headers: Record<string, string> = {
    origin: "http://localhost:3000",
    "content-type": "application/json",
  },
): NextRequest {
  return new NextRequest("http://localhost:3000/api/for-quants-lead", {
    method: "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const dbState = vi.hoisted(
  (): {
    inserted: Array<Record<string, unknown>>;
    insertShouldFail: boolean;
    /** M-0324: inject a Postgres error CODE on the next insert (e.g. "23505"
     *  unique-violation from for_quants_leads_email_day_uniq) so the route's
     *  idempotent-dedup path can be pinned. */
    insertErrorCode: string | null;
    adminClientShouldThrow: boolean;
    /** audit-2026-05-07 G9.B.7 / migration 115 — capture every
     *  notify-marker update the route makes inside its after()
     *  callback so regression tests can pin attempted/succeeded/error
     *  semantics without touching the production admin client. */
    updates: Array<{ id: string; payload: Record<string, unknown> }>;
    /**
     * Inject a Postgres-shaped response error on the next .update().eq()
     * call. supabase-js does NOT throw on Postgres errors (42703 column
     * missing, 42501 RLS denied, etc.) — it returns `{ error }` on the
     * response object. Pre-fix, the route's `try/catch` around marker
     * writes only caught network throws, so DB-level errors slipped
     * through silently. The test extension consumes one queued error
     * per call so the fix can be pinned end-to-end.
     */
    updateResponseErrorQueue: Array<{ message: string }>;
  } => ({
    inserted: [],
    insertShouldFail: false,
    insertErrorCode: null,
    adminClientShouldThrow: false,
    updates: [],
    updateResponseErrorQueue: [],
  }),
);

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (dbState.adminClientShouldThrow) {
      throw new Error("simulated admin client init failure");
    }
    return {
      from: () => ({
        insert(payload: Record<string, unknown>) {
          if (dbState.insertErrorCode) {
            return {
              select: () => ({
                single: async () => ({
                  data: null,
                  error: {
                    code: dbState.insertErrorCode,
                    message:
                      "duplicate key value violates unique constraint",
                  },
                }),
              }),
            };
          }
          if (dbState.insertShouldFail) {
            return {
              select: () => ({
                single: async () => ({
                  data: null,
                  error: { message: "simulated insert failure" },
                }),
              }),
            };
          }
          dbState.inserted.push(payload);
          return {
            select: () => ({
              single: async () => ({
                data: { id: `lead-${dbState.inserted.length}` },
                error: null,
              }),
            }),
          };
        },
        update(payload: Record<string, unknown>) {
          // audit-2026-05-07 G9.B.7 — return a thenable that resolves
          // on `.eq("id", <leadId>)` so the route's `await admin.from(
          // "for_quants_leads").update({...}).eq("id", leadId)` chain
          // captures the marker write into dbState.updates.
          return {
            eq: (_col: string, leadId: string) => {
              dbState.updates.push({ id: leadId, payload });
              const responseError = dbState.updateResponseErrorQueue.shift();
              if (responseError) {
                return Promise.resolve({ data: null, error: responseError });
              }
              return Promise.resolve({ data: null, error: null });
            },
          };
        },
      }),
    };
  },
}));

// The alert helper is stubbed: true = Sentry took the alert, false = refused.
const sendFounderAlert = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => true),
);
vi.mock("@/lib/founder-alert", () => ({ sendFounderAlert }));

const analyticsState = vi.hoisted(
  (): { captures: number } => ({ captures: 0 }),
);

vi.mock("@/lib/analytics", () => ({
  trackForQuantsEventServer: vi.fn(async () => {
    analyticsState.captures += 1;
  }),
}));

const sentryState = vi.hoisted(
  (): { captures: Array<{ stage: string }> } => ({
    captures: [],
  }),
);

vi.mock("@sentry/nextjs", () => ({
  captureException: (_err: unknown, ctx: { tags: { stage: string } }) => {
    sentryState.captures.push({ stage: ctx.tags.stage });
  },
}));

const rateLimitState = vi.hoisted(
  (): {
    shouldRateLimit: boolean;
    flaggedAlerts: { reason?: string } | null;
    retryAfter: number;
  } => ({
    shouldRateLimit: false,
    flaggedAlerts: null,
    retryAfter: 60,
  }),
);

vi.mock("@/lib/ratelimit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ratelimit")>(
    "@/lib/ratelimit",
  );
  return {
    ...actual,
    checkLimit: vi.fn(async (_limiter: unknown, identifier: string) => {
      if (identifier === "for-quants-lead:flagged-alert" && rateLimitState.flaggedAlerts) {
        return { success: false, retryAfter: 60, ...rateLimitState.flaggedAlerts };
      }
      if (rateLimitState.shouldRateLimit) {
        return { success: false, retryAfter: rateLimitState.retryAfter };
      }
      return { success: true };
    }),
  };
});

const VALID_PAYLOAD = {
  name: "Jane Doe",
  firm: "Acme Quant",
  email: "jane@acme.example",
  preferred_time: "Tue morning PT",
  notes: "Running a market-neutral book on Binance.",
};

describe("POST /api/for-quants-lead", () => {
  beforeEach(() => {
    // PR-2 (2026-05-28): getClientIp now requires VERCEL=1 for x-real-ip
    // to be trusted (defends against header spoofing on self-hosted
    // deploys). The test suite simulates a Vercel-edge request so x-real-ip
    // behavior matches prod.
    process.env.VERCEL = "1";
    dbState.inserted = [];
    dbState.insertShouldFail = false;
    dbState.insertErrorCode = null;
    dbState.adminClientShouldThrow = false;
    dbState.updates = [];
    dbState.updateResponseErrorQueue = [];
    analyticsState.captures = 0;
    rateLimitState.shouldRateLimit = false;
    rateLimitState.flaggedAlerts = null;
    rateLimitState.retryAfter = 60;
    sentryState.captures = [];
    sendFounderAlert.mockReset();
    sendFounderAlert.mockResolvedValue(true);
  });

  /**
   * Helper: drain the microtask queue so fire-and-forget after()
   * callbacks (founder alert + dynamic-imported Sentry capture) have
   * a chance to run before the assertion checks them. Two awaits cover
   * the chained promise (after → import('@sentry/nextjs').then(...)).
   */
  async function flushMicrotasks(): Promise<void> {
    // The chain is: after() → cb-wrapped promise → captureFailure →
    // import('@sentry/nextjs').then(captureException). Each `then`
    // costs one microtask hop; mocked imports add a queueMicrotask
    // step too. Four awaits is comfortably more than enough but
    // cheap — vitest finishes a single test in <100ms either way.
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  describe("happy path", () => {
    it("validates, inserts, and returns 200 with { ok: true } (no internal id leaked, no idempotency_key until PR-5)", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest(VALID_PAYLOAD));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      // D-01/D-02: the client renders success ONLY on `stored`.
      expect(body.status).toBe("stored");
      // The internal lead UUID must NOT be returned to the client.
      expect(body.id).toBeUndefined();
      // G9.B.17 was scoped to return an opaque idempotency_key here,
      // but the red-team specialist (conf 9/10) flagged that without
      // the server-side UNIQUE constraint that lives in PR-5, the
      // token did the OPPOSITE of what its docblock claimed for the
      // only failure mode where idempotency matters (concurrent
      // retries both insert + both email + both receive same token).
      // The token was dropped from the response; PR-5 will re-add it
      // alongside the UNIQUE (lower(email), date_trunc('day',
      // created_at)) constraint that ACTUALLY enforces dedup.
      expect(body.idempotency_key).toBeUndefined();
      expect(dbState.inserted).toHaveLength(1);
      expect(dbState.inserted[0]).toMatchObject({
        name: "Jane Doe",
        firm: "Acme Quant",
        email: "jane@acme.example",
        preferred_time: "Tue morning PT",
        notes: "Running a market-neutral book on Binance.",
      });
    });

    it("M-0324: a 23505 unique-violation returns idempotent 200 { ok: true } and fires NO second founder alert", async () => {
      // After the for_quants_leads_email_day_uniq migration, a same-email/
      // same-day retry hits the unique index and the insert returns 23505. The
      // route must treat that as the SAME idempotent success the original POST
      // returned — NOT a 500 — and crucially must NOT fire a duplicate founder
      // alert (the original submit already raised one). WHY it matters: the
      // whole point of the dedup is to stop network-retries from spamming the
      // founder with duplicate leads + duplicate alerts. Neuter check: drop the
      // route's `insertErr?.code === "23505"` early-return and this 200/0-alert
      // assertion fails (the row falls through to the 500 branch).
      dbState.insertErrorCode = "23505";
      const { POST } = await import("./route");
      const res = await POST(makeRequest(VALID_PAYLOAD));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      // The one path that answers `duplicate`: a request-a-call 23505.
      expect(body.status).toBe("duplicate");
      // No row recorded (the insert was rejected) and no founder alert raised.
      expect(dbState.inserted).toHaveLength(0);
      await flushMicrotasks();
      expect(sendFounderAlert).not.toHaveBeenCalled();
    });

    it("accepts minimal payload without optional fields", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({
          name: "Jane",
          firm: "Acme",
          email: "jane@acme.example",
        }),
      );
      expect(res.status).toBe(200);
      expect(dbState.inserted).toHaveLength(1);
      expect(dbState.inserted[0].preferred_time).toBeNull();
      expect(dbState.inserted[0].notes).toBeNull();
    });

    it("sanitizes source_ip to null when x-forwarded-for is malformed", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest(VALID_PAYLOAD, {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-forwarded-for": "not-an-ip",
        }),
      );
      expect(res.status).toBe(200);
      expect(dbState.inserted[0].source_ip).toBeNull();
    });

    it("writes a valid IPv4 source_ip from x-real-ip", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest(VALID_PAYLOAD, {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-real-ip": "203.0.113.42",
        }),
      );
      expect(res.status).toBe(200);
      expect(dbState.inserted[0].source_ip).toBe("203.0.113.42");
    });
  });

  /**
   * Phase 164.6.6.3.5 DOMAINONE plan 04 (D-01, D-02, D-13) — the contact form's
   * branch, and the `stored` / `duplicate` contract every client keys on.
   */
  const CONTACT_PAYLOAD = {
    source: "contact_form",
    topic: "security",
    name: "Jane Doe",
    email: "Jane@Acme.example",
    message: "I found a way to read another account's keys.",
  };

  describe("contact_form branch (D-02, D-13)", () => {
    it("stores a contact message with its source, topic, empty firm and the message as notes, and answers `stored`", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest(CONTACT_PAYLOAD));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, status: "stored" });
      expect(dbState.inserted).toHaveLength(1);
      expect(dbState.inserted[0]).toMatchObject({
        source: "contact_form",
        topic: "security",
        // D-13: firm is NOT NULL in the table, so an absent firm is stored ''.
        firm: "",
        email: "jane@acme.example",
        notes: "I found a way to read another account's keys.",
      });
    });

    it("stores the reference when given and null when absent", async () => {
      const { POST } = await import("./route");
      await POST(makeRequest({ ...CONTACT_PAYLOAD, reference: "  cid-abc-123  " }));
      await POST(makeRequest({ ...CONTACT_PAYLOAD, email: "b@acme.example" }));
      expect(dbState.inserted[0].reference).toBe("cid-abc-123");
      expect(dbState.inserted[1].reference).toBeNull();
    });

    it("keeps a firm the sender gave", async () => {
      const { POST } = await import("./route");
      await POST(makeRequest({ ...CONTACT_PAYLOAD, firm: "Acme Quant" }));
      expect(dbState.inserted[0].firm).toBe("Acme Quant");
    });

    it("a second identical contact message inserts again and answers `stored` (never deduplicated)", async () => {
      const { POST } = await import("./route");
      const first = await POST(makeRequest(CONTACT_PAYLOAD));
      const second = await POST(makeRequest(CONTACT_PAYLOAD));
      expect((await first.json()).status).toBe("stored");
      expect((await second.json()).status).toBe("stored");
      expect(dbState.inserted).toHaveLength(2);
    });

    it("a 23505 on a contact message is the 500 shape, never `duplicate` (it can only mean the partial index regressed)", async () => {
      dbState.insertErrorCode = "23505";
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { POST } = await import("./route");
        const res = await POST(makeRequest(CONTACT_PAYLOAD));
        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body.status).toBeUndefined();
        expect(body.error).not.toContain("@");
        // The log line names the index so the regression is findable.
        expect(
          errSpy.mock.calls.some((args) =>
            String(args[0]).includes("for_quants_leads_email_day_uniq"),
          ),
        ).toBe(true);
      } finally {
        errSpy.mockRestore();
      }
    });

    it("rejects an empty message with `Enter a message.`", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest({ ...CONTACT_PAYLOAD, message: "   " }));
      expect(res.status).toBe(400);
      expect((await res.json()).fieldErrors.message[0]).toBe("Enter a message.");
      expect(dbState.inserted).toHaveLength(0);
    });

    it("rejects a 2001-character message with `Message is too long` and accepts exactly 2000", async () => {
      const { POST } = await import("./route");
      const over = await POST(
        makeRequest({ ...CONTACT_PAYLOAD, message: "m".repeat(2001) }),
      );
      // The 8 KB body cap is not what rejects it: 2001 + envelope < 8192.
      expect(over.status).toBe(400);
      expect((await over.json()).fieldErrors.message[0]).toBe(
        "Message is too long",
      );
      const at = await POST(
        makeRequest({ ...CONTACT_PAYLOAD, message: "m".repeat(2000) }),
      );
      expect(at.status).toBe(200);
    });

    it("rejects a 201-character reference with `Reference is too long` and accepts exactly 200", async () => {
      const { POST } = await import("./route");
      const over = await POST(
        makeRequest({ ...CONTACT_PAYLOAD, reference: "r".repeat(201) }),
      );
      expect(over.status).toBe(400);
      expect((await over.json()).fieldErrors.reference[0]).toBe(
        "Reference is too long",
      );
      const at = await POST(
        makeRequest({ ...CONTACT_PAYLOAD, reference: "r".repeat(200) }),
      );
      expect(at.status).toBe(200);
    });

    it("rejects a topic outside CONTACT_TOPICS under fieldErrors.topic", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest({ ...CONTACT_PAYLOAD, topic: "billing" }));
      expect(res.status).toBe(400);
      expect((await res.json()).fieldErrors.topic).toBeDefined();
      expect(dbState.inserted).toHaveLength(0);
    });

    it("rejects a missing topic (a contact message always names one)", async () => {
      const { POST } = await import("./route");
      const { topic: _omit, ...noTopic } = CONTACT_PAYLOAD;
      const res = await POST(makeRequest(noTopic));
      expect(res.status).toBe(400);
      expect((await res.json()).fieldErrors.topic).toBeDefined();
    });

    it("rejects an unknown source under fieldErrors.source", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest({ ...CONTACT_PAYLOAD, source: "newsletter" }));
      expect(res.status).toBe(400);
      expect((await res.json()).fieldErrors.source).toBeDefined();
      expect(dbState.inserted).toHaveLength(0);
    });

    // D-56: a password manager can fill the hidden field for a real person, and
    // security and privacy requests arrive here. The message is kept and alerted.
    it("a filled honeypot on a contact message is stored with a mark in front, and alerted", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({ ...CONTACT_PAYLOAD, website: "http://spam.example" }),
      );
      expect(await res.json()).toEqual({ ok: true, status: "stored" });
      expect(dbState.inserted).toHaveLength(1);
      expect(dbState.inserted[0].notes).toBe(
        `[Possible spam: the hidden form field was filled in]\n\n${CONTACT_PAYLOAD.message}`,
      );
      expect(JSON.stringify(dbState.inserted[0])).not.toContain("spam.example");
      await flushMicrotasks();
      expect(sendFounderAlert).toHaveBeenCalledTimes(1);
    });
  });

  describe("request-a-call contract (deploy-window ruling)", () => {
    it("inserts NO source / topic / reference key, so it relies on the column DEFAULT and keeps working before the migration reaches PROD", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest(VALID_PAYLOAD));
      expect((await res.json()).status).toBe("stored");
      const keys = Object.keys(dbState.inserted[0]);
      // Neuter check: setting `source` on the shared payload makes this RED.
      expect(keys).not.toContain("source");
      expect(keys).not.toContain("topic");
      expect(keys).not.toContain("reference");
    });

    it("an explicit source of request_call is still a request-a-call and still sends no source key", async () => {
      const { POST } = await import("./route");
      await POST(makeRequest({ ...VALID_PAYLOAD, source: "request_call" }));
      expect(Object.keys(dbState.inserted[0])).not.toContain("source");
    });

    it("keeps Firm required for a call request", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({ name: "Jane", firm: "  ", email: "jane@acme.example" }),
      );
      expect(res.status).toBe(400);
      expect((await res.json()).fieldErrors.firm[0]).toBe("Firm is required");
    });

    it("a request-a-call body carrying a contact-only field does not store it", async () => {
      const { POST } = await import("./route");
      await POST(
        makeRequest({ ...VALID_PAYLOAD, topic: "security", reference: "x" }),
      );
      const keys = Object.keys(dbState.inserted[0]);
      expect(keys).not.toContain("topic");
      expect(keys).not.toContain("reference");
    });
  });

  describe("required-empty messages (both flows, UI-SPEC)", () => {
    it.each([
      ["request-a-call", { ...VALID_PAYLOAD, name: "", email: "" }],
      ["contact", { ...CONTACT_PAYLOAD, name: "", email: "" }],
    ])("%s: empty name and email read the UI-SPEC sentences", async (_label, body) => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(400);
      const { fieldErrors } = await res.json();
      expect(fieldErrors.name[0]).toBe("Enter your name.");
      expect(fieldErrors.email[0]).toBe("Enter your email address.");
    });
  });

  /** Phase 304: a lead is announced by one Sentry alert, never by email. */
  describe("founder alert (D-11, D-17)", () => {
    function markers(key: string) {
      return dbState.updates.filter((u) => u.id === "lead-1" && key in u.payload);
    }

    it.each([
      ["a request-a-call lead raises lead_request_call", "lead_request_call", VALID_PAYLOAD],
      ["a contact message raises lead_contact_form", "lead_contact_form", CONTACT_PAYLOAD],
    ])("%s with the lead's id", async (_label, kind, payload) => {
      const { POST } = await import("./route");
      await POST(makeRequest(payload));
      await flushMicrotasks();
      expect(sendFounderAlert.mock.calls).toStrictEqual([
        [{ kind, id: "lead-1" }],
      ]);
    });

    it("an unset ADMIN_EMAIL does not suppress the alert", async () => {
      vi.stubEnv("ADMIN_EMAIL", "");
      try {
        const { POST } = await import("./route");
        await POST(makeRequest(VALID_PAYLOAD));
        await flushMicrotasks();
        expect(sendFounderAlert).toHaveBeenCalledTimes(1);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("a refused alert writes notify_attempted_at and the fixed notify_error, never notify_succeeded_at, and the answer is still stored", async () => {
      sendFounderAlert.mockResolvedValue(false);
      const { POST } = await import("./route");
      const res = await POST(makeRequest(VALID_PAYLOAD));
      expect(await res.json()).toEqual({ ok: true, status: "stored" });
      await flushMicrotasks();
      expect(markers("notify_attempted_at")).toHaveLength(1);
      expect(markers("notify_error").map((u) => u.payload)).toEqual([
        { notify_error: "Sentry did not confirm the alert" },
      ]);
      expect(markers("notify_succeeded_at")).toHaveLength(0);
    });

    it("an accepted alert writes notify_attempted_at and no notify_error", async () => {
      const { POST } = await import("./route");
      await POST(makeRequest(VALID_PAYLOAD));
      await flushMicrotasks();
      expect(markers("notify_attempted_at")).toHaveLength(1);
      expect(markers("notify_error")).toHaveLength(0);
      // The helper owns this stamp; the route never writes it.
      expect(markers("notify_succeeded_at")).toHaveLength(0);
    });

    it("nothing the visitor typed is passed to the alert", async () => {
      const { POST } = await import("./route");
      await POST(
        makeRequest({ ...CONTACT_PAYLOAD, firm: "Acme", reference: "cid-ref-0001" }),
      );
      await flushMicrotasks();
      // Strict and whole: an extra key would be a leak to a third party.
      expect(sendFounderAlert.mock.calls).toStrictEqual([
        [{ kind: "lead_contact_form", id: "lead-1" }],
      ]);
    });
  });

  describe("validation", () => {
    it("rejects missing name with 400 + fieldErrors", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({ firm: "Acme", email: "jane@acme.example" }),
      );
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.fieldErrors).toBeDefined();
      // G9.B.16: fieldErrors is an array per field.
      expect(Array.isArray(body.fieldErrors.name)).toBe(true);
      expect(body.fieldErrors.name.length).toBeGreaterThan(0);
      expect(dbState.inserted).toHaveLength(0);
    });

    it("rejects invalid email format", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({
          name: "Jane",
          firm: "Acme",
          email: "not-an-email",
        }),
      );
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.fieldErrors.email[0]).toBeTruthy();
      expect(dbState.inserted).toHaveLength(0);
    });

    it("rejects names longer than 200 chars", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({
          name: "A".repeat(201),
          firm: "Acme",
          email: "jane@acme.example",
        }),
      );
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.fieldErrors.name[0]).toBeTruthy();
    });

    it("rejects notes longer than 2000 chars", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({
          name: "Jane",
          firm: "Acme",
          email: "jane@acme.example",
          notes: "x".repeat(2001),
        }),
      );
      expect(res.status).toBe(400);
    });

    /**
     * G9.B.4 regression — the `wizard_context.step` enum used to only
     * include the API-branch keys (connect_key, sync_preview, metadata,
     * submit). CSV-branch leads (csv_upload, csv_preview, csv_submit)
     * were silently 400'd by Zod. The enum is now sourced from
     * WIZARD_STEP_KEYS which `satisfies readonly WizardStepKey[]` so any
     * future drift fails at typecheck. This test fires every CSV-branch
     * key through the full POST handler to lock the contract end-to-end.
     */
    it("accepts CSV-branch wizard_context.step values (G9.B.4)", async () => {
      const { POST } = await import("./route");
      for (const step of ["csv_upload", "csv_preview", "csv_submit"]) {
        const res = await POST(
          makeRequest({
            ...VALID_PAYLOAD,
            wizard_context: {
              draft_strategy_id: null,
              step,
              wizard_session_id: "sess-1234",
            },
          }),
        );
        expect(res.status, `step=${step}`).toBe(200);
      }
      expect(dbState.inserted).toHaveLength(3);
      expect(dbState.inserted[0].wizard_context).toMatchObject({
        step: "csv_upload",
      });
    });

    /**
     * H-0266 (B9 boundary parity) — wizard_session_id is written verbatim into
     * for_quants_leads.wizard_context (JSONB). Pre-fix the bare min(8).max(64)
     * accepted ANY characters, so an injected `"><script>…` token (28 chars,
     * within the length bounds) was persisted as stored-XSS fuel. The route now
     * constrains it to the alphanumeric/`-`/`_` charset every real producer
     * emits (UUID, "desktop-gate", the `cid-…` fallback — see the G9.B.4 test's
     * "sess-1234" which still passes). Fail-without-fix: pre-regex this returned
     * 200 and the script token landed in the JSONB column.
     */
    it("H-0266: rejects a wizard_session_id with non-alphanumeric chars (XSS token) with 400", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({
          ...VALID_PAYLOAD,
          wizard_context: {
            draft_strategy_id: null,
            step: "metadata",
            wizard_session_id: '"><script>alert(1)</script>x',
          },
        }),
      );
      expect(res.status).toBe(400);
    });

    it("returns 400 for malformed JSON body", async () => {
      const { POST } = await import("./route");
      const req = new NextRequest(
        "http://localhost:3000/api/for-quants-lead",
        {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
          },
          body: "not-json{",
        },
      );
      const res = await POST(req);
      expect(res.status).toBe(400);
    });

    /**
     * G9.B.12 — body size limit. Pre-fix, `await req.json()` ran
     * before the Zod field caps, so an attacker could send a 100MB
     * body and burn Lambda memory before Zod ever rejected it. Now
     * the route reads raw text and rejects > 8KB with 413 before any
     * JSON.parse allocation happens.
     */
    it("rejects bodies larger than 8KB with 413 (G9.B.12)", async () => {
      const { POST } = await import("./route");
      const big = JSON.stringify({
        name: "Jane",
        firm: "Acme",
        email: "jane@acme.example",
        notes: "x".repeat(9000),
      });
      const req = new NextRequest(
        "http://localhost:3000/api/for-quants-lead",
        {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
          },
          body: big,
        },
      );
      const res = await POST(req);
      expect(res.status).toBe(413);
      const body = await res.json();
      expect(body.error).toMatch(/too large/i);
      expect(dbState.inserted).toHaveLength(0);
    });

    it("rejects bodies whose Content-Length declares > 8KB with 413 (G9.B.12)", async () => {
      const { POST } = await import("./route");
      const req = new NextRequest(
        "http://localhost:3000/api/for-quants-lead",
        {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "content-length": "1048576",
          },
          body: JSON.stringify(VALID_PAYLOAD),
        },
      );
      const res = await POST(req);
      expect(res.status).toBe(413);
    });
  });

  describe("CSRF enforcement", () => {
    it("returns 403 when Origin is missing", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest(VALID_PAYLOAD, { "content-type": "application/json" }),
      );
      expect(res.status).toBe(403);
      expect(dbState.inserted).toHaveLength(0);
    });

    it("returns 403 when Origin is cross-site", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest(VALID_PAYLOAD, {
          origin: "https://evil.example.com",
          "content-type": "application/json",
        }),
      );
      expect(res.status).toBe(403);
      expect(dbState.inserted).toHaveLength(0);
    });
  });

  describe("rate limiting (429)", () => {
    it("returns 429 with Retry-After header when the limiter blocks", async () => {
      rateLimitState.shouldRateLimit = true;
      rateLimitState.retryAfter = 42;
      const { POST } = await import("./route");
      const res = await POST(makeRequest(VALID_PAYLOAD));
      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("42");
      const body = await res.json();
      expect(body.error).toContain("Try again in a few minutes");
      // D-01: a retiring-domain address is never named in a route string.
      expect(body.error).not.toContain("@");
      expect(dbState.inserted).toHaveLength(0);
    });
  });

  describe("service failures", () => {
    it("returns 503 when the admin client factory throws", async () => {
      dbState.adminClientShouldThrow = true;
      const { POST } = await import("./route");
      const res = await POST(makeRequest(VALID_PAYLOAD));
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).not.toContain("@");
      expect(dbState.inserted).toHaveLength(0);
    });

    it("returns 500 when the insert errors", async () => {
      dbState.insertShouldFail = true;
      const { POST } = await import("./route");
      const res = await POST(makeRequest(VALID_PAYLOAD));
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.error).not.toContain("@");
    });
  });

  /**
   * G9.B.6 regression — every failure path must reach Sentry, not
   * just console. Pre-fix the route logged via console.error/warn
   * only and Vercel runtime logs are not alerted on.
   */
  describe("Sentry coverage (G9.B.6)", () => {
    it("captures admin_init failures in Sentry", async () => {
      dbState.adminClientShouldThrow = true;
      const { POST } = await import("./route");
      await POST(makeRequest(VALID_PAYLOAD));
      await flushMicrotasks();
      expect(sentryState.captures.some((c) => c.stage === "admin_init")).toBe(
        true,
      );
    });

    it("captures db_insert failures in Sentry", async () => {
      dbState.insertShouldFail = true;
      const { POST } = await import("./route");
      await POST(makeRequest(VALID_PAYLOAD));
      await flushMicrotasks();
      expect(sentryState.captures.some((c) => c.stage === "db_insert")).toBe(
        true,
      );
    });
  });

  /**
   * audit-2026-05-07 specialist regression — supabase-js returns
   * Postgres errors (42703 column missing, 42501 RLS denied, …) on
   * the response object as `{ error }`, NOT as a thrown exception.
   * Pre-fix the route's `try/catch` around the four marker-write
   * blocks only caught network-level throws, so DB-level errors
   * during the rolling-deploy window (new code, old schema) would
   * slip through silently with NO console.warn. Post-fix the route
   * captures the response error explicitly and warns. This test
   * pins the warn AND the contract that the alert still goes out AND
   * the response remains 200.
   */
  describe("marker-write response-error visibility (specialist regression)", () => {
    it("logs a warn AND still raises the founder alert AND returns 200 when notify_attempted_at update returns a response error", async () => {
      // Queue ONE response error — the notify_attempted_at update (the FIRST
      // .update().eq() in after()) sees it. This pins the load-bearing claim:
      // a marker-write failure must NEVER block the alert, and the response
      // must remain 200.
      dbState.updateResponseErrorQueue.push({
        message:
          'column "notify_attempted_at" of relation "for_quants_leads" does not exist',
      });
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const { POST } = await import("./route");
        const res = await POST(makeRequest(VALID_PAYLOAD));
        expect(res.status).toBe(200);
        await flushMicrotasks();

        // The alert MUST have gone out.
        expect(sendFounderAlert).toHaveBeenCalledTimes(1);

        // Warn for the failed attempted-marker write MUST have fired.
        const calls = warnSpy.mock.calls.map((args) => args.join(" "));
        const warnedAttempted = calls.some((c) =>
          c.includes("notify_attempted_at marker write failed"),
        );
        expect(warnedAttempted).toBe(true);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  /** H-0270, amended by D-56: a filled hidden field marks a request, it never drops one. */
  describe("honeypot (H-0270)", () => {
    it.each([
      ["with notes", "Call me.", "\nSent through the call request form.\n\nCall me."],
      ["without notes", undefined, "\nSent through the call request form."],
    ])("stores a flagged call request with the mark, %s", async (_name, notes, tail) => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({ ...VALID_PAYLOAD, notes, website: "http://spam.example" }),
      );
      expect(await res.json()).toEqual({ ok: true, status: "stored" });
      expect(dbState.inserted).toHaveLength(1);
      expect(dbState.inserted[0].notes).toBe(
        `[Possible spam: the hidden form field was filled in]${tail}`,
      );
      expect(JSON.stringify(dbState.inserted[0])).not.toContain("spam.example");
      await flushMicrotasks();
      expect(sendFounderAlert).toHaveBeenCalledTimes(1);
    });

    // The unique index lets one `request_call` row per email and day in. A bot
    // using a person's address must not take that place from them.
    it("a flagged call request is stored outside the one-per-day rule", async () => {
      const { POST } = await import("./route");
      await POST(makeRequest({ ...VALID_PAYLOAD, website: "http://spam.example" }));
      expect(dbState.inserted[0].source).toBe("contact_form");
    });

    it("past the shared alert budget a flagged message is stored without an alert, a clean one still alerts", async () => {
      rateLimitState.flaggedAlerts = {};
      const { POST } = await import("./route");
      await POST(makeRequest({ ...VALID_PAYLOAD, website: "http://spam.example" }));
      await flushMicrotasks();
      expect(dbState.inserted).toHaveLength(1);
      expect(sendFounderAlert).not.toHaveBeenCalled();
      // The admin list prints this reason, so the missing alert is visible.
      expect(dbState.updates.map((u) => u.payload)).toContainEqual({
        notify_error: "held back by the hourly cap for possible spam",
      });

      await POST(makeRequest(VALID_PAYLOAD));
      await flushMicrotasks();
      expect(sendFounderAlert).toHaveBeenCalledTimes(1);
    });

    it("a limiter that failed is not a spent budget: the flagged message still alerts", async () => {
      rateLimitState.flaggedAlerts = { reason: "ratelimit_misconfigured" };
      const { POST } = await import("./route");
      await POST(makeRequest({ ...VALID_PAYLOAD, website: "http://spam.example" }));
      await flushMicrotasks();
      expect(sendFounderAlert).toHaveBeenCalledTimes(1);
    });

    it("a flagged request spends the same rate limit: over it, nothing is stored or alerted", async () => {
      rateLimitState.shouldRateLimit = true;
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({ ...VALID_PAYLOAD, website: "http://spam.example" }),
      );
      expect(res.status).toBe(429);
      expect(dbState.inserted).toHaveLength(0);
      await flushMicrotasks();
      expect(sendFounderAlert).not.toHaveBeenCalled();
    });

    it("an empty honeypot does not block a legitimate lead", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest({ ...VALID_PAYLOAD, website: "" }));
      expect(res.status).toBe(200);
      expect(dbState.inserted).toHaveLength(1);
    });

    it("a whitespace-only honeypot is trimmed to empty → legitimate lead proceeds (no false positive)", async () => {
      // A stray autofilled space must not cost a real founder lead. The
      // route trims before testing, so "   " is treated as empty.
      const { POST } = await import("./route");
      const res = await POST(makeRequest({ ...VALID_PAYLOAD, website: "   " }));
      expect(res.status).toBe(200);
      expect(dbState.inserted).toHaveLength(1);
      expect(String(dbState.inserted[0].notes)).not.toContain("Possible spam");
    });
  });

  /**
   * M-0317 — wizard_context cross-correlation invariant. `step` and
   * `wizard_session_id` are independently optional in the schema, but a
   * step with no session id is a lead the funnel can never join back to
   * its parent view/click events. The route now refines: a present step
   * requires a session id. Fail-without-fix: removing the refine makes
   * the no-session payload 200 again (and the broken funnel row lands).
   */
  describe("wizard_context step⇒session_id invariant (M-0317)", () => {
    it("rejects wizard_context.step without wizard_session_id (400, nested fieldErrors key)", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({
          ...VALID_PAYLOAD,
          wizard_context: { step: "submit" },
        }),
      );
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(
        body.fieldErrors["wizard_context.wizard_session_id"],
      ).toBeDefined();
      expect(dbState.inserted).toHaveLength(0);
    });

    it("accepts wizard_context with both step and a valid wizard_session_id (not over-rejected)", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({
          ...VALID_PAYLOAD,
          wizard_context: {
            draft_strategy_id: null,
            step: "submit",
            wizard_session_id: "sess-1234",
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(dbState.inserted).toHaveLength(1);
    });

    it("accepts a null wizard_context (landing-page lead) — refine does not fire", async () => {
      const { POST } = await import("./route");
      const res = await POST(
        makeRequest({ ...VALID_PAYLOAD, wizard_context: null }),
      );
      expect(res.status).toBe(200);
      expect(dbState.inserted).toHaveLength(1);
    });
  });

  /**
   * M-0320 — top-level (empty-path) Zod issues must reach the client.
   * A body that is a JSON array (not an object) produces a single issue
   * with an empty path. Pre-fix `if (!path) continue` silently dropped
   * it, so the client received `fieldErrors: {}` with nothing
   * actionable. Post-fix it lands under a synthetic `_form` key.
   * Fail-without-fix: reverting to the `continue` drop leaves
   * fieldErrors empty.
   */
  describe("top-level Zod issues bucketed under _form (M-0320)", () => {
    it("a JSON-array body surfaces a _form error instead of an empty fieldErrors", async () => {
      const { POST } = await import("./route");
      const res = await POST(makeRequest([]));
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.fieldErrors._form).toBeDefined();
      expect(Array.isArray(body.fieldErrors._form)).toBe(true);
      expect(body.fieldErrors._form.length).toBeGreaterThan(0);
      expect(dbState.inserted).toHaveLength(0);
    });
  });
});

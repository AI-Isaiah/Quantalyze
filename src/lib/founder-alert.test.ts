/**
 * Founder alerts (Phase 304), against the REAL `@sentry/nextjs` SDK. Only the
 * transport's request function, the Supabase clients and `after` are stubs: a
 * mocked SDK cannot see Dedupe, scopes or rate limits.
 */
import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type FounderAlert,
  resendQueuedFounderAlerts,
  sendFounderAlert,
} from "@/lib/founder-alert";
import { postProcessKey } from "@/lib/process-key-client";
import { scrubSentryEvent } from "@/lib/sentry-scrub";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;

/** The two tables the helper touches, with the filters it uses really applied. */
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  /** `<table>.<op>` entries that answer an error. */
  failing: new Set<string>(),
  adminThrows: false,
}));

function fakeFrom(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let op: "select" | "insert" | "update" = "select";
  let payload: Row = {};
  let single = false;
  let orderBy: { column: string; ascending: boolean } | null = null;
  let max = Infinity;
  const run = () => {
    if (db.failing.has(`${table}.${op}`)) {
      return { data: null, error: { code: "XX000", message: "DBMESSAGE-LEAK" } };
    }
    const rows = (db.tables[table] ??= []);
    if (op === "insert") {
      const row = {
        id: randomUUID(),
        created_at: new Date().toISOString(),
        ...payload,
      };
      rows.push(row);
      return { data: single ? { ...row } : [{ ...row }], error: null };
    }
    const hit = rows.filter((row) => filters.every((f) => f(row)));
    if (op === "update") {
      hit.forEach((row) => Object.assign(row, payload));
      return { data: null, error: null };
    }
    if (orderBy) {
      const { column, ascending } = orderBy;
      hit.sort(
        (a, b) =>
          String(a[column]).localeCompare(String(b[column])) *
          (ascending ? 1 : -1),
      );
    }
    return { data: hit.slice(0, max).map((row) => ({ ...row })), error: null };
  };
  const query = {
    select: () => query,
    insert: (values: Row) => {
      op = "insert";
      payload = values;
      return query;
    },
    update: (values: Row) => {
      op = "update";
      payload = values;
      return query;
    },
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return query;
    },
    lt: (column: string, value: string) => {
      filters.push((row) => String(row[column]) < value);
      return query;
    },
    order: (column: string, options: { ascending: boolean }) => {
      orderBy = { column, ascending: options.ascending };
      return query;
    },
    limit: (count: number) => {
      max = count;
      return query;
    },
    single: () => {
      single = true;
      return query;
    },
    then: (
      resolve: (value: ReturnType<typeof run>) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => Promise.resolve().then(run).then(resolve, reject),
  };
  return query;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (db.adminThrows) throw new TypeError("ADMINMESSAGE-LEAK");
    // The deletion-request route files its row through this client.
    const fileRequest = () => ({
      insert: () => ({
        select: () => ({
          single: async () => ({
            data: { id: session.requestId, requested_at: new Date().toISOString() },
            error: null,
          }),
        }),
      }),
    });
    const from = (table: string) =>
      table === "data_deletion_requests" ? fileRequest() : fakeFrom(table);
    return { from, rpc: async () => ({ data: null, error: null }) };
  },
}));

const session = vi.hoisted(() => ({
  user: { id: "", email: "investor@example.com" },
  requestId: "",
}));

// The user-scoped client of the deletion-request route: no pending row.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      gte: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return {
      auth: {
        getUser: async () => ({ data: { user: session.user }, error: null }),
      },
      from: () => query,
    };
  },
}));

const scheduled = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock("next/server", async () => ({
  ...(await vi.importActual<typeof import("next/server")>("next/server")),
  after: (callback: () => unknown) => {
    scheduled.push(callback);
  },
}));

async function runAfterCallbacks() {
  for (const callback of scheduled.splice(0)) await callback();
}

/** What reached the transport. Only event envelopes count (not client reports). */
const wire = {
  status: 200 as number | "throw",
  requests: [] as Array<{ raw: string; event: Sentry.Event }>,
  onRequest: undefined as undefined | (() => void),
};

type BeforeSend = NonNullable<
  Parameters<typeof Sentry.init>[0]
>["beforeSend"];

/** The production `beforeSend` unless a test drops the event on purpose. */
function initSentry(beforeSend: BeforeSend = scrubSentryEvent) {
  // `@sentry/nextjs` init is a no-op while a client is active: drop it first,
  // or every test shares one client, its rate limit and its beforeSend.
  const previous = Sentry.getClient();
  Sentry.getCurrentScope().setClient(undefined);
  Sentry.init({
    dsn: "https://public@o0.ingest.sentry.io/1",
    beforeSend,
    // The process hooks only pile up listeners across inits; Dedupe stays.
    integrations: (defaults) =>
      defaults.filter(
        (i) => !/^(OnUncaughtException|OnUnhandledRejection|ChildProcess|ProcessSession)$/.test(i.name),
      ),
    transport: (transportOptions: Parameters<typeof Sentry.createTransport>[0]) =>
      Sentry.createTransport(transportOptions, async (request) => {
        const raw = Buffer.from(request.body).toString("utf8");
        const lines = raw.split("\n");
        const header = lines.findIndex((l) => l.startsWith('{"type":"event"'));
        if (header >= 0) {
          wire.requests.push({ raw, event: JSON.parse(lines[header + 1]) });
          wire.onRequest?.();
        }
        if (wire.status === "throw") throw new Error("socket hang up");
        return {
          statusCode: header >= 0 ? wire.status : 200,
          headers: { "x-sentry-rate-limits": null, "retry-after": null },
        };
      }),
  });
  const client = Sentry.getClient();
  if (!client || client === previous) throw new Error("no new Sentry client");
}

const dispatches = () => (db.tables.notification_dispatches ??= []);
const onlyEvent = () => wire.requests[0].event;

/** Fakes `Date` only: the SDK's flush needs real timers. */
function at(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

const ID = "3f0c1a52-9d4e-4b7a-8c21-6a5d2e9f7b10";
const RATE = { error_rate: 0.0071, error_count: 7, total: 986 };

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "production");
  db.tables = {};
  db.failing.clear();
  db.adminThrows = false;
  scheduled.length = 0;
  wire.status = 200;
  wire.requests = [];
  wire.onRequest = undefined;
  session.user.id = randomUUID();
  session.requestId = randomUUID();
  // A new client per test, so rate-limit and Dedupe state do not leak across.
  initSentry();
  // After init: the SDK's console instrumentation would wrap an earlier spy.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("founder alerts against the real SDK", () => {
  it("TRACER: a deletion request reaches Sentry as founder_alert=deletion_request and its stored row turns sent", async () => {
    let statusAtSend: unknown;
    wire.onRequest = () => {
      statusAtSend = dispatches()[0]?.status;
    };
    const { POST } = await import("@/app/api/account/deletion-request/route");

    // In production the rate limiter fails closed without its store.
    vi.stubEnv("VERCEL_ENV", undefined);
    const res = await POST(
      new NextRequest("http://localhost:3000/api/account/deletion-request", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    );
    expect(res.status).toBe(200);
    vi.stubEnv("VERCEL_ENV", "production");
    await runAfterCallbacks();

    expect(wire.requests).toHaveLength(1);
    const { event, raw } = wire.requests[0];
    expect(event.tags?.founder_alert).toBe("deletion_request");
    expect(event.fingerprint).toEqual([
      "founder_alert",
      "deletion_request",
      session.requestId,
    ]);
    expect(statusAtSend).toBe("queued");
    expect(dispatches()).toHaveLength(1);
    expect(dispatches()[0]).toMatchObject({
      notification_type: "founder_alert",
      recipient_email: "sentry",
      subject: `deletion_request:${session.requestId}`,
      status: "sent",
    });
    expect(dispatches()[0].sent_at).toEqual(expect.any(String));
    expect(raw).not.toContain(session.user.email);
    expect(JSON.stringify(dispatches())).not.toContain(session.user.email);
  });
});

describe("a failed process-key attempt", () => {
  it("TRACER a 504 timeout from postProcessKey stores and sends process_key_failed with its flow, status and code", async () => {
    at("2026-12-22T10:15:00.000Z");
    vi.stubEnv("INTERNAL_API_TOKEN", "internal-test-token");
    vi.stubEnv("ANALYTICS_SERVICE_URL", "http://analytics.test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation timed out", "TimeoutError");
      }),
    );

    const result = await postProcessKey({
      flow_type: "csv",
      source: "csv",
      context: { step: "validate" },
      userId: ID,
      correlationId: "c-tracer",
    });

    if (result.ok) throw new Error("expected the failure arm");
    expect(result.response.status).toBe(504);
    expect(await result.response.json()).toMatchObject({
      code: "UPSTREAM_TIMEOUT",
    });
    // Nothing is sent before the response.
    expect(wire.requests).toHaveLength(0);
    await runAfterCallbacks();

    const fields = {
      kind: "process_key_failed",
      flow_type: "csv",
      status: 504,
      code: "UPSTREAM_TIMEOUT",
    };
    expect(wire.requests).toHaveLength(1);
    expect(onlyEvent().tags).toMatchObject({
      founder_alert: "process_key_failed",
    });
    expect(onlyEvent().extra).toEqual(fields);
    expect(dispatches()).toEqual([
      expect.objectContaining({
        subject: "process_key_failed:csv:UPSTREAM_TIMEOUT:2026-12-22T10",
        metadata: fields,
        status: "sent",
      }),
    ]);
  });
});

describe("every kind", () => {
  const byId = (kind: FounderAlert["kind"], path: string) => ({
    alert: { kind, id: ID } as FounderAlert,
    key: ID,
    extra: { kind, id: ID, admin_path: path },
  });
  const asSent = (alert: FounderAlert, key: string) => ({
    alert,
    key,
    extra: { ...alert },
  });
  const rows = [
    ["warning", "New request-a-call lead", byId("lead_request_call", "/admin/for-quants-leads")],
    ["warning", "New contact message", byId("lead_contact_form", "/admin/for-quants-leads")],
    ["warning", "Account deletion requested", byId("deletion_request", "/admin/deletion-requests")],
    [
      "warning",
      "Strategy submitted for review",
      { ...byId("strategy_submitted", "/admin"), key: `${ID}:2026-12-22T10` },
    ],
    ["warning", "Introduction requested", byId("intro_request", "/admin/intros")],
    ["warning", "A manager accepted an introduction", byId("intro_accepted", "/admin")],
    [
      "error",
      "process-key error rate above the alert threshold",
      asSent({ kind: "process_key_error_rate", ...RATE }, "2026-12-22T10"),
    ],
    [
      "warning",
      "process-key error rate above the warning threshold",
      asSent({ kind: "process_key_error_rate_warn", ...RATE }, "2026-12-22T10"),
    ],
    [
      "error",
      "A process-key attempt failed",
      asSent(
        {
          kind: "process_key_failed",
          flow_type: "onboard",
          status: 503,
          code: "CIRCUIT_OPEN",
        },
        "onboard:CIRCUIT_OPEN:2026-12-22T10",
      ),
    ],
    [
      "error",
      "The monthly LP report was not sent",
      asSent(
        { kind: "lp_report_failed", correlation_id: ID, reason: "PdfTooSmall" },
        `2026-12:${ID}`,
      ),
    ],
    [
      "warning",
      "Factsheet benchmark prices are out of date",
      asSent(
        { kind: "factsheet_prices_stale", files: ["eth", "gld"], oldest: "2026-05-08" },
        "2026-05-08:2026-12",
      ),
    ],
  ] as const;

  it.each(rows)(
    "every kind sends one event with its tag, level, message and fingerprint: %s %s",
    async (level, message, { alert, key, extra }) => {
      at("2026-12-22T10:15:00.000Z");

      expect(await sendFounderAlert(alert)).toBe(true);

      expect(wire.requests).toHaveLength(1);
      const event = onlyEvent();
      expect(event.tags).toMatchObject({ founder_alert: alert.kind });
      expect(event.level).toBe(level);
      expect(event.logentry?.message).toBe(message);
      expect(event.fingerprint).toEqual(["founder_alert", alert.kind, key]);
      expect(event.extra).toEqual(extra);
      expect(dispatches()).toEqual([
        expect.objectContaining({
          subject: `${alert.kind}:${key}`,
          metadata: alert,
          status: "sent",
        }),
      ]);
    },
  );

  it("a submission shares one Sentry issue per strategy and hour, and the next hour opens a new one", async () => {
    const submitAt = async (iso: string) => {
      at(iso);
      await sendFounderAlert({ kind: "strategy_submitted", id: ID });
    };
    await submitAt("2026-12-22T10:15:00.000Z");
    await submitAt("2026-12-22T10:35:00.000Z");
    await submitAt("2026-12-22T11:05:00.000Z");

    const [first, repeat, later] = wire.requests.map(
      ({ event }) => event.fingerprint,
    );
    expect(repeat).toEqual(first);
    expect(later).not.toEqual(first);
  });

  it("two identical sends in one process both reach the transport", async () => {
    const alert: FounderAlert = { kind: "intro_request", id: ID };

    expect(await sendFounderAlert(alert)).toBe(true);
    expect(await sendFounderAlert(alert)).toBe(true);

    expect(wire.requests).toHaveLength(2);
  });
});

describe("a refused send", () => {
  const refusals: Array<[string, () => void, number]> = [
    ["HTTP 500", () => void (wire.status = 500), 2],
    ["HTTP 429", () => void (wire.status = 429), 1],
    ["transport throws", () => void (wire.status = "throw"), 2],
    ["beforeSend returns null", () => initSentry(() => null), 0],
    ["no client", () => Sentry.getCurrentScope().setClient(undefined), 0],
  ];

  it.each(refusals)(
    "a refused send is not accepted: %s",
    async (_name, refuse, onWire) => {
      refuse();

      expect(await sendFounderAlert({ kind: "intro_request", id: ID })).toBe(false);

      expect(wire.requests).toHaveLength(onWire);
      expect(dispatches()).toEqual([
        expect.objectContaining({ status: "queued" }),
      ]);
      expect(console.error).toHaveBeenCalledTimes(1);
      expect(vi.mocked(console.error).mock.calls[0][0]).toContain(
        "intro_request not accepted",
      );
    },
  );

  it.each(["preview", undefined])(
    "a 2xx outside production leaves the row queued: VERCEL_ENV %s",
    async (env) => {
      vi.stubEnv("VERCEL_ENV", env);

      expect(await sendFounderAlert({ kind: "deletion_request", id: ID })).toBe(true);

      // The Sentry rule notifies on production events only.
      expect(wire.requests).toHaveLength(1);
      expect(dispatches()[0].status).toBe("queued");
    },
  );

  it("a pending alert is stored as queued, never failed", async () => {
    let statusAtSend: unknown;
    wire.onRequest = () => {
      statusAtSend = dispatches()[0]?.status;
    };
    wire.status = 500;

    await sendFounderAlert({ kind: "deletion_request", id: ID });

    // The retention cron deletes rows that are not `queued`.
    expect(statusAtSend).toBe("queued");
    expect(dispatches()[0].status).toBe("queued");
  });

  it.each([
    ["the insert errors", () => void db.failing.add("notification_dispatches.insert")],
    ["the admin client throws", () => void (db.adminThrows = true)],
  ])("a failed insert still sends: %s", async (_name, breakStore) => {
    breakStore();

    expect(await sendFounderAlert({ kind: "deletion_request", id: ID })).toBe(true);

    expect(wire.requests).toHaveLength(1);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "MESSAGE-LEAK",
    );
  });
});

describe("what never leaves", () => {
  it("nothing of the request, user or breadcrumbs rides along", async () => {
    const planted = [
      "BODY-LEAK",
      "COOKIE-LEAK",
      "HEADER-LEAK",
      "leak@example.com",
      "CRUMB-LEAK",
      "CURSCOPE-LEAK",
    ];

    await Sentry.withIsolationScope(async (isolation) => {
      isolation.setSDKProcessingMetadata({
        normalizedRequest: {
          url: "https://example.com/api/x",
          method: "POST",
          data: "BODY-LEAK",
          cookies: { theme: "COOKIE-LEAK" },
          headers: { "x-planted": "HEADER-LEAK" },
        },
      });
      isolation.setUser({ email: "leak@example.com" });
      isolation.addBreadcrumb({ message: "CRUMB-LEAK" });
      await Sentry.withScope(async (current) => {
        current.setTag("planted", "CURSCOPE-LEAK");
        // Control: an ordinary event from here does carry all of it.
        Sentry.captureEvent({ logentry: { message: "control" } });
        await Sentry.flush(2000);
        await sendFounderAlert({ kind: "deletion_request", id: ID });
      });
    });

    expect(wire.requests).toHaveLength(2);
    const [control, alert] = wire.requests;
    for (const value of planted) {
      expect(control.raw).toContain(value);
      expect(alert.raw).not.toContain(value);
    }
  });

  it.each([
    ["a non-uuid id", { kind: "deletion_request", id: "FREETEXT-LEAK@example.com" }],
    [
      "a non-uuid correlation id",
      { kind: "lp_report_failed", correlation_id: "FREETEXT-LEAK", reason: "ConfigError" },
    ],
    [
      "a free-text reason",
      { kind: "lp_report_failed", correlation_id: ID, reason: "FREETEXT-LEAK" },
    ],
    [
      "a lower-case code",
      {
        kind: "process_key_failed",
        flow_type: "csv",
        status: 500,
        code: "FREETEXT-LEAK some words",
      },
    ],
    [
      "an unknown flow",
      {
        kind: "process_key_failed",
        flow_type: "FREETEXT-LEAK",
        status: 500,
        code: "UNREADABLE",
      },
    ],
  ])("free text never leaves: %s", async (_name, alert) => {
    expect(await sendFounderAlert(alert as unknown as FounderAlert)).toBe(true);

    expect(wire.requests).toHaveLength(1);
    expect(onlyEvent().tags).toMatchObject({ founder_alert: alert.kind });
    expect(onlyEvent().extra ?? {}).toEqual({});
    expect(wire.requests[0].raw).not.toContain("FREETEXT-LEAK");
    expect(dispatches()[0].metadata).toEqual({ kind: alert.kind });
    expect(JSON.stringify(dispatches())).not.toContain("FREETEXT-LEAK");
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("free text never leaves: extra keys on a valid alert are dropped", async () => {
    const alert = {
      kind: "intro_request",
      id: ID,
      email: "FREETEXT-LEAK@example.com",
      note: "FREETEXT-LEAK note",
      error: "FREETEXT-LEAK error",
    };

    expect(await sendFounderAlert(alert as unknown as FounderAlert)).toBe(true);

    expect(wire.requests[0].raw).not.toContain("FREETEXT-LEAK");
    expect(JSON.stringify(dispatches())).not.toContain("FREETEXT-LEAK");
    expect(dispatches()[0].metadata).toEqual({ kind: "intro_request", id: ID });
  });
});

describe("lead markers", () => {
  const lead = () => ({
    id: ID,
    notify_succeeded_at: null as string | null,
    notify_error: "an earlier reason" as string | null,
  });

  it.each(["lead_request_call", "lead_contact_form"] as const)(
    "an accepted lead alert stamps notify_succeeded_at and clears notify_error: %s",
    async (kind) => {
      db.tables.for_quants_leads = [lead()];

      expect(await sendFounderAlert({ kind, id: ID })).toBe(true);

      expect(db.tables.for_quants_leads[0]).toMatchObject({
        notify_succeeded_at: expect.any(String),
        notify_error: null,
      });
      expect(dispatches()[0].status).toBe("sent");
    },
  );

  it("a refused lead alert writes neither marker", async () => {
    db.tables.for_quants_leads = [lead()];
    wire.status = 500;

    expect(await sendFounderAlert({ kind: "lead_request_call", id: ID })).toBe(false);

    expect(db.tables.for_quants_leads[0]).toEqual(lead());
  });

  it("a failed lead write leaves the row queued, so the sweep repeats both", async () => {
    db.tables.for_quants_leads = [lead()];
    db.failing.add("for_quants_leads.update");

    expect(await sendFounderAlert({ kind: "lead_request_call", id: ID })).toBe(true);

    expect(dispatches()[0].status).toBe("queued");
    expect(console.error).toHaveBeenCalledTimes(1);
  });
});

describe("repeated readings", () => {
  const rate: FounderAlert = { kind: "process_key_error_rate", ...RATE };

  it("one error-rate alert per kind and hour", async () => {
    at("2026-12-22T10:05:00.000Z");
    expect(await sendFounderAlert(rate)).toBe(true);
    at("2026-12-22T10:50:00.000Z");
    expect(await sendFounderAlert(rate)).toBe(true);
    expect(wire.requests).toHaveLength(1);
    expect(dispatches()).toHaveLength(1);

    // The warning kind in the same hour is its own alert.
    await sendFounderAlert({ kind: "process_key_error_rate_warn", ...RATE });
    expect(wire.requests).toHaveLength(2);

    at("2026-12-22T11:05:00.000Z");
    expect(await sendFounderAlert(rate)).toBe(true);
    expect(wire.requests).toHaveLength(3);
  });

  it("process_key_failed is sent once per flow, code and hour", async () => {
    const failed = (
      flow_type: "csv" | "onboard",
      code: string,
      status = 504,
    ): FounderAlert => ({ kind: "process_key_failed", flow_type, status, code });
    at("2026-12-22T10:05:00.000Z");
    await sendFounderAlert(failed("csv", "UPSTREAM_TIMEOUT"));
    at("2026-12-22T10:50:00.000Z");
    await sendFounderAlert(failed("csv", "UPSTREAM_TIMEOUT", 502));
    expect(wire.requests).toHaveLength(1);
    expect(dispatches()).toHaveLength(1);

    await sendFounderAlert(failed("onboard", "UPSTREAM_TIMEOUT"));
    expect(wire.requests).toHaveLength(2);
    await sendFounderAlert(failed("csv", "CIRCUIT_OPEN"));
    expect(wire.requests).toHaveLength(3);

    at("2026-12-22T11:05:00.000Z");
    await sendFounderAlert(failed("csv", "UPSTREAM_TIMEOUT"));
    expect(wire.requests).toHaveLength(4);
  });

  it("factsheet_prices_stale is sent once a month while the files stay old", async () => {
    const stale: FounderAlert = { kind: "factsheet_prices_stale", files: ["eth"], oldest: "2026-05-11" };
    at("2026-12-22T10:00:00.000Z");
    await sendFounderAlert(stale);
    at("2026-12-22T10:15:00.000Z");
    await sendFounderAlert(stale);
    expect(wire.requests).toHaveLength(1);
    at("2027-01-01T00:00:00.000Z");
    await sendFounderAlert(stale);
    expect(wire.requests).toHaveLength(2);
  });

  it("an alert that is already stored answers true only when its row is sent", async () => {
    at("2026-12-22T10:05:00.000Z");
    dispatches().push({
      id: ID,
      notification_type: "founder_alert",
      subject: "process_key_error_rate:2026-12-22T10",
      status: "queued",
    });

    expect(await sendFounderAlert(rate)).toBe(false);
    expect(wire.requests).toHaveLength(0);

    dispatches()[0].status = "sent";
    expect(await sendFounderAlert(rate)).toBe(true);
    expect(wire.requests).toHaveLength(0);

    // When the look-up fails, a duplicate is acceptable and a lost alert is not.
    db.failing.add("notification_dispatches.select");
    expect(await sendFounderAlert(rate)).toBe(true);
    expect(wire.requests).toHaveLength(1);
  });

  it("lp_report_failed keys on the UTC month and the correlation id", async () => {
    at("2026-12-31T23:30:00.000Z");

    await sendFounderAlert({
      kind: "lp_report_failed",
      correlation_id: ID,
      reason: "AlertTimeout",
    });

    expect(onlyEvent().fingerprint).toEqual([
      "founder_alert",
      "lp_report_failed",
      `2026-12:${ID}`,
    ]);
    expect(dispatches()[0].subject).toBe(`lp_report_failed:2026-12:${ID}`);
  });
});

describe("the retry sweep", () => {
  const NOW = "2026-12-22T12:00:00.000Z";
  const queued = (createdAt: string, over: Row = {}): Row => {
    const id = randomUUID();
    const row = {
      id: randomUUID(),
      notification_type: "founder_alert",
      recipient_email: "sentry",
      subject: `deletion_request:${id}`,
      metadata: { kind: "deletion_request", id },
      status: "queued",
      created_at: createdAt,
      ...over,
    };
    dispatches().push(row);
    return row;
  };
  const keys = () => wire.requests.map((r) => r.event.fingerprint?.[2]);
  const keyOf = (row: Row) => (row.metadata as { id: string }).id;

  beforeEach(() => at(NOW));

  it("the sweep re-sends queued founder_alert rows older than 5 minutes, oldest first, and marks each sent only after its 2xx", async () => {
    const newer = queued("2026-12-22T11:50:00.000Z");
    const oldest = queued("2026-12-22T09:00:00.000Z");
    const young = queued("2026-12-22T11:56:00.000Z");
    const sent = queued("2026-12-22T08:00:00.000Z", { status: "sent" });
    const other = queued("2026-12-22T08:00:00.000Z", {
      notification_type: "api_key_rotation_reminder",
    });
    const statusAtSend: unknown[] = [];
    wire.onRequest = () => {
      statusAtSend.push(dispatches().find((r) => r.id === oldest.id)?.status);
    };

    await resendQueuedFounderAlerts();

    expect(keys()).toEqual([keyOf(oldest), keyOf(newer)]);
    expect(statusAtSend).toEqual(["queued", "sent"]);
    expect(oldest.status).toBe("sent");
    expect(newer.status).toBe("sent");
    expect(young.status).toBe("queued");
    expect(sent.status).toBe("sent");
    expect(sent).not.toHaveProperty("sent_at");
    expect(other.status).toBe("queued");
  });

  it("the sweep takes at most 5 rows a run", async () => {
    for (let i = 0; i < 7; i++) queued(`2026-12-22T09:0${i}:00.000Z`);

    await resendQueuedFounderAlerts();

    expect(wire.requests).toHaveLength(5);
  });

  it.each([500, 429])(
    "the sweep stops at the first row Sentry does not take: HTTP %s",
    async (status) => {
      queued("2026-12-22T09:00:00.000Z");
      queued("2026-12-22T10:00:00.000Z");
      wire.status = status;

      await resendQueuedFounderAlerts();

      expect(wire.requests).toHaveLength(1);
      expect(dispatches().map((r) => r.status)).toEqual(["queued", "queued"]);
    },
  );

  it("an unreadable row is sent as its kind alone and does not block the rows behind it", async () => {
    const badFields = queued("2026-12-22T09:00:00.000Z", {
      metadata: { kind: "intro_request", id: "FREETEXT-LEAK" },
    });
    const goneKind = queued("2026-12-22T09:01:00.000Z", {
      metadata: { kind: "FREETEXT-LEAK" },
    });
    const good = queued("2026-12-22T09:02:00.000Z");

    await resendQueuedFounderAlerts();

    expect(wire.requests.map((r) => r.event.tags?.founder_alert)).toEqual([
      "intro_request",
      "unreadable",
      "deletion_request",
    ]);
    expect(keys()).toEqual([badFields.id, goneKind.id, keyOf(good)]);
    expect(wire.requests[1].event.level).toBe("error");
    expect(wire.requests[1].event.logentry?.message).toBe(
      "A stored founder alert could not be read",
    );
    expect(wire.requests.map((r) => r.raw).join()).not.toContain("FREETEXT-LEAK");
    expect(dispatches().map((r) => r.status)).toEqual(["sent", "sent", "sent"]);
  });

  it("a stored row of a removed kind is sent as unreadable", async () => {
    const at = "2026-12-22T06:00:00.000Z";
    const row = queued("2026-12-22T07:00:00.000Z", {
      subject: `process_key_no_attempts:${at}`,
      metadata: { kind: "process_key_no_attempts", last_attempt_at: at },
    });

    await resendQueuedFounderAlerts();

    expect(onlyEvent().tags).toMatchObject({ founder_alert: "unreadable" });
    expect(keys()).toEqual([row.id]);
    expect(row.status).toBe("sent");
  });

  it("a refused error-rate alert is re-sent by the sweep after the rate has recovered", async () => {
    at("2026-12-22T10:05:00.000Z");
    wire.status = 500;
    expect(
      await sendFounderAlert({ kind: "process_key_error_rate", ...RATE }),
    ).toBe(false);
    wire.requests = [];

    // A later hour, a later run, and no new call for this kind.
    at(NOW);
    wire.status = 200;
    await resendQueuedFounderAlerts();

    expect(wire.requests).toHaveLength(1);
    expect(onlyEvent().fingerprint).toEqual([
      "founder_alert",
      "process_key_error_rate",
      "2026-12-22T10",
    ]);
    expect(onlyEvent().extra).toEqual({ kind: "process_key_error_rate", ...RATE });
    expect(dispatches().map((r) => r.status)).toEqual(["sent"]);
  });

  it("a queued process_key_failed row is re-sent under its stored key", async () => {
    // The key has colons of its own: everything after the first one is the key.
    const key = "resync:UPSTREAM_TIMEOUT:2026-12-22T09";
    const metadata = {
      kind: "process_key_failed",
      flow_type: "resync",
      status: 504,
      code: "UPSTREAM_TIMEOUT",
    };
    const row = queued("2026-12-22T09:10:00.000Z", {
      subject: `process_key_failed:${key}`,
      metadata,
    });

    await resendQueuedFounderAlerts();

    expect(keys()).toEqual([key]);
    expect(onlyEvent().extra).toEqual(metadata);
    expect(row.status).toBe("sent");
  });

  it("a lead alert accepted by the sweep stamps notify_succeeded_at", async () => {
    db.tables.for_quants_leads = [
      { id: ID, notify_succeeded_at: null, notify_error: "a reason" },
    ];
    queued("2026-12-22T09:00:00.000Z", {
      subject: `lead_request_call:${ID}`,
      metadata: { kind: "lead_request_call", id: ID },
    });

    await resendQueuedFounderAlerts();

    expect(db.tables.for_quants_leads[0]).toMatchObject({
      notify_succeeded_at: NOW,
      notify_error: null,
    });
  });

  it.each([
    ["createAdminClient throws", () => void (db.adminThrows = true)],
    ["the read errors", () => void db.failing.add("notification_dispatches.select")],
  ])("the sweep never throws: %s", async (_name, breakRead) => {
    queued("2026-12-22T09:00:00.000Z");
    breakRead();

    await expect(resendQueuedFounderAlerts()).resolves.toBeUndefined();

    expect(wire.requests).toHaveLength(0);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "MESSAGE-LEAK",
    );
  });
});

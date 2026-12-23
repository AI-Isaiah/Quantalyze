/**
 * Regression test for the wizard ConnectKeyStep 502 bug.
 *
 * The Python analytics-service `/api/encrypt-key` endpoint stores all
 * credentials inside a single `api_key_encrypted` blob (envelope encryption,
 * see analytics-service/services/encryption.py:80-82) and intentionally
 * returns `api_secret_encrypted: null`. Migration 031 makes the matching
 * DB column nullable to accept this.
 *
 * The route's previous shape check `if (!api_key_encrypted ||
 * !api_secret_encrypted)` treated the intentional null as "missing" and
 * 502'd every wizard submission. This test pins the corrected check —
 * envelope-shaped responses must round-trip to a 200 with strategy_id +
 * api_key_id.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { checkLimit } from "@/lib/ratelimit";
import { KNOWN_CREATE_WITH_KEY_CODES } from "@/lib/wizardKeyRosters";

vi.mock("server-only", () => ({}));

// ─────────────────────────────────────────────────────────────────────────────
// 140.3-13b / SEAMUX-08 — the Sentry capture, tested through the REAL helper.
//
// ⚠️ `@sentry/nextjs` is mocked here and `@/lib/sentry-capture` is DELIBERATELY
// NOT. Mocking the helper would answer "did the call site fire" while making
// every payload assertion VACUOUS about scrubbing — the scrub lives INSIDE the
// helper (SEAMCORE-06), so a mocked helper never runs it and "no secret in the
// payload" would pass with the scrubber deleted. Inherited from `140.3-13a`.
//
// ⚠️ THIS IS ONE OF THE TWO SECRET-BEARING ROUTES. The request body carries the
// caller's RAW exchange `api_key` / `api_secret` / `passphrase`, none of which
// any module-level env list can know. `140.3-13a`'s M78b showed the failure
// mode precisely: with `secrets` omitted, the env-derived token still redacted
// — so an assertion written only against it stayed GREEN — while the raw
// per-request credential went to the third party verbatim. The cases below
// therefore assert against the BODY values, not against an env token.
// ─────────────────────────────────────────────────────────────────────────────
const sentryState = vi.hoisted(() => ({
  captured: [] as Array<{
    err: unknown;
    options: {
      tags?: Record<string, string>;
      extra?: Record<string, unknown>;
      level?: string;
    };
  }>,
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: (err: unknown, options: Record<string, unknown>) => {
    sentryState.captured.push({
      err,
      options: options as (typeof sentryState.captured)[number]["options"],
    });
  },
}));

const MOCK_USER = { id: "00000000-0000-0000-0000-aaaaaaaaaaaa" } as unknown as
  import("@supabase/supabase-js").User;

vi.mock("@/lib/api/withAuth", () => ({
  withAuth:
    (h: (req: NextRequest, user: typeof MOCK_USER) => unknown) =>
    (req: NextRequest) =>
      h(req, MOCK_USER),
}));

/**
 * 140.4-13 / SEAMRIM-05 — the limiter verdict this file drives the route with.
 * Hoisted so the factory closes over it; default is the ALLOW every pre-existing
 * test was written against, and the SEAMRIM-05 describe restores it.
 */
const limiter = vi.hoisted(() => ({
  result: { success: true } as
    | { success: true }
    | { success: false; retryAfter: number; reason?: "ratelimit_misconfigured" },
}));

// ⚠️ EXTENDED, NOT REPLACED. The pure helpers come from `importActual` so this
// mock cannot drift from the real 503-vs-429 decision — a hand-written double
// that always answered 429 would make this file green on the exact bug the
// plan closes.
vi.mock("@/lib/ratelimit", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/ratelimit")>();
  return {
    userActionLimiter: {},
    checkLimit: vi.fn(async () => limiter.result),
    rateLimitDenyJson: actual.rateLimitDenyJson,
    isRateLimitMisconfigured: actual.isRateLimitMisconfigured,
  };
});

const validateKeyMock = vi.fn();
const encryptKeyMock = vi.fn();
// Phase 228 (CONN-02): the rotate seam, driven by the [228] describe only.
const rotateKeySecretMock = vi.fn();
vi.mock("@/lib/analytics-client", () => ({
  validateKey: (...args: unknown[]) => validateKeyMock(...args),
  encryptKey: (...args: unknown[]) => encryptKeyMock(...args),
  rotateKeySecret: (...args: unknown[]) => rotateKeySecretMock(...args),
}));

// Phase 228: `getCorrelationId` reads `next/headers`; a fixed id the tests name.
const CORRELATION_ID_228 = "corr-228-fixed";
vi.mock("@/lib/correlation-id", () => ({
  getCorrelationId: async () => CORRELATION_ID_228,
}));

// 225-07: `swapAccountSlot` audits the demoted key through `logAuditEventAsUser`
// (which schedules through next's `after()`); this file asserts the call instead
// of exercising the scheduler. Only that export is replaced.
const auditMock = vi.fn();
// Phase 228: `persistRotatedMt5Secret` audits through `logAuditEvent`; recorded
// on a SIBLING mock so the swap's `auditMock` counts are untouched.
const rotateAuditMock = vi.fn();
vi.mock("@/lib/audit", () => ({
  logAuditEventAsUser: (...args: unknown[]) => auditMock(...args),
  logAuditEvent: (...args: unknown[]) => rotateAuditMock(...args),
}));

const rpcMock = vi.fn();

// ─────────────────────────────────────────────────────────────────────────────
// ⭐ PHASE 156 / CONNECT-02 — WHICH CLIENT REACHED THE RPC, RECORDED PER CALL.
//
// `create_wizard_strategy` becomes a SERVICE-ROLE writer: `authenticated` loses
// EXECUTE and the route must reach it through `createAdminClient()`. `rpcMock`
// alone cannot see that change — it answers the same verdict whichever client
// dialled it, so "the route still uses the user-scoped client" and "the route
// was rewired" are INDISTINGUISHABLE through it and every argument assertion
// below would pass either way. `rpcCallSites` is the discriminator: each `.rpc`
// double stamps its own name before delegating to the shared verdict mock.
//
// ⚠️ WHY `userScopedRpc` DELEGATES BY DEFAULT INSTEAD OF THROWING ON SIGHT.
// A user-scoped `rpc` that threw unconditionally would red ~40 pre-existing
// cases for the width of the RED window (this file lands red on purpose between
// plan 02 and plan 04) — noise that hides the five assertions the window exists
// to observe, which is G11's failure mode pointed the other way. The throw is
// therefore ARMED by the one case whose subject it is (`userScopedRpcIsFatal`),
// and every other case keeps failing or passing for its own original reason.
// The discrimination does not depend on the throw: `rpcCallSites` records the
// wrong client whether or not the arm is live.
// ─────────────────────────────────────────────────────────────────────────────
const rpcCallSites: Array<"admin" | "user-scoped"> = [];
const userScopedRpcIsFatal = { value: false };

/** The USER-SCOPED `.rpc` — the client Phase 156 forbids for this write. */
function userScopedRpc(...args: unknown[]) {
  rpcCallSites.push("user-scoped");
  if (userScopedRpcIsFatal.value) {
    throw new Error(
      "Phase 156 / CONNECT-02: create_wizard_strategy was reached through the " +
        "USER-SCOPED supabase client (@/lib/supabase/server). It is a " +
        "service-role writer and must be reached through createAdminClient() " +
        "(@/lib/supabase/admin) only.",
    );
  }
  return rpcMock(...args);
}

/** The SERVICE-ROLE `.rpc` — the only sanctioned writer after Phase 156. */
function adminRpc(...args: unknown[]) {
  rpcCallSites.push("admin");
  return rpcMock(...args);
}

// F6 pre-Railway idempotency fence: the route does
// `from("strategies").select(...).eq("user_id").eq("wizard_session_id").maybeSingle()`
// BEFORE validate/encrypt. Default to "no existing draft" so the existing
// happy-path tests still exercise the full Railway + RPC flow; the fence tests
// below override draftLookupMock with `mockResolvedValueOnce`.
const draftLookupMock = vi.fn(async () => ({ data: null, error: null }) as {
  data: { id: string; api_key_id: string } | null;
  error: null;
});
// #597 — the route force-derives asset_class:'crypto' on the freshly-created
// draft via `from("strategies").update({...}).eq("id").eq("user_id")`. Mirror
// the finalize-wizard thenable chain: update(payload) → eq → eq resolves to
// `{ error }`. updateMock captures the payload so a test can assert the derive
// fired with 'crypto'. Default resolves clean (non-blocking success path).
const assetClassUpdateMock = vi.fn((..._args: unknown[]) => ({
  eq: () => ({ eq: async () => ({ error: null }) }),
}));

/**
 * 154-06 / WIZCONT-02 — the venue-identity fence's two reads.
 *
 * `venueKeyLookupMock` answers the ADMIN read of `api_keys` by
 * (user_id, exchange, venue_account_id) WHERE disconnected_at IS NULL;
 * `venueStrategyLookupMock` answers the user-scoped `strategies` read by
 * `api_key_id`. Both default to "nothing there", so every pre-existing test
 * keeps exercising the full Railway + RPC flow unchanged.
 */
// Phase 213 plan 07: the mock now RECEIVES the filters the route applied (the
// `reuseKeyAdminLookupMock` idiom below), so a stateful fake can honour
// `.is("disconnected_at", null)` by filtering rows. Every pre-existing case
// ignores the argument and is unchanged.
// 225-07 (CONN-03, Q1): the route now reads this as a LIST (a login can have two
// live keys on different servers), so a seed may be a legacy `{ id }` (one
// working, null-server, unmarked row: every pre-225 case keeps its meaning), an
// array of rows, or null. See `thenable api_keys list read` in the builder.
type SameLoginSeedRow = {
  id: string;
  venue_server?: string | null;
  is_active?: boolean;
  sync_status?: string | null;
  disconnected_at?: string | null;
  account_shared_with_api_key_id?: string | null;
  account_share_kind?: string | null;
};
const venueKeyLookupMock = vi.fn(
  async (_filters?: CapturedFilters) =>
    ({ data: null, error: null }) as {
      data: SameLoginSeedRow | SameLoginSeedRow[] | null;
      error: { code?: string; message?: string } | null;
    },
);

/** Fill a seed to the full row `readLiveSameLoginKeys` selects. */
function toSameLoginRow(seed: SameLoginSeedRow) {
  return {
    venue_server: null,
    is_active: true,
    sync_status: null,
    disconnected_at: null,
    account_shared_with_api_key_id: null,
    account_share_kind: null,
    ...seed,
  };
}
const venueStrategyLookupMock = vi.fn(async () => ({ data: null, error: null }) as {
  // 225-05 / CONN-01: the draft read now also selects `name`, which the route
  // puts in the VENUE_DRAFT_IN_PROGRESS body. `unknown` so a test can seed a
  // non-string to prove the shape guard.
  data: { id: string; name?: unknown; wizard_session_id?: unknown } | null;
  error: { code?: string; message?: string } | null;
});
/**
 * 154.1 / WIZCONT-02 review CR — the resolver's SECOND `strategies` read.
 *
 * `venueStrategyLookupMock` above now answers the DRAFT-SCOPED read
 * (`source='wizard'` + `status='draft'`); this one answers the follow-up that
 * runs only when that read found nothing, and whose whole job is to tell "no
 * strategy at all" apart from "a strategy that has left the draft state holds
 * this account".
 *
 * ⚠️ IT DEFAULTS TO NOTHING, which is what keeps every pre-existing case in this
 * file byte-identical: a fence that found no draft still falls through to the
 * RPC exactly as it did before, and the new refusal arm is reachable only from a
 * test that seeds this mock deliberately.
 */
const venueOwnerLookupMock = vi.fn(async () => ({ data: null, error: null }) as {
  data: { id: string; name?: unknown } | null;
  error: { code?: string; message?: string } | null;
});

/**
 * 167.1.2 REVIEW WR-04 — the one OTHER holder of a live key, read only when
 * both `strategies` reads came back empty (the would-be orphan). A key linked
 * to a composite through `strategy_keys` has no `strategies.api_key_id` row and
 * is NOT an orphan; KEY_ORPHANED ("no strategy uses it") is false for it.
 *
 * ⛔ 167.1.2 REVIEW-R2 CR-01 — there is no `allocator_holdings` mock any more,
 * because the route no longer reads that table: the daily poll writes it for
 * every live key, so a row there does not tell an orphan from a held key. The
 * read-set pin in the race-arm describe holds that line.
 *
 * ⚠️ Routed by TABLE in `makeSelectBuilder`. Before this branch every unknown
 * table fell to `draftLookupMock`, so a new read would have been answered with
 * the session fence's canned row. It DEFAULTS TO NOTHING, which keeps every
 * pre-existing orphan pin on its orphan.
 */
type HolderReadResult = {
  data: { api_key_id: string } | null;
  error: { code?: string; message?: string } | null;
};
const keyMembershipLookupMock = vi.fn(
  async (): Promise<HolderReadResult> => ({ data: null, error: null }),
);

/**
 * 225 PR-2 round 3 (SF2-N1 / IN-12) — the rollback's re-read of the admitted key's
 * `venue_account_id` after a compensating delete removed no row. Routed in
 * `makeSelectBuilder` on the admin client's `select("venue_account_id")`. It
 * DEFAULTS TO "not stamped", so every pre-existing rollback case keeps its 409;
 * a test seeds a stamped value to model a swap that landed and lost its answer.
 */
const stampedKeyReadMock = vi.fn(
  async (): Promise<{
    data: { venue_account_id: string | null } | null;
    error: { code?: string; message?: string } | null;
  }> => ({ data: { venue_account_id: null }, error: null }),
);

/**
 * 225 PR-2 round 3 (WR-06) — the pre-admission read of a COMPOSITE DEPENDENT of
 * a failing holder (`select("id")` filtered on `account_shared_with_api_key_id`
 * and `account_share_kind`). Routed in `makeSelectBuilder` on the
 * `account_share_kind` filter, which no other read carries. It DEFAULTS TO
 * "no dependent", so every pre-existing admission keeps its swap.
 */
const compositeDependentReadMock = vi.fn(
  async (
    _filters: Record<string, unknown>,
  ): Promise<{
    data: { id: string } | null;
    error: { code?: string; message?: string } | null;
  }> => ({ data: null, error: null }),
);

/**
 * 164.2-04 / criterion 5 — the reuse arm's POST-23505 read of the draft it
 * actually collided with.
 *
 * The route asks `strategies` for `api_key_id` by (user_id, wizard_session_id,
 * source='wizard') after the RPC raises a unique violation, and answers
 * `DRAFT_ALREADY_EXISTS` only when that key is the one the caller picked.
 *
 * ⭐ ROUTED ON THE `source` FILTER, and the coupling is deliberate in exactly
 * the way the `status` routing above is. The F6 session fence keys on
 * (user_id, wizard_session_id) with NO `source`, so without this the two reads
 * are indistinguishable here and `draftLookupMock`'s canned row would answer a
 * question it was never written for. Delete `.eq("source", "wizard")` from the
 * route — which would read a CSV-path row and compare the wrong draft against
 * the wrong key — and this mock stops being reached, so the split cases red
 * instead of quietly re-labelling themselves.
 *
 * ⚠️ IT DEFAULTS TO "NOTHING THERE", which is the READ-FAULT case, so a test
 * that wants the same-key branch has to seed it deliberately.
 */
const collidingDraftLookupMock = vi.fn(async () => ({ data: null, error: null }) as {
  data: { api_key_id: string | null } | null;
  error: { code?: string; message?: string } | null;
});

/** Every `.eq()`/`.is()` filter the route applied, per builder. */
type CapturedFilters = Record<string, unknown>;
const capturedSelects: Array<{
  table: string;
  /** 162-05 — WHICH client issued the read. See `reuseKeyAdminLookupMock`. */
  client: "admin" | "user-scoped";
  filters: CapturedFilters;
  /** Phase 228 — the select list, so the rotate leg's re-read is told apart. */
  columns?: string;
}> = [];

/**
 * 162-05 / D-162-3 — EVERY WRITE ATTEMPT, BY TABLE, ON EITHER CLIENT.
 *
 * The one property the use-existing-key arm exists to hold is that it NEVER
 * writes `api_keys` — re-INSERTing there is what created the orphan in the
 * first place (T-162-05-B). "The api_keys row count is unchanged" has no
 * meaning against a doubled client, so the assertion this file CAN make, and
 * the one that actually pins the property, is that no write verb is ever
 * dialled against that table. Recording every verb rather than only `insert`
 * matters because an `update`/`upsert`/`delete` on `api_keys` would be just as
 * much a violation of "this arm does not touch stored credentials".
 */
const writeAttempts: Array<{
  client: "admin" | "user-scoped";
  table: string;
  op: string;
}> = [];

function recordWrite(
  client: "admin" | "user-scoped",
  table: string,
  op: string,
) {
  writeAttempts.push({ client, table, op });
}

/**
 * 225 PR-2 review WR-01 — the compensating rollback's deletes, with the filters
 * each chain carried, and a per-table answer a test can set (default: one row
 * removed). Reset with the other per-case state in the describe's `beforeEach`.
 */
const deleteCalls: Array<{
  client: "admin" | "user-scoped";
  table: string;
  filters: CapturedFilters;
}> = [];
const deleteAnswers: Record<string, { data: unknown; error: unknown }> = {};

/** Write verbs that must never be reachable on `api_keys` from this route. */
function makeWriteVerbs(client: "admin" | "user-scoped", table: string) {
  const thenable = {
    eq: () => thenable,
    is: () => thenable,
    select: () => thenable,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    then: (resolve: any) => resolve({ data: null, error: null }),
  };
  return {
    insert: () => {
      recordWrite(client, table, "insert");
      return thenable;
    },
    upsert: () => {
      recordWrite(client, table, "upsert");
      return thenable;
    },
    delete: () => {
      recordWrite(client, table, "delete");
      const filters: CapturedFilters = {};
      deleteCalls.push({ client, table, filters });
      // 225 PR-2 round 3 (WR-08): like PostgREST, a delete resolves rows ONLY
      // when `.select(...)` was chained, and `.is(col, null)` is recorded apart
      // from `.eq(col, null)` (which PostgREST sends as `col=eq.null` and
      // matches nothing). Without both, dropping `.select("id")` or swapping
      // `.is` for `.eq` left every test green.
      let selected = false;
      const chain = {
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return chain;
        },
        is: (col: string, val: unknown) => {
          filters[`${col}:is`] = val;
          return chain;
        },
        select: () => {
          selected = true;
          return chain;
        },
        // A real delete is a network round trip. It resolves on a timer here
        // because `captureToSentry` reaches Sentry through a lazy
        // `import("@sentry/nextjs")`, and under vitest's module mock a SECOND
        // dynamic import that starts before the first has settled is silently
        // dropped (measured: two back-to-back captures yield one). The swap
        // capture and the rollback-failure capture are separate calls on
        // separate round trips in production.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        then: (resolve: any) =>
          setTimeout(() => {
            const answer = deleteAnswers[table] ?? {
              data: [{ id: "deleted" }],
              error: null,
            };
            resolve(selected ? answer : { ...answer, data: null });
          }, 30),
      };
      return chain;
    },
  };
}

/**
 * 162-05 — THE REUSE ARM'S TWO `api_keys` READS, DOUBLED FAITHFULLY.
 *
 * ⭐ THE TWO DOUBLES ARE NOT THE SAME, AND THE DIFFERENCE IS THE WHOLE POINT.
 *   · `reuseKeyAdminLookupMock` stands in for `createAdminClient()`, which
 *     BYPASSES RLS. The only thing narrowing that read is the set of filters
 *     the ROUTE chose to apply, so this double evaluates `filters` and answers
 *     the seeded row only when they match it. Delete `.eq("user_id", …)` from
 *     the route and this double stops filtering on ownership — exactly as
 *     Postgres would. A canned-answer double could not model that at all, and
 *     every ownership assertion written against one would be vacuous.
 *   · `reuseKeyUserScopedLookupMock` stands in for the RLS-scoped client, where
 *     `api_keys_owner` compares `user_id` to `auth.uid()` INSIDE the database.
 *     It therefore refuses a row belonging to anyone but `MOCK_USER` REGARDLESS
 *     of which filters the route applied, because that is what RLS does.
 *
 * ⚠️ THE CONSEQUENCE, STATED SO NOBODY MISREADS THE RED WITNESS BELOW: with
 * both layers modelled honestly, neutering the admin `.eq("user_id", …)` alone
 * does NOT flip the cross-tenant OUTCOME — layer 2 still refuses. That is what
 * defence in depth means, and it is why the single-line witness for that filter
 * is the STRUCTURAL assertion (`the admin re-select carries the session uid`)
 * rather than the outcome one. Both are present, and the outcome test is not
 * vacuous either: it reds when BOTH layers go. Recorded rather than papered
 * over, because a reader who expects one neuter to redden every test would
 * otherwise conclude the outcome test was broken.
 */
const reuseKeyRow = {
  value: null as
    | { id: string; user_id: string; disconnected_at: string | null }
    | null,
};

type KeyReadResult = {
  data: { id: string } | null;
  error: { code?: string; message?: string } | null;
};

/**
 * Founder 2026-11-25 — answers the own-key read the refusal makes. Default: no
 * row (so every pre-existing refusal pin keeps its exact body). A case that wants
 * a key named installs an owner-aware implementation.
 */
const ownKeyLabelReadMock = vi.fn(
  (_filters: CapturedFilters): { data: Record<string, unknown> | null; error: unknown } => ({
    data: null,
    error: null,
  }),
);

const reuseKeyAdminReadFault = { value: null as { code: string } | null };
const reuseKeyUserScopedReadFault = { value: null as { code: string } | null };

const reuseKeyAdminLookupMock = vi.fn((filters: CapturedFilters): KeyReadResult => {
  if (reuseKeyAdminReadFault.value) {
    return { data: null, error: reuseKeyAdminReadFault.value };
  }
  const row = reuseKeyRow.value;
  if (!row) return { data: null, error: null };
  // Postgres applies exactly the predicates the query carried — no more.
  if ("id" in filters && filters.id !== row.id) return { data: null, error: null };
  if ("user_id" in filters && filters.user_id !== row.user_id) {
    return { data: null, error: null };
  }
  if ("disconnected_at" in filters && filters.disconnected_at === null) {
    if (row.disconnected_at !== null) return { data: null, error: null };
  }
  return { data: { id: row.id }, error: null };
});

const reuseKeyUserScopedLookupMock = vi.fn(
  (filters: CapturedFilters): KeyReadResult => {
    if (reuseKeyUserScopedReadFault.value) {
      return { data: null, error: reuseKeyUserScopedReadFault.value };
    }
    const row = reuseKeyRow.value;
    if (!row) return { data: null, error: null };
    // ⛔ RLS FIRST, AND IT IS NOT A FILTER THE ROUTE CAN DROP.
    if (row.user_id !== MOCK_USER.id) return { data: null, error: null };
    if ("id" in filters && filters.id !== row.id) return { data: null, error: null };
    if ("user_id" in filters && filters.user_id !== row.user_id) {
      return { data: null, error: null };
    }
    if ("disconnected_at" in filters && filters.disconnected_at === null) {
      if (row.disconnected_at !== null) return { data: null, error: null };
    }
    return { data: { id: row.id }, error: null };
  },
);

/**
 * Phase 228 (CONN-04 / SC-2) — a `profiles` double that RECORDS every read and
 * answers the seeded role. The route must never read it: KEY_ORPHANED is the same
 * named answer for every role, so an allocator and a manager get the same bytes.
 */
const profilesReads: Array<{ filters: CapturedFilters }> = [];
const profilesRoleSeed = { value: "allocator" };

/** Phase 228 — the rotate leg's re-read select list, and its double. */
const ROTATE_REREAD_COLUMNS = "id, label, venue_account_id, disconnected_at, is_active";
const rotateRereadMock = vi.fn(
  (_filters: CapturedFilters): { data: Record<string, unknown> | null; error: unknown } => ({
    data: null,
    error: null,
  }),
);

/**
 * Phase 228 — the admin `update()` recorder: the payload and each `.eq` in
 * order, then `.select("id")`, answering `updateAnswer` (default one row).
 * Awaiting before `.select` still resolves `{ error: null }`, as the old double.
 */
const adminUpdates: Array<{
  table: string;
  payload: unknown;
  eqs: Array<[string, unknown]>;
  selected: string | null;
}> = [];
const updateAnswer = {
  value: { data: [{ id: "updated" }], error: null } as { data: unknown; error: unknown },
};
function makeAdminUpdate(table: string, payload: unknown) {
  recordWrite("admin", table, "update");
  const rec = { table, payload, eqs: [] as Array<[string, unknown]>, selected: null as string | null };
  adminUpdates.push(rec);
  const chain = {
    eq: (col: string, val: unknown) => {
      rec.eqs.push([col, val]);
      return chain;
    },
    // 294 C6: the rotate write adds `.is("deleted_at", null)`, pinned in
    // src/lib/api/rotate-key-secret.test.ts.
    is: () => chain,
    select: (cols: string) => {
      rec.selected = cols;
      return chain;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    then: (resolve: any) =>
      resolve(rec.selected === null ? { error: null } : updateAnswer.value),
  };
  return chain;
}

/** Phase 305 — the draft `venueStrategyLookupMock` last answered, and a fault for its session read. */
let lastVenueDraft: { id: string; wizard_session_id?: unknown } | null = null;
const draftSessionReadFault = { value: null as { code: string } | null };

/**
 * ⭐ THE CLIENT DOUBLE IS TABLE- AND FILTER-AWARE, and it has to be.
 *
 * The route now issues THREE distinct `select().…maybeSingle()` reads, two of
 * them against `strategies`. A double that ignored the table and the filters —
 * the shape this file used before 154-06 — would answer the session fence's
 * canned row to the venue fence's question, which is precisely the
 * wrong-row-resolution defect these tests exist to catch. Routing on the
 * filters the route ACTUALLY applied is what makes the assertions non-vacuous.
 */
function makeSelectBuilder(
  table: string,
  client: "admin" | "user-scoped" = "user-scoped",
  columns?: string,
) {
  const filters: CapturedFilters = {};
  capturedSelects.push({ table, client, filters, columns });
  if (table === "profiles") profilesReads.push({ filters });
  const node = {
    eq: (col: string, val: unknown) => {
      filters[col] = val;
      return node;
    },
    is: (col: string, val: unknown) => {
      filters[col] = val;
      return node;
    },
    // 225 review M-1 — the own-account holder read skips drafts and archived
    // rows in the query. Recorded under a suffixed key so no table router here
    // mistakes it for an equality filter.
    neq: (col: string, val: unknown) => {
      filters[`${col}:neq`] = val;
      return node;
    },
    not: (col: string, op: string, val: unknown) => {
      filters[`${col}:not.${op}`] = val;
      return node;
    },
    order: () => node,
    limit: () => node,
    // 225-07 — thenable api_keys list read: the same-account read is awaited
    // without `maybeSingle` and without an `id` filter (an `id` read is the
    // reuse arm's, which still ends in `maybeSingle`). Any other awaited chain
    // is a route read this double was not written for, so it rejects loudly.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    then: (resolve: any, reject: any) => {
      if (table !== "api_keys" || "id" in filters) {
        reject(new Error(`unexpected awaited select on ${table}`));
        return;
      }
      Promise.resolve(venueKeyLookupMock(filters))
        .then(({ data, error }) => ({
          data: error
            ? null
            : (Array.isArray(data) ? data : data ? [data] : []).map(toSameLoginRow),
          error,
        }))
        .then(resolve, reject);
    },
    maybeSingle: () => {
      if (table === "profiles") return { data: { role: profilesRoleSeed.value }, error: null };
      if (table === "strategy_keys") return keyMembershipLookupMock();
      if (table === "api_keys") {
        // ⭐ 162-05 — `api_keys` IS NOW READ BY TWO DIFFERENT QUESTIONS, and the
        // `id` filter is what tells them apart. The venue-identity fence asks
        // "(exchange, venue_account_id)"; the reuse arm asks "this exact id",
        // twice — once through the admin client and once user-scoped. Routing on
        // the filter AND on the client is what keeps the two ownership layers
        // separately observable; collapsing them would make the layer-2
        // assertions answer layer 1's question.
        // 225 PR-2 round 3 — the rollback's stamp re-read selects ONLY
        // `venue_account_id`, which no other read of this route does.
        if (client === "admin" && columns === "venue_account_id") {
          return stampedKeyReadMock();
        }
        if ("account_share_kind" in filters) {
          return compositeDependentReadMock(filters);
        }
        // Founder 2026-11-25 — the refusal's read of the caller's OWN key
        // (`own-account-holder.ts`): the only user-scoped `api_keys` read that
        // selects `label, created_at`.
        if (client === "user-scoped" && columns === "label, created_at") {
          return ownKeyLabelReadMock(filters);
        }
        // Phase 228 — the rotate leg's owner-scoped re-read, told apart by its
        // select list (it carries `id`, like the reuse arm's reads).
        if (client === "user-scoped" && columns === ROTATE_REREAD_COLUMNS) {
          return rotateRereadMock(filters);
        }
        if ("id" in filters) {
          return client === "admin"
            ? reuseKeyAdminLookupMock(filters)
            : reuseKeyUserScopedLookupMock(filters);
        }
        return venueKeyLookupMock(filters);
      }
      // `strategies` is read THREE times: the F6 session fence keys on
      // wizard_session_id, and the venue fence issues two reads on api_key_id.
      //
      // ⭐ 154.1 — THE TWO VENUE READS ARE ROUTED BY THE `status` FILTER, which
      // is the very filter this plan added. That coupling is deliberate: delete
      // `.eq("status","draft")` from the route and the draft-scoped read stops
      // being distinguishable here, so the seeded NON-draft row is answered to
      // the question that resolves a resumable draft — and the wedge pin below
      // reds instead of quietly re-labelling itself.
      if ("api_key_id" in filters) {
        return "status" in filters
          ? Promise.resolve(venueStrategyLookupMock()).then((answer) => {
              lastVenueDraft = answer.data;
              return answer;
            })
          : venueOwnerLookupMock();
      }
      // Phase 305 — the draft's session id, read apart from the draft on the
      // service-role client. It answers the draft just resolved, and only for
      // that row's id under the caller's own user id.
      if (client === "admin" && columns === "wizard_session_id") {
        const own = filters.id === lastVenueDraft?.id && filters.user_id === MOCK_USER.id;
        return {
          data: own ? { wizard_session_id: lastVenueDraft?.wizard_session_id ?? null } : null,
          error: draftSessionReadFault.value,
        };
      }
      // 164.2-04 — the reuse arm's post-23505 read. See
      // `collidingDraftLookupMock` for why `source` is the discriminator.
      // ⚠️ BOTH columns, not `source` alone: the venue fence's draft-scoped
      // read carries `source` too (route.ts:308). It is caught by the
      // `api_key_id` branch above, so this is belt-and-braces rather than
      // load-bearing — and it stays because the day that branch is reordered
      // the failure would be a canned row answering the wrong question.
      if ("source" in filters && "wizard_session_id" in filters) {
        return collidingDraftLookupMock();
      }
      return draftLookupMock();
    },
  };
  return node;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    // ⛔ PHASE 156 / CONNECT-02 — this `.rpc` is the WRONG DOOR and exists only
    // to be caught using it. `create_wizard_strategy` is a service-role writer;
    // reaching it from here is the user-scoped fallback the phase closes. See
    // the `rpcCallSites` docblock above for why the throw is armed per-case.
    rpc: (...args: unknown[]) => userScopedRpc(...args),
    from: (table: string) => ({
      select: (cols?: string) => makeSelectBuilder(table, "user-scoped", cols),
      update: (...args: unknown[]) => {
        recordWrite("user-scoped", table, "update");
        return assetClassUpdateMock(...args);
      },
      ...makeWriteVerbs("user-scoped", table),
    }),
  }),
}));

/**
 * 154-06 — the service-role client the venue fence needs.
 *
 * `api_keys.venue_account_id` is NOT on the column-SELECT allowlist
 * (20260410225608 + its three extensions), and Postgres requires SELECT
 * privilege on every column a query REFERENCES — a WHERE filter included — so
 * the user-scoped client structurally cannot perform this read. Same reason
 * `finalize-wizard/route.ts:1223` reads the sibling `attested_venue` through
 * the admin client.
 *
 * `adminClientThrows` drives the missing-SUPABASE_SERVICE_ROLE_KEY case. ⚠️ FOR
 * THE VENUE-IDENTITY FENCE, and only for it, that must degrade to a dark fence
 * and never to a failed submit — the DB's unique index is still the backstop,
 * so a missing credential is not a reason to fail a submit that would otherwise
 * succeed. That sentence is unchanged and the fence behaviour it describes is
 * still tested (`resolveByVenueIdentity`'s catch arm, route.ts:195-205).
 *
 * ⛔ AND IT IS THE OPPOSITE FOR THE RPC (Phase 156 / CONNECT-03). This mock now
 * serves TWO consumers: the fence's `from(...).select(...)` AND the wizard
 * RPC, because `create_wizard_strategy` becomes a service-role writer that
 * `authenticated` may not call at all. When the service key is absent the RPC
 * cannot be dialled by any client, so the honest answer is 503
 * SEAM_MISCONFIGURED with NOTHING submitted — never a silent fallback onto the
 * user-scoped client, which is precisely the door this phase closes and would
 * make every gate in it pass vacuously.
 *
 * ⚠️ NOT `importActual`-EXTENDED, deliberately, and it is the one place in this
 * file that departs from the extend-don't-replace convention at :83-91. The
 * real `@/lib/supabase/admin` exports exactly one symbol, `createAdminClient`,
 * whose whole body is "read two env vars and open a live service-role
 * connection". There is no pure helper to preserve and nothing to drift
 * against — importActual here would either throw on the missing env or open a
 * real client against a real project from a unit test.
 */
const adminClientThrows = { value: false };
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (adminClientThrows.value) {
      throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for admin operations");
    }
    return {
      rpc: (...args: unknown[]) => adminRpc(...args),
      from: (table: string) => ({
        select: (cols?: string) => makeSelectBuilder(table, "admin", cols),
        update: (payload: unknown) => makeAdminUpdate(table, payload),
        ...makeWriteVerbs("admin", table),
      }),
    };
  },
}));

// Pull POST after mocks so module-init reads the mocked deps.
async function importPost() {
  const mod = await import("./route");
  return mod.POST;
}

const WIZARD_SESSION_ID = "11111111-2222-4333-8444-555555555555";
const STRATEGY_ID = "ssssssss-ssss-4sss-8sss-ssssssssssss";
const API_KEY_ID = "kkkkkkkk-kkkk-4kkk-8kkk-kkkkkkkkkkkk";

const VALID_BODY = {
  exchange: "okx",
  api_key: "okx-key-with-enough-chars",
  api_secret: "okx-secret-with-enough-chars",
  passphrase: "okx-passphrase",
  label: "regression test key",
  wizard_session_id: WIZARD_SESSION_ID,
};

function makeReq(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/strategies/create-with-key", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

/**
 * 140.4-13 / SEAMRIM-05 — the SHARPEST site in the class.
 *
 * ⚠️ Before this plan a limiter MISCONFIGURATION answered 429 with
 * `code: "KEY_RATE_LIMIT"`, whose copy reads *"a transient, exchange-side
 * throttle and not a problem with your key"*. While Upstash is down that is
 * false for EVERY user on their FIRST click — our outage, blamed on the user's
 * exchange, on the step where they hand us a credential.
 *
 * The 429 half is the anti-regression: the deny arm still answers the same wire
 * SHAPE it answered before, key order included.
 *
 * ⚠️ 164.2-04 / criterion 4b — THE WORDS "a REAL throttle" USED TO STAND HERE
 * AND WERE FALSE. There is no throttle on this path in either direction:
 * `userActionLimiter` is our own per-USER bucket keyed
 * `strategies-create-with-key:<uid>`, and no exchange is consulted before it
 * denies. So the 429 was misattributed for exactly the same reason the 503 was
 * — one blamed the venue for our limiter being DOWN, the other blamed the venue
 * for our limiter being ENFORCED — and only the first half was fixed in 140.4.
 * Both arms now name the party that actually refused.
 */
describe("[140.4-13 / SEAMRIM-05] POST /api/strategies/create-with-key — the limiter deny arm", () => {
  afterEach(() => {
    limiter.result = { success: true };
    vi.restoreAllMocks();
  });

  it("ratelimit_misconfigured → 503 and NOT the exchange-blaming KEY_RATE_LIMIT", async () => {
    limiter.result = {
      success: false,
      retryAfter: 60,
      reason: "ratelimit_misconfigured",
    };

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(
      body.code,
      "Our own limiter's store being unreachable must not render as the " +
        "user's exchange throttling their key.",
    ).not.toBe("KEY_RATE_LIMIT");
    // ⚠️ 164.2-04 — THE LINE ABOVE WENT VACUOUS ON THIS ROUTE and is kept only
    // as the historical pin. Criterion 4b took `KEY_RATE_LIMIT` off both of
    // this route's limiter arms, so "not KEY_RATE_LIMIT" is now satisfied by a
    // code the route can no longer emit from its own source at all. The claim
    // the case was written to defend — a misconfiguration must not render as a
    // rate limit — is carried by THIS assertion from here on, and it names the
    // code the throttled arm actually answers now.
    expect(
      body.code,
      "Our own limiter's store being unreachable must not render as the user " +
        "having hit our cap either: nothing was counted, nothing was denied on " +
        "a quota, and 'wait, then run the same action again' is a remedy that " +
        "cannot clear a store that is down.",
    ).not.toBe("RATE_LIMITED");
    expect(body.code).toBe("SEAM_MISCONFIGURED");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
  });

  it("a genuine throttle → 429 with a BYTE-IDENTICAL body and headers", async () => {
    limiter.result = { success: false, retryAfter: 42 };

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(429);
    // Hand-typed from the pre-adoption source: `{code, error}` in THAT key
    // order, NO_STORE_HEADERS + Retry-After.
    // 140.4-16 / WR-03 — byte-wise, because `toEqual` on parsed JSON does NOT
    // compare key order (measured: a swap left all four receipts green). See
    // the note in `keys/sync/route.test.ts`.
    //
    // ⛔ THIS CASE'S CODE WAS INVERTED BY 164.2-04 (criterion 4b), and the
    // inversion is deliberate. It used to pin `KEY_RATE_LIMIT` and its own
    // describe called that "the anti-regression: a REAL throttle still answers
    // exactly what it answered before". THAT PREMISE WAS WRONG, and the class
    // fix is the reason: `userActionLimiter` is not a throttle at all, real or
    // otherwise — it is OUR per-USER bucket, keyed
    // `strategies-create-with-key:<uid>`. No exchange is consulted on this
    // path, so the code whose copy says "a transient, exchange-side throttle"
    // and whose second fix line offers "try a different exchange account" was
    // describing a party that had not been involved and naming a remedy that
    // cannot clear a bucket keyed on the user. `RATE_LIMITED` already carried
    // the honest sentence ("the cap is ours, not your exchange's").
    //
    // ⭐ WHAT THE CASE STILL PINS IS UNCHANGED AND IS THE POINT: the body is
    // `{code, error}` in THAT key order, byte-wise, with NO_STORE_HEADERS and
    // Retry-After. Only the code token moved; the wire SHAPE is still fenced.
    expect(await res.clone().text()).toBe(
      '{"code":"RATE_LIMITED","error":"Too many requests"}',
    );
    const throttledBody = await res.json();
    expect(throttledBody).toEqual({
      code: "RATE_LIMITED",
      error: "Too many requests",
    });
    expect(
      throttledBody.code,
      "The per-user cap must not render as the user's exchange throttling " +
        "their key. KEY_RATE_LIMIT stays reachable on this route only through " +
        "classifyKeyValidationError, where the throttle really is the venue's.",
    ).not.toBe("KEY_RATE_LIMIT");
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(validateKeyMock).not.toHaveBeenCalled();
  });

  it("success → the deny arm does not fire", async () => {
    limiter.result = { success: true };
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).not.toBe(429);
    expect(res.status).not.toBe(503);
    expect(validateKeyMock).toHaveBeenCalled();
  });
});

describe("POST /api/strategies/create-with-key — envelope-encryption shape", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    assetClassUpdateMock.mockClear();

    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });

    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  it("accepts api_secret_encrypted=null (envelope-encryption contract) and returns 200", async () => {
    // The Python service intentionally returns api_secret_encrypted: null
    // because all credentials are bundled inside api_key_encrypted.
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      strategy_id: STRATEGY_ID,
      api_key_id: API_KEY_ID,
    });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    const [rpcName, rpcArgs] = rpcMock.mock.calls[0];
    expect(rpcName).toBe("create_wizard_strategy");
    expect((rpcArgs as Record<string, unknown>).p_api_key_encrypted).toBe(
      "encrypted-blob-base64",
    );
    expect((rpcArgs as Record<string, unknown>).p_api_secret_encrypted).toBeNull();

    // #597 — the draft is force-derived to 'crypto' right after creation so any
    // sync-preview compute in the wizard window annualizes √365, not the DB
    // DEFAULT 'traditional' √252. Every create-with-key strategy is API-keyed on
    // a crypto venue, so the derive is unconditional.
    expect(assetClassUpdateMock).toHaveBeenCalledTimes(1);
    expect(assetClassUpdateMock).toHaveBeenCalledWith({ asset_class: "crypto" });
  });

  it("170.1.2 WR-04: a blank label is stored with the venue display name, never the lowercase code", async () => {
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    const POST = await importPost();
    const res = await POST(makeReq({ ...VALID_BODY, label: "   " }));

    expect(res.status).toBe(200);
    const [, rpcArgs] = rpcMock.mock.calls[0];
    expect((rpcArgs as Record<string, unknown>).p_label).toBe("OKX key");
  });

  it("still 502s when api_key_encrypted itself is missing", async () => {
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: undefined,
      api_secret_encrypted: null,
      kek_version: 1,
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.code).toBe("UNKNOWN");
    // H-0305 consistency: error bodies are uniform { code } only — no raw
    // message leaks into the response (detail is in the server log instead).
    expect(json.error).toBeUndefined();
  });
});

/**
 * P467 — scope-rejection coverage. The route MUST reject any key whose
 * scopes broaden beyond read-only. Pre-fix this code path had ZERO test
 * coverage; a regression that silently widened the accepted scopes would
 * promote a trading-capable key into a draft strategy without ever
 * failing CI. These tests pin:
 *
 *   (a) trading=true alone           → 400 + KEY_HAS_TRADING_PERMS
 *   (b) withdraw=true alone          → 400 + KEY_HAS_WITHDRAW_PERMS
 *   (c) both trading + withdraw=true → 400, withdraw classification wins
 *   (d) read_only=true (happy)       → 200 (envelope round-trip)
 *   (e) validateKey throws (network) → 502 + KEY_NETWORK_TIMEOUT
 *
 * (e) reflects the route's actual error-classification block: a thrown
 * error is caught and bucketed into a wizardErrors code, then mapped to
 * an HTTP status by fault class (H-0310). Upstream failures return 5xx
 * because the caller's request was well-formed — the exchange/upstream
 * is what failed: KEY_NETWORK_TIMEOUT and KEY_IP_ALLOWLIST → 502,
 * KEY_RATE_LIMIT → 503. Genuine client faults (e.g. KEY_INVALID_SIGNATURE)
 * stay 400.
 */
describe("POST /api/strategies/create-with-key — P467 scope-rejection paths", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();

    // Encryption + RPC stay valid; only validateKey shape varies per test.
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  it("(a) rejects a key with trading scope (read_only=false, permissions=['read','trade'])", async () => {
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: false,
      permissions: ["read", "trade"],
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("KEY_HAS_TRADING_PERMS");
    // Critical: the broadened key must NEVER reach the RPC.
    expect(rpcMock).not.toHaveBeenCalled();
    // Critical: the broadened key must NEVER be encrypted to disk.
    expect(encryptKeyMock).not.toHaveBeenCalled();
  });

  it("(b) rejects a key with withdraw scope (read_only=false, permissions=['read','withdraw'])", async () => {
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: false,
      permissions: ["read", "withdraw"],
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("KEY_HAS_WITHDRAW_PERMS");
    expect(rpcMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
  });

  it("(c) rejects a key with BOTH trading and withdraw scopes — withdraw classification wins", async () => {
    // Route logic: includes("withdraw") is checked first; combined-scope
    // keys must surface as KEY_HAS_WITHDRAW_PERMS so the wizard's re-key
    // copy advertises the worst-case scope.
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: false,
      permissions: ["read", "trade", "withdraw"],
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("KEY_HAS_WITHDRAW_PERMS");
    expect(rpcMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
  });

  it("(d) accepts a read-only key (read_only=true) and returns 200", async () => {
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      strategy_id: STRATEGY_ID,
      api_key_id: API_KEY_ID,
    });
    // Only AFTER read-only is confirmed do we encrypt + insert.
    expect(encryptKeyMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it("(e) classifies a network failure during validateKey as KEY_NETWORK_TIMEOUT (502 upstream)", async () => {
    // The route catches anything thrown from validateKey and bucketizes
    // it into a wizardErrors code. The classifier in route.ts:249-261
    // routes "timeout" / "etimedout" strings to KEY_NETWORK_TIMEOUT.
    const consoleErr = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    validateKeyMock.mockRejectedValue(
      new Error("upstream ETIMEDOUT after 15000ms"),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.code).toBe("KEY_NETWORK_TIMEOUT");
    // No encryption, no RPC — the validation step short-circuited.
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    consoleErr.mockRestore();
  });

  // FIX 3 facet a (Phase 110.1 / DOGFOOD-3) — the Python /api/validate-key
  // route returns only { valid, read_only }; it NEVER populates `permissions`.
  // So a real rejection arrives as a bare read_only:false. The pre-fix code
  // always fell through to KEY_HAS_TRADING_PERMS, asserting an UNOBSERVED trade
  // scope. This test FAILS against that: a bare read_only:false must map to the
  // honest KEY_NOT_READ_ONLY, not "trading permissions enabled". Key is still
  // rejected (still 400, never encrypted/inserted).
  it("(f) regression: bare read_only:false (NO permissions field, as Python actually returns) → KEY_NOT_READ_ONLY, not KEY_HAS_TRADING_PERMS", async () => {
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: false,
      // permissions intentionally OMITTED — this is the real /api/validate-key
      // shape (routers/exchange.py returns only { valid, read_only }).
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("KEY_NOT_READ_ONLY");
    // The mislabel must be gone — we never observed a trade scope.
    expect(json.code).not.toBe("KEY_HAS_TRADING_PERMS");
    // Fail-closed preserved: still rejected, never encrypted or inserted.
    expect(rpcMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
  });

  // FIX 3 facet b (Phase 110.1 / DOGFOOD-3) — the Python probe fail-closed
  // detail ("Could not verify the key's permission scopes…") previously fell
  // through the catch classifier to code=UNKNOWN, status=500 — reading as a
  // terminal "something went wrong, team notified" for a TRANSIENT upstream
  // blip. This test FAILS against that: it must map to a retryable 5xx with a
  // retry-flavored code.
  it("(g) regression: a 'could not verify permission scopes' probe failure → retryable 5xx + KEY_PROBE_FAILED, not 500/UNKNOWN", async () => {
    const consoleErr = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    validateKeyMock.mockRejectedValue(
      new Error("Could not verify the key's permission scopes"),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    // Retryable upstream fault, NOT a terminal 500.
    expect(res.status).toBeGreaterThanOrEqual(502);
    expect(res.status).toBeLessThan(504);
    expect(res.status).not.toBe(500);
    const json = await res.json();
    expect(json.code).toBe("KEY_PROBE_FAILED");
    expect(json.code).not.toBe("UNKNOWN");
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    consoleErr.mockRestore();
  });

  // DOGFOOD (2026-07-18) — a genuine exchange auth rejection. The worker's
  // AUTH_FAILED arm (services/exchange.py) raises HTTP 400 with the STABLE
  // detail "Authentication failed. Check your API key and secret." for e.g.
  // Deribit error 13004 invalid_credentials (testnet:false, a live production
  // account). Pre-fix that detail matched NO catch-classifier branch and fell
  // through to code=UNKNOWN status=500 — the terminal "something went wrong,
  // our team has been notified" screen — hiding a plain wrong/regenerated key
  // from the founder. This FAILS against that: it must surface the actionable
  // client-fault KEY_AUTH_FAILED at 400, and must NOT borrow
  // KEY_INVALID_SIGNATURE (whose copy falsely asserts the key was accepted).
  it("(h) regression: worker 'Authentication failed' (Deribit invalid_credentials) → KEY_AUTH_FAILED 400, not UNKNOWN/500", async () => {
    const consoleErr = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    validateKeyMock.mockRejectedValue(
      new Error("Authentication failed. Check your API key and secret."),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    // Client fault (bad credentials) — a 400 the user can act on, NOT the
    // terminal 500 UNKNOWN.
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("KEY_AUTH_FAILED");
    expect(json.code).not.toBe("UNKNOWN");
    expect(json.code).not.toBe("KEY_INVALID_SIGNATURE");
    // Fail-closed: rejected before any encryption or DB insert.
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    consoleErr.mockRestore();
  });
});

/**
 * SFOX-03 / 119-CONTEXT Q1 (LOCKED) — the SECURITY-SENSITIVE api_secret carve-out.
 *
 * sFOX authenticates with a SINGLE Bearer token (no api_secret — 118-RESEARCH
 * confirmed). For `exchange === "sfox"` ONLY, the :61 `length < 8` secret gate must
 * admit a missing/empty secret, normalize it to "", and route it through the SAME
 * validateKey/encryptKey chokepoint (trimCredential("") === "") — never a parallel
 * path. Every ccxt exchange (binance/okx/bybit/deribit) keeps the byte-identical
 * KEY_INVALID_FORMAT "api_secret is required" rejection for a short/empty secret,
 * proving the relaxation weakens nothing (T-119-08/09/11). The 512-char DoS bound is
 * retained for any present sfox secret.
 */
describe("POST /api/strategies/create-with-key — sfox api_secret carve-out (SFOX-03)", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    assetClassUpdateMock.mockClear();
    draftLookupMock.mockReset();
    draftLookupMock.mockResolvedValue({ data: null, error: null });
    // F2 (Phase 122): the carve-out only runs when the server go-live flag is
    // ON. These tests exercise the ENABLED path; the disabled default is covered
    // by the dedicated fail-closed block below.
    process.env.SFOX_ENABLED = "true";
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  afterEach(() => {
    delete process.env.SFOX_ENABLED;
  });

  const SFOX_TOKEN = "sfox-bearer-token-value";
  const SFOX_BODY = {
    exchange: "sfox",
    api_key: SFOX_TOKEN,
    label: "sfox key",
    wizard_session_id: WIZARD_SESSION_ID,
  };

  it("admits sfox through isSupportedExchange and accepts NO api_secret (validateKey gets '')", async () => {
    const POST = await importPost();
    const res = await POST(makeReq(SFOX_BODY));

    expect(res.status).toBe(200);
    // Proves 119-01's SUPPORTED_EXCHANGES wiring (not just the constant): had the
    // :47 gate rejected sfox we'd see 400 "Unsupported exchange" here. The absent
    // secret is normalized to "" and passed through the SAME funnel the ccxt path uses.
    expect(validateKeyMock).toHaveBeenCalledWith("sfox", SFOX_TOKEN, "", undefined, { userId: MOCK_USER.id });
    expect(encryptKeyMock).toHaveBeenCalledWith("sfox", SFOX_TOKEN, "", undefined, { userId: MOCK_USER.id });
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["empty string", ""],
  ])("normalizes sfox api_secret=%s to '' through the shared chokepoint", async (_label, secret) => {
    const body: Record<string, unknown> = { ...SFOX_BODY };
    if (secret !== undefined) body.api_secret = secret;

    const POST = await importPost();
    const res = await POST(makeReq(body));

    expect(res.status).toBe(200);
    expect(validateKeyMock).toHaveBeenCalledWith("sfox", SFOX_TOKEN, "", undefined, { userId: MOCK_USER.id });
  });

  // WR-01: mixed-case sfox is handled IDENTICALLY to the validate-and-encrypt
  // allocator route — the carve-out matches case-insensitively AND the value
  // stamped into the RPC (and stored in the DB) is the canonical lowercase 'sfox'.
  it.each(["sFOX", "SFOX", "Sfox"])(
    "accepts mixed-case %s and normalizes to canonical 'sfox' (accepted with empty secret, p_exchange='sfox')",
    async (exchange) => {
      const POST = await importPost();
      const res = await POST(makeReq({ ...SFOX_BODY, exchange }));

      expect(res.status).toBe(200);
      expect(validateKeyMock).toHaveBeenCalledWith("sfox", SFOX_TOKEN, "", undefined, { userId: MOCK_USER.id });
      expect(encryptKeyMock).toHaveBeenCalledWith("sfox", SFOX_TOKEN, "", undefined, { userId: MOCK_USER.id });
      const [, rpcArgs] = rpcMock.mock.calls[0];
      expect((rpcArgs as Record<string, unknown>).p_exchange).toBe("sfox");
    },
  );

  it("stamps p_exchange='sfox' into the create_wizard_strategy RPC payload (DB CHECK admits it per 119-01)", async () => {
    const POST = await importPost();
    const res = await POST(makeReq(SFOX_BODY));

    expect(res.status).toBe(200);
    const [rpcName, rpcArgs] = rpcMock.mock.calls[0];
    expect(rpcName).toBe("create_wizard_strategy");
    expect((rpcArgs as Record<string, unknown>).p_exchange).toBe("sfox");
  });

  it("STILL rejects a sfox api_secret longer than 512 chars — DoS bound kept for the optional field", async () => {
    const POST = await importPost();
    const res = await POST(makeReq({ ...SFOX_BODY, api_secret: "s".repeat(513) }));

    expect(res.status).toBe(400);
    // 142.2-07 / MT5-04: the CAP is byte-unchanged; only the code it answers
    // moved off the format bucket. A length cap is not a format failure.
    expect((await res.json()).code).toBe("KEY_INPUT_TOO_LONG");
    expect(validateKeyMock).not.toHaveBeenCalled();
  });

  it("surfaces KEY_AUTH_FAILED when the worker rejects sfox auth (shared classifier, no wizardErrors edit)", async () => {
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    validateKeyMock.mockRejectedValue(
      new Error("Authentication failed. Check your API key and secret."),
    );

    const POST = await importPost();
    const res = await POST(makeReq(SFOX_BODY));

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("KEY_AUTH_FAILED");
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    consoleErr.mockRestore();
  });

  it.each(["binance", "okx", "bybit", "deribit"])(
    "STILL rejects %s with a 7-char api_secret — KEY_INVALID_FORMAT 'api_secret is required' (ccxt unchanged)",
    async (exchange) => {
      const POST = await importPost();
      const res = await POST(
        makeReq({
          exchange,
          api_key: "ccxt-key-with-enough-chars",
          api_secret: "short77", // 7 chars — below the < 8 gate
          passphrase: "pp",
          wizard_session_id: WIZARD_SESSION_ID,
        }),
      );

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.code).toBe("KEY_INVALID_FORMAT");
      expect(json.error).toBe("api_secret is required");
      expect(validateKeyMock).not.toHaveBeenCalled();
    },
  );

  it.each(["binance", "okx", "bybit", "deribit"])(
    "STILL rejects %s with an EMPTY api_secret (carve-out is sfox-only)",
    async (exchange) => {
      const POST = await importPost();
      const res = await POST(
        makeReq({
          exchange,
          api_key: "ccxt-key-with-enough-chars",
          api_secret: "",
          passphrase: "pp",
          wizard_session_id: WIZARD_SESSION_ID,
        }),
      );

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.code).toBe("KEY_INVALID_FORMAT");
      expect(json.error).toBe("api_secret is required");
      expect(validateKeyMock).not.toHaveBeenCalled();
    },
  );
});

/**
 * F2 (Phase 122 — STRUCTURAL server gate): with SFOX_ENABLED unset (default), a
 * sfox connect must FAIL CLOSED — a clean 400 "not yet available", no live
 * probe (validateKey), no saved key, no api_verified draft. The client flag
 * NEXT_PUBLIC_SFOX_ENABLED only hides the card; this proves the SERVER refuses
 * a hand-crafted sfox request. ccxt exchanges are unaffected by the flag.
 */
describe("POST /api/strategies/create-with-key — sfox server gate (F2, SFOX_ENABLED off)", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    draftLookupMock.mockReset();
    draftLookupMock.mockResolvedValue({ data: null, error: null });
    delete process.env.SFOX_ENABLED;
    validateKeyMock.mockResolvedValue({ valid: true, read_only: true, permissions: ["read"] });
    encryptKeyMock.mockResolvedValue({ api_key_encrypted: "encrypted-blob-base64" });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  it.each(["sfox", "sFOX", "SFOX"])(
    "fails closed for %s (400 not-available, no live probe, no key saved)",
    async (exchange) => {
      const POST = await importPost();
      const res = await POST(
        makeReq({
          exchange,
          api_key: "sfox-bearer-token-value",
          label: "sfox key",
          wizard_session_id: WIZARD_SESSION_ID,
        }),
      );

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.code).toBe("KEY_VENUE_NOT_ENABLED");
      expect(json.error).toBe("sFOX integration is not yet available.");
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(encryptKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    },
  );

  it("does NOT gate ccxt — binance runs normally with SFOX_ENABLED unset", async () => {
    const POST = await importPost();
    const res = await POST(
      makeReq({
        exchange: "binance",
        api_key: "ccxt-key-with-enough-chars",
        api_secret: "ccxt-secret-enough",
        wizard_session_id: WIZARD_SESSION_ID,
      }),
    );

    expect(res.status).toBe(200);
    expect(validateKeyMock).toHaveBeenCalled();
  });
});

/**
 * Phase 135 (MT5SRC-03) — mt5 acceptance. 'mt5' was auto-widened into
 * SUPPORTED_EXCHANGES in plan 135-02, so isSupportedExchange admits it with
 * ZERO route.ts edits. mt5 is the MIRROR-IMAGE of the sfox carve-out: it flows
 * the api_secret-REQUIRED path (no sfox-style relaxation), and an invalid
 * exchange value is STILL rejected (defense-in-depth: TS enum → pydantic
 * Literal → SQL CHECK). The worker's is_mt5 branch + its mt5_enabled_server()
 * go-dark gate are the authoritative live-probe controls behind this route.
 */
describe("POST /api/strategies/create-with-key — mt5 acceptance (MT5SRC-03)", () => {
  beforeEach(() => {
    // Acceptance = the go-live state: MT5_ENABLED=true so the server gate (added
    // in this route to mirror validate-and-encrypt + the sfox precedent) lets the
    // connect through. The gate's fail-closed behavior is pinned in the separate
    // "mt5 server gate (MT5_ENABLED off)" block below.
    process.env.MT5_ENABLED = "true";
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    draftLookupMock.mockReset();
    draftLookupMock.mockResolvedValue({ data: null, error: null });
    assetClassUpdateMock.mockClear();
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  const MT5_BODY = {
    exchange: "mt5",
    api_key: "500123456", // login → api_key slot (≥8 chars)
    api_secret: "investor-password-123", // investor password → api_secret slot
    passphrase: "MetaQuotes-Demo", // broker server → passphrase slot
    label: "mt5 key",
    wizard_session_id: WIZARD_SESSION_ID,
  };

  it("accepts exchange=mt5 (clears isSupportedExchange) and stamps p_exchange='mt5' into the RPC", async () => {
    const POST = await importPost();
    const res = await POST(makeReq(MT5_BODY));

    expect(res.status).toBe(200);
    // login/api_key, investor pw/api_secret, broker server/passphrase — the
    // exact slot mapping the worker's is_mt5 branch reads back.
    expect(validateKeyMock).toHaveBeenCalledWith(
      "mt5",
      "500123456",
      "investor-password-123",
      "MetaQuotes-Demo",
      { userId: MOCK_USER.id },
    );
    const [rpcName, rpcArgs] = rpcMock.mock.calls[0];
    expect(rpcName).toBe("create_wizard_strategy");
    expect((rpcArgs as Record<string, unknown>).p_exchange).toBe("mt5");
  });

  it("stamps asset_class='traditional' for mt5 (√252, MT5RECON-02) — NOT the crypto default", async () => {
    // MT5RECON-02: mt5 is forex/CFD = TRADITIONAL √252. The draft force-derive is
    // now venue-aware (isCryptoExchange(exchange) ? 'crypto' : 'traditional'), so
    // an mt5 draft must NOT inherit the crypto default that every crypto venue
    // gets. WIRING test: a neutered call site (reverting to the unconditional
    // 'crypto' literal) persists 'crypto' here and reddens this. The okx test
    // above pins the crypto venue stays byte-identical ('crypto').
    const POST = await importPost();
    const res = await POST(makeReq(MT5_BODY));

    expect(res.status).toBe(200);
    expect(assetClassUpdateMock).toHaveBeenCalledTimes(1);
    expect(assetClassUpdateMock).toHaveBeenCalledWith({
      asset_class: "traditional",
    });
  });

  it("flows the api_secret-REQUIRED path — mt5 with NO api_secret is a 400 (no sfox relaxation leak)", async () => {
    const POST = await importPost();
    const res = await POST(
      makeReq({
        exchange: "mt5",
        api_key: "500123456",
        passphrase: "MetaQuotes-Demo",
        label: "mt5 key",
        wizard_session_id: WIZARD_SESSION_ID,
      }),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    // 142.2-07 / MT5-04: an ABSENT investor password is a missing field, not a
    // malformed one. The ccxt `<8` arm below keeps KEY_INVALID_FORMAT because
    // that one really is a format judgement.
    expect(json.code).toBe("KEY_MISSING_REQUIRED_FIELD");
    expect(json.error).toBe("api_secret is required");
    expect(validateKeyMock).not.toHaveBeenCalled();
  });

  it("accepts a SHORT (<8) mt5 login — a broker account number is often 5-7 digits (RED-TEAM: mt5 login is NOT ccxt-key-shaped, so the <8 rejection must not apply)", async () => {
    const POST = await importPost();
    const res = await POST(makeReq({ ...MT5_BODY, api_key: "500123" }));

    expect(res.status).toBe(200);
    // The short login flows through to the live probe unchanged — it was NOT
    // wrongly rejected as KEY_INVALID_FORMAT by the ccxt <8 rule.
    expect(validateKeyMock).toHaveBeenCalledWith(
      "mt5",
      "500123",
      "investor-password-123",
      "MetaQuotes-Demo",
      { userId: MOCK_USER.id },
    );
  });

  it("rejects mt5 with a blank broker server/passphrase (three-credential presence, RED-TEAM)", async () => {
    const POST = await importPost();
    const res = await POST(makeReq({ ...MT5_BODY, passphrase: "" }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("KEY_MISSING_REQUIRED_FIELD");
    expect(validateKeyMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a control-character-only value (non-blank to JS trim, blank to Python strip)", "\u001f"],
    ["over the 128-character cap", "s".repeat(129)],
  ])(
    "founder ruling 2026-11-25: rejects an MT5 key whose server is %s, with KEY_MT5_WRONG_SERVER before validate, encrypt and the RPC",
    async (_label, passphrase) => {
      const POST = await importPost();
      const res = await POST(makeReq({ ...MT5_BODY, passphrase }));

      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("KEY_MT5_WRONG_SERVER");
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(encryptKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    },
  );

  it("STILL 400s an invalid exchange value (three-layer lockstep: bogus never admitted)", async () => {
    const POST = await importPost();
    const res = await POST(makeReq({ ...MT5_BODY, exchange: "notanexchange" }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("KEY_UNSUPPORTED_VENUE");
    expect(json.error).toBe("Unsupported exchange");
    expect(validateKeyMock).not.toHaveBeenCalled();
  });

  afterEach(() => {
    delete process.env.MT5_ENABLED;
  });
});

/**
 * Phase 135 (MT5SRC-03) — STRUCTURAL server gate (regression for the ship-review
 * finding). This is the route the wizard ConnectKeyStep actually submits to, so
 * the gate MUST live here — not only on validate-and-encrypt. With MT5_ENABLED
 * unset (the client-on/server-off half-state during a phased flag flip), an mt5
 * connect must FAIL CLOSED with a clean 400 "not yet available" BEFORE any live
 * probe (validateKey), no key saved, no draft. Without the gate the request falls
 * through to the Python /validate-key gate, whose MT5_DISABLED_DETAIL matches no
 * classifyKeyValidationError branch → UNKNOWN → 500. These tests redden if the
 * gate is removed. Mirrors the sfox server-gate block verbatim.
 */
describe("POST /api/strategies/create-with-key — mt5 server gate (MT5_ENABLED off)", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    draftLookupMock.mockReset();
    draftLookupMock.mockResolvedValue({ data: null, error: null });
    delete process.env.MT5_ENABLED;
    validateKeyMock.mockResolvedValue({ valid: true, read_only: true, permissions: ["read"] });
    encryptKeyMock.mockResolvedValue({ api_key_encrypted: "encrypted-blob-base64" });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  it.each(["mt5", "MT5", "Mt5"])(
    "fails closed for %s (400 not-available, no live probe, no key saved)",
    async (exchange) => {
      const POST = await importPost();
      const res = await POST(
        makeReq({
          exchange,
          api_key: "500123456",
          api_secret: "investor-password-123",
          passphrase: "MetaQuotes-Demo",
          label: "mt5 key",
          wizard_session_id: WIZARD_SESSION_ID,
        }),
      );

      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.code).toBe("KEY_VENUE_NOT_ENABLED");
      expect(json.error).toBe("MT5 integration is not yet available.");
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(encryptKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    },
  );

  it.each(["1", "TRUE", "yes", " true"])(
    "stays fail-closed for a non-exact MT5_ENABLED=%s (strict === 'true')",
    async (flag) => {
      process.env.MT5_ENABLED = flag;
      const POST = await importPost();
      const res = await POST(
        makeReq({
          exchange: "mt5",
          api_key: "500123456",
          api_secret: "investor-password-123",
          passphrase: "MetaQuotes-Demo",
          label: "mt5 key",
          wizard_session_id: WIZARD_SESSION_ID,
        }),
      );

      expect(res.status).toBe(400);
      expect(validateKeyMock).not.toHaveBeenCalled();
      delete process.env.MT5_ENABLED;
    },
  );

  it("does NOT gate ccxt — binance runs normally with MT5_ENABLED unset", async () => {
    const POST = await importPost();
    const res = await POST(
      makeReq({
        exchange: "binance",
        api_key: "ccxt-key-with-enough-chars",
        api_secret: "ccxt-secret-enough",
        wizard_session_id: WIZARD_SESSION_ID,
      }),
    );

    expect(res.status).toBe(200);
    expect(validateKeyMock).toHaveBeenCalled();
  });
});

/**
 * F6 (H-0304/H-0311) — pre-Railway idempotency fence. A double-submit or
 * browser retry carrying the same wizard_session_id must NOT spin a second
 * live-exchange validate + key encryption; the route returns the existing
 * draft instead. Pins that the fence short-circuits BEFORE validateKey /
 * encryptKey / the create_wizard_strategy RPC.
 */
describe("POST /api/strategies/create-with-key — idempotency fence (F6 H-0304/H-0311)", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    draftLookupMock.mockReset();
    // Default: no existing draft (overridden per-test).
    draftLookupMock.mockResolvedValue({ data: null, error: null });
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  it("returns the existing draft and skips Railway validate+encrypt+RPC when a draft already exists for this (user, wizard_session_id), and answers deduped:true (Phase 213 decision (a), supersedes the byte-identical F6 arm)", async () => {
    draftLookupMock.mockResolvedValueOnce({
      data: { id: STRATEGY_ID, api_key_id: API_KEY_ID },
      error: null,
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      strategy_id: STRATEGY_ID,
      api_key_id: API_KEY_ID,
      // Phase 213 decision (a), 2026-11-14: the F6 arm now flags the replay.
      // Before it, this body carried no `deduped` (the venue-fence arm alone did).
      deduped: true,
    });
    // The whole point: the expensive/charged work never ran on the replay.
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("the fence reads on the service-role client, scoped to the session's own user id (Phase 305)", async () => {
    capturedSelects.length = 0;
    const POST = await importPost();
    await POST(makeReq(VALID_BODY));

    // RLS does not apply to that client: `user_id` is the only tenant gate.
    expect(capturedSelects[0]).toEqual({
      table: "strategies",
      client: "admin",
      columns: "id, api_key_id",
      filters: { user_id: MOCK_USER.id, wizard_session_id: WIZARD_SESSION_ID },
    });
  });

  it("proceeds to validate+encrypt+RPC on the first submit (no existing draft)", async () => {
    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(200);
    // Fence consulted, found nothing → full flow runs exactly once.
    expect(validateKeyMock).toHaveBeenCalledTimes(1);
    expect(encryptKeyMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * 154-06 / WIZCONT-02 — ONE FENCE, TWO KEYS.
 *
 * THE DEFECT. The F6 fence above keys on `wizard_session_id`, a localStorage
 * token. Re-connecting the SAME credentials from a context that LOST that token
 * — a different browser, cleared storage, a fresh session — arrives with a NEW
 * session id, misses the fence entirely, and mints a second strategy plus a
 * second encrypted `api_keys` row for credentials we already hold. The block
 * above proves the first key works; every case here is about the second.
 *
 * ⭐ THE ORACLES ARE INVARIANTS, NOT THE IMPLEMENTATION'S OWN VALUES. The
 * expected ids are the ones the FIXTURE put in the database double, hand-typed
 * constants — never a value read back out of the route's response and compared
 * to itself. The "no writes" assertions are call-count assertions on the write
 * doubles, which fail if the dedup path ever learns to write.
 * ═══════════════════════════════════════════════════════════════════════════
 */
describe("[154-06 / WIZCONT-02] create-with-key — the venue-identity fence", () => {
  /** The row that is ALREADY in the database when the user re-connects. */
  const EXISTING_KEY_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const EXISTING_STRATEGY_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  /** A DIFFERENT wizard session — the whole point: the token is gone. */
  const OTHER_SESSION_ID = "99999999-8888-4777-8666-555555555555";
  const MT5_LOGIN = "500123456";
  /** 225-05 / CONN-01: the name of the OWN draft the refusal must carry. */
  const EXISTING_DRAFT_NAME = "Atlas Basis Draft";

  const MT5_RECONNECT_BODY = {
    exchange: "mt5",
    api_key: MT5_LOGIN,
    api_secret: "investor-password-123",
    passphrase: "MetaQuotes-Demo",
    label: "mt5 key",
    wizard_session_id: OTHER_SESSION_ID,
  };

  beforeEach(() => {
    process.env.MT5_ENABLED = "true";
    adminClientThrows.value = false;
    capturedSelects.length = 0;
    sentryState.captured.length = 0;
    deleteCalls.length = 0;
    for (const table of Object.keys(deleteAnswers)) delete deleteAnswers[table];
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    draftLookupMock.mockReset();
    venueKeyLookupMock.mockReset();
    venueStrategyLookupMock.mockReset();
    venueOwnerLookupMock.mockReset();
    keyMembershipLookupMock.mockReset();
    ownKeyLabelReadMock.mockReset();
    compositeDependentReadMock.mockReset();
    compositeDependentReadMock.mockResolvedValue({ data: null, error: null });
    stampedKeyReadMock.mockReset();
    stampedKeyReadMock.mockResolvedValue({ data: { venue_account_id: null }, error: null });
    assetClassUpdateMock.mockClear();

    // No draft for THIS session — the token-less re-entry the fence must catch.
    draftLookupMock.mockResolvedValue({ data: null, error: null });
    // Nothing found by venue identity unless a test says otherwise.
    venueKeyLookupMock.mockResolvedValue({ data: null, error: null });
    venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
    venueOwnerLookupMock.mockResolvedValue({ data: null, error: null });
    keyMembershipLookupMock.mockResolvedValue({ data: null, error: null });

    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  afterEach(() => {
    delete process.env.MT5_ENABLED;
    vi.restoreAllMocks();
  });

  /** The database already holds a LIVE mt5 key for this login, with a strategy. */
  function seedExistingVenueRow() {
    venueKeyLookupMock.mockResolvedValue({
      data: { id: EXISTING_KEY_ID },
      error: null,
    });
    venueStrategyLookupMock.mockResolvedValue({
      data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
      error: null,
    });
  }

  it("225-05 CONN-01: same MT5 login + a DIFFERENT wizard_session_id is REFUSED 409 VENUE_DRAFT_IN_PROGRESS naming the own draft, never a silent 200 deduped", async () => {
    seedExistingVenueRow();

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(409);
    const text = await res.text();
    // `code` FIRST and the exact body: the draft's name rides, nothing else.
    expect(text).toBe(
      JSON.stringify({
        code: "VENUE_DRAFT_IN_PROGRESS",
        error: "This account is already in one of your unfinished drafts.",
        strategy_name: EXISTING_DRAFT_NAME,
      }),
    );
    // The silent answer is gone, and neither the other draft's ids, the login
    // nor the user id crosses back.
    expect(text).not.toContain("deduped");
    expect(text).not.toContain(EXISTING_STRATEGY_ID);
    expect(text).not.toContain(EXISTING_KEY_ID);
    expect(text).not.toContain(MT5_LOGIN);
    expect(text).not.toContain(MOCK_USER.id);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("225-05 CONN-01: a BLANK, whitespace or non-string draft name OMITS strategy_name (the wizard renders the unnamed sentence)", async () => {
    for (const name of ["", "   ", "\t\n", null, 42, undefined]) {
      venueKeyLookupMock.mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
      venueStrategyLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("VENUE_DRAFT_IN_PROGRESS");
      expect(
        "strategy_name" in body,
        `a ${JSON.stringify(name)} name must be omitted, not nulled or blank`,
      ).toBe(false);
    }
  });

  it("225-05 CONN-01: the draft's name is trimmed on the wire and carried verbatim otherwise", async () => {
    const name = 'Alpha "Beta" \u00e9 \u30c6\u30b9\u30c8';
    venueKeyLookupMock.mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
    venueStrategyLookupMock.mockResolvedValue({
      data: { id: EXISTING_STRATEGY_ID, name: `  ${name}  ` },
      error: null,
    });

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(409);
    expect((await res.json()).strategy_name).toBe(name);
  });

  it("225-05 CONN-01: the by-name refusal issues ZERO writes and never validates or re-encrypts", async () => {
    // ⭐ THE INVARIANT THAT MATTERS MOST. The existing api_keys row carries
    // strategy_keys membership and synced history other strategies depend on,
    // so "resolving" the collision by overwriting it would orphan all of that.
    // Overwriting is also the cheap, plausible implementation — which is
    // exactly why it is pinned by call count rather than by reading the row.
    seedExistingVenueRow();

    const POST = await importPost();
    await POST(makeReq(MT5_RECONNECT_BODY));

    expect(rpcMock).not.toHaveBeenCalled();
    expect(assetClassUpdateMock).not.toHaveBeenCalled();
    // And the fence short-circuits BEFORE the charged seam calls, like the F6
    // fence does — a re-connect must not burn a Railway probe or the venue's
    // validate quota.
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
  });

  it("reads the LIVE row only — the fence filters disconnected_at IS NULL, mirroring the index predicate", async () => {
    // A predicate blind to the lifecycle would hand back a SOFT-DISCONNECTED
    // key, which every cron dispatcher deliberately skips — a strategy that
    // silently never syncs, worse than the duplicate this fence prevents.
    seedExistingVenueRow();

    const POST = await importPost();
    await POST(makeReq(MT5_RECONNECT_BODY));

    const keyRead = capturedSelects.find((s) => s.table === "api_keys");
    expect(keyRead, "the fence must read api_keys").toBeTruthy();
    expect(keyRead!.filters).toEqual({
      user_id: MOCK_USER.id,
      exchange: "mt5",
      venue_account_id: MT5_LOGIN,
      disconnected_at: null,
    });
  });

  it("trims the login so a stray space cannot make the dedup MISS (agrees with the RPC's NULLIF(btrim(…)))", async () => {
    seedExistingVenueRow();

    const POST = await importPost();
    await POST(makeReq({ ...MT5_RECONNECT_BODY, api_key: `  ${MT5_LOGIN}  ` }));

    const keyRead = capturedSelects.find((s) => s.table === "api_keys");
    expect(keyRead!.filters.venue_account_id).toBe(MT5_LOGIN);
  });

  it("threads p_venue_account_id into the RPC when the fence finds nothing (first connect)", async () => {
    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(200);
    const [, rpcArgs] = rpcMock.mock.calls[0];
    expect((rpcArgs as Record<string, unknown>).p_venue_account_id).toBe(
      MT5_LOGIN,
    );
  });

  it("a first connect is NOT reported as deduped", async () => {
    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    // The vacuity fence for every `deduped: true` assertion above: the marker
    // must be ABSENT on the ordinary path, or those assertions prove nothing.
    expect(await res.json()).toEqual({
      ok: true,
      strategy_id: STRATEGY_ID,
      api_key_id: API_KEY_ID,
    });
  });

  it("an ORPHANED key (no strategy hangs off it) is refused 409 KEY_ORPHANED before validate and the RPC, never paired with an unrelated strategy", async () => {
    // 212-03 / SC5 reverses the 161-05 order this case used to pin (it
    // expected 200 and one RPC call). The orphan is a fact about the caller's
    // own stored key, so the refusal no longer waits out the 120 s validate.
    venueKeyLookupMock.mockResolvedValue({
      data: { id: EXISTING_KEY_ID },
      error: null,
    });
    venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(409);
    // Byte-wise, and equal to the 23505-arm body the other case pins: both arms
    // come from the one `keyOrphanedResponse()`.
    expect(await res.text()).toBe(
      '{"code":"KEY_ORPHANED","error":"This key is already stored, but no strategy uses it."}',
    );
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  // 225 PR-2 review SF-M1 / IN-11 (orchestrator decision 2): INVERTED from "a
  // fence READ FAULT falls through to the RPC and never 500s (the DB index still
  // dedups)". Once the server-aware index ships it no longer refuses a write
  // beside a null-server holder, so this read is the only guard: a fault answers
  // a retryable 503 before validation, encryption and every write.
  it("a fence READ FAULT FAILS CLOSED: 503 before validate, encrypt and the RPC, captured to Sentry, with neither login nor server in any sink", async () => {
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    venueKeyLookupMock.mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: `permission denied reading login ${MT5_LOGIN} on MetaQuotes-Demo`,
      },
    });

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe("UNKNOWN");
    expect(text).not.toContain(MT5_LOGIN);
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sentryState.captured).toHaveLength(1));
    expect(sentryState.captured[0].options.tags?.step).toBe("holder-read");
    const sink = JSON.stringify([sentryState.captured, consoleErr.mock.calls]);
    expect(sink).not.toContain(MT5_LOGIN);
    expect(sink.toLowerCase()).not.toContain("metaquotes-demo");
    expect(consoleErr).toHaveBeenCalled();
  });

  it("a POST-validation read fault FAILS CLOSED the same way: 503 before encrypt and the RPC (the pre-validation read was clean)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    venueKeyLookupMock
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table api_keys" },
      });

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(503);
    expect(JSON.parse(await res.text()).code).toBe("UNKNOWN");
    // Validation had run (it is what the post-validation read follows); nothing
    // after it did.
    expect(validateKeyMock).toHaveBeenCalledTimes(1);
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sentryState.captured).toHaveLength(1));
    expect(sentryState.captured[0].options.tags?.step).toBe("holder-read");
  });

  // 225 PR-2 round-3 decision 3 (WR-07): INVERTED from "a live key with an
  // unreadable strategy still submits". A WORKING holder is picked, so what uses
  // it decides the answer; a fault in that read must not be read as "nothing
  // uses it", or once the server-aware index ships the second same-owner key is
  // admitted beside a working holder (the SF-M1 failure, one read later).
  it("the SECOND read faulting FAILS CLOSED: a live working key with an unreadable strategy answers 503 before validate, encrypt and the RPC", async () => {
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    venueKeyLookupMock.mockResolvedValue({
      data: { id: EXISTING_KEY_ID },
      error: null,
    });
    venueStrategyLookupMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied for table strategies" },
    });

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(503);
    expect(JSON.parse(await res.text()).code).toBe("UNKNOWN");
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    // Rule 12 — the fault is logged, never swallowed.
    expect(consoleErr).toHaveBeenCalled();
  });

  it("a fault on the draft's session read (Phase 305: its own service-role read) FAILS CLOSED the same way, and that read is owner-scoped", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    venueKeyLookupMock.mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
    venueStrategyLookupMock.mockResolvedValue({
      data: { id: STRATEGY_ID, name: "Mine", wizard_session_id: WIZARD_SESSION_ID },
      error: null,
    });
    draftSessionReadFault.value = { code: "57014" };
    try {
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(503);
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
      expect(capturedSelects.filter((s) => s.columns === "wizard_session_id")).toEqual([
        {
          table: "strategies",
          client: "admin",
          columns: "wizard_session_id",
          filters: { id: STRATEGY_ID, user_id: MOCK_USER.id },
        },
      ]);
    } finally {
      draftSessionReadFault.value = null;
    }
  });

  it("a POST-validation strategies read fault after a working holder FAILS CLOSED the same way: 503 before encrypt and the RPC (the pre-validation read was clean)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    venueKeyLookupMock
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
    venueStrategyLookupMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied for table strategies" },
    });

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(503);
    expect(JSON.parse(await res.text()).code).toBe("UNKNOWN");
    expect(validateKeyMock).toHaveBeenCalledTimes(1);
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("a strategy_keys read fault after a working holder with no strategy FAILS CLOSED: 503 before validate and the RPC", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    venueKeyLookupMock.mockResolvedValue({
      data: { id: EXISTING_KEY_ID },
      error: null,
    });
    venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
    venueOwnerLookupMock.mockResolvedValue({ data: null, error: null });
    keyMembershipLookupMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied for table strategy_keys" },
    });

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(503);
    expect(JSON.parse(await res.text()).code).toBe("UNKNOWN");
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("[156 / CONNECT-03] a MISSING service-role credential fails CLOSED on the MT5 path too — 503, nothing submitted", async () => {
    // ⛔ THIS CASE'S EXPECTATION WAS INVERTED BY PHASE 156, and the inversion is
    // the reason plan 02 lands before plan 04. It previously read "degrades to a
    // dark fence, never to a failed submit" and asserted 200 + one RPC call.
    // That was correct while the RPC rode the USER-SCOPED client: the fence
    // needed the service key, the write did not, so a missing key cost only the
    // fence. After 156 the write needs it too — `authenticated` has no EXECUTE —
    // so there is no client left to submit with. Leaving this case as it stood
    // would have made the file GREEN on a route that kept a user-scoped
    // fallback, i.e. green on the bug (Pitfall 5).
    //
    // ⭐ The fence's OWN dark-degradation is unchanged and still tested — by the
    // READ-FAULT cases above (`a fence READ FAULT falls through to the RPC`),
    // which reach the fence with a healthy admin client and a failing SELECT.
    // That is the arm that still describes the fence; this one never did.
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    adminClientThrows.value = true;

    const POST = await importPost();
    const res = await POST(makeReq(MT5_RECONNECT_BODY));

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SEAM_MISCONFIGURED");
    expect(rpcMock).not.toHaveBeenCalled();
    expect(consoleErr).toHaveBeenCalled();
  });

  it("NON-MT5 venues leave the arm INERT: no api_keys read, no p_venue_account_id on the wire", async () => {
    // A ccxt validation that carried no `venue_account_id` has nothing to
    // stamp, so the whole arm must be a no-op for it. (167.1.2: a ccxt
    // validation that DOES carry one is pinned in the [167.1.2 / D-01] block.)
    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(200);
    expect(capturedSelects.some((s) => s.table === "api_keys")).toBe(false);
    expect(venueKeyLookupMock).not.toHaveBeenCalled();
    const [, rpcArgs] = rpcMock.mock.calls[0];
    expect(rpcArgs as Record<string, unknown>).not.toHaveProperty(
      "p_venue_account_id",
    );
    expect((await res.json()).deduped).toBeUndefined();
  });

  it("⛔ NO ARM EVER ECHOES THE LOGIN BACK TO THE BROWSER", async () => {
    // T-154-06-C. Asserted across the arms that can carry a body on the MT5
    // path, by stringifying the WHOLE response — a field added later is caught
    // without anyone remembering to extend this test.
    seedExistingVenueRow();
    const POST = await importPost();
    const deduped = await POST(makeReq(MT5_RECONNECT_BODY));
    expect(await deduped.text()).not.toContain(MT5_LOGIN);

    venueKeyLookupMock.mockResolvedValue({ data: null, error: null });
    const created = await POST(makeReq(MT5_RECONNECT_BODY));
    expect(await created.text()).not.toContain(MT5_LOGIN);

    rpcMock.mockResolvedValue({
      data: null,
      error: {
        code: "23505",
        message:
          'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
        details: `Key (user_id, exchange, venue_account_id)=(x, mt5, ${MT5_LOGIN}) already exists.`,
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const conflicted = await POST(makeReq(MT5_RECONNECT_BODY));
    expect(await conflicted.text()).not.toContain(MT5_LOGIN);
  });

  /**
   * 154.1 / WIZCONT-02 REVIEW CR — THE FENCE MUST NOT RESUME A FINISHED
   * STRATEGY.
   *
   * ⚠️ WHY NOTHING ABOVE CAUGHT THIS. Every case in the parent describe seeds a
   * DRAFT-shaped row: `seedExistingVenueRow` answers the strategy read with an
   * id and says nothing about `source` or `status`, so a resolver reading
   * `strategies` with NO draft filters and a resolver reading it WITH them are
   * indistinguishable to all of them. The shipped resolver had none — it carried
   * only `user_id` + `api_key_id`, ordered OLDEST FIRST — while every sibling
   * reader of a wizard draft carries `source='wizard'` AND `status='draft'`
   * (`strategies/draft/[id]/route.ts` applies both on its preflight and AGAIN on
   * its DELETE, precisely so a status flip cannot clobber a promoted strategy).
   *
   * WHAT THAT COST, END TO END, on the exact flow WIZCONT-02 exists for:
   *   1. connect MT5 login X, finish the wizard → the strategy is
   *      `pending_review` and the key is live with `venue_account_id = X`;
   *   2. re-connect the same account from a context that lost the token;
   *   3. the fence answers `{ok:true, deduped:true}` pointing at the FINALIZED
   *      strategy, and the wizard resumes onto a non-draft;
   *   4. the overlay path then calls `finalize_wizard_strategy`, which RAISES
   *      `invalid_parameter_value` on its `v_current_status <> 'draft'` check →
   *      409, and a refresh re-runs the same dedup, so the user is wedged with
   *      no way forward;
   *   5. the manager path has no draft guard at all → 200, with the metadata the
   *      user just typed silently discarded.
   *
   * Both halves come from ONE missing pair of filters, which is why the pins
   * below are written against the FILTERS and against the arm's OUTCOME rather
   * than against either downstream symptom.
   */
  describe("[154.1] a FINALIZED strategy is not a draft to resume", () => {
    /** The name the user gave the strategy that already holds this account. */
    const EXISTING_STRATEGY_NAME = "Helios Momentum";

    /**
     * The database state the bug needs: a LIVE key for this login, NO wizard
     * draft hanging off it, and a strategy that has moved past `draft`.
     *
     * ⭐ The two strategy reads are seeded SEPARATELY on purpose. The
     * draft-scoped read finding nothing while the unscoped one finds a row IS
     * the situation — seeding one row for both questions would be exactly the
     * conflation that hid the defect.
     */
    function seedFinalizedOwner(name: unknown = EXISTING_STRATEGY_NAME) {
      venueKeyLookupMock.mockResolvedValue({
        data: { id: EXISTING_KEY_ID },
        error: null,
      });
      // `source='wizard' AND status='draft'` matches nothing: the row promoted.
      venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name },
        error: null,
      });
    }

    it("THE WEDGE PIN: a pending_review strategy on the live key is NOT returned as deduped", async () => {
      // ⭐ THE ASSERTION THAT MUST RED IF EITHER FILTER IS DELETED. Without
      // `.eq("source","wizard")` / `.eq("status","draft")` the oldest-first read
      // resolves onto this very row and the route answers 200 + `deduped:true`,
      // handing the wizard a non-draft to finalize.
      seedFinalizedOwner();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      const body = await res.clone().json();
      expect(
        body.deduped,
        "the fence resumed a strategy that has LEFT the draft state — " +
          "finalize then refuses it with a 409 a refresh reproduces exactly",
      ).toBeUndefined();
      expect(body.strategy_id).toBeUndefined();
      expect(res.status).not.toBe(200);
    });

    it("the draft-scoped read carries BOTH filters every sibling draft reader carries", async () => {
      seedFinalizedOwner();

      const POST = await importPost();
      await POST(makeReq(MT5_RECONNECT_BODY));

      const draftScoped = capturedSelects.find(
        (s) => s.table === "strategies" && "status" in s.filters,
      );
      expect(
        draftScoped,
        "no draft-scoped `strategies` read was issued at all — the resolver is " +
          "back to asking 'any strategy on this key?'",
      ).toBeTruthy();
      expect(draftScoped!.filters).toEqual({
        user_id: MOCK_USER.id,
        api_key_id: EXISTING_KEY_ID,
        source: "wizard",
        status: "draft",
      });
    });

    it("answers the HONEST code — never DRAFT_ALREADY_EXISTS, whose every clause is false here", async () => {
      seedFinalizedOwner();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const body = await res.json();
      expect(
        body.code,
        '"A wizard session with this key is already in progress" sends the ' +
          "user hunting for a draft that does not exist, and offers to delete " +
          "one that is not there.",
      ).not.toBe("DRAFT_ALREADY_EXISTS");
      expect(body.code).toBe("VENUE_ALREADY_CONNECTED");
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    });

    it("names the strategy that is in the way — the user's OWN row, read through RLS", async () => {
      seedFinalizedOwner();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      // Byte-wise: `toEqual` on parsed JSON does not compare key order, and this
      // body is what `ConnectKeyStep`'s reader and the copy table are pinned
      // against.
      expect(await res.text()).toBe(
        '{"code":"VENUE_ALREADY_CONNECTED","error":"This account is already connected to an existing strategy.","strategy_name":"Helios Momentum","holder":{"kind":"strategy","name":"Helios Momentum","href":"/factsheet/dddddddd-dddd-4ddd-8ddd-dddddddddddd?from=strategies"}}',
      );
    });

    it("⛔ never echoes the login back, on the refusal arm too", async () => {
      // T-154-06-C extended to the arm this plan adds. Stringify the WHOLE
      // response so a field added later is caught without anyone remembering.
      seedFinalizedOwner();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(await res.text()).not.toContain(MT5_LOGIN);
    });

    it("a non-string name degrades to NO name rather than a stringified surprise", async () => {
      // `strategies.name` is NOT NULL at the database, so this is about the
      // SHAPE we were handed: a read that drifted must not put `[object Object]`
      // into a sentence the user reads.
      seedFinalizedOwner({ unexpected: "shape" });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      // OMITTED, not nulled: the wire then carries exactly what a pre-154.1
      // error body carried, and the client's "absence means we were not told"
      // rule is a property of the request rather than of a serializer.
      expect(await res.text()).toBe(
        '{"code":"VENUE_ALREADY_CONNECTED","error":"This account is already connected to an existing strategy."}',
      );
    });

    it("GROUNDS THE COPY'S SERVER-STATE CLAIM: the refusal writes nothing and spends no seam budget", async () => {
      // `VENUE_ALREADY_CONNECTED`'s copy says "Nothing new was created and the
      // existing strategy was left exactly as it was". The copy-honesty guard in
      // `wizardErrors.test.ts` admits a server-state claim only when it is
      // OBSERVABLE, and this is the observation: the arm returns before the RPC,
      // before both charged Railway calls, and before the asset-class write.
      seedFinalizedOwner();

      const POST = await importPost();
      await POST(makeReq(MT5_RECONNECT_BODY));

      expect(rpcMock).not.toHaveBeenCalled();
      expect(assetClassUpdateMock).not.toHaveBeenCalled();
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(encryptKeyMock).not.toHaveBeenCalled();
    });

    it("ANTI-REGRESSION: a real DRAFT on the same key is still FOUND and refused by name — the fence was narrowed, not disabled", async () => {
      // The vacuity fence for the whole block above. If the filters were added
      // in a way that made the draft read match nothing, every assertion here
      // would still pass while WIZCONT-02 itself silently stopped working.
      // 225-05 / CONN-01: the draft is still found; the answer changed from a
      // silent 200 deduped to a 409 naming it.
      seedExistingVenueRow();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        code: "VENUE_DRAFT_IN_PROGRESS",
        error: "This account is already in one of your unfinished drafts.",
        strategy_name: EXISTING_DRAFT_NAME,
      });
      // And the second read is never even issued: a resumable draft answers the
      // question outright.
      expect(venueOwnerLookupMock).not.toHaveBeenCalled();
    });

    it("an ORPHANED key — 'no strategy at all' — is refused 409 KEY_ORPHANED up front, not resumed and not submitted", async () => {
      // The other side of the discrimination this plan adds. Both reads
      // SUCCEEDED and found nothing, so the key is an orphan and says so. 212-03
      // / SC5 reversed what this case pinned (200 and one RPC call: "fall
      // through and let the DB index be the backstop"). A read that FAULTED is
      // still not this case: the "OWNER read faulting" case below keeps it.
      venueKeyLookupMock.mockResolvedValue({
        data: { id: EXISTING_KEY_ID },
        error: null,
      });
      venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
      venueOwnerLookupMock.mockResolvedValue({ data: null, error: null });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(await res.text()).toBe(
        '{"code":"KEY_ORPHANED","error":"This key is already stored, but no strategy uses it."}',
      );
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("the OWNER read faulting FAILS CLOSED — a refusal is never invented from an error, and neither is a pass (WR-07)", async () => {
      // Rule 12 applied to the new read: an unreadable `strategies` table means
      // we cannot tell an orphan from a finished owner. Round 3 (WR-07): the
      // honest answer is a retryable 503 before any write, not a fall-through.
      const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
      venueKeyLookupMock.mockResolvedValue({
        data: { id: EXISTING_KEY_ID },
        error: null,
      });
      venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
      venueOwnerLookupMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: "permission denied for table strategies" },
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(503);
      expect(JSON.parse(await res.text()).code).toBe("UNKNOWN");
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
      expect(consoleErr).toHaveBeenCalled();
    });

    it("THE RACE ARM ANSWERS THE SAME FACT: 23505 + a finalized owner is not DRAFT_ALREADY_EXISTS either", async () => {
      // The 23505 arm re-runs the SAME resolver, so it inherits the
      // discrimination — but "inherits" is a claim about wiring, and wiring is
      // what this pins. Before the fix this path answered the draft-shaped 409
      // for a user whose account is held by a finished strategy.
      vi.spyOn(console, "error").mockImplementation(() => {});
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
        },
      });
      // The pre-RPC fence sees nothing (the row appeared during the request);
      // the re-read after the collision sees the finished owner.
      // 225-11: BOTH fence reads (pre- and post-validation) see nothing, so the
      // collision still reaches the race arm; the third read finds the holder.
      venueKeyLookupMock
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
      venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_STRATEGY_NAME },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("VENUE_ALREADY_CONNECTED");
      expect(body.strategy_name).toBe(EXISTING_STRATEGY_NAME);
    });
  });

  describe("the 23505 arm discriminates (TWIN-8)", () => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("225-05 CONN-01: venue-identity constraint + an own DRAFT → 409 VENUE_DRAFT_IN_PROGRESS naming it, not a silent 200 deduped", async () => {
      // The race the app fence cannot win: the row appeared between the fence
      // read and the RPC. The DB caught it; we resolve toward the existing row.
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
        },
      });
      // 225-11: BOTH fence reads (pre- and post-validation) see nothing, so the
      // collision still reaches the race arm; the third read finds the holder.
      venueKeyLookupMock
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
      venueStrategyLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({
        code: "VENUE_DRAFT_IN_PROGRESS",
        error: "This account is already in one of your unfinished drafts.",
        strategy_name: EXISTING_DRAFT_NAME,
      });
      expect(text).not.toContain(EXISTING_STRATEGY_ID);
      expect(text).not.toContain(EXISTING_KEY_ID);
      expect(text).not.toContain(MT5_LOGIN);
      expect(text).not.toContain(MOCK_USER.id);
      // The INSERT was refused and rolled back by Postgres: nothing else wrote.
      expect(assetClassUpdateMock).not.toHaveBeenCalled();
    });

    it("225-05 CONN-01: the race arm omits strategy_name for a blank draft name", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
        },
      });
      // 225-11: BOTH fence reads (pre- and post-validation) see nothing, so the
      // collision still reaches the race arm; the third read finds the holder.
      venueKeyLookupMock
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
      venueStrategyLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: "   " },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("VENUE_DRAFT_IN_PROGRESS");
      expect("strategy_name" in body).toBe(false);
    });

    it("venue-identity constraint + UNRESOLVABLE → the existing 409, not a new code", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
        },
      });
      // Nothing resolvable on the re-read: NO LIVE KEY AT ALL, i.e. the dark
      // fence. ⚠️ 161-05 — this comment used to read "(orphan / dark fence)",
      // and it named an arm this fixture does not exercise: with
      // `venueKeyLookupMock` empty the resolver returns at `!liveKeyId` and
      // never reaches the orphan discrimination. The orphan has its own
      // describe below, seeded with a key that IS found.
      venueKeyLookupMock.mockResolvedValue({ data: null, error: null });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({
        code: "DRAFT_ALREADY_EXISTS",
        error: "A wizard session with this key is already in progress.",
      });
    });

    it("the wizard-session constraint keeps a BYTE-IDENTICAL 409 body", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "strategies_user_wizard_session_source_uniq"',
        },
      });

      const POST = await importPost();
      const res = await POST(makeReq(VALID_BODY));

      expect(res.status).toBe(409);
      // Byte-wise: `toEqual` on parsed JSON does not compare key order, and the
      // pre-154 body is what the wizard's copy table is pinned against.
      expect(await res.text()).toBe(
        '{"code":"DRAFT_ALREADY_EXISTS","error":"A wizard session with this key is already in progress."}',
      );
    });

    it("a 23505 naming NO constraint keeps the pre-154 409 (absence is not a value)", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: { code: "23505", message: "dup" },
      });

      const POST = await importPost();
      const res = await POST(makeReq(VALID_BODY));

      expect(res.status).toBe(409);
      expect(await res.text()).toBe(
        '{"code":"DRAFT_ALREADY_EXISTS","error":"A wizard session with this key is already in progress."}',
      );
    });

    it("an UNRECOGNISED constraint fails LOUD — 500 + Sentry naming it, never the wrong 409", async () => {
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_some_future_uniq"',
        },
      });

      const POST = await importPost();
      const res = await POST(makeReq(VALID_BODY));

      expect(res.status).toBe(500);
      expect((await res.json()).code).toBe("UNKNOWN");
      // `captureToSentry` fires through a lazy `import(...).then(...)` chain,
      // so the capture lands a tick later — same wait the SEAMUX-08 block uses.
      await vi.waitFor(() =>
        expect(sentryState.captured.length).toBeGreaterThan(0),
      );
      const capture = sentryState.captured.at(-1);
      expect(capture?.options.tags?.step).toBe("draft-rpc-unknown-constraint");
      expect(capture?.options.extra?.constraint).toBe(
        "api_keys_some_future_uniq",
      );
    });
  });

  /**
   * [161-05 / WIZERR-03] THE ORPHAN — a live key with NOTHING behind it.
   *
   * Until this plan the 23505 arm answered it with the byte-pinned
   * `DRAFT_ALREADY_EXISTS` 409, a sentence the resolver had already disproved
   * two reads earlier: it reaches this state only because the
   * `source='wizard'` / `status='draft'` read came back EMPTY. So the user was
   * sent to find a wizard session that provably does not exist, and offered
   * `resume_draft` / `start_fresh` to act on it.
   *
   * ⭐ THE FIXTURE IS THE WHOLE ARGUMENT, AND IT IS DELIBERATELY NOT THE ONE
   * THE `UNRESOLVABLE` CASE ABOVE USES. That case leaves `venueKeyLookupMock`
   * empty, so the resolver returns at `!liveKeyId` and the orphan branch is
   * never reached — a pin written on that fixture would have gone green against
   * BOTH the old and the new route and proved nothing. Here the key IS found
   * and both strategy reads succeed EMPTY, which is the only shape that
   * produces `kind:"orphaned"`.
   *
   * ⛔ AND THE NEGATIVE CONTROLS ARE THE LOAD-BEARING HALF. The risk this change
   * introduces is not "the orphan keeps the old code" — it is the opposite:
   * collapsing "we could not tell" into "nothing holds it". A read that FAULTED
   * has observed nothing, and answering `KEY_ORPHANED` from it would be the same
   * unearned claim in the other direction. Both fault directions are pinned.
   *
   * ⛔ CORRECTED 2026-11-14 (Phase 212 SC5): the pre-RPC half of this block used
   * to pin "the credentials speak first" (validate and the RPC both ran for an
   * orphaned MT5 login). That order is reversed: the MT5 fence now answers
   * KEY_ORPHANED before `validateKey`. The 23505 arm still carries the ccxt and
   * race orphans, and the faults and the wizard-session constraint still reach
   * the byte-pinned fence 409. The original reasoning is kept in `route.ts`.
   */
  describe("[161-05 / WIZERR-03] the orphan answers KEY_ORPHANED, and only the orphan does", () => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
        },
      });
    });

    /**
     * A LIVE key for this login, and NOTHING hanging off it — the state a
     * deleted draft leaves behind. Both `strategies` reads keep the describe's
     * default (empty) and succeed; only the `api_keys` read is seeded.
     */
    function seedOrphanedKey() {
      venueKeyLookupMock.mockResolvedValue({
        data: { id: EXISTING_KEY_ID },
        error: null,
      });
    }

    it("a live key with no strategy behind it answers 409 KEY_ORPHANED — never the false fence sentence", async () => {
      // ⭐ Phase 213 decision (b), 2026-11-14: this refusal is no longer a dead
      // end. Its copy used to say that releasing the stored key was not
      // something the user could do from any page we ship; the Strategies page's
      // "No strategy yet" row now offers Disconnect for every key-creating role,
      // and the way-out case below proves the same account is accepted once that
      // key is disconnected. What this case pins (the refusal while the key is
      // LIVE) is unchanged.
      seedOrphanedKey();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      // Byte-wise, and `code` FIRST: `toEqual` on parsed JSON does not compare
      // key order, and the key order is what the invariant scanner reads.
      expect(await res.text()).toBe(
        '{"code":"KEY_ORPHANED","error":"This key is already stored, but no strategy uses it."}',
      );
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    });

    it("NEGATIVE CONTROL — the OWNER read faulting keeps the fence 409 byte-identical", async () => {
      // "We could not tell" is not "nothing holds it". This is the read whose
      // emptiness the orphan answer is DERIVED from, so a fault here must fall
      // back to the incumbent behaviour rather than assert the conclusion the
      // failed read did not support.
      // 225 PR-2 round 3 (WR-07): a fault in the pre- or post-validation fence now
      // answers 503, so, as in the wizard-session control below, the first two
      // `api_keys` reads see no key and the fault reaches the race arm's re-read.
      venueKeyLookupMock.mockResolvedValueOnce({ data: null, error: null });
      venueKeyLookupMock.mockResolvedValueOnce({ data: null, error: null });
      seedOrphanedKey();
      venueOwnerLookupMock.mockResolvedValue({
        data: null,
        error: { code: "PGRST301", message: "owner read failed" },
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(await res.text()).toBe(
        '{"code":"DRAFT_ALREADY_EXISTS","error":"A wizard session with this key is already in progress."}',
      );
    });

    it("NEGATIVE CONTROL — the DRAFT read faulting keeps the fence 409 byte-identical", async () => {
      // The earlier of the two reads. A fault here returns `unresolved` before
      // the owner read is ever issued, so the orphan branch must stay unreached.
      // 225 PR-2 round 3 (WR-07): the fault must reach the race arm's re-read
      // (the third `api_keys` read), since the two fences now answer 503.
      venueKeyLookupMock.mockResolvedValueOnce({ data: null, error: null });
      venueKeyLookupMock.mockResolvedValueOnce({ data: null, error: null });
      seedOrphanedKey();
      venueStrategyLookupMock.mockResolvedValue({
        data: null,
        error: { code: "PGRST301", message: "draft read failed" },
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(await res.text()).toBe(
        '{"code":"DRAFT_ALREADY_EXISTS","error":"A wizard session with this key is already in progress."}',
      );
      // And the owner read was never reached — the fault short-circuits.
      expect(venueOwnerLookupMock).not.toHaveBeenCalled();
    });

    it("NEGATIVE CONTROL — the wizard-session constraint still answers the fence 409, orphan state or not", async () => {
      // ⭐ THE DISCRIMINATION KEYS ON THE CONSTRAINT, NOT ON THE DATABASE.
      // Distinct from the byte-identical pin in the block above: that one runs
      // with an EMPTY venue fixture, so it would stay green even if the new
      // branch had been written to fire on DB state. This one seeds the exact
      // orphan shape and still demands the fence sentence, because the
      // constraint Postgres named is the wizard-session one.
      //
      // 212-03 / SC5 RE-FIXTURE: the pre-RPC fence now refuses an orphan it can
      // SEE, so a persistent orphan seed would be answered KEY_ORPHANED before
      // the RPC ran and this control would stop reaching the 23505 arm at all.
      // The FIRST `api_keys` read (the fence's) therefore sees no key, and the
      // orphan shape appears only for the race arm's re-read after the RPC
      // collided, the [154.1] race-arm fixture shape.
      // 225-11: the post-validation read is a SECOND fence read, so it too sees
      // no key; only the race arm's re-read (the third) finds the orphan.
      venueKeyLookupMock.mockResolvedValueOnce({ data: null, error: null });
      venueKeyLookupMock.mockResolvedValueOnce({ data: null, error: null });
      seedOrphanedKey();
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "strategies_user_wizard_session_source_uniq"',
        },
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(await res.text()).toBe(
        '{"code":"DRAFT_ALREADY_EXISTS","error":"A wizard session with this key is already in progress."}',
      );
    });

    it("the PRE-RPC fence refuses the orphan BEFORE validate — the refusal does not wait on the credentials", async () => {
      // 212-03 / SC5 REVERSES the ordering 161-05 recorded here ("the
      // credentials speak first": validate and the RPC were both expected to
      // run). The orphan is true whatever the credentials are, so it is said at
      // once instead of after a validation of up to 120 s. The two other
      // refusable resolutions (`draft`, `connected`) already short-circuited
      // before the charged seam calls; the orphan now joins them.
      seedOrphanedKey();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    });

    it("the orphan refusal wins even when the credentials are WRONG — validateKey is never called", async () => {
      // 212-03 / SC5. The sharpest form of the reversal: 161-05 let a bad secret
      // speak first, so this exact request used to surface the credential
      // failure. The refusal is now independent of the credentials. It is true
      // either way (the right password would be refused identically) and it
      // discloses nothing: the resolver is scoped by `user.id`, so the caller
      // learns only about their own stored key. A validator that would have
      // rejected is wired to prove the call never happens.
      seedOrphanedKey();
      validateKeyMock.mockRejectedValue(new Error("wrong investor password"));

      const POST = await importPost();
      const res = await POST(makeReq({ ...MT5_RECONNECT_BODY, api_secret: "wrong-password" }));

      expect(res.status).toBe(409);
      expect(await res.text()).toBe(
        '{"code":"KEY_ORPHANED","error":"This key is already stored, but no strategy uses it."}',
      );
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
    });
  });

  /**
   * [213 / decision (b)] THE WAY OUT OPENS — after Disconnect the same account
   * is no longer refused as KEY_ORPHANED, and the key row is KEPT.
   *
   * The refusal above is only honest if the control its copy names does what it
   * says. Disconnect sets `api_keys.disconnected_at` (the RPC keeps the row; it
   * never deletes), and the venue-identity index is LIVE-scoped
   * (`... WHERE venue_account_id IS NOT NULL AND disconnected_at IS NULL`), so a
   * disconnected row stops holding the slot. The database-layer proof of that is
   * `supabase/tests/test_api_keys_venue_identity_uniq.sql` arm 6b ("a
   * DISCONNECTED row must NOT squat the slot"), run by CI `sql-tests`; this case
   * proves the ROUTE half: its fence reads LIVE rows only, so it stops seeing
   * the disconnected key.
   *
   * ⭐ THE FAKE IS STATEFUL AND IT MODELS BOTH HALVES INDEPENDENTLY OF THE ROUTE.
   * The `api_keys` lookup filters real rows by the predicates the route actually
   * applied (so deleting `.is("disconnected_at", null)` from
   * `resolveByVenueIdentity` makes it hand back the disconnected row), and the
   * RPC refuses with 23505 exactly while a live row holds the account, as the
   * partial unique index does. A canned answer per call could not tell "the
   * route stopped seeing the key" from "the test said so".
   */
  it("the way out opens: after Disconnect the same account is not refused as KEY_ORPHANED", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    writeAttempts.length = 0;

    type FakeKeyRow = {
      id: string;
      user_id: string;
      exchange: string;
      venue_account_id: string;
      disconnected_at: string | null;
    };
    const keyRows: FakeKeyRow[] = [
      {
        id: EXISTING_KEY_ID,
        user_id: MOCK_USER.id,
        exchange: "mt5",
        venue_account_id: MT5_LOGIN,
        disconnected_at: null,
      },
    ];
    // A row is returned only if every predicate the ROUTE applied matches it.
    venueKeyLookupMock.mockImplementation(async (filters) => {
      const f = filters ?? {};
      const hit = keyRows.find(
        (r) =>
          Object.entries(f).every(([col, val]) => {
            if (!(col in r)) return false;
            return (r as Record<string, unknown>)[col] === val;
          }),
      );
      return { data: hit ? { id: hit.id } : null, error: null };
    });
    // The partial unique index: a second LIVE row on the account is refused.
    rpcMock.mockImplementation(async () => {
      const liveHolder = keyRows.some(
        (r) =>
          r.venue_account_id === MT5_LOGIN &&
          r.exchange === "mt5" &&
          r.user_id === MOCK_USER.id &&
          r.disconnected_at === null,
      );
      if (liveHolder) {
        return {
          data: null,
          error: {
            code: "23505",
            message:
              'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
          },
        };
      }
      keyRows.push({
        id: API_KEY_ID,
        user_id: MOCK_USER.id,
        exchange: "mt5",
        venue_account_id: MT5_LOGIN,
        disconnected_at: null,
      });
      return {
        data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
        error: null,
      };
    });

    const POST = await importPost();

    // BEFORE the disconnect: the live, strategy-less key refuses the account.
    const before = await POST(makeReq(MT5_RECONNECT_BODY));
    expect(before.status).toBe(409);
    expect(JSON.parse(await before.text()).code).toBe("KEY_ORPHANED");
    expect(keyRows).toHaveLength(1);

    // What the Disconnect RPC does: stamp `disconnected_at`, keep the row.
    keyRows[0].disconnected_at = "2026-11-14T12:00:00.000Z";
    capturedSelects.length = 0;
    venueStrategyLookupMock.mockClear();
    venueOwnerLookupMock.mockClear();
    keyMembershipLookupMock.mockClear();
    rpcMock.mockClear();

    // AFTER: the same credentials are not refused.
    const after = await POST(makeReq(MT5_RECONNECT_BODY));
    const afterBody = await after.json();
    expect(
      afterBody.code,
      "a disconnected key must not refuse the account it used to hold",
    ).not.toBe("KEY_ORPHANED");
    expect(after.status).toBe(200);
    expect(afterBody).toEqual({
      ok: true,
      strategy_id: STRATEGY_ID,
      api_key_id: API_KEY_ID,
    });
    expect(rpcMock, "the route proceeded past the venue fence to create").toHaveBeenCalledTimes(1);

    // The fence read LIVE rows only and so saw nothing: it never went on to
    // classify a key it should not have found.
    expect(
      venueStrategyLookupMock,
      "the fence found a disconnected key and went on to classify it",
    ).not.toHaveBeenCalled();
    expect(venueOwnerLookupMock).not.toHaveBeenCalled();
    expect(keyMembershipLookupMock).not.toHaveBeenCalled();
    const keyRead = capturedSelects.find((s) => s.table === "api_keys");
    expect(keyRead!.filters).toMatchObject({ disconnected_at: null });

    // The key row is KEPT, never deleted: it is still there, still disconnected.
    expect(keyRows.find((r) => r.id === EXISTING_KEY_ID)).toMatchObject({
      disconnected_at: "2026-11-14T12:00:00.000Z",
    });
    expect(
      writeAttempts.filter((w) => w.table === "api_keys"),
      "no write verb is dialled on api_keys from this route",
    ).toEqual([]);
  });

  /**
   * 167.1.2 (D-01) — a ccxt venue now has an identity too, read by the
   * validator from THIS credential and returned as `venue_account_id`. It is
   * what lets the venue-identity index refuse a second live key on one
   * exchange account in the wizard, the same way the MT5 login does. No new
   * code: the collision resolves through the existing race arm, and each of
   * its three outcomes is pinned here for a ccxt venue. "100000001" is a
   * synthetic OKX uid; it must appear in no response body.
   */
  describe("[167.1.2 / D-01] a ccxt (okx) key stamps its account id, and a collision resolves through the race arm", () => {
    const OKX_UID = "100000001";
    const OKX_RECONNECT_BODY = { ...VALID_BODY, wizard_session_id: OTHER_SESSION_ID };

    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      validateKeyMock.mockResolvedValue({
        valid: true,
        read_only: true,
        venue_account_id: OKX_UID,
      });
    });

    /**
     * 225-11 — THE RACE ARM MUST STAY REACHABLE. A ccxt identity is now resolved
     * right after validation, so a holder that is already visible then is refused
     * there and the index is never asked. These cases exist to pin the 23505 race
     * arm, so the holder is invisible to that FIRST read and appears for the
     * race arm's re-read, which is exactly the race the arm exists for.
     */
    function holderAppearsAtTheRace() {
      venueKeyLookupMock
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
    }

    function collideOnVenueIdentity() {
      rpcMock.mockResolvedValue({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
          details: `Key (user_id, exchange, venue_account_id)=(x, okx, ${OKX_UID}) already exists.`,
        },
      });
    }

    it("threads the validator's id into the RPC as p_venue_account_id", async () => {
      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(200);
      const [, rpcArgs] = rpcMock.mock.calls[0];
      expect((rpcArgs as Record<string, unknown>).p_venue_account_id).toBe(OKX_UID);
      // The ccxt id is only known AFTER validation, so there is no pre-validation
      // fence read for it. 225-11: there is exactly ONE read, right after the
      // verdict and before the write, keyed on the validator's id, and it found
      // nothing, which is why the RPC ran.
      expect(venueKeyLookupMock).toHaveBeenCalledTimes(1);
      expect(venueKeyLookupMock.mock.calls[0][0]).toMatchObject({
        exchange: "okx",
        venue_account_id: OKX_UID,
        user_id: MOCK_USER.id,
      });
      expect(await res.text()).not.toContain(OKX_UID);
    });

    it("225-05 CONN-01: an own DRAFT on the same account → 409 VENUE_DRAFT_IN_PROGRESS naming it, not a silent 200 deduped", async () => {
      collideOnVenueIdentity();
      holderAppearsAtTheRace();
      venueStrategyLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: "Own OKX Draft" },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({
        code: "VENUE_DRAFT_IN_PROGRESS",
        error: "This account is already in one of your unfinished drafts.",
        strategy_name: "Own OKX Draft",
      });
      expect(text).not.toContain(OKX_UID);
      expect(text).not.toContain(EXISTING_STRATEGY_ID);
      expect(text).not.toContain(EXISTING_KEY_ID);
      expect(text).not.toContain(MOCK_USER.id);
      // The re-read is keyed on the ccxt venue and the validator's id.
      const keyRead = capturedSelects.find((c) => c.table === "api_keys");
      expect(keyRead?.filters).toMatchObject({ exchange: "okx", venue_account_id: OKX_UID });
    });

    it("a CONNECTED strategy on the same account → 409 VENUE_ALREADY_CONNECTED", async () => {
      collideOnVenueIdentity();
      holderAppearsAtTheRace();
      venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: "Existing Strategy" },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text).code).toBe("VENUE_ALREADY_CONNECTED");
      expect(text).not.toContain(OKX_UID);
    });

    it("an ORPHANED key on the same account → 409 KEY_ORPHANED", async () => {
      collideOnVenueIdentity();
      holderAppearsAtTheRace();

      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text).code).toBe("KEY_ORPHANED");
      expect(text).not.toContain(OKX_UID);
    });

    it("an ORPHANED ccxt key still VALIDATES FIRST and resolves through the 23505 arm (212-03 / SC5 leaves ccxt unchanged)", async () => {
      // The early orphan refusal is MT5-only: a ccxt venue's identity is read
      // by the validator, so it is unknown until after validation. This pins
      // that the arm did not widen. The orphan row is already stored, yet the
      // fence read is never issued before validate, validate runs, the RPC runs
      // and trips the index, and only then does the race arm say KEY_ORPHANED.
      collideOnVenueIdentity();
      holderAppearsAtTheRace();

      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(validateKeyMock).toHaveBeenCalledTimes(1);
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(text).toBe(
        '{"code":"KEY_ORPHANED","error":"This key is already stored, but no strategy uses it."}',
      );
      expect(text).not.toContain(OKX_UID);
    });

    /**
     * 167.1.2 REVIEW-R2 CR-01 — NO POLL-WRITTEN TABLE MAY TURN AN ORPHAN INTO
     * `held`. Round 1 read `allocator_holdings` here and answered `held` on any
     * row. That table is written by the daily allocator poll, which polls EVERY
     * live key of the user (no role filter, no strategy filter) and stamps
     * `allocator_id` with the key's owner. So a true orphan (a manager-card key,
     * or one left behind by a failed draft delete) read as `held` from its first
     * poll on, and lost the one refusal that names the "Finish setup" remedy.
     *
     * The pin is on the READ SET, not only the code: a live key with no
     * `strategies` row and no `strategy_keys` row answers KEY_ORPHANED, and the
     * orphan path reads nothing but `api_keys`, `strategies` and
     * `strategy_keys`. A future read of any other table on this path has to
     * change this allowlist, which is the moment to ask whether that table
     * measures "the key is used" or only "a job ran".
     */
    it("a live key with no strategy and no composite membership answers KEY_ORPHANED, and no poll-written table is read", async () => {
      collideOnVenueIdentity();
      holderAppearsAtTheRace();

      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(JSON.parse(await res.text()).code).toBe("KEY_ORPHANED");
      const tablesRead = [...new Set(capturedSelects.map((c) => c.table))].sort();
      expect(tablesRead).toEqual(["api_keys", "strategies", "strategy_keys"]);
    });

    /**
     * 167.1.2 REVIEW WR-04 — a live key with no `strategies` row is not
     * necessarily an orphan. Before this PR only MT5 reached this arm; now
     * every ccxt venue does, and a manager whose own composite member already
     * reads the account would have been told KEY_ORPHANED, which is false,
     * and pointed at a "Finish setup" path built for orphans. Such a key
     * answers the venue-neutral KEY_VENUE_ALREADY_CONNECTED instead, whose copy
     * is true for it: another connected key of yours already reads this
     * account, and the new key was not saved (the INSERT was refused and
     * rolled back). Composite membership is the only such signal (REVIEW-R2
     * CR-01, pinned by the read-set case above).
     */
    it("a COMPOSITE-MEMBER key on the same account (strategy_keys) → 409 KEY_VENUE_ALREADY_CONNECTED, not KEY_ORPHANED", async () => {
      collideOnVenueIdentity();
      holderAppearsAtTheRace();
      keyMembershipLookupMock.mockResolvedValue({
        data: { api_key_id: EXISTING_KEY_ID },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text).code).toBe("KEY_VENUE_ALREADY_CONNECTED");
      expect(text).not.toContain(OKX_UID);
      expect(text).not.toContain(EXISTING_KEY_ID);
      // The membership read is the caller's own, through RLS, keyed on the
      // colliding key and the session uid.
      const membershipRead = capturedSelects.find((c) => c.table === "strategy_keys");
      expect(membershipRead?.client).toBe("user-scoped");
      expect(membershipRead?.filters).toMatchObject({
        owner_id: MOCK_USER.id,
        api_key_id: EXISTING_KEY_ID,
      });
    });

    // NEGATIVE CONTROLS (Rule 12): a membership read that FAULTED has observed
    // nothing, so it establishes neither "a composite holds it" nor "nothing
    // does". Neither refusal that asserts one of those may fire.
    //
    // 167.1.2 REVIEW-R2 IN-01 / SF2-L2 — AND WHAT IT DOES ANSWER IS PINNED, as
    // is the log line. `unresolved` falls through to the byte-identical
    // DRAFT_ALREADY_EXISTS 409, the accepted 154.1 posture for a dark read,
    // recorded rather than fixed. Asserting only what the answer is NOT let a
    // future 500, or any other code, pass unnoticed; and a fault that answers
    // the fall-through without its `console.error` is a dark read nobody sees.
    // Moving either is now a deliberate edit to this case.
    it("a faulted strategy_keys read falls through to DRAFT_ALREADY_EXISTS and logs the fault", async () => {
      collideOnVenueIdentity();
      holderAppearsAtTheRace();
      keyMembershipLookupMock.mockResolvedValue({
        data: null,
        error: { code: "PGRST301", message: "holder read failed" },
      });
      const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const code = JSON.parse(await res.text()).code;
      expect(code).toBe("DRAFT_ALREADY_EXISTS");
      // The route also logs "RPC error" on this request, so find the line by
      // its label rather than by call index.
      const faultLine = consoleErr.mock.calls.find(
        (call) =>
          call[0] ===
          "[strategies/create-with-key] venue-identity strategy_keys resolve failed:",
      );
      expect(faultLine, "the faulted strategy_keys read was not logged").toBeDefined();
      expect(faultLine?.[2]).toBe("PGRST301");
      expect(JSON.stringify(consoleErr.mock.calls)).not.toContain(OKX_UID);
    });

    it("the RPC error line is scrubbed of the uid Postgres echoes in its DETAIL", async () => {
      collideOnVenueIdentity();
      holderAppearsAtTheRace();
      const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

      const POST = await importPost();
      await POST(makeReq(OKX_RECONNECT_BODY));

      const logged = JSON.stringify(consoleErr.mock.calls);
      expect(logged).toContain("RPC error");
      expect(logged).not.toContain(OKX_UID);
    });

    it("a ccxt validation WITHOUT an id omits p_venue_account_id and the create still succeeds", async () => {
      validateKeyMock.mockResolvedValue({ valid: true, read_only: true });
      const POST = await importPost();
      const res = await POST(makeReq(OKX_RECONNECT_BODY));

      expect(res.status).toBe(200);
      const [, rpcArgs] = rpcMock.mock.calls[0];
      expect(rpcArgs as Record<string, unknown>).not.toHaveProperty("p_venue_account_id");
    });

    // 167.1.2 REVIEW IN-05: the terminal catch wraps encryptKey, which runs
    // AFTER the validator's id is known. Every other sink in the route scrubs
    // venueAccountId; a throw that echoes it must not carry it into the log.
    it("the outer catch's log line is scrubbed of the account id a thrown error echoes", async () => {
      encryptKeyMock.mockRejectedValueOnce(
        new Error(`encrypt failed for account ${OKX_UID} on okx`),
      );
      const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

      const POST = await importPost();
      await POST(makeReq(OKX_RECONNECT_BODY));

      const logged = JSON.stringify(consoleErr.mock.calls);
      expect(logged).toContain("caught exception");
      expect(logged).not.toContain(OKX_UID);
    });
  });

  /**
   * [225-07 / Q1, D-18, D-25, CONN-03] THE MT5 ADMISSION PATH AND THE SERVER.
   *
   * The resolver is a LIST read now and server-aware: an exact server first,
   * then a null-server key, and a same-login key on a DIFFERENT server is not
   * this account at the fence. A holder that is NOT working never keeps the slot:
   * the new key is validated, created with no identity and takes the slot through
   * `swap_account_slot`.
   */
  describe("[225-07] MT5 admission, the server rule and the swap", () => {
    const SERVER_NORMALISED = "metaquotes-demo";

    /** One RPC double that answers by NAME, so a swap and a create are distinct. */
    function routeRpc(swapAnswer: { data: unknown; error: unknown } = { data: null, error: null }) {
      rpcMock.mockImplementation(async (name: string) => {
        if (name === "create_wizard_strategy") {
          return {
            data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
            error: null,
          };
        }
        if (name === "swap_account_slot") return swapAnswer;
        if (name === "enqueue_compute_job") return { data: null, error: null };
        throw new Error(`unexpected rpc ${name}`);
      });
    }

    function rpcCalls(name: string) {
      return rpcMock.mock.calls.filter((c) => c[0] === name);
    }

    // Phase 228: the rotate seam and its owner-scoped re-read default to "no key
    // found / nothing configured" for every case here, and are put back after, so
    // the one case that seeds them cannot leak a row into a later describe.
    const resetRotateDoubles = () => {
      rotateKeySecretMock.mockReset();
      rotateRereadMock.mockReset();
      rotateRereadMock.mockImplementation(() => ({ data: null, error: null }));
      rotateAuditMock.mockReset();
      adminUpdates.length = 0;
    };

    beforeEach(() => {
      auditMock.mockReset();
      resetRotateDoubles();
      routeRpc();
    });

    afterEach(resetRotateDoubles);

    it("TRACER: a connect beside the owner's FAILING key is validated, created without identity, and takes the slot through the swap", async () => {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, sync_status: "sign_in_failed" }],
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({
        ok: true,
        strategy_id: STRATEGY_ID,
        api_key_id: API_KEY_ID,
      });
      // The new credentials were PROVEN before they took a slot (T-225-19).
      expect(validateKeyMock).toHaveBeenCalledTimes(1);
      // Decided first: the failing holder's strategies were never read.
      expect(venueStrategyLookupMock).not.toHaveBeenCalled();
      expect(venueOwnerLookupMock).not.toHaveBeenCalled();

      // Created WITHOUT identity: the swap stamps it (and refuses a key that
      // already has one).
      const created = rpcCalls("create_wizard_strategy");
      expect(created).toHaveLength(1);
      expect(created[0][1]).not.toHaveProperty("p_venue_account_id");
      expect(created[0][1]).not.toHaveProperty("p_venue_server");

      // The swap's arguments are exactly these four.
      const swaps = rpcCalls("swap_account_slot");
      expect(swaps).toHaveLength(1);
      expect(swaps[0][1]).toEqual({
        p_new_key: API_KEY_ID,
        p_old_holder: EXISTING_KEY_ID,
        p_venue_account_id: MT5_LOGIN,
        p_venue_server: SERVER_NORMALISED,
      });
      // Validate, then create, then swap.
      expect(validateKeyMock.mock.invocationCallOrder[0]).toBeLessThan(
        rpcMock.mock.invocationCallOrder[0],
      );
      expect(rpcMock.mock.calls[0][0]).toBe("create_wizard_strategy");
      expect(rpcMock.mock.calls[1][0]).toBe("swap_account_slot");
      // The demotion is audited by the helper (venue and holder id only).
      expect(auditMock).toHaveBeenCalledTimes(1);
      // A swap that lands undoes nothing.
      expect(deleteCalls).toEqual([]);

      // Neither the login nor the server crosses back.
      expect(text).not.toContain(MT5_LOGIN);
      expect(text.toLowerCase()).not.toContain(SERVER_NORMALISED);
    });

    it("an inactive holder (is_active false) is a failing holder too (D-18)", async () => {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, is_active: false }],
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));
      expect(res.status).toBe(200);
      expect(rpcCalls("swap_account_slot")).toHaveLength(1);
    });

    // ⭐ PHASE 228 (CONN-02) REVERSES THIS TEST. It used to say "refused by name
    // BEFORE validateKey, exactly as before (D-01)" and pinned a plain refusal.
    // Under the founder ruling of 2026-11-26 an exact-server working holder now
    // ROTATES in place: the typed password goes through the rotate seam instead of
    // validateKey, and the SAME refusal body carries `key_secret`. validateKey is
    // still never called (the seam's probe replaces it), so the "before validate"
    // half of the old name still holds; the "refused, nothing happens" half does not.
    it("a WORKING same-login same-server key whose strategy is past draft now ROTATES in place BEFORE validateKey: the D-01 refusal body plus key_secret (Phase 228 reverses 212-03 SC5)", async () => {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED }],
        error: null,
      });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });
      // Seed the rotate leg: the owner-scoped re-read finds the key and the seam accepts.
      rotateRereadMock.mockImplementation(() => ({
        data: {
          id: EXISTING_KEY_ID,
          label: "Gold MT5",
          venue_account_id: MT5_LOGIN,
          disconnected_at: null,
          is_active: true,
        },
        error: null,
      }));
      rotateKeySecretMock.mockResolvedValue({
        api_key_encrypted: "rotated-ciphertext-blob",
        api_secret_encrypted: null,
        passphrase_encrypted: null,
        dek_encrypted: "rotated-dek",
        nonce: "rotated-nonce",
        kek_version: 7,
        venue_account_id: MT5_LOGIN,
        secret_changed: true,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));
      expect(res.status).toBe(409);
      const text = await res.text();
      const body = JSON.parse(text);
      expect(body.code).toBe("VENUE_ALREADY_CONNECTED");
      expect(body.key_secret).toEqual({ outcome: "updated", name: "Gold MT5" });
      expect(rotateKeySecretMock).toHaveBeenCalledTimes(1);
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
      expect(text).not.toContain(MT5_LOGIN);
      expect(text.toLowerCase()).not.toContain(SERVER_NORMALISED);
    });

    it("a WORKING same-login key whose server is NULL matches at the fence for any server (the wildcard) and is the O1 NEGATIVE CONTROL: today's refusal, zero seam calls (Phase 228)", async () => {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, venue_server: null }],
        error: null,
      });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));
      expect(res.status).toBe(409);
      expect(JSON.parse(await res.text()).code).toBe("VENUE_ALREADY_CONNECTED");
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
      // Phase 228 O1: a null-server legacy holder never reaches the rotate seam.
      expect(rotateKeySecretMock).not.toHaveBeenCalled();
    });

    it("a same-login owner key on a DIFFERENT server is not this account: the fence admits and BOTH identity parameters ride", async () => {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, venue_server: "some-other-broker" }],
        error: null,
      });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));
      expect(res.status).toBe(200);
      // The other server's key was never classified.
      expect(venueStrategyLookupMock).not.toHaveBeenCalled();
      expect(venueOwnerLookupMock).not.toHaveBeenCalled();
      const created = rpcCalls("create_wizard_strategy");
      expect(created).toHaveLength(1);
      expect(created[0][1]).toMatchObject({
        p_venue_account_id: MT5_LOGIN,
        p_venue_server: SERVER_NORMALISED,
      });
      expect(rpcCalls("swap_account_slot")).toHaveLength(0);
    });

    it("the exact-server key wins over a null-server key when both are live (tier 1 before tier 2)", async () => {
      // Exact-server row is FAILING, the null-server row works: the pick must
      // take the exact one, so the connect is an admission, not a refusal.
      venueKeyLookupMock.mockResolvedValue({
        data: [
          { id: "00000000-0000-4000-8000-000000000001", venue_server: null },
          {
            id: EXISTING_KEY_ID,
            venue_server: SERVER_NORMALISED,
            sync_status: "error",
          },
        ],
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));
      expect(res.status).toBe(200);
      expect(rpcCalls("swap_account_slot")[0][1]).toMatchObject({
        p_old_holder: EXISTING_KEY_ID,
      });
    });

    it("no holder: the normalised server rides beside the login (trim + lower-case)", async () => {
      const POST = await importPost();
      const res = await POST(
        makeReq({ ...MT5_RECONNECT_BODY, passphrase: "  Broker-Live " }),
      );
      expect(res.status).toBe(200);
      const created = rpcCalls("create_wizard_strategy");
      expect(created[0][1]).toMatchObject({
        p_venue_account_id: MT5_LOGIN,
        p_venue_server: "broker-live",
      });
      expect(rpcCalls("swap_account_slot")).toHaveLength(0);
    });

    it("WR-03: a server pasted with no-break-space padding is stored as the value the Python poll captures (str.strip first)", async () => {
      const POST = await importPost();
      const res = await POST(
        makeReq({ ...MT5_RECONNECT_BODY, passphrase: "\u00a0Broker-Live\u00a0" }),
      );
      expect(res.status).toBe(200);
      expect(rpcCalls("create_wizard_strategy")[0][1]).toMatchObject({
        p_venue_account_id: MT5_LOGIN,
        p_venue_server: "broker-live",
      });
    });

    it("a ccxt connect carries no p_venue_server", async () => {
      const POST = await importPost();
      const res = await POST(makeReq(VALID_BODY));
      expect(res.status).toBe(200);
      expect(rpcCalls("create_wizard_strategy")[0][1]).not.toHaveProperty(
        "p_venue_server",
      );
    });

    // ── 225-18 (CONTEXT Q6 item 2): a key is never stored with a server its
    // validation did not use. The analytics validate proves the server it is
    // handed (run_probe's server bracket); these pin the TS half: the server
    // validated is the server stored, and a refused validation stores nothing.
    describe("[225-18] the stored server is the validated server", () => {
      it("validateKey is handed the request's own passphrase, and p_venue_server is that same value normalised", async () => {
        const POST = await importPost();
        const res = await POST(
          makeReq({ ...MT5_RECONNECT_BODY, passphrase: "  Broker-Live " }),
        );

        expect(res.status).toBe(200);
        expect(validateKeyMock).toHaveBeenCalledTimes(1);
        const validatedServer = validateKeyMock.mock.calls[0][3];
        expect(validatedServer).toBe("  Broker-Live ");
        // The stored server derives from the VALIDATED value, not from a second
        // reading of the body, and the literal is the oracle for the normaliser.
        expect(rpcCalls("create_wizard_strategy")[0][1]).toMatchObject({
          p_venue_server: "broker-live",
        });
        // Validation ran BEFORE the only write.
        expect(validateKeyMock.mock.invocationCallOrder[0]).toBeLessThan(
          rpcMock.mock.invocationCallOrder[0],
        );
      });

      it.each([
        ["an auth refusal", new Error("Authentication failed. Check your API key and secret.")],
        ["the transient answer to a session on another server", new Error("Network error reaching the exchange. Check connectivity and try again.")],
        ["a wrong-server refusal", new Error("MT5 server was not recognised for this login")],
      ])("%s from validateKey stores nothing: no encrypt, no RPC", async (_name, failure) => {
        const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
        validateKeyMock.mockRejectedValue(failure);

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).not.toBe(200);
        expect(encryptKeyMock).not.toHaveBeenCalled();
        expect(rpcMock).not.toHaveBeenCalled();
        consoleErr.mockRestore();
      });

      it("a replayed MT5 connect on a session that already holds a draft writes nothing, even when it names another server", async () => {
        // The idempotency arm answers from the existing draft before validateKey.
        // It is the one MT5 arm that returns without validating, and it must be
        // read-only: the server in this body is not stored by it.
        draftLookupMock.mockResolvedValueOnce({
          data: { id: STRATEGY_ID, api_key_id: API_KEY_ID },
          error: null,
        });

        const POST = await importPost();
        const res = await POST(
          makeReq({ ...MT5_RECONNECT_BODY, passphrase: "Some-Other-Server" }),
        );

        expect(res.status).toBe(200);
        expect((await res.json()).deduped).toBe(true);
        expect(validateKeyMock).not.toHaveBeenCalled();
        expect(encryptKeyMock).not.toHaveBeenCalled();
        expect(rpcMock).not.toHaveBeenCalled();
      });

      it("an MT5 validation that is not read-only stores nothing either", async () => {
        validateKeyMock.mockResolvedValue({ valid: true, read_only: false });

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(400);
        expect(encryptKeyMock).not.toHaveBeenCalled();
        expect(rpcMock).not.toHaveBeenCalled();
      });
    });

    // WR-01 + SF-M3 (225 PR-2 review, orchestrator decision 1): INVERTED from "a
    // swap that FAILS after the draft exists ... still answers success". The
    // admitted key was created with no identity, so the unique index cannot catch
    // it: a refused swap left a second live same-owner key and a draft while the
    // user was told "connected". The route now undoes what this request wrote and
    // refuses.
    describe("[WR-01 / SF-M3] a refused or failed swap is rolled back and refused", () => {
      const KEY_VENUE_ALREADY_CONNECTED_BODY =
        '{"code":"KEY_VENUE_ALREADY_CONNECTED","error":"This exchange account is already connected on your account. Use the key you already have, or disconnect it first."}';

      function refusedSwap() {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, sync_status: "revoked" }],
          error: null,
        });
        routeRpc({
          data: null,
          error: {
            code: "P0001",
            message: `ACCOUNT_SLOT_REFUSED for login ${MT5_LOGIN} on ${SERVER_NORMALISED}`,
          },
        });
      }

      it("deletes the key then the draft THIS request created, answers 409 KEY_VENUE_ALREADY_CONNECTED byte-exact before the asset-class write, and leaks neither login nor server", async () => {
        refusedSwap();
        const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
        const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(409);
        const text = await res.text();
        expect(text).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        expect(text).not.toContain(MT5_LOGIN);
        expect(text.toLowerCase()).not.toContain(SERVER_NORMALISED);

        // The key FIRST, scoped to this request's key, this owner, and only while
        // unstamped; then the draft, scoped as the draft route's own delete is.
        expect(deleteCalls).toEqual([
          {
            client: "admin",
            table: "api_keys",
            filters: { id: API_KEY_ID, user_id: MOCK_USER.id, "venue_account_id:is": null },
          },
          {
            client: "admin",
            table: "strategies",
            filters: {
              id: STRATEGY_ID,
              user_id: MOCK_USER.id,
              source: "wizard",
              status: "draft",
            },
          },
        ]);
        // Answered before the asset-class derive: nothing was left to derive for.
        expect(assetClassUpdateMock).not.toHaveBeenCalled();
        // No demotion audit for a swap that did not land.
        expect(auditMock).not.toHaveBeenCalled();

        const logged = JSON.stringify([consoleErr.mock.calls, consoleWarn.mock.calls]);
        expect(logged).toContain("holder swap failed");
        expect(logged).toContain("rolled back");
        expect(logged).not.toContain(MT5_LOGIN);
        expect(logged.toLowerCase()).not.toContain(SERVER_NORMALISED);

        // The swap failure is still paged (Rule 12) and is the only capture: the
        // rollback itself succeeded.
        await vi.waitFor(() => expect(sentryState.captured.length).toBeGreaterThan(0));
        expect(sentryState.captured.map((c) => c.options.tags?.step)).toEqual(["holder-swap"]);
        const sent = JSON.stringify([
          String((sentryState.captured[0].err as { message?: unknown })?.message),
          sentryState.captured[0].options,
        ]).toLowerCase();
        expect(sent).not.toContain(MT5_LOGIN);
        expect(sent).not.toContain(SERVER_NORMALISED);
      });

      it("a key delete that ITSELF fails is a Sentry ERROR (holder-swap-rollback), the draft is left alone, and the response is still the 409", async () => {
        refusedSwap();
        deleteAnswers.api_keys = {
          data: null,
          error: { code: "XX000", message: `could not delete login ${MT5_LOGIN}` },
        };
        const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(409);
        expect(await res.text()).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        expect(deleteCalls.map((c) => c.table)).toEqual(["api_keys"]);
        await vi.waitFor(() => expect(sentryState.captured).toHaveLength(2));
        expect(sentryState.captured.map((c) => c.options.tags?.step)).toEqual([
          "holder-swap",
          "holder-swap-rollback",
        ]);
        const logged = JSON.stringify(consoleErr.mock.calls);
        expect(logged).toContain("code=XX000");
        expect(logged).not.toContain(MT5_LOGIN);
      });

      it("a draft delete that ITSELF fails is a Sentry ERROR (holder-swap-rollback) and the response is still the 409", async () => {
        refusedSwap();
        deleteAnswers.strategies = {
          data: null,
          error: { code: "XX001", message: "could not delete the draft" },
        };
        vi.spyOn(console, "error").mockImplementation(() => {});

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(409);
        expect(await res.text()).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        expect(deleteCalls.map((c) => c.table)).toEqual(["api_keys", "strategies"]);
        await vi.waitFor(() => expect(sentryState.captured).toHaveLength(2));
        expect(sentryState.captured.map((c) => c.options.tags?.step)).toEqual([
          "holder-swap",
          "holder-swap-rollback",
        ]);
      });

      // 225 PR-2 round-3 decision 2 (WR-06): a swap failure with NO ACCOUNT_SLOT_
      // token (a lock timeout, a network fault) is transient. The rollback runs
      // and the answer is the retryable 503 UNKNOWN, not the 409 whose copy says
      // the existing key "keeps working". Token refusals keep the 409 (above).
      it("a TRANSIENT swap failure (no ACCOUNT_SLOT_ token) rolls the key and draft back and answers a retryable 503 UNKNOWN, never the 409", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, sync_status: "revoked" }],
          error: null,
        });
        routeRpc({
          data: null,
          error: {
            code: "55P03",
            message: `canceling statement due to lock timeout for login ${MT5_LOGIN} on ${SERVER_NORMALISED}`,
          },
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(console, "warn").mockImplementation(() => {});

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(503);
        const text = await res.text();
        expect(JSON.parse(text).code).toBe("UNKNOWN");
        expect(text).not.toContain("KEY_VENUE_ALREADY_CONNECTED");
        expect(text).not.toContain(MT5_LOGIN);
        // The same rollback ran: the key first, then the draft.
        expect(deleteCalls.map((c) => c.table)).toEqual(["api_keys", "strategies"]);
        expect(assetClassUpdateMock).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(sentryState.captured.length).toBeGreaterThan(0));
        expect(sentryState.captured.map((c) => c.options.tags?.step)).toEqual(["holder-swap"]);
      });

      it("a key delete that removes no row and whose re-read finds the key NOT stamped (gone, or the RPC replayed an earlier request's pair) leaves the DRAFT in place, answers 409 and pages holder-swap-rollback-noop", async () => {
        refusedSwap();
        deleteAnswers.api_keys = { data: [], error: null };
        const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(409);
        expect(await res.text()).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        // Deleting the draft here would destroy a pair this request did not mint.
        expect(deleteCalls.map((c) => c.table)).toEqual(["api_keys"]);
        expect(JSON.stringify(consoleWarn.mock.calls)).toContain("removed no key");
        // The re-read asked about THIS request's key, for this owner.
        expect(stampedKeyReadMock).toHaveBeenCalledTimes(1);
        const stampRead = capturedSelects.find(
          (c) => c.client === "admin" && c.table === "api_keys" && c.filters.id === API_KEY_ID,
        );
        expect(stampRead?.filters).toMatchObject({ id: API_KEY_ID, user_id: MOCK_USER.id });
        await vi.waitFor(() => expect(sentryState.captured).toHaveLength(2));
        expect(sentryState.captured.map((c) => c.options.tags?.step)).toEqual([
          "holder-swap",
          "holder-swap-rollback-noop",
        ]);
      });

      // 225 PR-2 round-3 decision 1 (SF2-N1 / IN-12): zero rows deleted with the key
      // STAMPED means a swap landed on it (a same-session replay that raced, or a
      // swap that committed and lost its answer). The key is live and holds the
      // slot, so "not saved" would be false: answer the normal success body.
      it("a key delete that removes no row and whose re-read finds the key STAMPED answers this request's normal success, deletes nothing more and pages holder-swap-rollback-noop", async () => {
        refusedSwap();
        deleteAnswers.api_keys = { data: [], error: null };
        stampedKeyReadMock.mockResolvedValue({
          data: { venue_account_id: MT5_LOGIN },
          error: null,
        });
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(200);
        expect(await res.text()).toBe(
          JSON.stringify({ ok: true, strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }),
        );
        // Nothing more is deleted: not the draft, not the stamped key.
        expect(deleteCalls.map((c) => c.table)).toEqual(["api_keys"]);
        await vi.waitFor(() => expect(sentryState.captured).toHaveLength(2));
        expect(sentryState.captured.map((c) => c.options.tags?.step)).toEqual([
          "holder-swap",
          "holder-swap-rollback-noop",
        ]);
        // 225 N3-1: the swap that landed and lost its answer never ran
        // swapAccountSlot's follow-up, so the route runs it: the demotion is
        // audited and the allocator's equity is recomposed.
        expect(auditMock).toHaveBeenCalledTimes(1);
        expect(auditMock.mock.calls[0][2]).toMatchObject({
          action: "api_key.account_duplicate_detected",
          entity_id: EXISTING_KEY_ID,
          metadata: { holder_api_key_id: API_KEY_ID },
        });
        expect(rpcCalls("enqueue_compute_job")).toEqual([
          [
            "enqueue_compute_job",
            {
              p_strategy_id: null,
              p_allocator_id: MOCK_USER.id,
              p_kind: "derive_allocator_equity",
            },
          ],
        ]);
      });

      it("a re-read that itself FAILS keeps the 409 (we cannot tell that the swap landed) and still pages holder-swap-rollback-noop", async () => {
        refusedSwap();
        deleteAnswers.api_keys = { data: [], error: null };
        stampedKeyReadMock.mockResolvedValue({
          data: null,
          error: { code: "XX002", message: `could not read login ${MT5_LOGIN}` },
        });
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(409);
        expect(await res.text()).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        const logged = JSON.stringify(consoleErr.mock.calls);
        expect(logged).toContain("code=XX002");
        expect(logged).not.toContain(MT5_LOGIN);
        await vi.waitFor(() => expect(sentryState.captured).toHaveLength(2));
        expect(sentryState.captured.map((c) => c.options.tags?.step)).toEqual([
          "holder-swap",
          "holder-swap-rollback-noop",
        ]);
      });
    });
  });

  // 225 PR-2 round-3 decision 2 (WR-06): a failing holder that a composite_member
  // depends on can never be swapped (ACCOUNT_SLOT_COMPOSITE_DEPENDENT). It is
  // refused BEFORE the validation, the encrypt and the insert, with the same
  // body as the held arm, instead of being admitted and rolled back.
  describe("[WR-06] a failing holder with a composite dependent is refused before admission", () => {
    const KEY_VENUE_ALREADY_CONNECTED_BODY =
      '{"code":"KEY_VENUE_ALREADY_CONNECTED","error":"This exchange account is already connected on your account. Use the key you already have, or disconnect it first."}';

    function failingHolder() {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, sync_status: "revoked" }],
        error: null,
      });
    }

    it("answers 409 KEY_VENUE_ALREADY_CONNECTED byte-exact with no validate, encrypt or RPC, and reads exactly this holder's composite dependents for this owner", async () => {
      failingHolder();
      compositeDependentReadMock.mockResolvedValue({
        data: { id: "00000000-0000-4000-8000-0000000000c1" },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(text).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
      expect(text).not.toContain(MT5_LOGIN);
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(encryptKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
      expect(compositeDependentReadMock).toHaveBeenCalledTimes(1);
      expect(compositeDependentReadMock.mock.calls[0][0]).toEqual({
        user_id: MOCK_USER.id,
        account_shared_with_api_key_id: EXISTING_KEY_ID,
        account_share_kind: "composite_member",
      });
    });

    it("a failing holder with NO composite dependent is still admitted and swapped (negative control)", async () => {
      failingHolder();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(200);
      expect(compositeDependentReadMock).toHaveBeenCalled();
      expect(
        rpcMock.mock.calls.filter((c) => c[0] === "swap_account_slot"),
      ).toHaveLength(1);
    });

    it("a FAULT in the dependents read fails closed: 503 UNKNOWN before validate, encrypt and any write, captured as holder-read", async () => {
      failingHolder();
      compositeDependentReadMock.mockResolvedValue({
        data: null,
        error: { code: "42501", message: `permission denied reading login ${MT5_LOGIN}` },
      });
      const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(503);
      const text = await res.text();
      expect(JSON.parse(text).code).toBe("UNKNOWN");
      expect(text).not.toContain(MT5_LOGIN);
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(encryptKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(sentryState.captured).toHaveLength(1));
      expect(sentryState.captured[0].options.tags?.step).toBe("holder-read");
      const sink = JSON.stringify([sentryState.captured, consoleErr.mock.calls]);
      expect(sink).not.toContain(MT5_LOGIN);
    });
  });

  /**
   * [225-11 / D-01, Q1, D-25, CONN-03, MT5D-08] THE POST-VALIDATION RESOLVE.
   *
   * Every venue whose identity is known is resolved once more AFTER `validateKey`
   * and BEFORE the write. A ccxt identity only exists after validation, so this
   * is the first time the fence can speak for okx; MT5 re-reads because its
   * validation can take up to 120 s and the state may have moved.
   */
  describe("[225-11] post-validation resolve, one KEY_VENUE_ALREADY_CONNECTED builder, the interim race arm", () => {
    const OKX_UID = "100000001";
    const OKX_BODY = { ...VALID_BODY, wizard_session_id: OTHER_SESSION_ID };
    const SERVER_NORMALISED = "metaquotes-demo";
    /** Byte-exact: the one builder's body, `code` first. */
    const KEY_VENUE_ALREADY_CONNECTED_BODY =
      '{"code":"KEY_VENUE_ALREADY_CONNECTED","error":"This exchange account is already connected on your account. Use the key you already have, or disconnect it first."}';

    function routeRpc(swapAnswer: { data: unknown; error: unknown } = { data: null, error: null }) {
      rpcMock.mockImplementation(async (name: string) => {
        if (name === "create_wizard_strategy") {
          return {
            data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
            error: null,
          };
        }
        if (name === "swap_account_slot") return swapAnswer;
        if (name === "enqueue_compute_job") return { data: null, error: null };
        throw new Error(`unexpected rpc ${name}`);
      });
    }
    function rpcCalls(name: string) {
      return rpcMock.mock.calls.filter((c) => c[0] === name);
    }
    /** An index refusal on the account, the way Postgres words it. */
    function indexRefusal() {
      return {
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
        },
      };
    }

    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      auditMock.mockReset();
      writeAttempts.length = 0;
      routeRpc();
      validateKeyMock.mockResolvedValue({
        valid: true,
        read_only: true,
        venue_account_id: OKX_UID,
      });
    });

    describe("an okx connect whose validator id matches a WORKING key of the owner is refused by name BEFORE the write", () => {
      it("held only by a composite → 409 KEY_VENUE_ALREADY_CONNECTED, byte-exact", async () => {
        venueKeyLookupMock.mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
        keyMembershipLookupMock.mockResolvedValue({
          data: { api_key_id: EXISTING_KEY_ID },
          error: null,
        });
        const POST = await importPost();
        const res = await POST(makeReq(OKX_BODY));
        expect(res.status).toBe(409);
        const text = await res.text();
        expect(text).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        expect(text).not.toContain(OKX_UID);
        expect(text).not.toContain(EXISTING_KEY_ID);
        // Refused at the post-validation arm, not by the index: no RPC at all.
        expect(rpcMock).not.toHaveBeenCalled();
        expect(writeAttempts).toEqual([]);
        // The fence read ran once (post-validation); the race arm never did.
        expect(venueKeyLookupMock).toHaveBeenCalledTimes(1);
      });

      it("a strategy past draft → 409 VENUE_ALREADY_CONNECTED naming it", async () => {
        venueKeyLookupMock.mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
        venueOwnerLookupMock.mockResolvedValue({
          data: { id: EXISTING_STRATEGY_ID, name: "Existing Strategy" },
          error: null,
        });
        const POST = await importPost();
        const res = await POST(makeReq(OKX_BODY));
        expect(res.status).toBe(409);
        const body = JSON.parse(await res.text());
        expect(body.code).toBe("VENUE_ALREADY_CONNECTED");
        expect(body.strategy_name).toBe("Existing Strategy");
        expect(rpcMock).not.toHaveBeenCalled();
        expect(writeAttempts).toEqual([]);
      });

      it("an own draft → 409 VENUE_DRAFT_IN_PROGRESS naming it", async () => {
        venueKeyLookupMock.mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
        venueStrategyLookupMock.mockResolvedValue({
          data: { id: EXISTING_STRATEGY_ID, name: "Own OKX Draft" },
          error: null,
        });
        const POST = await importPost();
        const res = await POST(makeReq(OKX_BODY));
        expect(res.status).toBe(409);
        const body = JSON.parse(await res.text());
        expect(body.code).toBe("VENUE_DRAFT_IN_PROGRESS");
        expect(body.strategy_name).toBe("Own OKX Draft");
        expect(rpcMock).not.toHaveBeenCalled();
        expect(writeAttempts).toEqual([]);
      });

      it("nothing uses the key → 409 KEY_ORPHANED", async () => {
        venueKeyLookupMock.mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
        const POST = await importPost();
        const res = await POST(makeReq(OKX_BODY));
        expect(res.status).toBe(409);
        expect(JSON.parse(await res.text()).code).toBe("KEY_ORPHANED");
        expect(rpcMock).not.toHaveBeenCalled();
        expect(writeAttempts).toEqual([]);
      });
    });

    it("TRACER: an okx connect beside the owner's FAILING key is admitted without identity and takes the slot through the swap (MT5D-08, Q1, D-25)", async () => {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, sync_status: "sign_in_failed" }],
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(OKX_BODY));

      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({
        ok: true,
        strategy_id: STRATEGY_ID,
        api_key_id: API_KEY_ID,
      });
      expect(validateKeyMock).toHaveBeenCalledTimes(1);
      // Decided before any strategy read, as on the MT5 path.
      expect(venueStrategyLookupMock).not.toHaveBeenCalled();
      expect(venueOwnerLookupMock).not.toHaveBeenCalled();

      const created = rpcCalls("create_wizard_strategy");
      expect(created).toHaveLength(1);
      expect(created[0][1]).not.toHaveProperty("p_venue_account_id");
      expect(created[0][1]).not.toHaveProperty("p_venue_server");

      const swaps = rpcCalls("swap_account_slot");
      expect(swaps).toHaveLength(1);
      // ccxt has no server: the swap carries the validator id and nothing else.
      expect(swaps[0][1]).toEqual({
        p_new_key: API_KEY_ID,
        p_old_holder: EXISTING_KEY_ID,
        p_venue_account_id: OKX_UID,
      });
      expect(rpcMock.mock.calls[0][0]).toBe("create_wizard_strategy");
      expect(rpcMock.mock.calls[1][0]).toBe("swap_account_slot");
      expect(auditMock).toHaveBeenCalledTimes(1);
      expect(text).not.toContain(OKX_UID);
    });

    it("MT5: a holder that was failing before validation and is WORKING after it refuses the connect, with no write (the state moved during the 120 s validate)", async () => {
      venueKeyLookupMock
        .mockResolvedValueOnce({
          data: [{ id: EXISTING_KEY_ID, sync_status: "sign_in_failed" }],
          error: null,
        })
        .mockResolvedValue({ data: [{ id: EXISTING_KEY_ID }], error: null });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(validateKeyMock).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text).code).toBe("VENUE_ALREADY_CONNECTED");
      expect(rpcMock).not.toHaveBeenCalled();
      expect(writeAttempts).toEqual([]);
      expect(text).not.toContain(MT5_LOGIN);
    });

    // 225 PR-2 review WR-02 (orchestrator decision 3). The session fence runs
    // once, BEFORE validation. A same-session resubmit that raced past it (reload,
    // second tab, double submit during a 120 s validate) meets the FIRST request's
    // committed draft at the post-validation resolve. The fence read is empty and
    // so is the pre-validation key read: only the POST-validation reads see it.
    describe("[WR-02] a same-session draft met at the post-validation resolve", () => {
      beforeEach(() => {
        venueKeyLookupMock
          .mockResolvedValueOnce({ data: null, error: null })
          .mockResolvedValue({ data: [{ id: EXISTING_KEY_ID }], error: null });
      });

      it("answers the session fence's deduped body, with no encrypt and no write", async () => {
        venueStrategyLookupMock.mockResolvedValue({
          data: {
            id: EXISTING_STRATEGY_ID,
            name: EXISTING_DRAFT_NAME,
            wizard_session_id: OTHER_SESSION_ID,
          },
          error: null,
        });
        const POST = await importPost();
        const res = await POST(makeReq({ ...MT5_RECONNECT_BODY, wizard_session_id: OTHER_SESSION_ID }));

        expect(res.status).toBe(200);
        const text = await res.text();
        expect(JSON.parse(text)).toEqual({
          ok: true,
          strategy_id: EXISTING_STRATEGY_ID,
          api_key_id: EXISTING_KEY_ID,
          deduped: true,
        });
        expect(text).not.toContain(EXISTING_DRAFT_NAME);
        expect(text).not.toContain(MT5_LOGIN);
        // Validation ran (the resolve follows it); nothing after it did.
        expect(validateKeyMock).toHaveBeenCalledTimes(1);
        expect(encryptKeyMock).not.toHaveBeenCalled();
        expect(rpcMock).not.toHaveBeenCalled();
        expect(writeAttempts).toEqual([]);
      });

      it("NEGATIVE CONTROL: another session's draft is still refused by name", async () => {
        venueStrategyLookupMock.mockResolvedValue({
          data: {
            id: EXISTING_STRATEGY_ID,
            name: EXISTING_DRAFT_NAME,
            wizard_session_id: WIZARD_SESSION_ID,
          },
          error: null,
        });
        const POST = await importPost();
        const res = await POST(makeReq({ ...MT5_RECONNECT_BODY, wizard_session_id: OTHER_SESSION_ID }));

        expect(res.status).toBe(409);
        const body = JSON.parse(await res.text());
        expect(body.code).toBe("VENUE_DRAFT_IN_PROGRESS");
        expect(body.strategy_name).toBe(EXISTING_DRAFT_NAME);
        expect(encryptKeyMock).not.toHaveBeenCalled();
        expect(rpcMock).not.toHaveBeenCalled();
      });
    });

    it("MT5: a failing holder that is GONE after validation is not swapped: the key is created WITH its identity", async () => {
      venueKeyLookupMock
        .mockResolvedValueOnce({
          data: [{ id: EXISTING_KEY_ID, sync_status: "sign_in_failed" }],
          error: null,
        })
        .mockResolvedValue({ data: null, error: null });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(200);
      const created = rpcCalls("create_wizard_strategy");
      expect(created[0][1]).toMatchObject({
        p_venue_account_id: MT5_LOGIN,
        p_venue_server: SERVER_NORMALISED,
      });
      expect(rpcCalls("swap_account_slot")).toHaveLength(0);
    });

    describe("the race arm, in after_index_refusal mode while the login-only index is live (CONN-03 interim rule)", () => {
      it("MT5, a same-login WORKING key on a DIFFERENT server: the fence admits, the old index refuses, and the arm names that key", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, venue_server: "some-other-broker" }],
          error: null,
        });
        venueOwnerLookupMock.mockResolvedValue({
          data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
          error: null,
        });
        rpcMock.mockImplementation(async () => indexRefusal());
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        // Both fence reads (pre and post validation) ignore the other server's
        // key; the index refuses; the third read picks it by tier 3.
        expect(venueKeyLookupMock).toHaveBeenCalledTimes(3);
        expect(rpcMock).toHaveBeenCalledTimes(1);
        expect(res.status).toBe(409);
        const text = await res.text();
        expect(JSON.parse(text).code).toBe("VENUE_ALREADY_CONNECTED");
        expect(text).not.toContain(MT5_LOGIN);
        expect(text.toLowerCase()).not.toContain("some-other-broker");
      });

      it("MT5, a same-login FAILING key on a DIFFERENT server met by the index: 409 KEY_VENUE_ALREADY_CONNECTED, byte-exact, no swap", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [
            { id: EXISTING_KEY_ID, venue_server: "some-other-broker", sync_status: "revoked" },
          ],
          error: null,
        });
        rpcMock.mockImplementation(async () => indexRefusal());
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(409);
        expect(await res.text()).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        expect(rpcCalls("swap_account_slot")).toHaveLength(0);
      });

      it("a 23505 race arm meeting a FAILING holder → 409 KEY_VENUE_ALREADY_CONNECTED (plan 07's held branch, pinned)", async () => {
        // The post-validation read sees nothing (the race), the index refuses,
        // and by the time the arm re-reads the account its holder is failing.
        venueKeyLookupMock
          .mockResolvedValueOnce({ data: null, error: null })
          .mockResolvedValue({
            data: [{ id: EXISTING_KEY_ID, sync_status: "sign_in_failed" }],
            error: null,
          });
        rpcMock.mockImplementation(async () => indexRefusal());
        const POST = await importPost();
        const res = await POST(makeReq(OKX_BODY));

        expect(rpcMock).toHaveBeenCalledTimes(1);
        expect(res.status).toBe(409);
        const text = await res.text();
        expect(text).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
        expect(text).not.toContain(OKX_UID);
        expect(text).not.toContain(EXISTING_KEY_ID);
      });

      it("a race that the post-validation read missed and the arm finds WORKING and held → the same builder's bytes", async () => {
        venueKeyLookupMock
          .mockResolvedValueOnce({ data: null, error: null })
          .mockResolvedValue({ data: { id: EXISTING_KEY_ID }, error: null });
        keyMembershipLookupMock.mockResolvedValue({
          data: { api_key_id: EXISTING_KEY_ID },
          error: null,
        });
        rpcMock.mockImplementation(async () => indexRefusal());
        const POST = await importPost();
        const res = await POST(makeReq(OKX_BODY));
        expect(res.status).toBe(409);
        expect(await res.text()).toBe(KEY_VENUE_ALREADY_CONNECTED_BODY);
      });
    });
  });

  /**
   * [225-11 / ONCE-01, ONCE-02, Q3] THE REFUSAL IS PER OWNER, FOR BOTH VENUE KINDS.
   *
   * One account per OWNER: a second connect of the same exchange account or MT5
   * login by one owner is refused by name with zero writes (a strategy-linked key
   * that also feeds an allocator book keeps both uses, because a refusal never
   * touches the key). ANOTHER owner's key on the same account is never read,
   * never named and never swapped: the connect succeeds and stamps the identity,
   * which IS the share link. No cross-owner marker exists (Q3).
   */
  describe("[225-11] ONCE-01 and ONCE-02: one account per owner, and the cross-owner share still connects", () => {
    const OKX_UID = "100000001";
    const OKX_BODY = { ...VALID_BODY, wizard_session_id: OTHER_SESSION_ID };
    const OTHER_OWNER_ID = "00000000-0000-0000-0000-bbbbbbbbbbbb";
    const OTHER_OWNERS_KEY_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const SERVER_NORMALISED = "metaquotes-demo";

    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      writeAttempts.length = 0;
      rpcMock.mockImplementation(async (name: string) => {
        if (name === "create_wizard_strategy") {
          return {
            data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
            error: null,
          };
        }
        throw new Error(`unexpected rpc ${name}`);
      });
      validateKeyMock.mockResolvedValue({
        valid: true,
        read_only: true,
        venue_account_id: OKX_UID,
      });
    });

    type OwnedSeed = SameLoginSeedRow & { user_id: string };

    /**
     * A table double that honours the `user_id` filter the way Postgres does,
     * and returns EVERY seeded row when the route sent none, so a dropped owner
     * filter surfaces the other owner's key instead of hiding behind the mock.
     */
    function seedAccountRows(rows: OwnedSeed[]) {
      venueKeyLookupMock.mockImplementation(async (filters) => {
        const f = filters ?? {};
        const visible = "user_id" in f ? rows.filter((r) => r.user_id === f.user_id) : rows;
        return { data: visible, error: null };
      });
    }

    function noWriteWasMade() {
      expect(rpcMock, "no create_wizard_strategy, no swap_account_slot").not.toHaveBeenCalled();
      expect(
        writeAttempts.filter((w) => w.table === "api_keys"),
        "no api_keys insert, update, upsert or delete",
      ).toEqual([]);
      expect(writeAttempts).toEqual([]);
    }

    it("1. an okx key matching a WORKING key of the SAME owner is refused 409 by name with zero writes", async () => {
      seedAccountRows([{ id: EXISTING_KEY_ID, user_id: MOCK_USER.id }]);
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: "Own OKX Strategy" },
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(OKX_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({
        code: "VENUE_ALREADY_CONNECTED",
        error: "This account is already connected to an existing strategy.",
        strategy_name: "Own OKX Strategy",
        // Founder 2026-11-25: the caller's OWN strategy, named and linked.
        holder: {
          kind: "strategy",
          name: "Own OKX Strategy",
          href: `/factsheet/${EXISTING_STRATEGY_ID}?from=strategies`,
        },
      });
      expect(text).not.toContain(OKX_UID);
      expect(text).not.toContain(EXISTING_KEY_ID);
      noWriteWasMade();
    });

    // ── Founder 2026-11-25: the refusal names the caller's OWN key or strategy ──
    // "The same key can be used by many different accounts. It only becomes
    // problematic if one account forgets that it already ingested a key and
    // reingests it." So KEY_ORPHANED names the stored key (nickname and date) and
    // links to the page that lists it, and every holder read is the caller's own.
    it("1b. a same-owner key with NO strategy answers KEY_ORPHANED naming that key (nickname, date added, link) and never another owner's key on the same id", async () => {
      seedAccountRows([{ id: EXISTING_KEY_ID, user_id: MOCK_USER.id }]);
      // The other owner's row is FIRST and carries the same key id: a read that
      // dropped its owner filter would name it.
      const keyTable = [
        { user_id: OTHER_OWNER_ID, id: EXISTING_KEY_ID, label: "Other Owner Desk", created_at: "2020-02-02T00:00:00Z" },
        { user_id: MOCK_USER.id, id: EXISTING_KEY_ID, label: "Test", created_at: "2026-11-19T10:00:00Z" },
      ];
      ownKeyLabelReadMock.mockImplementation((filters) => ({
        data:
          keyTable.find(
            (r) =>
              (!("user_id" in filters) || r.user_id === filters.user_id) &&
              (!("id" in filters) || r.id === filters.id),
          ) ?? null,
        error: null,
      }));
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));
      const text = await res.text();

      expect(res.status).toBe(409);
      expect(JSON.parse(text)).toEqual({
        code: "KEY_ORPHANED",
        error: "This key is already stored, but no strategy uses it.",
        // ⛔ CORRECTED 2026-11-26 (founder, finish setup in place): this body used
        // to be pinned to carry no key id. The key holder now carries the
        // caller's OWN stored key's id, so the wizard can finish setup on it
        // through the reuse arm instead of linking to /strategies. The other
        // owner's row (same id, different owner) is still never named.
        holder: {
          kind: "key",
          name: "Test",
          added_at: "2026-11-19T10:00:00Z",
          href: "/strategies",
          api_key_id: EXISTING_KEY_ID,
        },
      });
      expect(text).not.toContain("Other Owner Desk");
      expect(text).not.toContain(OTHER_OWNER_ID);
      noWriteWasMade();
    });

    it("1c. every read behind a same-owner refusal carries the CALLER's id, so no other owner's row can be named", async () => {
      seedAccountRows([{ id: EXISTING_KEY_ID, user_id: MOCK_USER.id }]);
      ownKeyLabelReadMock.mockImplementation(() => ({
        data: { label: "Test", created_at: "2026-11-19T10:00:00Z" },
        error: null,
      }));
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));
      expect(res.status).toBe(409);

      const holderTables = new Set(["api_keys", "strategies", "strategy_keys"]);
      const reads = capturedSelects.filter((c) => holderTables.has(c.table));
      expect(reads.length).toBeGreaterThan(0);
      for (const read of reads) {
        expect(
          read.filters.user_id ?? read.filters.owner_id,
          `${read.table} read was not scoped to the caller`,
        ).toBe(MOCK_USER.id);
      }
    });

    it("1d. a faulted own-key read still refuses with the unchanged KEY_ORPHANED body", async () => {
      seedAccountRows([{ id: EXISTING_KEY_ID, user_id: MOCK_USER.id }]);
      ownKeyLabelReadMock.mockImplementation(() => ({
        data: null,
        error: { code: "XX000", message: "boom" },
      }));
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      expect(await res.text()).toBe(
        '{"code":"KEY_ORPHANED","error":"This key is already stored, but no strategy uses it."}',
      );
    });

    it("2. an MT5 login matching a WORKING key of the SAME owner is refused the same way", async () => {
      seedAccountRows([{ id: EXISTING_KEY_ID, user_id: MOCK_USER.id }]);
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      expect(JSON.parse(text).code).toBe("VENUE_ALREADY_CONNECTED");
      expect(text).not.toContain(MT5_LOGIN);
      noWriteWasMade();
    });

    it("3. the same okx account held by ANOTHER owner's strategy-linked key: the read is filtered to the caller, the connect answers 200 and the RPC carries the identity (the share link)", async () => {
      seedAccountRows([{ id: OTHER_OWNERS_KEY_ID, user_id: OTHER_OWNER_ID }]);
      // If the owner filter were dropped the other owner's key would be picked
      // and, with this strategy behind it, the connect would be REFUSED.
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: "Someone Else's Strategy" },
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(OKX_BODY));

      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain("Someone Else");
      expect(text).not.toContain(OTHER_OWNERS_KEY_ID);
      // Every api_keys read carried the CALLER's id, and none carried another.
      const keyReads = capturedSelects.filter((c) => c.table === "api_keys");
      expect(keyReads.length).toBeGreaterThan(0);
      for (const read of keyReads) {
        expect(read.filters.user_id).toBe(MOCK_USER.id);
      }
      // The other owner's key was never classified, so never read further.
      expect(venueStrategyLookupMock).not.toHaveBeenCalled();
      expect(venueOwnerLookupMock).not.toHaveBeenCalled();
      expect(keyMembershipLookupMock).not.toHaveBeenCalled();
      // The identity is stamped: the cross-owner share link.
      const created = rpcMock.mock.calls.filter((c) => c[0] === "create_wizard_strategy");
      expect(created).toHaveLength(1);
      expect(created[0][1]).toMatchObject({ p_venue_account_id: OKX_UID });
      expect(rpcMock.mock.calls.filter((c) => c[0] === "swap_account_slot")).toHaveLength(0);
    });

    it("4. the same MT5 login and server held by ANOTHER owner's strategy-linked key: as case 3, and the RPC also carries p_venue_server", async () => {
      seedAccountRows([
        { id: OTHER_OWNERS_KEY_ID, user_id: OTHER_OWNER_ID, venue_server: SERVER_NORMALISED },
      ]);
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: "Someone Else's Strategy" },
        error: null,
      });
      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(200);
      const keyReads = capturedSelects.filter((c) => c.table === "api_keys");
      expect(keyReads.length).toBeGreaterThan(0);
      for (const read of keyReads) {
        expect(read.filters.user_id).toBe(MOCK_USER.id);
      }
      expect(venueOwnerLookupMock).not.toHaveBeenCalled();
      const created = rpcMock.mock.calls.filter((c) => c[0] === "create_wizard_strategy");
      expect(created).toHaveLength(1);
      expect(created[0][1]).toMatchObject({
        p_venue_account_id: MT5_LOGIN,
        p_venue_server: SERVER_NORMALISED,
      });
      expect(rpcMock.mock.calls.filter((c) => c[0] === "swap_account_slot")).toHaveLength(0);
    });

    it("5. the resolver's read set is still api_keys, strategies and strategy_keys only: no allocator table enters it", async () => {
      // A working holder with no strategy, so the resolver walks its whole
      // path: the key list, both strategy reads, and the composite membership.
      seedAccountRows([{ id: EXISTING_KEY_ID, user_id: MOCK_USER.id }]);
      const POST = await importPost();
      const res = await POST(makeReq(OKX_BODY));

      expect(res.status).toBe(409);
      expect(JSON.parse(await res.text()).code).toBe("KEY_ORPHANED");
      const tablesRead = [...new Set(capturedSelects.map((c) => c.table))].sort();
      expect(tablesRead).toEqual(["api_keys", "strategies", "strategy_keys"]);
      noWriteWasMade();
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // ⭐ PHASE 228 (CONN-02) — FOUNDER RULING 2026-11-26, "Validate and update in
  // place". An MT5 reconnect that the pre-validation fence resolves to the
  // caller's OWN WORKING holder on the EXACT stored server is validated by the
  // rotate seam with the typed password and, on success, rewritten in place.
  // ───────────────────────────────────────────────────────────────────────────
  describe("[228] CONN-02 — a reconnect with a new MT5 password rotates the working holder in place", () => {
    const SERVER_NORMALISED = "metaquotes-demo";
    const KEY_LABEL = "Gold MT5";
    const SEAM_CIPHERTEXT = {
      api_key_encrypted: "rotated-ciphertext-blob",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: "rotated-dek",
      nonce: "rotated-nonce",
      kek_version: 7,
      venue_account_id: MT5_LOGIN,
      secret_changed: true,
    };

    beforeEach(() => {
      rotateKeySecretMock.mockReset();
      rotateKeySecretMock.mockResolvedValue({ ...SEAM_CIPHERTEXT });
      rotateAuditMock.mockReset();
      adminUpdates.length = 0;
      updateAnswer.value = { data: [{ id: EXISTING_KEY_ID }], error: null };
      capturedSelects.length = 0;
      writeAttempts.length = 0;
      rotateRereadMock.mockReset();
      rotateRereadMock.mockImplementation(() => ({
        data: {
          id: EXISTING_KEY_ID,
          label: KEY_LABEL,
          venue_account_id: MT5_LOGIN,
          disconnected_at: null,
          is_active: true,
        },
        error: null,
      }));
    });

    /** A WORKING holder on the EXACT stored server whose strategy is past draft. */
    function seedConnectedExactServer() {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED }],
        error: null,
      });
      venueOwnerLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });
    }

    it("a connected exact-server holder rotates the working holder in place, owner-scoped, and names the key", async () => {
      seedConnectedExactServer();

      const POST = await importPost();
      const res = await POST(makeReq(MT5_RECONNECT_BODY));

      expect(res.status).toBe(409);
      const text = await res.text();
      // Today's VENUE_ALREADY_CONNECTED body for this seed, plus `key_secret`.
      expect(JSON.parse(text)).toEqual({
        code: "VENUE_ALREADY_CONNECTED",
        error: "This account is already connected to an existing strategy.",
        strategy_name: EXISTING_DRAFT_NAME,
        // The caller's OWN strategy holder, exactly as the pre-228 refusal named it.
        holder: {
          href: `/factsheet/${EXISTING_STRATEGY_ID}?from=strategies`,
          kind: "strategy",
          name: EXISTING_DRAFT_NAME,
        },
        key_secret: { outcome: "updated", name: KEY_LABEL },
      });
      // One seam probe, instead of validateKey; no encrypt, no create.
      expect(rotateKeySecretMock).toHaveBeenCalledTimes(1);
      expect(validateKeyMock).not.toHaveBeenCalled();
      expect(encryptKeyMock).not.toHaveBeenCalled();
      expect(rpcMock).not.toHaveBeenCalled();
      // ONE owner-scoped UPDATE carrying the seam's ciphertext.
      expect(adminUpdates).toHaveLength(1);
      expect(adminUpdates[0].table).toBe("api_keys");
      expect(adminUpdates[0].payload).toMatchObject({
        api_key_encrypted: SEAM_CIPHERTEXT.api_key_encrypted,
        dek_encrypted: SEAM_CIPHERTEXT.dek_encrypted,
        nonce: SEAM_CIPHERTEXT.nonce,
        kek_version: SEAM_CIPHERTEXT.kek_version,
      });
      expect(adminUpdates[0].eqs).toEqual([
        ["id", EXISTING_KEY_ID],
        ["user_id", MOCK_USER.id],
        ["exchange", "mt5"],
      ]);
      expect(adminUpdates[0].selected).toBe("id");
      // One audit for the rotation.
      expect(rotateAuditMock).toHaveBeenCalledTimes(1);
      expect(rotateAuditMock.mock.calls[0][1]).toMatchObject({
        action: "api_key.rotate_secret",
        entity_id: EXISTING_KEY_ID,
      });
      // No login, server, key id, typed password or ciphertext in the body.
      expect(text).not.toContain(MT5_LOGIN);
      expect(text.toLowerCase()).not.toContain(SERVER_NORMALISED);
      expect(text).not.toContain(EXISTING_KEY_ID);
      expect(text).not.toContain(MT5_RECONNECT_BODY.api_secret);
      expect(text).not.toContain(SEAM_CIPHERTEXT.api_key_encrypted);
    });

    it("re-reads the holder owner-scoped: filters exactly id, user_id, exchange mt5 and live", async () => {
      seedConnectedExactServer();

      const POST = await importPost();
      await POST(makeReq(MT5_RECONNECT_BODY));

      const rereads = capturedSelects.filter(
        (c) => c.client === "user-scoped" && c.table === "api_keys" && c.columns === ROTATE_REREAD_COLUMNS,
      );
      // Exactly one re-read, BEFORE the filter assertion, so a stale or absent
      // entry cannot make the deep-equal vacuous.
      expect(rereads).toHaveLength(1);
      expect(rereads[0].filters).toEqual({
        id: EXISTING_KEY_ID,
        user_id: MOCK_USER.id,
        exchange: "mt5",
        disconnected_at: null,
      });
    });

    it("sends the rotate seam exactly the session user's id", async () => {
      seedConnectedExactServer();

      const POST = await importPost();
      await POST(makeReq(MT5_RECONNECT_BODY));

      expect(rotateKeySecretMock).toHaveBeenCalledTimes(1);
      expect(rotateKeySecretMock.mock.calls[0][0]).toEqual({
        keyId: EXISTING_KEY_ID,
        userId: MOCK_USER.id,
        newSecret: MT5_RECONNECT_BODY.api_secret,
        correlationId: CORRELATION_ID_228,
      });
    });

    // ── Task 2: every same-account arm, every failure, the negative controls ──

    /** An exact-server WORKING holder whose draft belongs to ANOTHER session. */
    function seedDraftExactServer() {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED }],
        error: null,
      });
      venueStrategyLookupMock.mockResolvedValue({
        data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
        error: null,
      });
    }

    /** An exact-server WORKING holder with no strategy and no composite membership. */
    function seedOrphanedExactServer() {
      venueKeyLookupMock.mockResolvedValue({
        data: [{ id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED }],
        error: null,
      });
    }

    /** An exact-server WORKING holder held only through a composite. */
    function seedHeldExactServer() {
      seedOrphanedExactServer();
      keyMembershipLookupMock.mockResolvedValue({
        data: { api_key_id: EXISTING_KEY_ID },
        error: null,
      });
    }

    const NO_ECHO = (text: string) => {
      expect(text).not.toContain(MT5_LOGIN);
      expect(text.toLowerCase()).not.toContain(SERVER_NORMALISED);
      expect(text).not.toContain(EXISTING_KEY_ID);
      expect(text).not.toContain(MT5_RECONNECT_BODY.api_secret);
      expect(text).not.toContain(SEAM_CIPHERTEXT.api_key_encrypted);
    };

    describe("the other three rotating arms answer their own refusal body plus key_secret", () => {
      it("an exact-server ORPHANED key rotates and answers KEY_ORPHANED naming the key, plus key_secret", async () => {
        seedOrphanedExactServer();
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const text = await res.text();

        expect(res.status).toBe(409);
        expect(JSON.parse(text)).toMatchObject({
          code: "KEY_ORPHANED",
          key_secret: { outcome: "updated", name: KEY_LABEL },
        });
        expect(rotateKeySecretMock).toHaveBeenCalledTimes(1);
        expect(validateKeyMock).not.toHaveBeenCalled();
        expect(adminUpdates).toHaveLength(1);
        NO_ECHO(text);
      });

      it("a working HELD key (composite member) rotates and answers KEY_VENUE_ALREADY_CONNECTED plus key_secret", async () => {
        seedHeldExactServer();
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const text = await res.text();

        expect(res.status).toBe(409);
        expect(JSON.parse(text)).toMatchObject({
          code: "KEY_VENUE_ALREADY_CONNECTED",
          key_secret: { outcome: "updated", name: KEY_LABEL },
        });
        expect(rotateKeySecretMock).toHaveBeenCalledTimes(1);
        expect(validateKeyMock).not.toHaveBeenCalled();
        expect(adminUpdates).toHaveLength(1);
        NO_ECHO(text);
      });

      it("another session's DRAFT on the exact server rotates and answers VENUE_DRAFT_IN_PROGRESS plus key_secret", async () => {
        seedDraftExactServer();
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const text = await res.text();

        expect(res.status).toBe(409);
        expect(JSON.parse(text)).toEqual({
          code: "VENUE_DRAFT_IN_PROGRESS",
          error: "This account is already in one of your unfinished drafts.",
          strategy_name: EXISTING_DRAFT_NAME,
          key_secret: { outcome: "updated", name: KEY_LABEL },
        });
        expect(rotateKeySecretMock).toHaveBeenCalledTimes(1);
        expect(validateKeyMock).not.toHaveBeenCalled();
        expect(adminUpdates).toHaveLength(1);
        NO_ECHO(text);
      });
    });

    describe("unchanged, absent secret_changed, labels", () => {
      it("secret_changed false writes nothing and answers unchanged (zero UPDATEs, zero audits)", async () => {
        seedConnectedExactServer();
        rotateKeySecretMock.mockResolvedValue({ ...SEAM_CIPHERTEXT, secret_changed: false });
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const body = await res.json();

        expect(res.status).toBe(409);
        expect(body.key_secret).toEqual({ outcome: "unchanged", name: KEY_LABEL });
        expect(adminUpdates).toEqual([]);
        expect(rotateAuditMock).not.toHaveBeenCalled();
      });

      it("an ABSENT secret_changed (an older Python) still writes once and answers updated", async () => {
        seedConnectedExactServer();
        const legacy: Record<string, unknown> = { ...SEAM_CIPHERTEXT };
        delete legacy.secret_changed;
        rotateKeySecretMock.mockResolvedValue(legacy);
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect((await res.json()).key_secret).toEqual({ outcome: "updated", name: KEY_LABEL });
        expect(adminUpdates).toHaveLength(1);
      });

      it.each([
        ["blank", "", undefined],
        ["whitespace-only", "   ", undefined],
        ["padded", "  Gold  ", "Gold"],
      ])("a %s key label: name is %s", async (_t, label, expected) => {
        seedConnectedExactServer();
        rotateRereadMock.mockImplementation(() => ({
          data: {
            id: EXISTING_KEY_ID,
            label,
            venue_account_id: MT5_LOGIN,
            disconnected_at: null,
            is_active: true,
          },
          error: null,
        }));
        const POST = await importPost();
        const body = await (await POST(makeReq(MT5_RECONNECT_BODY))).json();

        if (expected === undefined) {
          expect(body.key_secret).toEqual({ outcome: "updated" });
          expect("name" in body.key_secret).toBe(false);
        } else {
          expect(body.key_secret).toEqual({ outcome: "updated", name: expected });
        }
      });

      it("O4: running the arm twice with the same new password writes once (updated, then unchanged)", async () => {
        seedConnectedExactServer();
        const POST = await importPost();
        const first = await (await POST(makeReq(MT5_RECONNECT_BODY))).json();
        rotateKeySecretMock.mockResolvedValue({ ...SEAM_CIPHERTEXT, secret_changed: false });
        const second = await (await POST(makeReq(MT5_RECONNECT_BODY))).json();

        expect(first.key_secret.outcome).toBe("updated");
        expect(second.key_secret.outcome).toBe("unchanged");
        expect(adminUpdates).toHaveLength(1);
      });
    });

    describe("O3: a refused password is the classifier's code and writes nothing", () => {
      // Hand-typed expectations (Rule 9), read from `classifyKeyValidationError`.
      it.each([
        ["auth failed", "Authentication failed. Check your API key and secret.", "KEY_AUTH_FAILED"],
        ["master password", "MT5 master password detected. Use the investor password.", "KEY_MT5_MASTER_PASSWORD"],
        ["wrong server", "Broker server not found. Check the server name.", "KEY_MT5_WRONG_SERVER"],
      ])("%s", async (_t, detail, expectedCode) => {
        seedConnectedExactServer();
        rotateKeySecretMock.mockRejectedValue(new Error(detail));
        vi.spyOn(console, "error").mockImplementation(() => {});
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const body = await res.json();

        expect(res.status).toBe(400);
        expect(body.code).toBe(expectedCode);
        expect(KNOWN_CREATE_WITH_KEY_CODES.has(body.code)).toBe(true);
        expect("key_secret" in body).toBe(false);
        expect(adminUpdates).toEqual([]);
        expect(rotateAuditMock).not.toHaveBeenCalled();
      });
    });

    describe("faults never read as success", () => {
      it.each([
        ["an UPDATE error", { data: null, error: { code: "XX000", message: "boom" } }],
        ["zero matched rows", { data: [], error: null }],
      ])("%s answers UNKNOWN 500 with no key_secret", async (_t, answer) => {
        seedConnectedExactServer();
        updateAnswer.value = answer as typeof updateAnswer.value;
        vi.spyOn(console, "error").mockImplementation(() => {});
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const body = await res.json();

        expect(res.status).toBe(500);
        expect(body.code).toBe("UNKNOWN");
        expect("key_secret" in body).toBe(false);
      });

      it("a missing service credential answers 503 SEAM_MISCONFIGURED and never calls the seam", async () => {
        seedConnectedExactServer();
        // The resolver reads the holder list through the admin client first; flip
        // the credential off AFTER that read so only the rotate leg's own
        // `createAdminClient()` throws.
        venueKeyLookupMock.mockImplementation(async () => {
          adminClientThrows.value = true;
          return { data: [{ id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED }], error: null };
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(503);
        expect((await res.json()).code).toBe("SEAM_MISCONFIGURED");
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
        adminClientThrows.value = false;
      });

      it("a re-read ERROR answers the 503 holder-read body and never calls the seam", async () => {
        seedConnectedExactServer();
        rotateRereadMock.mockImplementation(() => ({
          data: null,
          error: { code: "42501", message: `denied for ${MT5_LOGIN}` },
        }));
        vi.spyOn(console, "error").mockImplementation(() => {});
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const text = await res.text();

        expect(res.status).toBe(503);
        expect(JSON.parse(text).code).toBe("UNKNOWN");
        expect(text).not.toContain(MT5_LOGIN);
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
      });

      it("a re-read with NO row answers today's refusal byte-identically and never calls the seam", async () => {
        seedConnectedExactServer();
        rotateRereadMock.mockImplementation(() => ({ data: null, error: null }));
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const body = await res.json();

        expect(res.status).toBe(409);
        expect(body.code).toBe("VENUE_ALREADY_CONNECTED");
        expect("key_secret" in body).toBe(false);
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
      });
    });

    describe("arms outside the ruling answer exactly as before and never call the seam", () => {
      it("O1: a NULL-server holder answers today's refusal (no key_secret, zero seam calls)", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, venue_server: null }],
          error: null,
        });
        venueOwnerLookupMock.mockResolvedValue({
          data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
          error: null,
        });
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const body = await res.json();

        expect(res.status).toBe(409);
        expect(body.code).toBe("VENUE_ALREADY_CONNECTED");
        expect("key_secret" in body).toBe(false);
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
      });

      it("O1: a DIFFERENT-server holder is not this account: the connect is admitted, zero seam calls", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, venue_server: "some-other-broker" }],
          error: null,
        });
        rpcMock.mockResolvedValue({
          data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
          error: null,
        });
        validateKeyMock.mockResolvedValue({ valid: true, read_only: true, permissions: ["read"] });
        encryptKeyMock.mockResolvedValue({
          api_key_encrypted: "e",
          api_secret_encrypted: null,
          passphrase_encrypted: null,
          dek_encrypted: null,
          nonce: null,
          kek_version: 1,
        });
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(200);
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
      });

      it("WR-06 (Pitfall 2): a failing holder with a composite dependent answers byte-identical KEY_VENUE_ALREADY_CONNECTED, zero seam calls", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED, sync_status: "revoked" }],
          error: null,
        });
        compositeDependentReadMock.mockResolvedValue({
          data: { id: "00000000-0000-4000-8000-0000000000c1" },
          error: null,
        });
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(409);
        expect(await res.text()).toBe(
          '{"code":"KEY_VENUE_ALREADY_CONNECTED","error":"This exchange account is already connected on your account. Use the key you already have, or disconnect it first."}',
        );
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
      });

      it("a failing holder with NO dependent still takes the 225-07 validate-and-swap path, zero seam calls", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED, sync_status: "sign_in_failed" }],
          error: null,
        });
        rpcMock.mockImplementation(async (name: string) => {
          if (name === "create_wizard_strategy") {
            return { data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }], error: null };
          }
          return { data: null, error: null };
        });
        validateKeyMock.mockResolvedValue({ valid: true, read_only: true, permissions: ["read"] });
        encryptKeyMock.mockResolvedValue({
          api_key_encrypted: "e",
          api_secret_encrypted: null,
          passphrase_encrypted: null,
          dek_encrypted: null,
          nonce: null,
          kek_version: 1,
        });
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));

        expect(res.status).toBe(200);
        expect(validateKeyMock).toHaveBeenCalledTimes(1);
        expect(rpcMock.mock.calls.filter((c) => c[0] === "swap_account_slot")).toHaveLength(1);
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
      });

      it("a holder that appears only at the POST-validation resolve answers today's refusal with no key_secret, zero seam calls", async () => {
        const exact = { id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED };
        venueKeyLookupMock
          .mockResolvedValueOnce({ data: null, error: null })
          .mockResolvedValue({ data: [exact], error: null });
        venueOwnerLookupMock.mockResolvedValue({
          data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
          error: null,
        });
        validateKeyMock.mockResolvedValue({ valid: true, read_only: true, permissions: ["read"] });
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const body = await res.json();

        expect(res.status).toBe(409);
        expect(body.code).toBe("VENUE_ALREADY_CONNECTED");
        expect("key_secret" in body).toBe(false);
        expect(validateKeyMock).toHaveBeenCalledTimes(1);
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
      });

      it("the 23505 race arm never calls the seam", async () => {
        const exact = { id: EXISTING_KEY_ID, venue_server: SERVER_NORMALISED };
        venueKeyLookupMock
          .mockResolvedValueOnce({ data: null, error: null })
          .mockResolvedValueOnce({ data: null, error: null })
          .mockResolvedValue({ data: [exact], error: null });
        venueOwnerLookupMock.mockResolvedValue({
          data: { id: EXISTING_STRATEGY_ID, name: EXISTING_DRAFT_NAME },
          error: null,
        });
        validateKeyMock.mockResolvedValue({ valid: true, read_only: true, permissions: ["read"] });
        encryptKeyMock.mockResolvedValue({
          api_key_encrypted: "e",
          api_secret_encrypted: null,
          passphrase_encrypted: null,
          dek_encrypted: null,
          nonce: null,
          kek_version: 1,
        });
        rpcMock.mockResolvedValue({
          data: null,
          error: {
            code: "23505",
            message:
              'duplicate key value violates unique constraint "api_keys_user_exchange_venue_account_uniq"',
            details: `Key (user_id, exchange, venue_account_id)=(x, mt5, ${MT5_LOGIN}) already exists.`,
          },
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const POST = await importPost();
        const res = await POST(makeReq(MT5_RECONNECT_BODY));
        const body = await res.json();

        expect(res.status).toBe(409);
        expect("key_secret" in body).toBe(false);
        expect(rpcMock).toHaveBeenCalled();
        expect(rotateKeySecretMock).not.toHaveBeenCalled();
        expect(adminUpdates).toEqual([]);
      });
    });

    it("the rotate leg adds no rate-limit token: checkLimit is called once per request", async () => {
      seedConnectedExactServer();
      vi.mocked(checkLimit).mockClear();
      const POST = await importPost();
      await POST(makeReq(MT5_RECONNECT_BODY));

      expect(vi.mocked(checkLimit)).toHaveBeenCalledTimes(1);
    });

    it("⛔ NO ARM EVER ECHOES THE LOGIN BACK TO THE BROWSER: the updated and unchanged rotate responses carry no identity, password, ciphertext or key id", async () => {
      seedConnectedExactServer();
      const POST = await importPost();
      const updated = await (await POST(makeReq(MT5_RECONNECT_BODY))).text();
      rotateKeySecretMock.mockResolvedValue({ ...SEAM_CIPHERTEXT, secret_changed: false });
      const unchanged = await (await POST(makeReq(MT5_RECONNECT_BODY))).text();

      expect(JSON.parse(updated).key_secret.outcome).toBe("updated");
      expect(JSON.parse(unchanged).key_secret.outcome).toBe("unchanged");
      NO_ECHO(updated);
      NO_ECHO(unchanged);
    });

    // ── CONN-04 / SC-2: KEY_ORPHANED is the same named answer for every role ──
    describe("SC-2: KEY_ORPHANED names the caller's own key identically for every role", () => {
      const ROLES = ["allocator", "manager", "both"] as const;
      const ADDED_AT = "2026-11-19T10:00:00Z";

      function seedKeyHolder() {
        ownKeyLabelReadMock.mockImplementation(() => ({
          data: { label: KEY_LABEL, created_at: ADDED_AT },
          error: null,
        }));
      }

      it.each([
        // A null-server working holder: the refusal path (no rotate).
        ["refusal", null],
        // The exact server: the rotate path (`secret_changed: true`).
        ["rotate", SERVER_NORMALISED],
      ])("%s path: allocator, manager and both get byte-equal KEY_ORPHANED bodies naming the key, and `profiles` is never read", async (_path, server) => {
        const bodies: string[] = [];
        for (const role of ROLES) {
          profilesReads.length = 0;
          profilesRoleSeed.value = role;
          adminUpdates.length = 0;
          venueKeyLookupMock.mockResolvedValue({
            data: [{ id: EXISTING_KEY_ID, venue_server: server }],
            error: null,
          });
          seedKeyHolder();
          const POST = await importPost();
          const res = await POST(makeReq(MT5_RECONNECT_BODY));
          const text = await res.text();
          const body = JSON.parse(text);

          expect(res.status).toBe(409);
          expect(body.code).toBe("KEY_ORPHANED");
          expect(body.holder).toEqual({
            kind: "key",
            name: KEY_LABEL,
            added_at: ADDED_AT,
            href: "/strategies",
            // Founder 2026-11-26: the stored key's own id, for "Finish setup" in place.
            api_key_id: EXISTING_KEY_ID,
          });
          expect(profilesReads, `role ${role}: the route read profiles`).toEqual([]);
          bodies.push(text);
        }
        expect(bodies[1]).toBe(bodies[0]);
        expect(bodies[2]).toBe(bodies[0]);
      });

      it("with the holder read faulting, the body carries no holder (the client renders today's bullet)", async () => {
        venueKeyLookupMock.mockResolvedValue({
          data: [{ id: EXISTING_KEY_ID, venue_server: null }],
          error: null,
        });
        ownKeyLabelReadMock.mockImplementation(() => ({
          data: null,
          error: { code: "XX000", message: "boom" },
        }));
        vi.spyOn(console, "error").mockImplementation(() => {});
        const POST = await importPost();
        const body = await (await POST(makeReq(MT5_RECONNECT_BODY))).json();

        expect(body.code).toBe("KEY_ORPHANED");
        expect("holder" in body).toBe(false);
      });
    });
  });
});

/**
 * Phase 140 / SEAM-04 SC-5b — a circuit-breaker trip during key-connect.
 *
 * When the Vercel→Railway breaker is OPEN, the shared resilience core throws
 * `CircuitOpenError` WITHOUT issuing a request. Before this phase that error
 * matched none of `classifyKeyValidationError`'s substring branches and fell
 * through to `{code:"UNKNOWN", status:500}` — the wizard rendered "something
 * went wrong, our team has been notified" during an infra outage, with no retry
 * affordance. These tests pin the honest 503 instead.
 *
 * The class is imported from `@/lib/seam-errors` (the dependency-free leaf) via
 * a DYNAMIC import taken from the same module registry as `importPost()`. The
 * `@/lib/analytics-client` mock above is a BARE factory — the class is not on
 * it, so routing `instanceof` through that module would compare against
 * `undefined` and throw from inside the route's catch block. The dynamic form
 * additionally survives the `vi.resetModules()` in the describe below, which
 * would otherwise leave a static import bound to a stale class object.
 */
describe("POST /api/strategies/create-with-key — circuit-breaker trip (SEAM-04 SC-5b)", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    assetClassUpdateMock.mockClear();

    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  it("validateKey tripping the breaker → 503 SERVICE_UNAVAILABLE_RETRY, never UNKNOWN/500", async () => {
    const { CircuitOpenError } = await import("@/lib/seam-errors");
    validateKeyMock.mockRejectedValue(new CircuitOpenError(42));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(503);
    expect(res.status).not.toBe(500);
    const json = await res.json();
    expect(json.code).toBe("SERVICE_UNAVAILABLE_RETRY");
    expect(json.code).not.toBe("UNKNOWN");
    // H-0305 posture is unchanged: uniform { code } body, no raw message.
    expect(Object.keys(json)).toEqual(["code"]);
    // The breaker cooldown is the ONE dynamic value the class exposes, and it is
    // the same class of information rateLimitDenyJson already publishes.
    expect(res.headers.get("Retry-After")).toBe("42");
    // Short-circuit means nothing downstream ran and nothing was stored.
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    consoleErr.mockRestore();
  });

  it("encryptKey tripping the breaker → the same 503 envelope (both seam calls covered)", async () => {
    const { CircuitOpenError } = await import("@/lib/seam-errors");
    encryptKeyMock.mockRejectedValue(new CircuitOpenError(7));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SERVICE_UNAVAILABLE_RETRY");
    expect(res.headers.get("Retry-After")).toBe("7");
    // The key was validated but never persisted — the RPC never ran.
    expect(rpcMock).not.toHaveBeenCalled();
    consoleErr.mockRestore();
  });

  it("HI-02: the catch scrubs THIS ROUTE's per-request exchange credentials", async () => {
    // ⚠️ THE WIRING, NOT THE ROSTER. `seam-log-coverage.test.ts` proves this
    // file is now scanned; this proves the catch actually redacts. Both are
    // needed: the scan is a source predicate and cannot see runtime bytes.
    //
    // This catch wraps validateKey/encryptKey, whose request bodies carry the
    // raw exchange credentials and whose outgoing headers carry X-Service-Key.
    // undici embeds those headers in `err.message`. Until HI-02 this site
    // logged `err.message` raw; the exposure was narrow only because a
    // DIFFERENT file (analytics-client) happens to replace the undici message
    // first — a property of that file's catch ordering, not of this route.
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    validateKeyMock.mockRejectedValue(
      new Error(
        `fetch failed: connect ECONNREFUSED 10.0.0.1:8002 ` +
          `(x-service-key: svc, body: {"api_secret":"${VALID_BODY.api_secret}",` +
          `"passphrase":"${VALID_BODY.passphrase}"})`,
      ),
    );

    const POST = await importPost();
    await POST(makeReq(VALID_BODY));

    const logged = consoleErr.mock.calls
      .map((args) => args.map((a) => String(a)).join(" "))
      .join("\n");
    expect(logged).toContain("caught exception");
    expect(logged).not.toContain(VALID_BODY.api_secret);
    expect(logged).not.toContain(VALID_BODY.passphrase);
    // The A-10 half: redacting must not answer by dropping the error. The
    // syscall token is the most valuable thing in this line.
    expect(logged).toContain("ECONNREFUSED");
    consoleErr.mockRestore();
  });

  it("still classifies non-breaker errors by message (the substring cascade is intact)", async () => {
    // Negative control. If the route ever stopped threading the error object
    // and started passing something else, the first two tests could pass while
    // every message-classified path silently collapsed to UNKNOWN.
    validateKeyMock.mockRejectedValue(new Error("connect ETIMEDOUT 10.0.0.1:443"));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("KEY_NETWORK_TIMEOUT");
    // Retry-After is breaker-specific — it must NOT appear on other 5xx paths.
    expect(res.headers.get("Retry-After")).toBeNull();
    consoleErr.mockRestore();
  });
});

/**
 * ⭐ PHASE 156 / CONNECT-REFACTOR — the post-156 contract of the wizard write,
 * written down BEFORE the route implements it (plan 04 owns the route).
 *
 * ⛔ EVERY CASE BELOW IS EXPECTED TO FAIL UNTIL PLAN 04 LANDS. That is the
 * point: `route.test.ts:229-238`'s docblock previously asserted that a missing
 * service key "must degrade to a dark fence and never to a failed submit" — a
 * sentence that is true of the venue fence and becomes FALSE of the RPC. A test
 * suite written after the route would have passed on a route that kept a
 * user-scoped fallback, which is the bug (Pitfall 5).
 *
 * ⚠️ WHAT "FAILS FOR THE RIGHT REASON" MEANS HERE, case by case. The route
 * ALREADY passes `p_user_id: user.id` and the already-normalised
 * `exchangeNormalized`, so CONNECT-02's and CONNECT-03b's argument claims are
 * true today and CANNOT red on their own account — the plan says so ("no new
 * plumbing is needed for the identity — only a new assertion"). What is false
 * today is WHICH CLIENT carries those arguments, so each case asserts the
 * client FIRST, with a named message, and the argument claims behind it. In the
 * red window they red on the client; in the green window every assertion runs.
 *
 * ⚠️ Every name carries the literal token `156` so the intended failures can be
 * grepped out of a failure list rather than inferred from an exit code — a
 * `node_modules`-less worktree exits 1 exactly as a failing test does.
 */
describe("[156 / CONNECT-02 + CONNECT-03] create-with-key — the service-role writer contract", () => {
  /** A uid the CALLER supplies. It must reach nothing. */
  const ATTACKER_UID = "beefbeef-beef-4eef-8eef-beefbeefbeef";

  /**
   * ⚠️ `binance`, spelled out, and it is load-bearing. See the literal-anchor
   * assertion below for why a body that agrees with itself is not enough.
   */
  const BINANCE_BODY = {
    exchange: "binance",
    api_key: "binance-key-with-enough-chars",
    api_secret: "binance-secret-with-enough-chars",
    label: "156 contract key",
    wizard_session_id: WIZARD_SESSION_ID,
  };

  beforeEach(() => {
    adminClientThrows.value = false;
    userScopedRpcIsFatal.value = false;
    rpcCallSites.length = 0;
    capturedSelects.length = 0;
    sentryState.captured.length = 0;
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    draftLookupMock.mockReset();
    assetClassUpdateMock.mockClear();

    draftLookupMock.mockResolvedValue({ data: null, error: null });
    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  afterEach(() => {
    adminClientThrows.value = false;
    userScopedRpcIsFatal.value = false;
    vi.restoreAllMocks();
  });

  it("156 — create_wizard_strategy is reached through the ADMIN (service-role) client", async () => {
    const POST = await importPost();
    const res = await POST(makeReq(BINANCE_BODY));

    expect(res.status).toBe(200);
    expect(
      rpcCallSites,
      "CONNECT-02: after Phase 156 `authenticated` holds no EXECUTE on " +
        "create_wizard_strategy, so the ONLY client that can perform this " +
        "write is createAdminClient(). Recorded call sites:",
    ).toEqual(["admin"]);
    const [rpcName] = rpcMock.mock.calls[0];
    expect(rpcName).toBe("create_wizard_strategy");
  });

  it("156 — the USER-SCOPED client is never the one that reaches it (armed, not inferred)", async () => {
    // ⭐ THE ANTI-VACUITY HALF OF THE CASE ABOVE. Arming the user-scoped double
    // makes the wrong client FATAL rather than merely unrecorded, so a route
    // that kept the fallback cannot answer 200 by accident and be read as
    // rewired. This is `156-VALIDATION.md` SC2 Mutation A's oracle: re-point the
    // `.rpc` receiver at the user-scoped binding and this case reds.
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    userScopedRpcIsFatal.value = true;

    const POST = await importPost();
    const res = await POST(makeReq(BINANCE_BODY));

    expect(
      rpcCallSites.filter((s) => s === "user-scoped"),
      "CONNECT-02: the user-scoped supabase client must never carry this " +
        "write. Every entry below is a call that went through the wrong door.",
    ).toEqual([]);
    expect(res.status).toBe(200);
    consoleErr.mockRestore();
  });

  it('156 — the venue WRITTEN is the venue VALIDATED: three-way identity, anchored on the literal "binance"', async () => {
    const POST = await importPost();
    const res = await POST(makeReq(BINANCE_BODY));

    expect(res.status).toBe(200);
    expect(
      rpcCallSites,
      "CONNECT-02: the venue coupling is only a guarantee if the writer is " +
        "the service-role client — a user-scoped call carries the same three " +
        "values and proves nothing about the door they went through.",
    ).toEqual(["admin"]);

    const [, rpcArgs] = rpcMock.mock.calls[0];
    const pExchange = (rpcArgs as Record<string, unknown>).p_exchange;
    const validatedVenue = validateKeyMock.mock.calls[0][0];
    const encryptedVenue = encryptKeyMock.mock.calls[0][0];

    // (a) IDENTITY — the right oracle for the COUPLING claim, because it holds
    // for every venue and does not have to be re-typed when one is added.
    expect(
      pExchange,
      "CONNECT-02: the value written as p_exchange must be the SAME value the " +
        "server successfully authenticated against.",
    ).toBe(validatedVenue);
    expect(pExchange).toBe(encryptedVenue);

    // (b) LITERAL ANCHOR — ⛔ KEEP BOTH. Identity alone is satisfied by ANY
    // value so long as all three agree, so a normalisation defect that
    // corrupted `exchangeNormalized` BEFORE all three consumers would keep (a)
    // green forever (`156-VALIDATION.md` SC2, Mutation C, which is exactly that
    // mutation). The literal alone would re-introduce the per-venue brittleness
    // (a) exists to avoid. Neither half can see what the other sees.
    expect(
      pExchange,
      "CONNECT-02: the body said binance; a shared corruption that agreed with " +
        "itself would satisfy the identity assertion above and still write the " +
        "wrong venue.",
    ).toBe("binance");
    expect(validatedVenue).toBe("binance");
  });

  it("156 — p_user_id is withAuth's user.id, and NO request-body field can reach it", async () => {
    // ⭐ THIS IS NOW THE SOLE OWNERSHIP BINDING. Phase 156 deletes `auth.uid()`
    // from both RPC bodies (`156-MEASUREMENTS.md` A2: it is NULL under a
    // service-role client, so any surviving check is a permanent silent no-op),
    // and the DB therefore stops comparing p_user_id to anything. What used to
    // be defence-in-depth at the route is the whole control after this phase —
    // see `156-PATTERNS.md` Finding B, whose re-cut of the composite fence's
    // Part 3b points at this very case.
    const POST = await importPost();
    const res = await POST(
      makeReq({
        ...BINANCE_BODY,
        user_id: ATTACKER_UID,
        p_user_id: ATTACKER_UID,
      }),
    );

    expect(res.status).toBe(200);
    expect(
      rpcCallSites,
      "CONNECT-03b: the ownership binding is only meaningful on the writer " +
        "that actually holds EXECUTE.",
    ).toEqual(["admin"]);

    const [, rpcArgs] = rpcMock.mock.calls[0];
    const args = rpcArgs as Record<string, unknown>;
    expect(
      args.p_user_id,
      "CONNECT-03b: p_user_id must come from withAuth's verified session.",
    ).toBe(MOCK_USER.id);
    // ⛔ And the caller's value must not have landed ANYWHERE on the wire — not
    // in a differently-named parameter, not smuggled into the label. Asserted
    // over the whole argument object so a parameter added later is covered
    // without anyone remembering to extend this test.
    expect(
      JSON.stringify(args),
      "CONNECT-03b: a body-supplied uid reached the service-role writer, " +
        "which has BYPASSRLS — this is the elevation T-156-05 names.",
    ).not.toContain(ATTACKER_UID);
  });

  it("156 — a MISSING SUPABASE_SERVICE_ROLE_KEY answers 503 SEAM_MISCONFIGURED and submits NOTHING", async () => {
    // ⛔ NOT a 200, NOT a 500, and NOT a success by any other path. `binance`
    // is deliberate: it exercises a venue with NO identity fence, so the only
    // thing the service key is needed for here is the WRITE. A 200 means a
    // user-scoped fallback survived somewhere.
    //
    // 503 + SEAM_MISCONFIGURED is the code the two wizard routes ALREADY emit
    // for a server-side misconfiguration (route.ts:504-511, wizardErrors.ts:430
    // and :2166-2183, ratelimit.ts:325-326). ⛔ No new member is minted into the
    // wizard code union — `EXPECTED_TABLE_SIZE` pins it and PARITY-05's ledger
    // polices it.
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    adminClientThrows.value = true;

    const POST = await importPost();
    const res = await POST(makeReq(BINANCE_BODY));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("SEAM_MISCONFIGURED");
    expect(
      rpcMock,
      "T-156-07: the copy for SEAM_MISCONFIGURED promises 'nothing was " +
        "submitted and nothing was changed'. That must be literally true.",
    ).not.toHaveBeenCalled();
    expect(rpcCallSites).toEqual([]);
    consoleErr.mockRestore();
  });
});

/**
 * H-0306 — auth boundary. The describe blocks above mock @/lib/api/withAuth
 * to bypass auth entirely, so the unauthed branch was never executed in CI.
 * Per Rule 9 the auth boundary is the single most important invariant on a
 * mutation route. This block re-imports the route against the REAL withAuth
 * (via vi.importActual) wrapped around a Supabase client whose
 * auth.getUser() returns no user, and asserts the 401 short-circuit fires
 * BEFORE any rate-limit / validation / encryption / RPC work.
 */
describe("POST /api/strategies/create-with-key — unmocked withAuth boundary (H-0306)", () => {
  beforeEach(() => {
    vi.resetModules();
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
  });

  afterEach(() => {
    vi.resetModules();
  });

  it("returns 401 when the session is missing — handler never runs", async () => {
    // Real withAuth — not the bypass mock above.
    vi.doMock("@/lib/api/withAuth", async () => {
      const actual = await vi.importActual<typeof import("@/lib/api/withAuth")>(
        "@/lib/api/withAuth",
      );
      return actual;
    });
    // Supabase client with NO authenticated user → withAuth's 401 branch.
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        auth: {
          getUser: async () => ({ data: { user: null }, error: null }),
        },
        rpc: rpcMock,
      }),
    }));

    const { POST } = await import("./route");
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe("Unauthorized");

    // The handler body never executed: no validation, no encryption, no RPC.
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

/**
 * 140.3-13b / SEAMUX-08 — this route captures to Sentry, under the ONE policy
 * written out in `src/app/api/admin/match/eval/route.ts`.
 *
 * ⚠️ THE BASELINE WAS ZERO, measured on the untouched tree:
 * `grep -vE '^\s*(//|\*)' route.ts | grep -c captureToSentry` read **0** here.
 * CONTEXT named this route and `composite/add-key` as the two that "do not
 * import Sentry"; the real class was **9 of 15**. `140.3-13a` closed four,
 * this plan closes five, and these two — the ones everybody knew about — were
 * deliberately left to the second half so the pair everyone names would not be
 * the only pair delivered.
 *
 * ⚠️ WHAT MUST NOT MOVE. This route's breaker cell is "the best in the audit"
 * (CONTEXT) and is a TEMPLATE, not a fix target. Its three properties — the
 * caught VALUE reaching the shared classifier, the status derived from the
 * classifier, and the conditional `Retry-After` — are re-pinned by the negative
 * case below, so an observability edit that disturbed any of them would redden
 * here as well as in the SEAM-04 block above.
 */
describe("[140.3-13b / SEAMUX-08] POST /api/strategies/create-with-key — Sentry capture policy", () => {
  let consoleErr: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // ⚠️ THE H-0306 BLOCK ABOVE LEAKS. It registers `vi.doMock` for
    // `@/lib/api/withAuth` (the REAL one) and for `@/lib/supabase/server` (a
    // client with NO authenticated user), and a `doMock` registration OUTLIVES
    // the `vi.resetModules()` in its own afterEach — reset clears the module
    // registry, not the mock registry. Every case below re-imports `./route`,
    // so without re-registering the file-top factories here they would all
    // answer 401 and each "NEGATIVE: … is never captured" case would pass
    // VACUOUSLY: no capture, because the handler never ran at all. Found by
    // measuring, not by reasoning — the first run was 10 × 401.
    vi.resetModules();
    vi.doMock("@/lib/api/withAuth", () => ({
      withAuth:
        (h: (req: NextRequest, user: typeof MOCK_USER) => unknown) =>
        (req: NextRequest) =>
          h(req, MOCK_USER),
    }));
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        rpc: (...args: unknown[]) => rpcMock(...args),
        from: () => ({
          select: () => ({
            eq: () => ({ eq: () => ({ maybeSingle: () => draftLookupMock() }) }),
          }),
          update: (...args: unknown[]) => assetClassUpdateMock(...args),
        }),
      }),
    }));

    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    assetClassUpdateMock.mockClear();
    draftLookupMock.mockClear();
    sentryState.captured.length = 0;
    consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  afterEach(() => {
    consoleErr.mockRestore();
  });

  /** Wait for `captureToSentry`'s lazy `import(...).then(...)` chain. */
  async function nextCapture() {
    await vi.waitFor(() =>
      expect(
        sentryState.captured.length,
        "nothing was captured — OUR_DEFECT_KEY_ERROR_CODES is the whole population this route reports, and it is the only place an our-defect key-connect failure is ever reported",
      ).toBeGreaterThan(0),
    );
    return sentryState.captured[sentryState.captured.length - 1];
  }

  /** Assert no capture happened, allowing the lazy chain time to have fired. */
  async function expectNoCapture() {
    await new Promise((r) => setTimeout(r, 0));
    expect(sentryState.captured).toEqual([]);
  }

  it("POSITIVE: an UNCLASSIFIED throw IS captured, with this route's tags", async () => {
    // A message matching NO branch of classifyKeyValidationError's cascade —
    // the terminal `{code:"UNKNOWN", status:500}` verdict.
    validateKeyMock.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:8002"));

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("UNKNOWN");

    const { err, options } = await nextCapture();
    expect(options.tags?.surface).toBe("strategies-create-with-key");
    expect(options.tags?.step).toBe("unclassified-key-error");
    // The Error TYPE survives — `captureToSentry` rebuilds an Error rather than
    // stringifying, so Sentry keeps its grouping and stack.
    expect(err).toBeInstanceOf(Error);
    expect(options.extra?.exchange).toBe("okx");
  });

  it("M78b GUARD: the RAW per-request api_key / api_secret / passphrase never reach Sentry — and ECONNREFUSED survives", async () => {
    // ⚠️ THE ASSERTION IS AGAINST THE BODY VALUES, NOT AN ENV TOKEN. That is
    // the whole lesson of 140.3-13a's M78b: dropping `secrets` leaves the
    // env-derived redaction working, so a test written against
    // INTERNAL_API_TOKEN stays GREEN while the caller's live exchange
    // credentials ship verbatim to a third party.
    validateKeyMock.mockRejectedValue(
      new Error(
        `connect ECONNREFUSED 10.0.0.5:8002 ` +
          `(sent api_key=${VALID_BODY.api_key} api_secret=${VALID_BODY.api_secret} ` +
          `passphrase=${VALID_BODY.passphrase})`,
      ),
    );

    const POST = await importPost();
    await POST(makeReq(VALID_BODY));

    const message = ((await nextCapture()).err as Error).message;
    expect(
      message,
      "the caller's RAW exchange api_key was dispatched to Sentry — undici inlines request material into err.message (TRAP-1)",
    ).not.toContain(VALID_BODY.api_key);
    expect(
      message,
      "the caller's RAW exchange api_secret was dispatched to Sentry (TRAP-1)",
    ).not.toContain(VALID_BODY.api_secret);
    expect(
      message,
      "the caller's RAW exchange passphrase was dispatched to Sentry (TRAP-1)",
    ).not.toContain(VALID_BODY.passphrase);
    // OVER-redaction: destroying the syscall token replaces one incident with
    // two, and a one-sided test ships that state green.
    expect(
      message,
      "the syscall token was eaten by the redactor — ECONNREFUSED is the most valuable thing in a transport line",
    ).toContain("ECONNREFUSED");
  });

  it("POSITIVE: an encrypt 2xx with no api_key_encrypted IS captured as a CONTRACT violation", async () => {
    encryptKeyMock.mockResolvedValue({
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      kek_version: 1,
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));
    expect(res.status).toBe(502);

    const { err, options } = await nextCapture();
    expect(options.tags?.step).toBe("encrypt-contract");
    // Only the KEY NAMES of the ciphertext payload — never its values.
    expect(options.extra?.returned_keys).toEqual([
      "api_secret_encrypted",
      "passphrase_encrypted",
      "kek_version",
    ]);
    expect((err as Error).message).toContain("api_key_encrypted");
    // The RPC never ran, so nothing was persisted on a broken contract.
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("POSITIVE: an UNRECOGNISED RPC failure IS captured (23505 / 42501 are recognised and are not)", async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));
    expect(res.status).toBe(500);

    const { options } = await nextCapture();
    expect(options.tags?.step).toBe("draft-rpc-error");
    expect(options.extra?.pg_code).toBe("57014");
  });

  it("POSITIVE: an RPC that SUCCEEDS with no usable row IS captured as a CONTRACT violation", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));
    expect(res.status).toBe(500);

    const { options } = await nextCapture();
    expect(options.tags?.step).toBe("draft-rpc-contract");
    expect(options.extra?.row_present).toBe(false);
  });

  it("NEGATIVE: a breaker short-circuit is NEVER captured — and the breaker cell is UNDISTURBED", async () => {
    const { CircuitOpenError } = await import("@/lib/seam-errors");
    validateKeyMock.mockRejectedValue(new CircuitOpenError(42));

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    // ⚠️ THE POSITIVE HALF re-pins all THREE properties of the breaker cell the
    // plan forbids disturbing: the caught VALUE reached the shared classifier
    // (only a type check can yield SERVICE_UNAVAILABLE_RETRY — a stringified
    // error would land on UNKNOWN/500), the STATUS came from the classifier,
    // and the conditional `Retry-After` carries the breaker's own TTL.
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SERVICE_UNAVAILABLE_RETRY");
    expect(res.headers.get("Retry-After")).toBe("42");
    await expectNoCapture();
  });

  it("NEGATIVE: a classified CALLER FAULT is never captured (a wrong secret is not our defect)", async () => {
    validateKeyMock.mockRejectedValue(new Error("Invalid signature for request"));

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("KEY_INVALID_SIGNATURE");
    await expectNoCapture();
  });

  it("NEGATIVE: a classified upstream TIMEOUT is never captured (60s cold starts are documented as normal)", async () => {
    validateKeyMock.mockRejectedValue(new Error("request timeout reaching analytics"));

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("KEY_NETWORK_TIMEOUT");
    await expectNoCapture();
  });

  it("NEGATIVE: a duplicate-draft 409 and a permission-denied 403 are recognised RPC outcomes, not faults", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { code: "23505", message: "dup" } });
    const POST = await importPost();
    const dup = await POST(makeReq(VALID_BODY));
    expect(dup.status).toBe(409);
    await expectNoCapture();

    rpcMock.mockResolvedValue({ data: null, error: { code: "42501", message: "denied" } });
    const denied = await POST(makeReq(VALID_BODY));
    expect(denied.status).toBe(403);
    await expectNoCapture();
  });

  it("NEGATIVE: a 400 input rejection is never captured, and never reaches the seam at all", async () => {
    const POST = await importPost();
    const res = await POST(makeReq({ ...VALID_BODY, api_key: "short" }));
    expect(res.status).toBe(400);
    expect(validateKeyMock).not.toHaveBeenCalled();
    await expectNoCapture();
  });

  /**
   * [153.7-03 / WIZFORM-02-CLASS] the mt5-gateway family, ON THIS ROUTE.
   *
   * ⚠️ WHY A ROUTE-LOCAL TEST FOR A FIX THAT IS NOT ROUTE-LOCAL. The verdict
   * lives in ONE row of `VENUE_WIRE_CODE_TO_VERDICT` in shared
   * `wizardErrors.ts`, so it reached this route and `composite/add-key` in the
   * same commit — there was never a one-route half-fix to catch. What CAN
   * still happen is a future route-local change that quietly re-opens the path:
   * the add-key catch's own comment names the live example, pre-stringifying
   * the caught value before classification, which sends a breaker trip to the
   * terminal UNKNOWN/500 instead of the retryable 503. A shared-table test
   * cannot see that; only a test that runs THIS handler can. Fixing one path
   * of a byte-identical pair is this milestone's single most repeated mistake,
   * so both routes carry the alarm and the twin case is deliberately written
   * to the same shape.
   *
   * The mock reproduces what the seam really throws: the wire code on
   * `seamCode` and the emitter's own `detail=` sentence as the message, both
   * read from `_connect_and_probe` in the exchange router.
   */
  it("[153.7-03] MT5_GATEWAY_UNREACHABLE renders SERVICE_UNREACHABLE/503, and is NOT captured as unclassified", async () => {
    validateKeyMock.mockRejectedValue(
      Object.assign(
        new Error("The MetaTrader gateway is not responding. Try again shortly."),
        {
          name: "AnalyticsUpstreamError",
          status: 503,
          seamCode: "MT5_GATEWAY_UNREACHABLE",
          dependency: "mt5-gateway",
        },
      ),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.code).toBe("SERVICE_UNREACHABLE");
    // The whole point, stated as its own assertion so the failure names it.
    expect(json.code).not.toBe("UNKNOWN");
    // ⛔ NOT `SERVICE_UNAVAILABLE_RETRY`. Its copy says nothing was submitted —
    // knowable for a breaker that DECLINED to send, false-by-construction for a
    // socket connect that WAS attempted and never answered. That trap is
    // written into the shared table beside the row this asserts.
    expect(json.code).not.toBe("SERVICE_UNAVAILABLE_RETRY");
    // Fail-closed: classified before any encryption or DB insert.
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    // A classified verdict that is NOT our defect must not fire the capture, or
    // the noise this route was quiet about comes back for a failure we now
    // answer precisely. ⚠️ "Classified" is no longer the predicate — see the
    // OUR-DEFECT case below, which is the other half of this pair.
    await expectNoCapture();
  });

  /**
   * ⭐ 153.7 review WR-02 — CLASSIFYING A FAULT BETTER IS NOT A REASON TO STOP
   * HEARING ABOUT IT.
   *
   * Until 153.7-02, a seam throw carrying `seamCode: "INTERNAL"` fell off the
   * classifier's cascade to `UNKNOWN` and PAGED. That plan gave it a verdict row
   * resolving to `SEAM_INTERNAL_FAULT` — an unambiguous improvement for the user
   * — and, as a side effect nobody wrote down, moved it out of the
   * `code === "UNKNOWN"` capture arm. `INTERNAL` is `validate_key_permissions`'
   * bare `except Exception` escape: the single most page-worthy thing this seam
   * can answer, and it went silent on the Next side in a commit whose test
   * asserted the silence.
   *
   * ⛔ THE ASSERTION IS THE CAPTURE, NOT THE CODE. The verdict half is already
   * covered by the shared-table replay in `wizardErrors.test.ts`; what only a
   * route test can see is whether THIS handler still reports it. Both are
   * asserted here so a future re-narrowing of the predicate reds by name rather
   * than by an absence nobody is looking at.
   */
  it("[WR-02] an INTERNAL seam fault renders SEAM_INTERNAL_FAULT/500 AND IS STILL captured — it is our defect", async () => {
    validateKeyMock.mockRejectedValue(
      Object.assign(
        new Error(
          "Something went wrong on our side while checking this key. Nothing is wrong with your key.",
        ),
        {
          name: "AnalyticsUpstreamError",
          status: 500,
          seamCode: "INTERNAL",
        },
      ),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(500);
    const json = await res.json();
    // The user still gets the honest card, not "we could not classify this".
    expect(json.code).toBe("SEAM_INTERNAL_FAULT");
    expect(json.code).not.toBe("UNKNOWN");
    // Fail-closed: no key was stored, which is what the card promises.
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();

    // ⭐ THE HALF THAT REGRESSED. A recognised OUR-DEFECT verdict must still
    // reach Sentry with this route's tags.
    const { err, options } = await nextCapture();
    expect(options.tags?.surface).toBe("strategies-create-with-key");
    expect(options.tags?.step).toBe("unclassified-key-error");
    expect(options.extra?.exchange).toBe("okx");
    expect(err).toBeInstanceOf(Error);
  });
  /**
   * 164.6.5 review round 1 / WR-06 + SFH-08. A wedged gateway terminal is the
   * SHARED terminal every MT5 client validates against, and its card tells the
   * user "tell us" — so it must reach an operator. Before this row the
   * recognised verdict was outside `OUR_DEFECT_KEY_ERROR_CODES` and this route
   * paged nobody, the same silence WR-02 above removed for `INTERNAL`.
   * The mock carries what the seam throws: the wire code on `seamCode`.
   */
  it("[164.6.5 WR-06] a wedged MT5 terminal renders KEY_MT5_TERMINAL_UNRESPONSIVE/500 AND IS captured — it is our terminal", async () => {
    validateKeyMock.mockRejectedValue(
      Object.assign(
        new Error("The MetaTrader terminal we use to check this key is not answering."),
        {
          name: "AnalyticsUpstreamError",
          status: 500,
          seamCode: "MT5_TERMINAL_UNRESPONSIVE",
          dependency: "mt5-gateway",
        },
      ),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.code).toBe("KEY_MT5_TERMINAL_UNRESPONSIVE");
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();

    const { options } = await nextCapture();
    expect(options.tags?.surface).toBe("strategies-create-with-key");
    expect(options.tags?.step).toBe("unclassified-key-error");
  });

  /**
   * 164.6.6.3.2 D-07 — AN UNSET VALIDATION GATEWAY IS OUR DEFECT AND MUST PAGE.
   * The wire code `MT5_VALIDATION_UNCONFIGURED` is a deploy-time fault: the
   * environment that validates MT5 keys is missing part of its setup, and no
   * user action fixes it. It reaches this route as `seamCode`. The card says
   * "we have been alerted"; this assertion is what makes that sentence true at
   * THIS route. Removing the wizard code from `OUR_DEFECT_KEY_ERROR_CODES`
   * leaves every other test in `src/lib` green, so this is the only gate.
   */
  it("[164.6.6.3.2 D-07] an unconfigured validation gateway renders KEY_MT5_VALIDATION_UNCONFIGURED/500 AND IS captured", async () => {
    validateKeyMock.mockRejectedValue(
      Object.assign(
        new Error("The MetaTrader validation gateway is not set up."),
        {
          name: "AnalyticsUpstreamError",
          status: 500,
          seamCode: "MT5_VALIDATION_UNCONFIGURED",
          dependency: "mt5-gateway",
        },
      ),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.code).toBe("KEY_MT5_VALIDATION_UNCONFIGURED");
    expect(json.code).not.toBe("UNKNOWN");
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();

    const { options } = await nextCapture();
    expect(sentryState.captured).toHaveLength(1);
    expect(options.tags?.surface).toBe("strategies-create-with-key");
    expect(options.tags?.step).toBe("unclassified-key-error");
  });

  /**
   * 164.6.6.3.2 D-02 — NO-PAGE TWIN. `MT5_TERMINAL_BUSY` is contention on a
   * shared terminal (an owed scrub or a held lease). It is recoverable, the
   * user retries in a minute, and a genuinely missed scrub already pages from
   * its own alert. Paging here would train the operator to ignore this route.
   */
  it("[164.6.6.3.2 D-02] a busy MT5 terminal renders KEY_MT5_TERMINAL_BUSY/424 and is NOT captured", async () => {
    validateKeyMock.mockRejectedValue(
      Object.assign(
        new Error("The MetaTrader check is briefly busy."),
        {
          name: "AnalyticsUpstreamError",
          status: 424,
          seamCode: "MT5_TERMINAL_BUSY",
          recoverable: true,
        },
      ),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(424);
    const json = await res.json();
    expect(json.code).toBe("KEY_MT5_TERMINAL_BUSY");
    expect(json.code).not.toBe("UNKNOWN");
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    await expectNoCapture();
  });

  /**
   * Phase 218 (SELFHEAL) — the BUSY twin's sibling. The owed gate's refusal after an
   * unhealed inline scrub answers `MT5_TERMINAL_NOT_READY`. Not captured Next-side:
   * the Python scrub already pages per cause, and a second page here would double it.
   * The copy must also never claim an alert, since this key is not in
   * `OUR_DEFECT_KEY_ERROR_CODES`.
   */
  /**
   * Phase 225 (SIGNINREFUSED) - a login-stage MT5 `last_error` -6 answers wire
   * `MT5_SIGN_IN_REFUSED` (424, `recoverable=False`). The code must reach the wizard as
   * `KEY_MT5_SIGN_IN_REFUSED`, never UNKNOWN, and it is not an operator fault, so it is
   * not captured. Nothing is encrypted or written.
   */
  it("[225] a login-stage MT5 -6 renders KEY_MT5_SIGN_IN_REFUSED/424, not UNKNOWN, and is NOT captured", async () => {
    validateKeyMock.mockRejectedValue(
      Object.assign(
        new Error("Your broker answered and refused this sign-in."),
        {
          name: "AnalyticsUpstreamError",
          status: 424,
          seamCode: "MT5_SIGN_IN_REFUSED",
          recoverable: false,
        },
      ),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(424);
    const json = await res.json();
    expect(json.code).toBe("KEY_MT5_SIGN_IN_REFUSED");
    expect(json.code).not.toBe("UNKNOWN");
    expect(json.code).not.toBe("KEY_SIGN_IN_FAILED");
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    await expectNoCapture();
  });

  it("[218] a not-ready MT5 terminal renders KEY_MT5_TERMINAL_NOT_READY/424 and is NOT captured", async () => {
    validateKeyMock.mockRejectedValue(
      Object.assign(
        new Error("Our MetaTrader terminal could not be made ready for this check."),
        {
          name: "AnalyticsUpstreamError",
          status: 424,
          seamCode: "MT5_TERMINAL_NOT_READY",
          recoverable: true,
        },
      ),
    );

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(424);
    const text = await res.text();
    const json = JSON.parse(text);
    expect(json.code).toBe("KEY_MT5_TERMINAL_NOT_READY");
    expect(json.code).not.toBe("UNKNOWN");
    expect(text).not.toContain("been alerted");
    expect(text.toLowerCase()).not.toContain("busy");
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    await expectNoCapture();
  });
});

/**
 * Phase 142.2-07 / MT5-04 (D-05) — EVERY REJECTION SITE, ONE HONEST CODE EACH.
 *
 * ⚠️ WHAT THIS REPLACES, AND WHY IT IS A TABLE. This route answered
 * `KEY_INVALID_FORMAT` at ALL TWELVE input-validation guards. Eleven of them
 * were not format failures — a malformed body, an unsupported venue, a missing
 * login, two venue switches, a missing investor password, a missing OKX
 * passphrase, a missing session id and three length caps — and every one
 * rendered "This does not look like a valid API key for the selected exchange"
 * with Binance hex-length advice. A founder who submitted a COMPLETE MT5 form
 * was told their key format was wrong.
 *
 * ⚠️ THE ARM THE FOUNDER HIT IS NOW UNREACHABLE. MT5-01 set the server-side
 * switch, so the mt5 arm can no longer fire in production. It is covered here
 * anyway, and the row says so: a fix aimed only at the instance would have
 * repaired a line that cannot fire while eleven siblings kept lying. The CLASS
 * is the subject, not the instance.
 *
 * THE COUNT IS 12, NOT 14. `grep -c KEY_INVALID_FORMAT` on the route returned 14
 * before the split; `grep -c 'code: "KEY_INVALID_FORMAT"'` returned 12. The
 * delta is two COMMENT mentions of the code. The table below is the emitting
 * population, one row per guard, and the same 12 is pinned from disk in
 * `wizardErrors.invariant.test.ts`.
 *
 * The `error` string on every row is the one that shipped BEFORE this plan and
 * is asserted verbatim: only the `code` literal was allowed to move. A row whose
 * error string changed would mean the guard itself was edited, which is exactly
 * what this plan is not allowed to do (V5 — changing validation posture under
 * cover of a copy fix).
 */
describe("[142.2-07 / MT5-04] create-with-key — all 12 rejection sites, honest codes", () => {
  const LONG = "x".repeat(513);

  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    draftLookupMock.mockReset();
    draftLookupMock.mockResolvedValue({ data: null, error: null });
    delete process.env.SFOX_ENABLED;
    delete process.env.MT5_ENABLED;
  });

  afterEach(() => {
    delete process.env.SFOX_ENABLED;
    delete process.env.MT5_ENABLED;
  });

  /**
   * HAND-TYPED, one row per emitting guard, in source order. Deliberately NOT
   * generated from the route: an expectation derived from its own subject
   * cannot fail when the subject changes.
   */
  const SITES: ReadonlyArray<{
    guard: string;
    body: unknown;
    env?: Record<string, string>;
    code: string;
    error: string;
  }> = [
    {
      guard: "body is not an object",
      body: null,
      code: "KEY_MISSING_REQUIRED_FIELD",
      error: "Invalid request body",
    },
    {
      guard: "exchange is not one we support",
      body: { ...VALID_BODY, exchange: "notanexchange" },
      code: "KEY_UNSUPPORTED_VENUE",
      error: "Unsupported exchange",
    },
    {
      guard: "api_key absent",
      body: {
        exchange: "binance",
        api_secret: "ccxt-secret-enough",
        wizard_session_id: WIZARD_SESSION_ID,
      },
      code: "KEY_MISSING_REQUIRED_FIELD",
      error: "api_key is required",
    },
    {
      guard: "sfox venue switch is off",
      body: {
        exchange: "sfox",
        api_key: "sfox-bearer-token-value",
        wizard_session_id: WIZARD_SESSION_ID,
      },
      code: "KEY_VENUE_NOT_ENABLED",
      error: "sFOX integration is not yet available.",
    },
    {
      // UNREACHABLE IN PRODUCTION since MT5-01 set the server switch. Covered
      // because the CLASS is the subject: this is the arm the founder hit, and
      // a split that skipped it would leave the class open at the very site
      // that proved it was broken.
      guard: "mt5 venue switch is off (unreachable post-MT5-01)",
      body: {
        exchange: "mt5",
        api_key: "500123456",
        api_secret: "investor-password-123",
        passphrase: "MetaQuotes-Demo",
        wizard_session_id: WIZARD_SESSION_ID,
      },
      code: "KEY_VENUE_NOT_ENABLED",
      error: "MT5 integration is not yet available.",
    },
    {
      guard: "mt5 investor password absent",
      body: {
        exchange: "mt5",
        api_key: "500123456",
        passphrase: "MetaQuotes-Demo",
        wizard_session_id: WIZARD_SESSION_ID,
      },
      env: { MT5_ENABLED: "true" },
      code: "KEY_MISSING_REQUIRED_FIELD",
      error: "api_secret is required",
    },
    {
      // ⭐ THE ONE GENUINE FORMAT FAILURE. The only guard of the twelve that
      // judges the SHAPE of a value, and the reason KEY_INVALID_FORMAT's copy
      // (Binance secrets are 64 hex characters, etc.) is true again now that
      // the other eleven have moved off it.
      guard: "ccxt api_secret shorter than 8 — THE format failure",
      body: {
        exchange: "binance",
        api_key: "ccxt-key-with-enough-chars",
        api_secret: "short77",
        wizard_session_id: WIZARD_SESSION_ID,
      },
      code: "KEY_INVALID_FORMAT",
      error: "api_secret is required",
    },
    {
      guard: "OKX passphrase absent",
      body: {
        exchange: "okx",
        api_key: "okx-key-with-enough-chars",
        api_secret: "okx-secret-with-enough-chars",
        wizard_session_id: WIZARD_SESSION_ID,
      },
      code: "KEY_MISSING_REQUIRED_FIELD",
      error: "OKX requires a passphrase",
    },
    {
      guard: "wizard_session_id is not a uuid",
      body: { ...VALID_BODY, wizard_session_id: "not-a-uuid" },
      code: "KEY_MISSING_REQUIRED_FIELD",
      error: "wizard_session_id required",
    },
    {
      guard: "api_secret over the 512 cap",
      body: { ...VALID_BODY, api_secret: LONG },
      code: "KEY_INPUT_TOO_LONG",
      error: "Key or secret too long",
    },
    {
      guard: "passphrase over the 512 cap",
      body: { ...VALID_BODY, passphrase: LONG },
      code: "KEY_INPUT_TOO_LONG",
      error: "Passphrase too long",
    },
    {
      guard: "label over the 100 cap",
      body: { ...VALID_BODY, label: "L".repeat(101) },
      code: "KEY_INPUT_TOO_LONG",
      error: "Label too long",
    },
  ];

  it("the table covers every emitting guard — hand-typed count, not a derivation", () => {
    // Pinned as the LITERAL 12. Comparing `SITES.length` to itself is an
    // expectation that reads its own subject and can never fail, and 14 would
    // pin the raw-grep fiction that counted two comment mentions as emitters.
    expect(SITES.length).toBe(12);
  });

  it.each(SITES)("$guard -> 400 $code", async ({ body, env, code, error }) => {
    for (const [k, v] of Object.entries(env ?? {})) process.env[k] = v;

    const POST = await importPost();
    const res = await POST(makeReq(body));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe(code);
    // The error string is the PRE-SPLIT one, verbatim. Only the code moved.
    expect(json.error).toBe(error);
    // Every one of these rejects BEFORE the live probe, which is what makes the
    // new copy's "nothing was sent to the exchange" claim observable rather
    // than asserted.
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("KEY_INVALID_FORMAT is left on exactly ONE guard — the negative pin", () => {
    const formatRows = SITES.filter((s) => s.code === "KEY_INVALID_FORMAT");
    expect(formatRows.map((s) => s.guard)).toEqual([
      "ccxt api_secret shorter than 8 — THE format failure",
    ]);
  });

  it("the split is real — five distinct codes where there used to be one", () => {
    // The defect in one line: before the split this set had exactly ONE member
    // for twelve distinct causes. A regression that re-merged any pair shrinks
    // it, and the failure names which code disappeared.
    const distinct = new Set(SITES.map((s) => s.code));
    expect([...distinct].sort()).toEqual([
      "KEY_INPUT_TOO_LONG",
      "KEY_INVALID_FORMAT",
      "KEY_MISSING_REQUIRED_FIELD",
      "KEY_UNSUPPORTED_VENUE",
      "KEY_VENUE_NOT_ENABLED",
    ]);
  });
});

/**
 * ⭐ 161-06 / WIZERR-05 — THE KEY ROUTE RELAYS THE SERVER'S OWN WAIT.
 *
 * The wait is born in `RETRY_AFTER_SECONDS` on the Python side, rides a
 * `Retry-After` header to the seam, and — since 161-06 — survives it on
 * `AnalyticsUpstreamError.retryAfterSeconds`. This catch is the last hop before
 * the browser. Until this plan it dropped the value on the floor: the ternary
 * below stamped a header for a `CircuitOpenError` and for nothing else, so a
 * gateway restart that told us exactly how long to wait reached the user as a
 * bare "try again shortly" with no duration and no machine-readable wait.
 *
 * ⚠️ DUCK-TYPED ON PURPOSE, AND THE TESTS MUST MATCH. Every route test that
 * mocks the seam client wholesale does `vi.mock("@/lib/analytics-client", …)`
 * with a factory exporting only `validateKey`/`encryptKey`, so
 * `AnalyticsUpstreamError` is `undefined` inside this suite and an `instanceof`
 * in the route would THROW from inside a catch block. `wizardErrors.ts` records
 * that reasoning for `seamCode` at length; `retryAfterSeconds` is read the same
 * way, with `typeof`, and these mocks reproduce the real thrown shape.
 *
 * ⛔ TRAP-3, PINNED THREE WAYS. Absence must reach the browser as ABSENCE. The
 * `null` case asserts the header is not merely empty but MISSING, and the `0`
 * case exists because zero is the specific lie: it is not "no wait", it is an
 * instruction to retry immediately — a duration nobody advertised and the
 * thundering-herd shape B20 exists to stop.
 *
 * Each title names its route. The requirement says BOTH key-route catches, and
 * `composite/add-key` carries the mirror image of this block; an aggregate
 * assertion over the pair would let either one regress in silence.
 */
describe("[161-06 / WIZERR-05] create-with-key — the Retry-After relay", () => {
  beforeEach(() => {
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    rpcMock.mockReset();
    assetClassUpdateMock.mockClear();

    validateKeyMock.mockResolvedValue({
      valid: true,
      read_only: true,
      permissions: ["read"],
    });
    encryptKeyMock.mockResolvedValue({
      api_key_encrypted: "encrypted-blob-base64",
      api_secret_encrypted: null,
      passphrase_encrypted: null,
      dek_encrypted: null,
      nonce: null,
      kek_version: 1,
    });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });
  });

  /** The real MT5 503 as the seam now throws it, wait included. */
  function seamUnreachable(retryAfterSeconds: number | null) {
    return Object.assign(
      new Error("The MetaTrader gateway is not responding. Try again shortly."),
      {
        name: "AnalyticsUpstreamError",
        status: 503,
        seamCode: "MT5_GATEWAY_UNREACHABLE",
        dependency: "mt5-gateway",
        retryAfterSeconds,
      },
    );
  }

  it("[create-with-key] a seam 503 carrying a wait relays that exact value", async () => {
    validateKeyMock.mockRejectedValue(seamUnreachable(30));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    // ⚠️ ARM PROOF FIRST. Asserting the header without this would go green
    // against a fixture that never reached the catch at all.
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SERVICE_UNREACHABLE");

    expect(
      res.headers.get("Retry-After"),
      "The server told us how long to wait and this route is the last hop " +
        "that can pass it on. 30 is RETRY_AFTER_SECONDS['mt5-gateway'] — not " +
        "a number this route may choose, round, or clamp.",
    ).toBe("30");
    consoleErr.mockRestore();
  });

  it("[create-with-key] a seam 503 with NO advertised wait sends NO header (TRAP-3)", async () => {
    validateKeyMock.mockRejectedValue(seamUnreachable(null));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    // Same arm, same verdict — the ONLY difference between this case and the
    // one above is what the upstream advertised.
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SERVICE_UNREACHABLE");

    expect(
      res.headers.get("Retry-After"),
      "ABSENT, not empty and not zero. `Headers.get` answers null only when " +
        "the header was never set; an empty-string stamp would satisfy a " +
        "falsy check and still put a header on the wire the upstream never " +
        "authorised.",
    ).toBeNull();
    expect(res.headers.get("Retry-After")).not.toBe("0");
    expect(res.headers.get("Retry-After")).not.toBe("");
    consoleErr.mockRestore();
  });

  it("[create-with-key] a zero wait is not a wait — it is omitted, never stamped", async () => {
    // Zero cannot reach here from our own seam (`parseRetryAfterSeconds`
    // returns strictly positive or null, and `error_contract._validate` rejects
    // a non-positive `retry_after` at the raise site). The guard is against the
    // OTHER producers of this shape — a future caller, a test double, a
    // rewritten header from an intervening proxy — because "cannot happen" is
    // not a property this catch can verify about the value it was handed.
    validateKeyMock.mockRejectedValue(seamUnreachable(0));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBeNull();
    consoleErr.mockRestore();
  });

  /**
   * ⭐ 161-REVIEW / WR-01 — A FRACTION IS NOT A `delta-seconds`.
   *
   * `parseRetryAfterSeconds` returns `Number(raw)` for the delta-seconds form,
   * so a `Retry-After: 0.5` written by ANY hop on the path — a proxy, a CDN, a
   * misconfigured gateway — crossed the seam as `0.5` and was relayed verbatim
   * onto OUR OWN response. `Number.isFinite` admits it; RFC-9110 does not, and
   * the wizard rendered it as "Try again in 0.5s".
   *
   * ⚠️ THE VALUE'S PROVENANCE IS THE ARGUMENT. This is not a defensive check
   * against our own service: it is a check on an UPSTREAM RESPONSE HEADER,
   * which is a value we do not author. `CircuitOpenError` has carried
   * `Number.isInteger` at its constructor since 140.2-11 for exactly this
   * reason — "it is forwarded as a `Retry-After` HEADER by both seam clients" —
   * and 161-06 created the second wire-forwarded value without inheriting it.
   */
  it("[create-with-key] a FRACTIONAL wait is not a delta-seconds — it is omitted, never relayed", async () => {
    validateKeyMock.mockRejectedValue(seamUnreachable(0.5));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    // ⚠️ ARM PROOF FIRST — otherwise a fixture that returned before the catch
    // would satisfy the null assertion below while proving nothing.
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SERVICE_UNREACHABLE");

    expect(
      res.headers.get("Retry-After"),
      "0.5 is not an RFC-9110 delta-seconds. Relaying it puts a malformed " +
        "header on our own wire and renders to the user as 'Try again in " +
        "0.5s' — a duration we invented by forwarding one nobody may send.",
    ).toBeNull();
    // …and specifically NOT the two shapes a partial fix would produce: the
    // raw fraction, or a silent round to a number the upstream never sent.
    expect(res.headers.get("Retry-After")).not.toBe("0.5");
    expect(res.headers.get("Retry-After")).not.toBe("1");
    consoleErr.mockRestore();
  });

  /**
   * ⭐ 161-REVIEW / WR-01, the BREAKER half. TRAP-3's absence rule is stated for
   * BOTH sources, and until this the breaker branch stamped
   * `String(err.retryAfterS)` unconditionally — INHERITING the rule from
   * `CircuitOpenError`'s constructor rather than applying it. That constructor
   * rejects `retryAfterS < 0` and therefore ACCEPTS `0`, so a zero cooldown
   * reached the wire as `Retry-After: 0` — "retry immediately", the ~0 ms
   * hot-retry B20's parser exists to make unreachable.
   */
  it("[create-with-key] a ZERO breaker cooldown sends NO header — the absence rule binds both branches", async () => {
    const { CircuitOpenError } = await import("@/lib/seam-errors");
    // Constructed, not hand-shaped: `new CircuitOpenError(0)` is a value the
    // class genuinely permits, which is what makes this a reachable state
    // rather than a test-only fiction.
    const tripped = new CircuitOpenError(0);
    expect(tripped.retryAfterS).toBe(0);

    validateKeyMock.mockRejectedValue(tripped);
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect((await res.json()).code).toBe("SERVICE_UNAVAILABLE_RETRY");
    expect(
      res.headers.get("Retry-After"),
      "The breaker branch must ENFORCE TRAP-3, not inherit it. `0` is not a " +
        "wait — it is an instruction to retry immediately.",
    ).toBeNull();
    expect(res.headers.get("Retry-After")).not.toBe("0");
    consoleErr.mockRestore();
  });

  it("[create-with-key] ANTI-CONTROL: a real positive breaker cooldown still stamps", async () => {
    // Without this, "the breaker branch omits zero" is satisfied by a branch
    // that never stamps at all — which would delete the relay the cases above
    // exist to protect. The pre-existing breaker cases in this file assert the
    // same property from their own arms; this one sits beside the new guard so
    // the pair is readable as a matched set.
    const { CircuitOpenError } = await import("@/lib/seam-errors");
    validateKeyMock.mockRejectedValue(new CircuitOpenError(42));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect((await res.json()).code).toBe("SERVICE_UNAVAILABLE_RETRY");
    expect(res.headers.get("Retry-After")).toBe("42");
    consoleErr.mockRestore();
  });
});

/**
 * ═════════════════════════════════════════════════════════════════════════════
 * [162-05 / D-162-3] THE USE-EXISTING-KEY ARM
 *
 * WHAT IT CLOSES. `my-strategies` renders an orphaned key as a "No strategy
 * yet" row whose only control is "Finish setup →", which reopens this wizard
 * and lands on `KEY_ORPHANED` — a refusal whose own copy has to tell the user
 * that releasing the stored key is not something any surface we ship lets them
 * do. That loop is measured (the `KEY_ORPHANED` docblock in wizardErrors.ts)
 * and this arm is the write that ends it.
 *
 * ⛔ CORRECTED 2026-11-14 (Phase 213 decision (b)): the release half is closed
 * too. The `/strategies` "No strategy yet" row now offers Disconnect to every
 * key-creating role, and the venue-fence describe's way-out case proves the
 * account is accepted once the key is disconnected. The sentences above are kept
 * as lineage.
 *
 * ⭐ THE HIGH-SEVERITY THREAT IS T-162-05-A — cross-tenant reuse of an
 * `api_keys` row the caller does not own. The route mitigates it in three
 * layers (session-uid filter on the RLS-bypassing admin re-select, a user-scoped
 * RLS re-read, and the RPC's own in-body ownership assertion), and the
 * mitigation is asserted here two ways on purpose:
 *   · STRUCTURALLY — "the ADMIN re-select carries the session uid". This is the
 *     single-line witness: delete that one `.eq("user_id", …)` and this test
 *     reds. It was OBSERVED red against the neutered filter, not assumed.
 *   · BEHAVIOURALLY — a foreign key id is refused with no write. This one reds
 *     when the ownership property is lost ACROSS BOTH client layers, because
 *     the doubles model both honestly (see `reuseKeyAdminLookupMock`). It is
 *     not vacuous; it is the outcome test for a LAYERED control, and saying so
 *     is more honest than pretending one neuter should flip it.
 *
 * ⛔ AND THE SECOND PROPERTY, T-162-05-B: this arm NEVER writes `api_keys`.
 * `writeAttempts` records every write verb dialled against either client, and
 * the cases below assert `api_keys` appears in none of them.
 * ═════════════════════════════════════════════════════════════════════════════
 */
describe("[162-05 / D-162-3] create-with-key — the use-existing-key arm", () => {
  const REUSE_KEY_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const FOREIGN_USER_ID = "00000000-0000-0000-0000-bbbbbbbbbbbb";
  const REUSE_STRATEGY_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  /** The request the client sends: selection intent, and NO credentials. */
  const REUSE_BODY = {
    wizard_session_id: WIZARD_SESSION_ID,
    reuse_api_key_id: REUSE_KEY_ID,
  };

  /** The `api_keys` row as it exists in the database for these cases. */
  function seedKey(userId: string, disconnectedAt: string | null = null) {
    reuseKeyRow.value = {
      id: REUSE_KEY_ID,
      user_id: userId,
      disconnected_at: disconnectedAt,
    };
  }

  /** Every write verb dialled against `api_keys` during the case. */
  function apiKeyWrites() {
    return writeAttempts.filter((w) => w.table === "api_keys");
  }

  /** The admin client's `api_keys`-by-id read, as the route actually issued it. */
  function adminKeyRead() {
    return capturedSelects.find(
      (s) => s.table === "api_keys" && s.client === "admin" && "id" in s.filters,
    );
  }

  function userScopedKeyRead() {
    return capturedSelects.find(
      (s) =>
        s.table === "api_keys" && s.client === "user-scoped" && "id" in s.filters,
    );
  }

  let consoleErr: ReturnType<typeof vi.spyOn>;
  /** 164.2-04 — the 23505 split logs which branch it took, at warn level. */
  let consoleWarn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // ⚠️ THE SEAMUX-08 BLOCK ABOVE LEAKS, and its own docblock says so: a
    // `vi.doMock` registration OUTLIVES the `vi.resetModules()` in its afterEach
    // — reset clears the MODULE registry, not the MOCK registry. Its
    // `@/lib/supabase/server` double is a stripped-down `eq → eq →
    // maybeSingle` chain with no `.is()`, written for the F6 session fence
    // alone. MEASURED, not reasoned: without these re-registrations every case
    // below died on `…eq(…).eq(…).is is not a function` at the reuse arm's
    // ownership re-read, i.e. before any assertion it exists to make. Same
    // failure shape that block records finding as "the first run was 10 × 401",
    // and the same remedy.
    vi.resetModules();
    vi.doMock("@/lib/api/withAuth", () => ({
      withAuth:
        (h: (req: NextRequest, user: typeof MOCK_USER) => unknown) =>
        (req: NextRequest) =>
          h(req, MOCK_USER),
    }));
    vi.doMock("@/lib/supabase/server", () => ({
      createClient: async () => ({
        rpc: (...args: unknown[]) => userScopedRpc(...args),
        from: (table: string) => ({
          select: () => makeSelectBuilder(table, "user-scoped"),
          update: (...args: unknown[]) => {
            recordWrite("user-scoped", table, "update");
            return assetClassUpdateMock(...args);
          },
          ...makeWriteVerbs("user-scoped", table),
        }),
      }),
    }));
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: () => {
        if (adminClientThrows.value) {
          throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for admin operations");
        }
        return {
          rpc: (...args: unknown[]) => adminRpc(...args),
          from: (table: string) => ({
            select: (cols?: string) => makeSelectBuilder(table, "admin", cols),
            update: () => {
              recordWrite("admin", table, "update");
              return { eq: () => ({ eq: async () => ({ error: null }) }) };
            },
            ...makeWriteVerbs("admin", table),
          }),
        };
      },
    }));

    reuseKeyRow.value = null;
    reuseKeyAdminReadFault.value = null;
    reuseKeyUserScopedReadFault.value = null;
    reuseKeyAdminLookupMock.mockClear();
    reuseKeyUserScopedLookupMock.mockClear();
    writeAttempts.length = 0;
    capturedSelects.length = 0;
    rpcCallSites.length = 0;
    rpcMock.mockReset();
    validateKeyMock.mockReset();
    encryptKeyMock.mockReset();
    venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
    venueOwnerLookupMock.mockResolvedValue({ data: null, error: null });
    collidingDraftLookupMock.mockClear();
    collidingDraftLookupMock.mockResolvedValue({ data: null, error: null });
    adminClientThrows.value = false;
    limiter.result = { success: true };
    consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErr.mockRestore();
    consoleWarn.mockRestore();
    reuseKeyRow.value = null;
    venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
    venueOwnerLookupMock.mockResolvedValue({ data: null, error: null });
    collidingDraftLookupMock.mockResolvedValue({ data: null, error: null });
    vi.restoreAllMocks();
  });

  // ───────────────────────────── the happy path ─────────────────────────────

  it("an OWNER'S ORPHANED key becomes a draft — 200 draft envelope, and api_keys is never written", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: REUSE_STRATEGY_ID, api_key_id: REUSE_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      strategy_id: REUSE_STRATEGY_ID,
      api_key_id: REUSE_KEY_ID,
    });

    // ⭐ T-162-05-B. Re-INSERTing api_keys is the defect that CREATED the orphan
    // population this arm exists to serve.
    expect(apiKeyWrites()).toEqual([]);

    // The write went through the SERVICE-ROLE client and the NEW function —
    // never the user-scoped client, never the credential writer.
    expect(rpcCallSites).toEqual(["admin"]);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock.mock.calls[0][0]).toBe("create_wizard_strategy_for_key");
    expect(rpcMock.mock.calls[0][1]).toEqual({
      p_user_id: MOCK_USER.id,
      p_api_key_id: REUSE_KEY_ID,
      p_placeholder_name: expect.any(String),
      p_wizard_session_id: WIZARD_SESSION_ID,
    });

    // Nothing reached the exchange and nothing was encrypted.
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
  });

  it("225-18: a reuse request that carries a login and a broker server still sends neither to the RPC (the stored server is never re-chosen here)", async () => {
    // The reuse arm never validates, so it must never WRITE a server either: it
    // adopts a key whose server an earlier validation already proved. Stray
    // credential fields in the body are not read.
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: REUSE_STRATEGY_ID, api_key_id: REUSE_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    const res = await POST(
      makeReq({
        ...REUSE_BODY,
        exchange: "mt5",
        api_key: "5009999",
        passphrase: "Some-Other-Server",
      }),
    );

    expect(res.status).toBe(200);
    expect(rpcMock.mock.calls[0][0]).toBe("create_wizard_strategy_for_key");
    expect(rpcMock.mock.calls[0][1]).toEqual({
      p_user_id: MOCK_USER.id,
      p_api_key_id: REUSE_KEY_ID,
      p_placeholder_name: expect.any(String),
      p_wizard_session_id: WIZARD_SESSION_ID,
    });
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(apiKeyWrites()).toEqual([]);
  });

  it("the uid in EVERY filter and in the RPC comes from the SESSION, never from the body", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: REUSE_STRATEGY_ID, api_key_id: REUSE_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    const res = await POST(
      makeReq({ ...REUSE_BODY, user_id: FOREIGN_USER_ID, p_user_id: FOREIGN_USER_ID }),
    );

    expect(res.status).toBe(200);
    expect(adminKeyRead()!.filters.user_id).toBe(MOCK_USER.id);
    expect(userScopedKeyRead()!.filters.user_id).toBe(MOCK_USER.id);
    expect(rpcMock.mock.calls[0][1].p_user_id).toBe(MOCK_USER.id);
    expect(JSON.stringify(rpcMock.mock.calls[0][1])).not.toContain(FOREIGN_USER_ID);
  });

  // ────────────────────── the tenant boundary (T-162-05-A) ──────────────────

  /**
   * ⭐ THE SINGLE-LINE RED WITNESS. Delete `.eq("user_id", user.id)` from the
   * route's ADMIN re-select and THIS assertion is the one that reds — observed
   * on 2026-08-26 by neutering that exact line, running this file, restoring it
   * from a byte copy verified with `shasum -a 256`, and re-running. The admin
   * client BYPASSES RLS, so that filter is the tenant boundary on that read and
   * nothing else is; a test that only checked the refusal OUTCOME stays green on
   * the neuter because the user-scoped layer still refuses, which is precisely
   * why this structural assertion has to exist beside the outcome one.
   */
  it("the ADMIN re-select carries the session-uid filter — the one line that IS the tenant boundary", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: REUSE_STRATEGY_ID, api_key_id: REUSE_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    await POST(makeReq(REUSE_BODY));

    const read = adminKeyRead();
    expect(
      read,
      "The reuse arm did not re-select the key through the ADMIN client at " +
        "all. Every ownership assertion in this describe is then about a read " +
        "that no longer happens.",
    ).toBeDefined();
    expect(
      read!.filters.user_id,
      "The admin client BYPASSES RLS, so tenant scoping on this read IS this " +
        "filter and nothing else — and its value must come from withAuth's " +
        "server-side session, never from the request body.",
    ).toBe(MOCK_USER.id);
    expect(read!.filters.id).toBe(REUSE_KEY_ID);
    expect(
      read!.filters.disconnected_at,
      "A soft-disconnected key is skipped by every cron dispatcher, so a draft " +
        "minted over one would silently never sync.",
    ).toBeNull();
  });

  it("the USER-SCOPED RLS re-read happens too, and is not a dead read", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: REUSE_STRATEGY_ID, api_key_id: REUSE_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    await POST(makeReq(REUSE_BODY));

    const read = userScopedKeyRead();
    expect(
      read,
      "The defence-in-depth layer is claimed in the route's docblock. `id`, " +
        "`user_id` and `disconnected_at` are ALL on the api_keys column-SELECT " +
        "allowlist (20260410225608 + 20260422101911), so this read genuinely " +
        "runs — verified at HEAD. A claimed layer that never issues a query is " +
        "a dead read dressed as defence in depth.",
    ).toBeDefined();
    expect(read!.filters.id).toBe(REUSE_KEY_ID);
    expect(read!.filters.user_id).toBe(MOCK_USER.id);
    expect(read!.filters.disconnected_at).toBeNull();
    expect(reuseKeyUserScopedLookupMock).toHaveBeenCalled();
  });

  it("a key id the caller does NOT own is refused — no RPC, no write of any kind", async () => {
    seedKey(FOREIGN_USER_ID);

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(409);
    expect(await res.clone().text()).toBe(
      '{"code":"KEY_REUSE_UNAVAILABLE","error":"That stored key is not available to reuse."}',
    );
    expect(
      rpcMock,
      "Reaching the writer at all on a foreign key id is the IDOR this arm's " +
        "three layers exist to prevent (T-162-05-A).",
    ).not.toHaveBeenCalled();
    expect(writeAttempts).toEqual([]);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("a DISCONNECTED key of the caller's own is refused — same answer, no write", async () => {
    seedKey(MOCK_USER.id, "2026-08-01T00:00:00Z");

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("KEY_REUSE_UNAVAILABLE");
    expect(rpcMock).not.toHaveBeenCalled();
    expect(writeAttempts).toEqual([]);
  });

  it("a key id that matches NOTHING is refused with the same answer — no ownership oracle", async () => {
    // ⛔ "not yours", "gone" and "disconnected" must be INDISTINGUISHABLE on the
    // wire. Three different sentences would let a caller enumerate which key ids
    // exist and who holds them.
    reuseKeyRow.value = null;

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(409);
    expect(await res.clone().text()).toBe(
      '{"code":"KEY_REUSE_UNAVAILABLE","error":"That stored key is not available to reuse."}',
    );
    expect(rpcMock).not.toHaveBeenCalled();
  });

  // ───────────────────────────── the refusals ───────────────────────────────

  it("a CONNECTED key answers VENUE_ALREADY_CONNECTED with the strategy name — never a new code", async () => {
    seedKey(MOCK_USER.id);
    venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
    venueOwnerLookupMock.mockResolvedValue({
      data: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Delta Neutral" },
      error: null,
    });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      code: "VENUE_ALREADY_CONNECTED",
      error: "This account is already connected to an existing strategy.",
      strategy_name: "Delta Neutral",
      holder: {
        kind: "strategy",
        name: "Delta Neutral",
        href: "/factsheet/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?from=strategies",
      },
    });
    expect(rpcMock).not.toHaveBeenCalled();
    expect(writeAttempts).toEqual([]);
  });

  it("an EXISTING draft over the key is handed back — deduped, and the writer is never dialled", async () => {
    seedKey(MOCK_USER.id);
    venueStrategyLookupMock.mockResolvedValue({
      data: { id: REUSE_STRATEGY_ID },
      error: null,
    });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      strategy_id: REUSE_STRATEGY_ID,
      api_key_id: REUSE_KEY_ID,
      deduped: true,
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("IDEMPOTENCY: a repeat POST converges on the SAME draft, by BOTH routes to it", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: REUSE_STRATEGY_ID, api_key_id: REUSE_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    const first = await POST(makeReq(REUSE_BODY));
    expect((await first.json()).strategy_id).toBe(REUSE_STRATEGY_ID);

    // (a) the pre-RPC read now sees the draft the first call minted.
    venueStrategyLookupMock.mockResolvedValue({
      data: { id: REUSE_STRATEGY_ID },
      error: null,
    });
    const second = await POST(makeReq(REUSE_BODY));
    expect(second.status).toBe(200);
    expect((await second.json()).strategy_id).toBe(REUSE_STRATEGY_ID);

    // (b) and if that read were dark, the FUNCTION's own advisory-lock +
    // select-existing fence returns the same id rather than minting a second
    // draft — which is why the RPC carries a fence at all, and why the route's
    // read is not the only thing between a retry and a duplicate.
    venueStrategyLookupMock.mockResolvedValue({ data: null, error: null });
    const third = await POST(makeReq(REUSE_BODY));
    expect((await third.json()).strategy_id).toBe(REUSE_STRATEGY_ID);
  });

  // ─────────────────────── request shape / short-circuits ───────────────────

  it("a malformed reuse_api_key_id is refused on OUR request shape — never a verdict about their key", async () => {
    const POST = await importPost();
    const res = await POST(
      makeReq({ ...REUSE_BODY, reuse_api_key_id: "not-a-uuid" }),
    );

    expect(res.status).toBe(400);
    // ⛔ THIS CASE'S CODE WAS INVERTED BY 164.2-04 (criterion 4), and the
    // inversion is what closes the defect the case's own TITLE already named.
    // It used to pin `KEY_MISSING_REQUIRED_FIELD` while asserting the refusal is
    // "on OUR request shape — never a verdict about their key". Those two
    // sentences contradicted each other: that code's title is "One of the
    // required fields is empty." and its cause says "one of the credential
    // fields was blank", rendered on the saved-key summary — a screen with no
    // fields on it and a body carrying two ids the reader never typed. The
    // route's own guard comment said so too ("it may not wear a `KEY_*` verdict
    // that blames a credential") and it wore one for two phases.
    //
    // ⭐ 162-06 review reached for `fixRequires` and split the BULLETS by
    // surface; that entry's docblock records why that was only half a fix —
    // `fixRequires` gates `fix[]` and nothing else, so the title and the cause
    // kept lying — and names the emitter as the owner of the rest. This is it.
    // `KEY_MISSING_REQUIRED_FIELD` is untouched on the credential arm's five
    // guards (the 12-site table above), where a field really did arrive empty.
    expect((await res.json()).code).toBe("PRESELECT_REQUEST_INVALID");
    expect(
      reuseKeyAdminLookupMock,
      'A non-uuid must never reach a `.eq("id", …)` filter — Postgres answers ' +
        "22P02 and the raw driver error is what would then have to be mapped.",
    ).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("a missing wizard_session_id is refused on the same guard", async () => {
    const POST = await importPost();
    const res = await POST(makeReq({ reuse_api_key_id: REUSE_KEY_ID }));

    expect(res.status).toBe(400);
    // Inverted by 164.2-04 (criterion 4) on the same terms as the case above —
    // ONE guard covers both fields, so both cases move together or the guard
    // has been split behind our backs.
    expect((await res.json()).code).toBe("PRESELECT_REQUEST_INVALID");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  // ───────────────── 164.2-04 / criterion 5 — the 23505 split ────────────────
  /**
   * ⭐ ONE SQLSTATE, TWO DIFFERENT FAILURES, AND ONE SENTENCE THAT WAS TRUE OF
   * ONLY ONE OF THEM.
   *
   * The RPC raises 23505 off `strategies_user_wizard_session_source_uniq`
   * (20260728120000:167) — a UNIQUE over (user_id, wizard_session_id, source).
   * That index says NOTHING about which API key the colliding row holds, but
   * the route answered `DRAFT_ALREADY_EXISTS`, whose cause is "A draft strategy
   * with the SAME API key is already in progress". `wizard/localStorage.ts`
   * restores one wizard-session token across sources and drafts, so the row we
   * collide with is routinely a draft over a DIFFERENT key of the caller's —
   * and the reader was then sent to find a draft of the key they had just
   * picked, which does not exist.
   *
   * So the arm now READS which key the colliding draft holds and picks the
   * sentence that is true. Three cases, because there are three answers that
   * read can give, and each is asserted on its own: a neuter that skips the
   * read entirely must red on more than one of them.
   *
   * ⛔ STILL 409 ON EVERY BRANCH. This is the COPY half. Phase 164.2.1
   * SESSIONID-FENCE owns the functional fix (a fresh session id, or resolving
   * onto the draft this read just found), so a case asserting 200 here would be
   * asserting work that has not been done.
   */
  describe("[164.2-04] the wizard-session 23505 names the collision it actually hit", () => {
    /** A live key of the caller's, and an RPC that raises the fence. */
    function seedCollision() {
      seedKey(MOCK_USER.id);
      rpcMock.mockResolvedValue({
        data: null,
        error: { code: "23505", message: "duplicate key value" },
      });
    }

    it("SAME key → DRAFT_ALREADY_EXISTS, byte-identical to what it always answered", async () => {
      seedCollision();
      // The colliding draft holds the very key the caller preselected, so "with
      // the same API key" is established rather than assumed.
      collidingDraftLookupMock.mockResolvedValue({
        data: { api_key_id: REUSE_KEY_ID },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(REUSE_BODY));

      expect(res.status).toBe(409);
      // BYTE-WISE: `toEqual` on parsed JSON does not compare key order, and
      // this body is the one the pre-164.2 arm shipped. The whole claim of this
      // case is that the incumbent answer survives untouched on its own arm.
      expect(await res.clone().text()).toBe(
        '{"code":"DRAFT_ALREADY_EXISTS","error":"A wizard session with this key is already in progress."}',
      );
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      // ⛔ THE READ MUST HAVE HAPPENED. Without this the case passes on a route
      // that never reads and always answers DRAFT_ALREADY_EXISTS — i.e. green
      // on the exact bug (Pitfall 5).
      expect(
        collidingDraftLookupMock,
        "The arm answered the same-key sentence without reading which key the " +
          "colliding draft holds, so it is asserting a fact it never checked.",
      ).toHaveBeenCalled();
    });

    it("DIFFERENT key → DRAFT_SESSION_COLLISION, and the response names no key", async () => {
      seedCollision();
      // A draft of the caller's own, over a DIFFERENT key — the stale-session
      // case `localStorage.ts`'s one shared token produces.
      const OTHER_KEY_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
      collidingDraftLookupMock.mockResolvedValue({
        data: { api_key_id: OTHER_KEY_ID },
        error: null,
      });

      const POST = await importPost();
      const res = await POST(makeReq(REUSE_BODY));

      expect(res.status).toBe(409);
      const text = await res.clone().text();
      expect(text).toBe(
        '{"code":"DRAFT_SESSION_COLLISION","error":"A draft from an earlier wizard session is still open."}',
      );
      expect(
        (await res.json()).code,
        "'A draft strategy with the same API key is already in progress' is " +
          "false here: the draft we collided with is over a different key, and " +
          "the reader would be sent to look for a draft that does not exist.",
      ).not.toBe("DRAFT_ALREADY_EXISTS");
      // T-164.2-06 — the read exists to compare, never to disclose. Neither the
      // colliding key id nor the caller's own may reach the wire.
      expect(
        text.includes(OTHER_KEY_ID) || text.includes(REUSE_KEY_ID),
        "The refusal body carries a key id. The post-23505 read selects " +
          "api_key_id ALONE and it is compared, never rendered.",
      ).toBe(false);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    });

    it("the read FAULTS → DRAFT_SESSION_COLLISION, because that is the claim the fence establishes on its own", async () => {
      seedCollision();
      // A dark read. ⭐ THE FAIL-SAFE DIRECTION IS THE WHOLE POINT: the session
      // collision is the constraint that DID fire, so that sentence holds with
      // or without this read. "the same API key" is the claim that NEEDS the
      // read, so it is the one that may not be made without it.
      collidingDraftLookupMock.mockResolvedValue({
        data: null,
        error: { code: "XX000", message: "read failed" },
      });

      const POST = await importPost();
      const res = await POST(makeReq(REUSE_BODY));
      // Taken BEFORE the body is consumed below — a disturbed Response cannot
      // be cloned.
      const bodyText = await res.clone().text();

      expect(res.status).toBe(409);
      expect((await res.clone().json()).code).toBe("DRAFT_SESSION_COLLISION");
      expect(
        (await res.json()).code,
        "A dark read must never be resolved INTO the stronger claim. Falling " +
          "back to DRAFT_ALREADY_EXISTS would assert 'the same API key' on " +
          "exactly the evidence we failed to obtain.",
      ).not.toBe("DRAFT_ALREADY_EXISTS");

      // ⭐ 164.2 review B1 — THE COPY DECISION IS ONE BIT; THE OPERATOR NEEDS
      // THE CAUSE. "an UNREADABLE key" names the outcome and never the fault,
      // so an RLS refusal, a transient PostgREST 5xx and a genuinely absent row
      // were indistinguishable in the logs. A real fault is now logged at
      // `console.error` (not `warn`) carrying the PostgREST code that produced
      // it.
      const faultLine = (consoleErr.mock.calls as unknown[][]).find((call) =>
        String(call[0]).includes("colliding-draft"),
      );
      expect(
        faultLine,
        "the colliding-draft read faulted and nothing reached console.error. " +
          "The only trace is a warn naming the OUTCOME, which cannot tell an " +
          "RLS refusal from a transient 5xx from an absent row.",
      ).toBeDefined();
      // ⚠️ THE FIRST ARGUMENT SPECIFICALLY, not the whole call. The scrubbed
      // error object passed alongside it also carries the SQLSTATE, so a
      // `JSON.stringify(call)` assertion would stay green with the REASON — the
      // half this finding is about — thrown away. (Measured: it did.)
      expect(
        String(faultLine![0]),
        "the fault line does not name the PostgREST code that caused it. The " +
          "reason is exactly what the boolean discards, and it must be " +
          "recorded, not just implied by an attached object.",
      ).toContain("XX000");
      expect(
        faultLine!.length,
        "the fault reached console.error with no scrubbed error beside the " +
          "reason — the message is the other half of the cause.",
      ).toBeGreaterThan(1);

      // ⛔ T-164.2-06 STAYS CLOSED: the cause is for the log ONLY. Neither the
      // SQLSTATE nor the upstream message may appear in the 409 body.
      expect(bodyText).not.toContain("XX000");
      expect(bodyText).not.toContain("read failed");
    });

    it("the read is TENANT-SCOPED and asks for nothing but the key id", async () => {
      seedCollision();
      collidingDraftLookupMock.mockResolvedValue({
        data: { api_key_id: REUSE_KEY_ID },
        error: null,
      });

      const POST = await importPost();
      await POST(makeReq(REUSE_BODY));

      // Read off the filters the route ACTUALLY applied, not off the mock.
      //
      // ⚠️ `source` ALONE DOES NOT IDENTIFY THIS READ — the venue-identity
      // fence's draft-scoped read (route.ts:308) also carries it, and it runs
      // FIRST, so a find on `source` returns the wrong select and this case
      // would assert the wrong query's filters. The session id is what makes
      // the pair unique. (Measured: the first draft of this case did exactly
      // that and reported `wizard_session_id: undefined`.)
      const read = capturedSelects.find(
        (s) =>
          s.table === "strategies" &&
          "source" in s.filters &&
          "wizard_session_id" in s.filters,
      );
      expect(
        read,
        "The post-23505 read did not carry both `.eq(\"wizard_session_id\", …)` " +
          "and `.eq(\"source\", …)`. Without `source` the query matches the " +
          "CSV-path row for the same session and compares the wrong draft " +
          "against the caller's key.",
      ).toBeDefined();
      expect(
        read!.filters.user_id,
        "T-164.2-06: the read must be scoped by the caller's own uid, so it " +
          "can never see another tenant's draft.",
      ).toBe(MOCK_USER.id);
      expect(read!.filters.wizard_session_id).toBe(WIZARD_SESSION_ID);
      expect(
        read!.filters.source,
        "create_wizard_strategy_for_key INSERTs source='wizard' " +
          "(20260826130000:241) and `source` is the third column of the index.",
      ).toBe("wizard");
      expect(
        read!.client,
        "The user-scoped client cannot be trusted to see a draft the RLS " +
          "policies may hide; the arm already holds the admin client it used " +
          "for the write.",
      ).toBe("admin");
    });
  });

  it("CREDENTIAL FIELDS ARE IGNORED — nothing is validated, encrypted, or sent to a venue", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: REUSE_STRATEGY_ID, api_key_id: REUSE_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    // Credentials the credential arm would reject outright (unsupported venue,
    // too-short key). If this arm read them at all the answer would be a 400
    // about the key rather than a 200 draft.
    const res = await POST(
      makeReq({
        ...REUSE_BODY,
        exchange: "not-a-venue",
        api_key: "x",
        api_secret: "y",
      }),
    );

    expect(res.status).toBe(200);
    expect(validateKeyMock).not.toHaveBeenCalled();
    expect(encryptKeyMock).not.toHaveBeenCalled();
    expect(apiKeyWrites()).toEqual([]);
  });

  it("NEGATIVE CONTROL: without reuse_api_key_id the credential path is untouched", async () => {
    // The arm is opt-in on the presence of ONE field. This pin says so; every
    // pre-existing case in this file is the fuller version of it.
    validateKeyMock.mockResolvedValue({ valid: true, read_only: true });
    encryptKeyMock.mockResolvedValue({ api_key_encrypted: "enc" });
    rpcMock.mockResolvedValue({
      data: [{ strategy_id: STRATEGY_ID, api_key_id: API_KEY_ID }],
      error: null,
    });

    const POST = await importPost();
    const res = await POST(makeReq(VALID_BODY));

    expect(res.status).toBe(200);
    expect(rpcMock.mock.calls[0][0]).toBe("create_wizard_strategy");
    expect(reuseKeyAdminLookupMock).not.toHaveBeenCalled();
  });

  // ──────────────────────── fail-closed / error mapping ─────────────────────

  it("no service-role credential → 503 SEAM_MISCONFIGURED, and NOTHING is written", async () => {
    seedKey(MOCK_USER.id);
    adminClientThrows.value = true;

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SEAM_MISCONFIGURED");
    expect(
      rpcCallSites,
      "⛔ Falling back to the user-scoped client is the door Phase 156 closed. " +
        "There is no backstop for an ownership decision, so the honest answer " +
        "is a refusal with nothing written.",
    ).toEqual([]);
    expect(writeAttempts).toEqual([]);
  });

  it("the USER-SCOPED ownership read faulting FAILS CLOSED — a layer that cannot run is not silently dropped", async () => {
    seedKey(MOCK_USER.id);
    reuseKeyUserScopedReadFault.value = { code: "42501" };

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(500);
    expect(
      rpcMock,
      "If the defence-in-depth layer cannot answer we have TWO layers rather " +
        "than three and no way to know it. Proceeding would ship that read as " +
        "decoration.",
    ).not.toHaveBeenCalled();
    expect(writeAttempts).toEqual([]);
  });

  it("a dark strategies read refuses rather than writing on an UNMEASURED orphan claim", async () => {
    seedKey(MOCK_USER.id);
    // `orphaned` is honest only when BOTH reads succeeded and both were empty.
    // A read fault is the absence of a measurement, and this arm is about to
    // WRITE on it — unlike the venue fence, which may fall through because the
    // DB index still dedups.
    venueStrategyLookupMock.mockResolvedValue({
      data: null,
      error: { code: "57014", message: "canceling statement" },
    });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(500);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(writeAttempts).toEqual([]);
  });

  it("the RPC's own ownership raise (no_data_found) maps to the same refusal — the TOCTOU window", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "no live api_keys row for this owner" },
    });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("KEY_REUSE_UNAVAILABLE");
  });

  it("the RPC's connected raise (object_in_use) maps to VENUE_ALREADY_CONNECTED", async () => {
    seedKey(MOCK_USER.id);
    // Reachable two ways: a race, or a COMPOSITE member key — which the route's
    // two-read resolver structurally cannot see, because a composite links
    // through `strategy_keys` while `strategies.api_key_id` stays NULL.
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "55006", message: "already held by a strategy" },
    });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      code: "VENUE_ALREADY_CONNECTED",
      error: "This account is already connected to an existing strategy.",
    });
  });

  it("an unrecognised RPC fault is a 500 with a STATIC envelope — never a raw driver error", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({
      data: null,
      error: {
        code: "XX000",
        message: 'relation "api_keys" does not exist at character 42',
        details: "internal detail",
      },
    });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).toBe('{"code":"UNKNOWN","error":"Could not create draft strategy"}');
    expect(text).not.toContain("at character");
    expect(text).not.toContain("internal detail");
  });

  it("a SUCCESSFUL rpc that returns no usable row is a contract violation, not a 200", async () => {
    seedKey(MOCK_USER.id);
    rpcMock.mockResolvedValue({ data: [], error: null });

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("UNKNOWN");
  });

  it("the limiter is consumed AFTER shape validation, and a misconfiguration answers 503", async () => {
    limiter.result = {
      success: false,
      retryAfter: 60,
      reason: "ratelimit_misconfigured",
    };
    seedKey(MOCK_USER.id);

    const POST = await importPost();
    const res = await POST(makeReq(REUSE_BODY));

    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("SEAM_MISCONFIGURED");
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

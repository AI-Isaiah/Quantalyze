/**
 * Phase 10 / Plan 07 / SCENARIO-07. POST /api/allocator/scenario/commit
 *
 * Commits a batch of scenario diffs (voluntary_remove / voluntary_add /
 * voluntary_modify / bridge_recommended) through the Bridge outcome graph.
 *
 * H4 — single Postgres transaction. The entire batch is delegated to the
 * SECURITY DEFINER RPC `commit_scenario_batch` shipped by Plan 02 migration
 * 082. Supabase JS does NOT expose multi-statement transactions to a route
 * handler — every `supabase.from().insert()` commits independently — so the
 * RPC IS the single-tx implementation. Without it, CONTEXT D-09's "single
 * Postgres transaction" invariant cannot be honoured. Any per-row failure
 * inside the RPC RAISE EXCEPTIONs the entire batch, so the route either
 * returns full-success or full-failure (NO partial state).
 *
 * M6 — rejection_reason is z.enum(REJECTION_REASONS) (the same 5-value enum
 * the bridge_outcomes column constraint enforces) and is REQUIRED for
 * voluntary_remove (NOT .nullish()), since bridge_outcomes' kind='rejected'
 * CHECK requires a non-null rejection_reason after migration 081.
 *
 * M7 — reuse-or-create logic for bridge_recommended diffs lives INSIDE the
 * RPC body (see migration 082). The route does NOT duplicate it client-side
 * — the RPC is the single source of truth. The RPC SELECTs match_decisions
 * for the existing (allocator_id, original_holding_ref, strategy_id,
 * kind='bridge_recommended') tuple FIRST; if a row exists → REUSE its id
 * (skip the INSERT); else INSERT new. This eliminates duplicate-tuple unique-
 * index violations against migration 074's widened unique index.
 *
 * Audit emission: per-row, ONLY in full-success batches (rolled-back tx
 * results in NO audit rows for the failed batch — matches the on-disk
 * outcome).
 *
 * T-10-01 mitigation: the body's `allocator_id` (if any) is silently dropped
 * by zod's strip default. The RPC always receives `p_allocator_id = user.id`
 * sourced from withAuth; the RPC additionally re-asserts auth.uid() matches
 * (defence-in-depth). The RPC is invoked via the USER-SCOPED supabase client
 * (not the service-role admin client) so auth.uid() resolves to the caller's
 * user.id — service-role would set auth.uid() to NULL and the migration 082
 * guard `IF v_caller IS NULL OR v_caller <> p_allocator_id THEN RAISE` would
 * fail closed, breaking every commit. SECURITY DEFINER inside the RPC still
 * bypasses RLS for the body, so per-row ownership probes are the gate.
 */

import { createHash, randomUUID } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/database.types";
import { withAllocatorAuth, type AllocatorUser } from "@/lib/api/withAllocatorAuth";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import { captureToSentry } from "@/lib/sentry-capture";
import { userActionLimiter, checkLimit, isRateLimitMisconfigured } from "@/lib/ratelimit";
import { emit, type AuditEvent } from "@/lib/audit";
import { stampOutcomeMarker } from "@/lib/analytics/onboarding-funnel";
import { holdingScopeKey } from "@/lib/keys";
import { holdingEquityContribution, holdingEquityIsReported } from "@/lib/holding-equity";
import { fetchLatestHoldingsPerKey, strictAccountOf } from "@/lib/latest-holdings-per-key";
import { oneKeyPerAccountDay } from "@/lib/holdings-account-day";
// Phase 151 AUM-01 — the shared dollar ceiling for the client-asserted
// manual_aum_usd bound (distinct from MAX_TICKET_SIZE_USD).
import { MAGNITUDE_CAPS } from "@/lib/closed-sets";
// Phase 289 plan 09 (EXPO-02) — the allocation AUM an Add allocation commit is
// audited against: the caller's own stored curve's last point, the same figure the
// dashboard shows and the flow divides by.
import {
  equityHistoryReadiness,
  extractTrustworthyDerivedSeries,
  getUserApiKeys,
} from "@/lib/queries";
import { allocationAum } from "@/lib/aum-breakdown";

export const runtime = "nodejs";

// audit-2026-05-07 round-2 Block D / P1945 — accepted Idempotency-Key shape.
// The charset is restricted to ASCII alphanumerics + URL-safe punctuation
// (RFC 8941 token-ish) for two reasons:
//   1. JS `.length` counts UTF-16 code units; Postgres `length(text)` counts
//      characters. A 16-code-unit emoji key (which JS admits) is 8 chars in
//      Postgres → fails the migration 130 CHECK at upsert time → cache row
//      never written → next retry duplicates the RPC. The ASCII regex
//      eliminates the JS/Postgres counting mismatch by construction.
//   2. The RFC's "opaque, hard-to-guess, client-generated" guidance maps
//      naturally to uuid-style hex / base64url charsets; restricting here
//      also prevents homoglyph confusion in logs.
// 16 chars is the collision-safety floor; 128 the practical upper bound
// before the key starts to look like an attempt to stash payload in a
// header.
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._~-]{16,128}$/;

// ---------------------------------------------------------------------------
// Discriminated union schema (M6 — rejection_reason enum)
// ---------------------------------------------------------------------------

const HOLDING_REF_RE = /^holding:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:(spot|derivative)$/;

// M6 — rejection_reason MUST match the bridge_outcomes column constraint:
// (mandate_conflict / already_owned / timing_wrong / underperforming_peers /
// other). REQUIRED for voluntary_remove (kind='rejected' on bridge_outcomes
// per migration 081 CHECK), NOT .nullish().
const REJECTION_REASONS = [
  "mandate_conflict",
  "already_owned",
  "timing_wrong",
  "underperforming_peers",
  "other",
] as const;

const VoluntaryRemoveDiff = z.object({
  kind: z.literal("voluntary_remove"),
  holding_ref: z.string().regex(HOLDING_REF_RE),
  size_at_decision_usd: z.number().nonnegative(),
  effective_date: z.string().date().optional(),
  note: z.string().max(2000).nullish(),
  rejection_reason: z.enum(REJECTION_REASONS),
});

const VoluntaryAddDiff = z.object({
  kind: z.literal("voluntary_add"),
  strategy_id: z.string().uuid(),
  percent_allocated: z.number().min(0).max(100),
  size_at_decision_usd: z.number().nonnegative(),
  effective_date: z.string().date().optional(),
  note: z.string().max(2000).nullish(),
});

// P1956 (audit-2026-05-07 round 2): single canonical percent encoding.
// Migration 128 removed the SQL-side `COALESCE(percent_allocated, new_weight*100)`
// fallback, so the RPC reads ONLY `percent_allocated`. This zod schema accepts
// either `new_weight` (legacy, 0..1 fraction) OR `percent_allocated` (0..100)
// — the POST handler below validates at-least-one is set and normalises both
// shapes into `percent_allocated` before the RPC call. Discriminated-union
// constraints (each member must be a ZodObject) prevent putting the
// at-least-one check via `.refine()`, so we do it imperatively post-parse.
// Once Block C/D's drawer + adapter retarget lands and stops emitting
// `new_weight`, this dual-shape can collapse to `percent_allocated` required.
const VoluntaryModifyDiff = z.object({
  kind: z.literal("voluntary_modify"),
  holding_ref: z.string().regex(HOLDING_REF_RE),
  new_weight: z.number().min(0).max(1).optional(),
  percent_allocated: z.number().min(0).max(100).optional(),
  size_at_decision_usd: z.number().nonnegative(),
  effective_date: z.string().date().optional(),
  note: z.string().max(2000).nullish(),
});

const BridgeRecommendedDiff = z.object({
  kind: z.literal("bridge_recommended"),
  holding_ref: z.string().regex(HOLDING_REF_RE),
  strategy_id: z.string().uuid(),
  percent_allocated: z.number().min(0).max(100),
  size_at_decision_usd: z.number().nonnegative(),
  effective_date: z.string().date().optional(),
  note: z.string().max(2000).nullish(),
});

export const CommitDiffSchema = z.discriminatedUnion("kind", [
  VoluntaryRemoveDiff,
  VoluntaryAddDiff,
  VoluntaryModifyDiff,
  BridgeRecommendedDiff,
]);

// DoS cap — max 50 diffs per request.
export const CommitBodySchema = z.object({
  diffs: z.array(CommitDiffSchema).min(1).max(50),
  // B11 / NEW-C18-10 — optimistic concurrency. The holdings fingerprint the
  // scenario draft was built against (computeHoldingsFingerprint, scenario-
  // state.ts): the order-invariant "|"-joined set of "symbol:venue:holding_type"
  // tokens. Forwarded to commit_scenario_batch as p_portfolio_fingerprint; the
  // RPC recomputes the CURRENT holdings token set and rejects (-> 409) on
  // divergence, so a stale draft (holdings changed since the drawer opened, via
  // the position cron or another tab/device) cannot silently write a lost-update.
  // Optional for backward compatibility (absent => RPC skips the precondition);
  // the live client always sends it. .max() bounds a hostile payload — the
  // longest realistic fingerprint is ~50 holdings * ~30 chars.
  init_holdings_fingerprint: z.string().max(200_000).optional(),
  // Phase 151 AUM-01 — the allocator's manually-entered portfolio AUM.
  //
  // ADDITIVE and OPTIONAL: absent ⇒ pre-151 behaviour, byte-for-byte (the
  // client sends the key only when a manual value exists, so the idempotency
  // request_hash is unchanged for every existing caller — T-151-21).
  //
  // It MUST be declared here or it never arrives: `z.object` is non-strict, so
  // an undeclared key is silently STRIPPED — the route would 200 and the audit
  // would still record "no holdings snapshot", with no error anywhere to
  // explain the loss (assumption A5).
  //
  // It is a CLIENT-ASSERTED number crossing a trust boundary (T-151-19), so it
  // is bounded server-side to the same [0, 1e12) window `isValidDollar` applies
  // on the client: positive (a zero is a claim, not a size) and under
  // MAGNITUDE_CAPS.MAX_DOLLAR_VALUE_USD. `.finite()` is belt-and-braces — Zod
  // v4's `z.number()` already rejects NaN/Infinity — but it states the intent
  // at the boundary where a hostile payload arrives.
  manual_aum_usd: z
    .number()
    .positive()
    .lt(MAGNITUDE_CAPS.MAX_DOLLAR_VALUE_USD)
    .finite()
    .optional(),
  // Phase 289 plan 09 (EXPO-02, T-289-27) — which of two SERVER-READ figures sizes
  // an Add allocation's audit row.
  //
  // ADDITIVE and OPTIONAL, in the `manual_aum_usd` voice: absent ⇒ the shipped
  // holdings-equity path, byte for byte (the Scenario composer never sends it, so
  // its idempotency request_hash is unchanged). Only the Add allocation flow sends
  // it, with its one literal: the row's `percent_allocated` is a share of the
  // allocation's AUM (the curve's last point), so the audit size must rest on that
  // same figure and not on the holdings equity. It never carries a number: it
  // SELECTS between two figures the server reads itself. It is closed to
  // `voluntary_add`, checked after parse. It must be declared here or `z.object`
  // strips it silently.
  sizing_base: z.literal("allocation_aum").optional(),
});

/**
 * The `error` of the 422 an Add allocation commit gets when the allocation's AUM is a
 * dash. `AddAllocationFlow.tsx` maps this exact string to its amount-field refusal
 * (pinned equal by `route.allocation-aum.test.ts`).
 */
const AUM_UNAVAILABLE_ERROR = "AUM unavailable";

// Post-normalisation shape of a voluntary_modify diff. After the
// imperative at-least-one-percent-encoding check runs and the diff is
// rewritten with `percent_allocated` set and `new_weight` removed, this
// is the shape the RPC actually receives. Typing the normalisedDiffs
// array against this — rather than `typeof parsed.data.diffs` —
// documents the invariant + lets the type system flag a future
// regression that re-introduces `new_weight` into the RPC payload.
type NormalisedVoluntaryModifyDiff = Omit<
  z.infer<typeof VoluntaryModifyDiff>,
  "new_weight" | "percent_allocated"
> & {
  percent_allocated: number;
};

type NormalisedCommitDiff =
  | z.infer<typeof VoluntaryRemoveDiff>
  | z.infer<typeof VoluntaryAddDiff>
  | NormalisedVoluntaryModifyDiff
  | z.infer<typeof BridgeRecommendedDiff>;

/**
 * H-0254 audit-metadata projection — extracts the per-arm forensic fields
 * from a NormalisedCommitDiff for inclusion in the audit_log row.
 *
 * Exhaustive `switch (kind)` + a `never`-typed assignment in the default
 * branch so a future union arm fails the build at this site rather than
 * silently producing a sparse audit row downstream.
 */
function pickAuditDiffFields(
  d: NormalisedCommitDiff,
): Record<string, string | number | undefined> {
  switch (d.kind) {
    case "voluntary_remove":
      // Security M conf=9 (2026-05-28 specialist): rejection_reason is a
      // closed-set z.enum (mandate_conflict / already_owned / etc.), safe
      // to pass through. Free-text rationale lives in `note`, reduced to
      // note_present:boolean below by design.
      return {
        holding_ref: d.holding_ref,
        rejection_reason: d.rejection_reason,
      };
    case "voluntary_add":
      return {
        strategy_id: d.strategy_id,
        percent_allocated: d.percent_allocated,
      };
    case "voluntary_modify":
      return {
        holding_ref: d.holding_ref,
        percent_allocated: d.percent_allocated,
      };
    case "bridge_recommended":
      return {
        holding_ref: d.holding_ref,
        strategy_id: d.strategy_id,
        percent_allocated: d.percent_allocated,
      };
    default: {
      // Red-team H1 (2026-05-28): pre-fix the never-typed return value
      // was the live `d` at runtime — schema drift (new `kind` added in
      // SQL not yet redeployed to TS) would silently spread every field
      // of `d` into the audit row, including fields the redaction layer
      // wasn't designed for. Fail loud per Rule 12.
      const _exhaustive: never = d;
      throw new Error(
        `pickAuditDiffFields: unhandled diff kind — RPC schema drift? got=${JSON.stringify(_exhaustive)}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Recorded-row envelope returned by the RPC
//
// The envelope is a discriminated union on `ok` rather than the flat
// `{ ok: boolean; recorded?; errors? }` shape — the flat shape admitted
// four states for two valid ones (`{ok:true,errors:[...]}` and
// `{ok:false,recorded:[...]}` are nonsense given the single-tx contract)
// and forced defensive `?? []` fallbacks throughout. The runtime-validation
// parse below makes a malformed envelope fail loud.
// ---------------------------------------------------------------------------

const CommitKindSchema = z.enum([
  "voluntary_remove",
  "voluntary_add",
  "voluntary_modify",
  "bridge_recommended",
]);

const RpcRecordedRowSchema = z.object({
  index: z.number().int(),
  match_decision_id: z.string(),
  bridge_outcome_id: z.string(),
  kind: CommitKindSchema,
});

type RpcRecordedRow = z.infer<typeof RpcRecordedRowSchema>;

// Migration 131 idempotency error codes. The SQL function in 131
// returns ok:false envelopes carrying one of these `code` values; the
// route maps each to a specific HTTP status (not the default 422 for
// per-row commit failure). Centralised here so SQL/TS comparisons don't
// drift on a typo — keep the SQL function (migration 131) in sync.
export const IDEM_CODES = {
  BODY_MISMATCH: "idempotency_body_mismatch",
  IN_FLIGHT: "idempotency_in_flight",
  SCHEMA_DRIFT: "idempotency_schema_drift",
} as const;

// B11 / NEW-C18-10 optimistic-concurrency conflict code. The RPC returns an
// ok:false envelope carrying this `code` when the supplied p_portfolio_fingerprint
// diverges from the current holdings set; the route maps it to 409 (reload).
// Centralised next to IDEM_CODES so the SQL function
// (20260601120000_commit_scenario_batch_fingerprint_precondition.sql) and this
// route cannot drift on a typo — keep the literal in sync with the migration.
export const CONFLICT_CODES = {
  PORTFOLIO_FINGERPRINT_STALE: "portfolio_fingerprint_stale",
} as const;

// All codes the RPC may stamp on an ok:false envelope row. Naming it for the
// envelope (not "idempotency") keeps it honest now that it carries the
// optimistic-concurrency conflict code too.
const RpcEnvelopeErrorCode = z.enum([
  IDEM_CODES.BODY_MISMATCH,
  IDEM_CODES.IN_FLIGHT,
  IDEM_CODES.SCHEMA_DRIFT,
  CONFLICT_CODES.PORTFOLIO_FINGERPRINT_STALE,
]);

const RpcEnvelopeSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    recorded: z.array(RpcRecordedRowSchema),
    // Set when the response was served from the dedup cache (migration 131).
    // The body shape is otherwise identical to a fresh commit.
    cached: z.boolean().optional(),
  }),
  z.object({
    ok: z.literal(false),
    errors: z.array(
      z.object({
        index: z.number().int(),
        error: z.string(),
        code: RpcEnvelopeErrorCode.optional(),
      }),
    ),
  }),
]);

type RpcEnvelope = z.infer<typeof RpcEnvelopeSchema>;

// Final response body returned to the client (200 path). The migration
// 131 SQL function persists the same shape inside scenario_commit_idempotency
// for cached replays. Type-only — the function-side validation lives in
// the RpcEnvelopeSchema parse above.
interface SuccessBody {
  recorded: number;
  results: RpcRecordedRow[];
  errors: [];
}

// ---------------------------------------------------------------------------
// POST handler
// ---------------------------------------------------------------------------

/**
 * Run a task after the response flushes. Uses Next's after() in a request
 * scope; falls back to a microtask when after() throws outside one
 * (vitest/cron/prerender). Single home for the fallback contract that the
 * audit-flush and onboarding-stamp paths both rely on (mirrors src/lib/audit.ts).
 */
function scheduleBackground(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    queueMicrotask(() => {
      void task();
    });
  }
}

export const POST = withAllocatorAuth(async (req: NextRequest, user: AllocatorUser): Promise<NextResponse> => {
  // Read the raw body bytes once. The bytes drive (a) JSON parse + zod
  // validation and (b) the SHA-256 request_hash used to bind Idempotency-Key
  // cache rows to the exact body. Earlier implementations only matched on
  // (allocator_id, idempotency_key) — a client re-using the same key with
  // a different body got the FIRST body's cached response, masking the
  // bug silently. RFC draft-ietf-httpapi-idempotency-key §2.5 requires
  // the server to detect this case and respond 422.
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch (err) {
    // Body read failure (network drop, abort, decompression). 400 keeps the
    // pre-audit shape while console.error surfaces the underlying class for
    // diagnostics — silent-failure-hunter #5 (conf 7).
    console.error("[scenario-commit] body read failed:", err);
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  let json: unknown;
  try {
    json = rawBody === "" ? null : JSON.parse(rawBody);
  } catch (err) {
    // Distinguish malformed JSON from other body failures in logs so SRE
    // can tell client bugs from infra. Still 400 + zod-shaped response.
    console.warn(
      "[scenario-commit] JSON parse failed:",
      err instanceof Error ? err.message : err,
    );
    json = null;
  }

  const parsed = CommitBodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", issues: parsed.error.issues },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // Bind cache rows to the body. The hash is over the UTF-8-decoded
  // request text (the JS string returned by `req.text()`), re-encoded
  // as UTF-8 by `createHash().update()`. For VALID-UTF-8 input this is
  // byte-identical to the on-wire bytes — which is the only payload
  // shape `req.json()` would have accepted downstream anyway. For
  // malformed UTF-8 input the decoder substitutes U+FFFD, so the hash
  // diverges from the on-wire bytes — but in that case `JSON.parse`
  // fails immediately below and we return 400 before the hash is used.
  // We chose this over `req.arrayBuffer()` + raw-byte hashing because
  // the route also needs the parsed JSON, so a single text() + parse
  // pass is simpler than two stream reads.
  const requestHash = createHash("sha256").update(rawBody).digest("hex");

  // ---------------------------------------------------------------------------
  // P1945 — Idempotency-Key contract is now enforced INSIDE the RPC
  // (migration 131). The route extracts + validates the key and hash, then
  // passes both to commit_scenario_batch which atomically reserves
  // (allocator_id, idempotency_key) via INSERT ... ON CONFLICT DO NOTHING
  // in the SAME transaction as the data inserts. Concurrent retries either:
  //   - lose the race and see the in-flight placeholder      → 409 Retry-After
  //   - lose the race and see the completed cache row        → 200 cached
  //   - send a different body under the same key             → 422
  //   - succeed                                              → 200 fresh
  //
  // The previous route-layer SELECT-then-RPC-then-UPSERT had a race
  // window where two clients could
  // both pass the SELECT before either UPSERT — both then invoked the RPC,
  // double-recording match_decisions/bridge_outcomes. Server-side dedup
  // eliminates that window entirely.
  // ---------------------------------------------------------------------------
  const idempotencyKey = req.headers.get("Idempotency-Key");
  // PR-2 full-file reviewer #2 (2026-05-28): when the header is PRESENT
  // but fails the format regex, fail loud with 400. Pre-fix the malformed
  // key was silently dropped (passed null to the RPC) which turned the
  // commit into a non-idempotent operation while the client kept retrying
  // with the same malformed key — duplicate match_decisions + duplicate
  // audit rows. Per RFC draft-ietf-httpapi-idempotency-key §2.5, an
  // invalid key must be rejected, not ignored.
  if (idempotencyKey !== null && !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
    return NextResponse.json(
      {
        error: "Idempotency-Key format invalid",
        detail:
          "Header must match /^[A-Za-z0-9._~-]{16,128}$/. Generate a fresh key and retry.",
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  const idempotencyKeyValid =
    !!idempotencyKey && IDEMPOTENCY_KEY_RE.test(idempotencyKey);

  // P1956 (audit-2026-05-07 round 2): single canonical percent encoding.
  // Migration 128 dropped the SQL-side `new_weight * 100` fallback — the RPC
  // now reads ONLY `percent_allocated`. The VoluntaryModifyDiff schema accepts
  // either shape; here we normalise into `percent_allocated`, returning 400
  // if a voluntary_modify diff has neither (the schema allows this state so
  // we have to enforce at-least-one imperatively — discriminated unions
  // require each member to be a ZodObject, no `.refine()`).
  const normalisedDiffs: NormalisedCommitDiff[] = [];
  for (let i = 0; i < parsed.data.diffs.length; i++) {
    const d = parsed.data.diffs[i];
    if (d.kind === "voluntary_modify") {
      const hasPct = d.percent_allocated !== undefined;
      const hasWeight = d.new_weight !== undefined;
      if (!hasPct && !hasWeight) {
        return NextResponse.json(
          {
            error: "Invalid request body",
            issues: [
              {
                code: "custom",
                path: ["diffs", i, "percent_allocated"],
                message:
                  "voluntary_modify requires either new_weight or percent_allocated",
              },
            ],
          },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      // percent_allocated wins when both are present (legacy clients sending
      // both should be deterministic on the canonical field).
      const pct = hasPct ? d.percent_allocated! : (d.new_weight as number) * 100;
      const { new_weight: _drop, ...rest } = d;
      normalisedDiffs.push({ ...rest, percent_allocated: pct });
    } else {
      normalisedDiffs.push(d);
    }
  }

  // Phase 289 plan 09: `sizing_base` is closed to voluntary_add. Pure validation, so
  // it sits before the rate-limit token is spent (B15 limiter-ordering).
  if (
    parsed.data.sizing_base !== undefined &&
    normalisedDiffs.some((d) => d.kind !== "voluntary_add")
  ) {
    return NextResponse.json(
      {
        error: "Invalid request body",
        issues: [
          {
            code: "custom",
            path: ["sizing_base"],
            message: "sizing_base allocation_aum applies to voluntary_add diffs only",
          },
        ],
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // B15 limiter-ordering: consume the rate-limit token only AFTER all pure
  // input validation has passed (body read, JSON parse, CommitBodySchema,
  // Idempotency-Key regex, voluntary_modify percent-encoding). A malformed /
  // invalid request now returns 400 WITHOUT burning one of the caller's own
  // tokens — the token is reserved for requests that reach the side-effecting
  // RPC below. Canonical order: auth -> input-validation -> rate-limit ->
  // handler. The limiter variable, key string, and 503/429 deny shape are
  // unchanged from the original top-of-handler block.
  const rl = await checkLimit(userActionLimiter, `scenario_commit:${user.id}`);
  if (!rl.success) {
    if (isRateLimitMisconfigured(rl)) {
      return NextResponse.json(
        { error: "Rate limiter unavailable" },
        {
          status: 503,
          headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) },
        },
      );
    }
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(rl.retryAfter) },
      },
    );
  }

  const supabase = await createClient();

  // Phase 289 plan 09 (EXPO-02) — an Add allocation commit (`sizing_base:
  // "allocation_aum"`) stores a `percent_allocated` that is a share of the
  // allocation's AUM, so its audit row must be sized on that same AUM, not on the
  // holdings equity. Read it HERE, before the RPC: when AUM is a dash the flow
  // refused client-side, and a request that reaches the route anyway is refused
  // rather than recorded against a base nobody showed. Known limit: an idempotent
  // retry of a commit that landed, sent while AUM has since become a dash, is
  // refused here too (the cached replay is not reached); the allocator then sees the
  // AUM-unavailable refusal and the recorded outcome under Outcomes.
  let allocationAumUsd: number | null = null;
  if (parsed.data.sizing_base === "allocation_aum") {
    try {
      // The dashboard's own reads, for the caller's own rows: user client, owner
      // RLS and an explicit `.eq("allocator_id", user.id)` (T-289-28).
      const [apiKeys, derivedRes] = await Promise.all([
        getUserApiKeys(user.id),
        supabase
          .from("allocator_equity_derived")
          .select("payload")
          .eq("allocator_id", user.id)
          .eq("kind", "equity_curve")
          .maybeSingle(),
      ]);
      if (derivedRes.error) {
        throw new Error(derivedRes.error.message ?? "allocator_equity_derived read failed");
      }
      const series = extractTrustworthyDerivedSeries(derivedRes.data?.payload ?? null);
      const readiness = equityHistoryReadiness(apiKeys, series);
      allocationAumUsd =
        allocationAum(readiness.state, series?.curve ?? [])?.usd ?? null;
    } catch (err) {
      // A failed read is "AUM unknown", never a guess. The message carries no
      // amount (T-289-28).
      console.error(
        "[scenario-commit] allocation AUM read failed:",
        err instanceof Error ? err.message : err,
      );
      captureToSentry(err instanceof Error ? err : new Error("allocation AUM read failed"), {
        tags: { area: "scenario-commit", gate: "allocation_aum_read" },
        extra: { user_id: user.id },
        level: "warning",
      });
      allocationAumUsd = null;
    }
    if (allocationAumUsd === null) {
      return NextResponse.json(
        {
          error: AUM_UNAVAILABLE_ERROR,
          // "Nothing was recorded" is true only of a request with no Idempotency-Key: a
          // keyed request may be the retry of a send that landed, so the clause is
          // dropped there rather than asserting it.
          detail: idempotencyKeyValid
            ? "Your AUM is not available, so this allocation cannot be sized."
            : "Your AUM is not available, so this allocation cannot be sized. Nothing was recorded.",
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }
  }

  // H4 — single Postgres transaction via SECURITY DEFINER RPC. Invoked through
  // the user-scoped supabase client so auth.uid() resolves to user.id and the
  // RPC's `IF v_caller IS NULL OR v_caller <> p_allocator_id THEN RAISE` guard
  // passes. The RPC runs per-row ownership/strategy gates inside one
  // BEGIN..COMMIT scope, performs M7 reuse-or-create for bridge_recommended,
  // and RAISE EXCEPTIONs on any failure (rolling back the entire batch). NO
  // partial state — full-success or full-failure.
  //
  // Migration 131 added p_idempotency_key / p_request_hash params. When the
  // caller supplies these, the RPC's first step is an atomic
  // INSERT ... ON CONFLICT DO NOTHING on scenario_commit_idempotency, in
  // the SAME transaction as the match_decisions inserts. This is the only
  // place a concurrent retry can be deterministically deduped.
  // 151 review CR-01 — see the p_portfolio_fingerprint note below. Absent OR
  // empty ⇒ no holdings basis ⇒ no optimistic-concurrency precondition.
  const rawFingerprint = parsed.data.init_holdings_fingerprint;
  const portfolioFingerprint =
    rawFingerprint == null || rawFingerprint === "" ? null : rawFingerprint;

  const { data: rpcData, error: rpcErr } = await supabase.rpc(
    "commit_scenario_batch",
    {
      p_allocator_id: user.id,
      p_diffs: normalisedDiffs,
      p_idempotency_key: idempotencyKeyValid ? idempotencyKey : null,
      p_request_hash: idempotencyKeyValid ? requestHash : null,
      // B11 / NEW-C18-10: forward the draft's holdings fingerprint so the RPC
      // can reject a stale-draft commit server-side. null => RPC skips the
      // precondition (backward-compatible); the live client always supplies it.
      //
      // 151 review CR-01 — an EMPTY fingerprint is "this draft has NO holdings
      // basis", NOT "this allocator holds zero positions". A blank-slate draft
      // is seeded from `[]`, so `computeHoldingsFingerprint([])` is `""` — and
      // `""` is not nullish, so it used to reach the RPC, whose precondition
      // read it as the empty token SET and rejected every blank-mode commit by
      // an allocator WITH holdings (409 `portfolio_fingerprint_stale`, remedy
      // copy "Refresh to load the latest holdings" that no refresh can satisfy).
      // Normalising here — at the boundary that owns the RPC contract — closes
      // it for stale client bundles too, and is behaviour-neutral for a genuine
      // zero-holdings allocator (server tokens are empty either way, so the
      // precondition it skips could only have passed).
      //
      // This does NOT weaken the anti-stale guarantee for BOOK-mode commits:
      // a book-authored draft carries a non-empty fingerprint by construction
      // (it was seeded from >= 1 holding), so its precondition still runs.
      p_portfolio_fingerprint: portfolioFingerprint,
      // ⚠️ The cast exists ONLY to reconcile a types-REPRESENTATION change, and
      // deliberately does NOT change the wire contract.
      //
      // `database.types.ts` (regenerated from PROD 2026-08-12) renders a
      // DEFAULT-ed RPC parameter as optional — `p_idempotency_key?: string` —
      // rather than `string | null`, so passing an explicit `null` stopped
      // typechecking. The three `null`s above are NOT incidental: T_R20, T_R24
      // and the CR-01 case in route.test.ts each pin them by name, because
      // "null ⇒ the RPC skips the precondition" is the documented contract.
      // Verified on PROD before touching this money path:
      //   commit_scenario_batch(… p_idempotency_key text DEFAULT NULL::text,
      //   p_request_hash text DEFAULT NULL::text,
      //   p_portfolio_fingerprint text DEFAULT NULL::text)
      // so null and an omitted key are equivalent *at the database*. The
      // asserted wire shape is kept anyway — a type-representation change is
      // not a reason to rewrite a contract three tests and a prior review
      // finding hold in place.
    } as unknown as Database["public"]["Functions"]["commit_scenario_batch"]["Args"],
  );

  if (rpcErr) {
    // The RPC is SECURITY DEFINER and its RAISE EXCEPTION messages
    // (migration 082/131) echo internal state — the literal holding_ref,
    // strategy_id, row index, and the `auth.uid() <> p_allocator_id` guard
    // text — plus any raw Postgres constraint/column names on an unexpected
    // error. Echoing rpcErr.message verbatim to an allocator client leaked
    // that schema detail (api-contract M-0295). Log the full message
    // server-side for diagnostics; return a stable, non-leaking message to
    // the client (matches the allocator/holdings/sync sibling and the
    // "Malformed RPC envelope" branch below).
    console.error("scenario_commit RPC error", {
      user: user.id,
      message: rpcErr.message,
      code: rpcErr.code,
    });
    return NextResponse.json(
      { error: "Commit failed", message: "Could not commit scenario. Try again in a moment." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // Runtime-validate the RPC envelope instead of `as RpcEnvelope | null`.
  // A malformed envelope (RPC schema drift, body NULL, partial JSONB)
  // hits a loud failure here rather than producing a confusing 200 with
  // empty arrays.
  const envelopeParsed = RpcEnvelopeSchema.safeParse(rpcData);
  if (!envelopeParsed.success) {
    console.error("[scenario-commit] RPC envelope failed validation:", {
      user_id: user.id,
      issues: envelopeParsed.error.issues,
      raw: rpcData,
    });
    captureToSentry(envelopeParsed.error, {
      tags: { scenario_commit_envelope_invalid: "true" },
      extra: {
        user_id: user.id,
        message: "commit_scenario_batch returned a malformed envelope",
      },
    });
    return NextResponse.json(
      { error: "Commit failed", message: "Malformed RPC envelope" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
  const rpcResult: RpcEnvelope = envelopeParsed.data;

  if (rpcResult.ok === false) {
    // Map migration 131's idempotency error codes to specific HTTP statuses.
    // Anything else (per-row commit failure envelopes from older code paths
    // or hand-tested fixtures) keeps the existing 422 semantics — the
    // recorded:0 + errors[] body shape is preserved so the drawer UI does
    // not need to change.
    const firstCode = rpcResult.errors[0]?.code;

    if (firstCode === IDEM_CODES.BODY_MISMATCH) {
      // RFC §2.5 — same Idempotency-Key, different body is a client bug.
      return NextResponse.json(
        {
          error: "Idempotency-Key reuse with different body",
          detail:
            "An earlier request used this Idempotency-Key with a different payload. Generate a new key for this request.",
        },
        { status: 422, headers: NO_STORE_HEADERS },
      );
    }

    if (firstCode === IDEM_CODES.IN_FLIGHT) {
      // A concurrent retry holds the placeholder row. The client can
      // re-poll once the winner completes (typically <1s — the RPC body
      // is fast).
      return NextResponse.json(
        {
          error: "Idempotent commit is already in flight; please retry",
        },
        {
          status: 409,
          headers: { ...NO_STORE_HEADERS, "Retry-After": "1" },
        },
      );
    }

    if (firstCode === IDEM_CODES.SCHEMA_DRIFT) {
      // Cached row written by an older route revision. Treat as server-
      // side data state requiring SRE follow-up; client retry with a
      // fresh key.
      console.error("[scenario-commit] idempotency schema drift:", {
        user_id: user.id,
        errors: rpcResult.errors,
      });
      return NextResponse.json(
        {
          error: "Idempotency cache has a stale entry; please retry with a fresh key",
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }

    if (firstCode === CONFLICT_CODES.PORTFOLIO_FINGERPRINT_STALE) {
      // B11 / NEW-C18-10: the allocator's holdings set changed since this
      // scenario draft was created (position cron refreshed a snapshot, or
      // another tab/device edited). The RPC recomputed the current holdings
      // fingerprint, found it diverges from the one the draft was built
      // against, and committed NOTHING (it rolled back any in-flight
      // idempotency reservation). 409 Conflict — the client must reload the
      // dashboard to pick up the new holdings, then re-apply its changes. No
      // Retry-After: this is not a transient lock, it is a stale-snapshot
      // conflict that only a reload resolves.
      return NextResponse.json(
        {
          error: "Your allocation changed since you started this scenario",
          detail:
            "Your holdings were updated after you opened this scenario. Refresh to load the latest holdings, then re-apply your changes.",
          code: CONFLICT_CODES.PORTFOLIO_FINGERPRINT_STALE,
        },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }

    // FULL FAILURE (non-idempotency) — single-tx rolled back. Return
    // per-row errors so the drawer can surface them inline. NO audit
    // events emitted (the batch was rolled back, so emitting audit would
    // mis-represent on-disk state).
    //
    // audit-2026-05-07 round-2 Block D / P1945:
    // Status is 422 (Unprocessable Entity), NOT 200. A 200 on a rolled-back
    // batch was the pre-audit shape and made retry-loops indistinguishable
    // from success at the HTTP layer — every legacy client that watched for
    // 2xx-then-stop would silently swallow per-row errors. 422 surfaces the
    // semantic distinction ("syntactically valid request, but the server
    // refused to commit it") while keeping the recorded:0 + errors[] payload
    // shape so the existing drawer UI can render inline failures unchanged.
    console.error("scenario_commit full failure", {
      user: user.id,
      diff_count: normalisedDiffs.length,
      errors: rpcResult.errors,
    });
    return NextResponse.json(
      {
        recorded: 0,
        results: [],
        errors: rpcResult.errors,
      },
      { status: 422, headers: NO_STORE_HEADERS },
    );
  }

  // FULL SUCCESS. Emit one audit event per inserted match_decision UNLESS
  // this was a cached replay (rpcResult.cached === true) — the original
  // commit already emitted audit events when the cache row was first
  // written; re-emitting them on every retry would duplicate the audit
  // trail. The commit_batch_id below is included so a forensic SQL `GROUP
  // BY commit_batch_id` can still cluster the per-row events for one
  // logical commit if needed.
  const recorded = rpcResult.recorded;
  const commitBatchId = randomUUID();
  const isCachedReplay = rpcResult.cached === true;

  // NEW-C18-04 (PR-2 2026-05-28, audit-trust scope): pre-fix, the audit row
  // stored `size_at_decision_usd` verbatim from the client payload. A
  // malicious allocator could write any number and have it land in audit
  // forever. The data-integrity scope is already safe — the RPC ignores
  // this field entirely; `percent_allocated` is the authoritative
  // dimensioning column — but the AUDIT TRAIL still trusted client truth.
  //
  // Fix: assemble the authoritative total_aum and per-holding equity map
  // from the allocator's holdings on the server. The audit emit loop then
  // derives size from server data:
  //   - voluntary_remove: server_size = the removed holding's equity
  //     contribution (167.1.1.2 D-02: a spot holding's value_usd, a derivative's
  //     signed unrealized P&L), or null by name when its P&L is not reported
  //     (D-03, `server_holding_pnl_missing`)
  //   - voluntary_modify / voluntary_add / bridge_recommended:
  //       server_size = percent_allocated * total_aum / 100, total_aum on the
  //       EQUITY basis (167.1.1.2 D-04)
  //   - lookup failure: fall back to client number with a `_size_source`
  //     sentinel of "client_unverified" so forensic readers can filter.
  //
  // WHICH ROWS COUNT (170.4 D-08, D-10). One API key is one strategy, so the
  // figure is the sum over every live key of that key's rows at the key's own
  // latest day (`fetchLatestHoldingsPerKey`, the dashboard's reader), and keys
  // that read ONE exchange account count it once per day
  // and holding type (`oneKeyPerAccountDay`, the shared tie-break). The table is one row per
  // venue:symbol:type PER DAY (a long-lived allocator holds 730+ snapshots per
  // holding), which is why a plain SUM(value_usd) is wrong (code-reviewer C1,
  // PR-2 2026-05-28) and why the read takes only each key's newest day. Before
  // 170.4 this kept ONE row per venue:symbol:type across ALL keys and dates, so a
  // book with two keys holding one symbol under-counted (Phase 167.1.1 R-15-1).
  //
  // WHAT THE FIGURE MAY REST ON (T-170.4-31). It is PERSISTED
  // (`size_at_decision_usd`), so it uses SERVICE-WRITTEN evidence only:
  // `allocator_holdings` rows and their `updated_at`, the
  // `allocator_equity_derived` native-unpriced markers (owner SELECT only) and
  // the `api_keys` identity columns (INSERT and UPDATE revoked from
  // authenticated). The audit log is NEVER read here, by deliberate choice: the
  // reader runs with audit evidence switched off (its `auditEvidence` option), so
  // the stored figure rests on rows and markers only. Since migration
  // 20261014120100 (Phase 167.1.2.1 D-18) `log_audit_event` refuses the poll
  // actions to every caller but the service role, so the poll events are
  // service-written; it still records other actions for the caller. KNOWN LIMIT,
  // pinned by a test: the dashboard lets a newer clean empty poll supersede a key's
  // older rows, and lets a clean empty poll on the rows' own day (the key's newest
  // poll) do the same (D-02, Phase 167.1.2.1.2); this figure cannot, so on such a
  // book the commit's AUM can exceed the Holdings total until the key's next
  // written rows. The display may supersede; the persisted figure may not.
  //
  // Skipped on cached replays (the original commit already emitted the
  // server-side number; replays produce no new audit rows).
  // 167.1.1.2 D-04: the EQUITY AUM, summed through the shared
  // `holdingEquityContribution` (spot -> value_usd, derivative -> unrealized
  // P&L; a derivative's `value_usd` is its NOTIONAL and enters no figure). The
  // route keeps no private copy of that rule. A derivative whose P&L is not
  // reported is LEFT OUT of the sum and named on the audit row (D-03), never
  // counted as 0 and never as notional. 293 (D2): the composer sizes a scenario of the
  // allocation on each key's capital and sends `sizing_base: "allocation_aum"`, sized
  // above; this holdings sum sizes every other commit.
  let serverAumUsd = 0;
  // Phase 151 AUM-01 — the CLIENT-ASSERTED portfolio AUM, present only when
  // the allocator typed one. Used ONLY as the fallback denominator below, and
  // only under its own `client_manual_aum` sentinel; `size_at_decision_usd_client`
  // and the server-truth arm are untouched by it.
  const manualAumUsd = parsed.data.manual_aum_usd;
  // Per scope ref: the sum over keys of each REPORTED row's equity contribution.
  const holdingEquityByRef = new Map<string, number>();
  // 167.1.1.2 D-03: holdings the AUM could not count because the derivative's
  // P&L is not reported. Refs are distinct scope refs, the row count is rows.
  const leftOutRefs = new Set<string>();
  let leftOutRowCount = 0;
  // Rows the lookup counted (reported or not): a book whose only row is left
  // out is NOT an empty book.
  let countedRowCount = 0;
  // Hoisted so the per-row audit loop below can distinguish
  // lookup_failed (Supabase error) from no_holdings_snapshot (legitimate
  // empty-but-ok) from "the lookup never ran" (cached replay; today the
  // audit loop is skipped on cached replays, but if a future refactor
  // ever audits on cached path the explicit "not_run" state prevents
  // the sentinel from falsely reading "no_holdings_snapshot" when the
  // SELECT never executed). Red-team C2 (2026-05-28).
  let holdingsLookupErr: { message?: string } | null = null;
  let holdingsLookupRan = false;
  if (!isCachedReplay) {
    // I3 (PR-2 specialist code-reviewer): only the two holding_type values the
    // audit recompute knows about are summed. A legacy / drifted row with
    // holding_type="margin" (or any other value) would otherwise bloat
    // serverAumUsd without ever matching a client diff's holding_ref,
    // producing inflated AUM denominators silently.
    //
    // 167.1.1.2 D-04 — `unrealized_pnl_usd` SIZES a derivative (equity AUM,
    // the D-02 remove size, the D-03 left-out test). Dropping it from this
    // projection leaves every derivative "P&L not reported"; the per-key-aum
    // test pins the column. `updated_at` feeds `oneKeyPerAccountDay`.
    const read = await fetchLatestHoldingsPerKey(
      supabase,
      user.id,
      "api_key_id, venue, symbol, holding_type, value_usd, unrealized_pnl_usd, asof, updated_at",
      { auditEvidence: false },
    );
    holdingsLookupErr = read.error;
    holdingsLookupRan = true;
    type CommitHoldingRow = {
      api_key_id: string;
      venue: string;
      symbol: string;
      holding_type: string;
      value_usd: number | null;
      unrealized_pnl_usd: number | null;
      asof: string;
      updated_at: string;
    };
    let countedRows: CommitHoldingRow[] = [];
    if (!holdingsLookupErr) {
      try {
        // An account read through several keys counts once per day. A row
        // without a parseable `updated_at` throws `HoldingsUpdatedAtError`
        // (the column is NOT NULL, so that is a contract violation): it is a
        // failed lookup, never a failed commit, like any other read error. A
        // counted row whose key `read.accountByKey` lacks throws
        // `HoldingsIdentityError` (Phase 235 HOLD-01) and is the same: a failed
        // lookup, never a failed commit.
        countedRows = oneKeyPerAccountDay(
          (read.data ?? []) as CommitHoldingRow[],
          strictAccountOf(read.accountByKey),
        ).filter((r) => r.holding_type === "spot" || r.holding_type === "derivative");
      } catch (e) {
        holdingsLookupErr = { message: e instanceof Error ? e.message : String(e) };
      }
    }
    // 164.6.6.2.1 CR-01 (D-02, D-08, D-17): the reader drops a native-unit account the
    // poll declared unpriced, from the poll's SERVICE-written record (never the audit
    // log, which this figure does not read; see migration 20261014120100 above). A
    // failed read of that record keeps the sum as it
    // was before the check and says so; it never fails the commit, whose data layer
    // already landed.
    if (read.markerReadError) {
      console.warn(
        "[scenario-commit] native-unpriced record read for audit recompute failed:",
        read.markerReadError,
      );
      captureToSentry(
        new Error("scenario_commit: native-unpriced record read for audit recompute failed"),
        {
          tags: { area: "scenario-commit", gate: "audit_size_recompute" },
          extra: { user_id: user.id, supabase_err: read.markerReadError },
          level: "warning",
        },
      );
    }
    if (holdingsLookupErr) {
      // Don't fail the commit — the data layer already landed. Log + mark
      // every per-row audit with `_size_source: "lookup_failed"` so the
      // sparse path is observable in forensic queries.
      console.warn(
        "[scenario-commit] allocator_holdings lookup for audit recompute failed:",
        holdingsLookupErr.message,
      );
      captureToSentry(new Error("scenario_commit: holdings lookup for audit recompute failed"), {
        tags: { area: "scenario-commit", gate: "audit_size_recompute" },
        extra: { user_id: user.id, supabase_err: holdingsLookupErr.message },
        level: "warning",
      });
    } else {
      countedRowCount = countedRows.length;
      for (const row of countedRows) {
        const ref = holdingScopeKey(row);
        const c = holdingEquityContribution(row);
        // PD-05: the UI's predicate. A null contribution (derivative with no P&L)
        // or a derivative whose P&L is not a finite number is LEFT OUT and
        // counted; it touches neither the AUM nor the per-ref map.
        if (
          c === null ||
          (row.holding_type === "derivative" && !holdingEquityIsReported(row))
        ) {
          leftOutRefs.add(ref);
          leftOutRowCount += 1;
          continue;
        }
        // Every counted row adds: two keys holding one ref both count (D-08),
        // so the per-ref line is the sum over keys, the same line the
        // Scenario draft carries (plan 07).
        holdingEquityByRef.set(ref, (holdingEquityByRef.get(ref) ?? 0) + c);
        serverAumUsd += c;
      }
    }
  }

  // Review round 2 F3 — the AUM DIVERGENCE, computed once, after the lookup has
  // finished accumulating `serverAumUsd` (it is 0 until the loop above runs).
  //
  // Blank mode is selectable by an allocator WITH holdings (the segmented
  // control renders it unconditionally), and in blank mode `holdingsSummary` is
  // `[]`, so the manual figure is the ONLY AUM the allocator modelled against.
  // The server-truth arm below then sizes every audit row from `serverAumUsd`
  // and stamps the plain `server_aum` sentinel — recording, for a manual
  // $1,000,000 at 50% against a $40,000 custody book, a
  // `size_at_decision_usd` of $20,000 for a decision that was made at
  // $500,000. Pre-fix nothing in the metadata made that 25× gap detectable
  // after the fact. The figure is recorded in `audit_log.metadata` only: nothing
  // in the repo reads it after the commit (167.1.1.2 P-01); the bridge-outcome
  // delta cron that does exist never reads this field. The gap
  // matters because the audit is the record of a financial decision's
  // magnitude, not because a later computation divides by it.
  //
  // ⚠️ This does NOT change WHICH figure sizes the row — server truth still
  // wins outright (NEW-C18-04 / T-151-18: a client assertion must never
  // outrank a server-verified number). It changes only what the audit SAYS
  // about that choice, which is the half that was silent.
  //
  // Tolerance: 1% of the server figure. Float drift between the client's Σ of
  // holding values and the server's deduped Σ sits well inside it; the failure
  // above sits 25× outside.
  //
  // 151 red-team G3 / 167.1.1.2 D-04 — ONE BASIS ON BOTH SIDES AND ON THE SIZE.
  // The comparison runs against `serverAumUsd`, the EQUITY AUM that also SIZES
  // the row, because the client figure is an EQUITY figure (`liveHoldingsSum`
  // sums the shared `holdingEquityContribution`, and the manual field is seeded
  // from it). Comparing an equity claim against a notional total was a basis
  // error, not a divergence test: on a leveraged derivatives book it fired ~10×
  // outside a 1% tolerance for an allocator who typed the exact number the
  // composer had just shown them. The recorded size moved to the same basis in
  // 167.1.1.2, so there is one AUM, not two.
  //
  // Precedence is untouched: `lookup_failed` still outranks everything (a
  // failed lookup leaves the AUM at 0), server truth still outranks a client
  // manual AUM, and no client figure is promoted over a server-verified one.
  //
  // ⚠️ Residual, deliberately NOT closed here: on a PARTIAL book the client
  // narrows its sum to the CONTRIBUTING keys' toggled-on holdings while this
  // sums the allocator's whole book, so a partial-book commit can still trip
  // the sentinel. That is a set difference, not a basis error, it is bounded by
  // the allocator's own book, and closing it would need the key set on the
  // request. It is recorded rather than guessed at.
  const MANUAL_AUM_CONFLICT_REL_TOLERANCE = 0.01;
  const manualAumConflictsWithServer =
    manualAumUsd != null &&
    serverAumUsd > 0 &&
    Math.abs(manualAumUsd - serverAumUsd) / serverAumUsd >
      MANUAL_AUM_CONFLICT_REL_TOLERANCE;

  if (!isCachedReplay) {
    // NEW-C18-11 (audit-2026-05-07): collect the per-row audit events and
    // flush them as ONE batch below so a HARD audit failure becomes a
    // distinct, commit-scoped alert instead of N swallowed fire-and-forget
    // emits. (Pre-fix this loop called logAuditEvent per row, whose
    // `.catch(() => {})` hid the re-throw — emit() reported each failure to
    // Sentry but with no scenario-commit tag / commit_batch_id, so an
    // operator could not tell that THIS financial commit lost its trail,
    // and a cached replay returned 200 trusting the original had emitted.)
    const auditEvents: AuditEvent[] = [];
    for (const row of recorded) {
      // audit-2026-05-07 H-0254: pre-fix the metadata captured only
      // `kind / source / bridge_outcome_id`. A scenario commit is a
      // FINANCIAL decision; the audit needs the full decision shape
      // (which strategy, how much, when), not just the join keys.
      const inputDiff = normalisedDiffs[row.index];
      // Type-design M conf=8 + silent-failure M conf=9 (2026-05-28
      // specialist): a missing inputDiff implies RPC index drift / schema
      // regression. Pre-fix `inputDiff && ...` spread dropped forensic
      // fields silently. Per Rule 12 (Fail loud): capture to Sentry and
      // emit a sparse-but-flagged audit row so forensic readers can tell
      // "RPC index drift" apart from "diff fields legitimately absent".
      if (!inputDiff) {
        captureToSentry(
          new Error(
            "scenario_commit: RPC echoed out-of-range index — audit metadata sparse",
          ),
          {
            tags: { area: "scenario-commit", gate: "rpc_index_drift" },
            extra: {
              row_index: row.index,
              batch_size: normalisedDiffs.length,
              match_decision_id: row.match_decision_id,
            },
            level: "error",
          },
        );
      }
      const diffFields = inputDiff ? pickAuditDiffFields(inputDiff) : {};

      // NEW-C18-04 audit-trust recompute: derive size from server data
      // when possible; fall back to client number with sentinel otherwise.
      //
      // Reviewer #4 (2026-05-28): added "ref_not_found" sentinel so a
      // voluntary_remove against a stale/missing holding_ref is
      // distinguishable from a Supabase-side error (lookup_failed) and
      // from a true client-only fallback (client_unverified).
      let serverSizeUsd: number | null = null;
      let sizeSource:
        | "server_holding"
        | "server_aum"
        | "client_unverified"
        | "lookup_failed"
        | "ref_not_found"
        | "no_holdings_snapshot"
        // Phase 151 AUM-01 — size derived from the CLIENT-ASSERTED
        // manual_aum_usd because the server had no holdings snapshot to
        // recompute from. Never a server-verified figure; see the enumeration
        // comment on the audit metadata below.
        | "client_manual_aum"
        // Review round 2 F3 — SIZED FROM SERVER TRUTH, but the client asserted a
        // materially different AUM. A strict refinement of `server_aum`: same
        // arm, same figure, same precedence — it only says out loud that the
        // allocator modelled against a different denominator than the one this
        // row is sized by. G3: "different" is measured on the EQUITY basis both
        // sides speak (see `serverAumUsd`), so it cannot fire merely
        // because the book is leveraged.
        | "server_aum_manual_conflict"
        // 167.1.1.2 D-01 — the lookup SUCCEEDED and counted at least one row, but
        // the equity AUM is at or below zero (a book of losing derivatives, or one
        // whose only derivative has no reported P&L), so there is no positive
        // denominator. Size is null. It is NOT `no_holdings_snapshot` (rows
        // exist), NOT `lookup_failed` (the read worked) and NOT
        // `client_manual_aum`: it outranks a client manual AUM (167.1.1.1 D-21),
        // which is recorded beside it and never promoted over server truth.
        | "server_aum_not_positive"
        // 167.1.1.2 D-03 / PD-02 — a voluntary_remove of a ref with ANY left-out
        // row (a derivative whose P&L is not reported). Size is null: never 0
        // and never the notional, and never a partial sum over the keys that did
        // report, which would state a size the removed holding never had.
        | "server_holding_pnl_missing"
        // Phase 289 plan 09 (EXPO-02) — an Add allocation commit sent with
        // `sizing_base: "allocation_aum"`: SIZED FROM the allocation's AUM, the
        // caller's own stored curve's last point (the base `percent_allocated` was
        // taken on), not from the holdings equity. A server-read figure, never a
        // client number.
        | "server_allocation_aum" =
        "client_unverified";
      // Distinguish "Supabase errored" (lookup_failed) from "allocator
      // legitimately has no holdings yet" (no_holdings_snapshot). The
      // holdingsLookupOk flag captures the first; the empty-but-ok case
      // captures the second.
      // Red-team C2: holdingsLookupOk is true ONLY when the SELECT
      // actually ran AND returned without error. holdingsLookupRan guards
      // against the future cached-replay-audit refactor described above.
      const holdingsLookupOk = holdingsLookupRan && holdingsLookupErr === null;
      const holdingsEmptyOk = holdingsLookupOk && countedRowCount === 0;
      if (inputDiff) {
        if (inputDiff.kind === "voluntary_remove") {
          const v = holdingEquityByRef.get(inputDiff.holding_ref);
          if (leftOutRefs.has(inputDiff.holding_ref)) {
            // D-03 / PD-02: checked FIRST, so a ref with a left-out row is null by
            // name even when another key's row of the same ref was reported.
            sizeSource = "server_holding_pnl_missing";
          } else if (v !== undefined) {
            // D-02: the ref's signed equity contribution. A derivative's P&L may
            // be negative or 0; both are real sizes.
            serverSizeUsd = v;
            sizeSource = "server_holding";
          } else if (!holdingsLookupOk) {
            sizeSource = "lookup_failed";
          } else if (holdingsEmptyOk) {
            sizeSource = "no_holdings_snapshot";
          } else {
            sizeSource = "ref_not_found";
          }
        } else if (
          inputDiff.kind === "voluntary_add" &&
          allocationAumUsd !== null
        ) {
          // 289-09: ONE base per stored or audited size. The stored percent rests on
          // the allocation's AUM, so this row does too: its size equals the typed
          // amount. Reached only for a `sizing_base: "allocation_aum"` request (the
          // value is set nowhere else); every other request takes the arm below.
          serverSizeUsd = (inputDiff.percent_allocated * allocationAumUsd) / 100;
          sizeSource = "server_allocation_aum";
        } else if (
          inputDiff.kind === "voluntary_modify" ||
          inputDiff.kind === "voluntary_add" ||
          inputDiff.kind === "bridge_recommended"
        ) {
          if (serverAumUsd > 0) {
            // SERVER TRUTH FIRST, unconditionally (NEW-C18-04, T-151-18). When
            // allocator_holdings can supply a denominator it wins outright —
            // a client-asserted manual AUM must NEVER outrank a figure the
            // server verified, or the audit-trust fix would be undone by the
            // very field added below.
            serverSizeUsd = (inputDiff.percent_allocated * serverAumUsd) / 100;
            // Review round 2 F3 — the size is UNCHANGED (server truth), only the
            // sentinel narrows. Precedence is untouched: `lookup_failed` cannot
            // be reached from here (a failed lookup leaves `serverAumUsd` at 0),
            // and no client-supplied figure has been promoted over a
            // server-verified one — the client number is recorded, not used.
            sizeSource = manualAumConflictsWithServer
              ? "server_aum_manual_conflict"
              : "server_aum";
          } else if (!holdingsLookupOk) {
            // 151 specialist SP-W1 / F-1 — UNKNOWN ≠ ABSENT, and this arm must
            // outrank the client-asserted one below. `holdingsLookupOk` false
            // means the server could NOT READ the allocator's holdings (a
            // PostgREST 504 / wedged pool is a documented recurring condition
            // here), not that there are none. Pre-fix the manual arm sat first,
            // so a commit carrying `manual_aum_usd` during any Supabase
            // degradation sized every audit row from the unverified client
            // number and stamped `client_manual_aum` — making `lookup_failed`
            // UNREACHABLE and silently breaking the :806 observability promise
            // ("mark every per-row audit with lookup_failed so the sparse path
            // is observable in forensic queries"). A dispute review filtering
            // `lookup_failed` found nothing, and the sentinel's own documented
            // meaning ("blank-slate — no holdings snapshot at all") became a lie
            // for a book a DB blip merely hid. No size is derived here: the
            // magnitude is unverifiable, and recording an unverified one under a
            // failure sentinel would re-import the same confusion.
            sizeSource = "lookup_failed";
          } else if (countedRowCount > 0) {
            // 167.1.1.2 D-01: rows were counted but the equity AUM is at or below
            // zero. This sits BEFORE the manual-AUM arm so a non-empty book never
            // sizes from the client number; the manual arm below is reachable
            // only for a verified-EMPTY book.
            sizeSource = "server_aum_not_positive";
          } else if (manualAumUsd != null) {
            // Phase 151 AUM-01 — the blank-slate case: the allocator has no
            // holdings snapshot at all (the primary use case), so pre-151 this
            // financial audit row recorded the decision but not its magnitude
            // (no_holdings_snapshot / null size). Size it from the number the
            // allocator actually typed, under a sentinel that says exactly
            // what it is: a CLIENT assertion, not a server-verified figure.
            // Reached only on a SUCCESSFUL, verified-empty lookup (SP-W1), so
            // the sentinel now means exactly what it claims.
            serverSizeUsd = (inputDiff.percent_allocated * manualAumUsd) / 100;
            sizeSource = "client_manual_aum";
          } else if (holdingsEmptyOk) {
            sizeSource = "no_holdings_snapshot";
          }
        }
      }

      auditEvents.push({
        action: "match.decision_record",
        entity_type: "match_decision",
        entity_id: row.match_decision_id,
        metadata: {
          kind: row.kind,
          source: "scenario_commit",
          bridge_outcome_id: row.bridge_outcome_id,
          commit_batch_id: commitBatchId,
          allocator_id: user.id,
          // Sentinel — distinguishes "diff present" from "RPC index drift".
          _diff_present: Boolean(inputDiff),
          // Review round 2 F3 — the CLIENT-ASSERTED portfolio AUM, recorded on
          // EVERY row whichever source won the sizing, and OUTSIDE the
          // `inputDiff &&` spread so even an RPC-index-drift row carries it.
          //
          // Before this it appeared nowhere: on the `server_aum` arm the value
          // was read, discarded, and left no trace, so a commit whose decision
          // was made against a manual AUM 25× the custody total was
          // indistinguishable in the audit from one made against custody
          // itself. A forensic reader can now recompute the size the allocator
          // believed they were committing (`percent_allocated ×
          // client_manual_aum_usd / 100`) and compare it against the
          // `size_at_decision_usd` this row was actually sized by — which is
          // the whole point of an audit trail on a financial decision.
          //
          // `null` means "the client asserted no manual AUM" (book mode, or an
          // untouched field) — an ABSENT claim, never a zero one; the zod
          // schema already rejects a non-positive value.
          client_manual_aum_usd: manualAumUsd ?? null,
          // 167.1.1.2 D-03 — what the equity AUM left out, on EVERY row of the
          // batch and OUTSIDE the `inputDiff &&` spread, so an RPC-index-drift row
          // carries it too. `aum_left_out_count` counts ROWS (the figure the
          // composer shows); `aum_left_out_refs` lists DISTINCT holding scope refs
          // (`holding:{venue}:{symbol}:{type}`, the form of `holding_ref`), sorted
          // ascending and capped at 50. Both are null when the lookup did not run
          // or failed (nothing was measured) and 0 / [] when it ran and left
          // nothing out. No key id and no amount.
          aum_left_out_count: holdingsLookupOk ? leftOutRowCount : null,
          aum_left_out_refs: holdingsLookupOk
            ? [...leftOutRefs].sort().slice(0, 50)
            : null,
          ...diffFields,
          ...(inputDiff && {
            // NEW-C18-04: server-recomputed authoritative figure.
            // Pre-fix this was the unverified client number; a malicious
            // allocator could inflate or deflate it without bound. Now
            // the `_size_source` sentinel below distinguishes ten states. The
            // figure is recorded in `audit_log.metadata` only (167.1.1.2 P-01).
            //   server_holding        — voluntary_remove: the ref's equity
            //                           contribution, SIGNED (a spot holding's
            //                           value_usd, a derivative's unrealized P&L)
            //   server_holding_pnl_missing
            //                         — voluntary_remove of a ref with a left-out
            //                           row (P&L not reported): size null, never
            //                           0 and never notional
            //   server_allocation_aum — an Add allocation commit
            //                           (sizing_base allocation_aum): pct × the
            //                           allocation's AUM, the curve's last point
            //   server_aum            — other arms recompute pct × equity AUM
            //   server_aum_manual_conflict
            //                         — as server_aum, AND the client asserted a
            //                           manual AUM more than 1% away from the
            //                           SAME equity AUM that sizes the row. The
            //                           SIZE is still server truth; the sentinel
            //                           marks that the allocator modelled against
            //                           a different denominator (see
            //                           client_manual_aum_usd above to recover
            //                           theirs).
            //   server_aum_not_positive
            //                         — lookup ran and counted rows, but the
            //                           equity AUM is at or below zero: size null,
            //                           outranks a client manual AUM
            //   ref_not_found         — voluntary_remove's holding_ref absent
            //                           from a non-empty holdings map
            //   no_holdings_snapshot  — lookup ran, returned zero rows
            //   lookup_failed         — allocator_holdings SELECT errored
            //   client_unverified     — no inputDiff (shouldn't happen)
            //   client_manual_aum     — size computed from the CLIENT-ASSERTED
            //                           manual AUM (blank-mode scenario; no
            //                           holdings snapshot). NEVER a
            //                           server-verified figure — forensic
            //                           readers must filter it as untrusted.
            size_at_decision_usd: serverSizeUsd,
            size_at_decision_usd_client: inputDiff.size_at_decision_usd,
            _size_source: sizeSource,
            effective_date: inputDiff.effective_date,
            note_present:
              typeof inputDiff.note === "string" && inputDiff.note.length > 0,
          }),
          // Idempotency key enables joining audit retries across the
          // dedup window introduced in migration 131.
          idempotency_key: idempotencyKeyValid ? idempotencyKey : null,
        },
      });
    }

    // NEW-C18-11: flush the whole financial-commit audit trail in ONE
    // after() callback. Stays non-blocking (response latency unchanged),
    // but a HARD audit failure (permission_denied / unknown — the classes
    // emit() re-throws after Sentry-reporting) now raises a single
    // commit-scoped `scenario_commit_audit_incomplete` alert carrying the
    // commit_batch_id, so ops can find and backfill the exact commit whose
    // Art.-grade financial trail dropped. transient/unauthenticated emits
    // resolve (emit swallows them) and stay infra-level noise, as before.
    // Kick the emits off synchronously (so the RPCs start during the
    // request, matching the prior per-row behaviour) and await them only in
    // after() for the completeness alert — the response itself never waits.
    //
    // CRITICAL (CL1 review, silent-failure H8 / red-team M8): attach the
    // settle handler in the SAME synchronous turn each emit is launched —
    // mirroring logAuditEvent's per-promise `.catch(() => {})` (audit.ts:662).
    // emit() re-throws on permission_denied/unknown, and on Vercel after()
    // runs flushAuditTrail in a LATER macrotask (post-response). If we only
    // attached the handler via Promise.allSettled inside that callback, a
    // rejection settling first would be momentarily handler-less → Node fires
    // unhandledRejection → the Sentry SDK auto-captures an UN-scoped duplicate
    // event (exactly the noise this fix removes) and risks process abort under
    // --unhandled-rejections=throw. `.then(ok, fail)` here is the per-promise
    // guard; flushAuditTrail then just counts the booleans.
    const auditEmissions = auditEvents.map((event) =>
      emit(supabase, event).then(
        () => true,
        () => false,
      ),
    );
    const flushAuditTrail = async () => {
      const results = await Promise.all(auditEmissions);
      const failed = results.filter((ok) => !ok).length;
      if (failed > 0) {
        captureToSentry(
          new Error(
            "scenario_commit: audit trail incomplete — hard audit emit failure",
          ),
          {
            tags: {
              area: "scenario-commit",
              scenario_commit_audit_incomplete: "true",
            },
            extra: {
              commit_batch_id: commitBatchId,
              allocator_id: user.id,
              failed,
              total: auditEvents.length,
            },
            level: "error",
          },
        );
      }
    };
    scheduleBackground(flushAuditTrail);
  }

  const successBody: SuccessBody = {
    recorded: recorded.length,
    results: recorded,
    errors: [],
  };

  // Stamp first_outcome_at marker — PostHog `first_outcome_recorded` fires
  // on the next /allocations dashboard render. Idempotent (helper reads
  // metadata first, no-ops once stamp is set). Two Auth Admin REST calls
  // (getUserById + updateUserById on first commit) ran SYNCHRONOUSLY pre-
  // simplify, extending p95 commit latency by ~50–200 ms. Moved into
  // `after()` so the response returns immediately; Vercel keeps the
  // function alive until the callback resolves. The broad catch routes
  // to Sentry so a regression inside stampOutcomeMarker (TypeError /
  // ReferenceError) doesn't silently break the onboarding funnel.
  //
  // Scheduled via scheduleBackground() (see helper above) — after() throws
  // outside a request scope (vitest, cron, prerender), so it falls back to a
  // microtask, mirroring src/lib/audit.ts. The admin client is created lazily
  // inside the callback so non-success paths don't pay the construction cost.
  const stampMarker = async () => {
    const admin = createAdminClient();
    try {
      await stampOutcomeMarker(admin, user.id);
    } catch (err) {
      console.warn(
        "[scenario-commit] first_outcome_at stamp failed:",
        err instanceof Error ? (err.stack ?? err.message) : err,
      );
      captureToSentry(err, {
        tags: { scenario_commit_stamp_failure: "true" },
        extra: { user_id: user.id },
        level: "warning",
      });
    }
  };
  scheduleBackground(stampMarker);

  return NextResponse.json(successBody, {
    status: 200,
    headers: NO_STORE_HEADERS,
  });
});

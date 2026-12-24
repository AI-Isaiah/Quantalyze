/**
 * Zod schemas for analytics service responses.
 *
 * Contract validation at the Next.js/Python boundary. Every response from
 * analyticsRequest() is validated against these schemas so contract drift
 * (field renames, type changes) fails loudly instead of rendering wrong
 * numbers in the UI.
 *
 * When the Python side adds or renames a field, the parse will fail with a
 * descriptive ZodError — much better than silently showing undefined in the
 * allocator dashboard.
 *
 * ## Two styles coexist
 *
 * - **Loose `.passthrough()` style** (original): warns on shape drift,
 *   accepts unknown extra fields. Used by the legacy analytics endpoints.
 * - **Strict `contract_version` style** (added Sprint 2 Task 2.9): the
 *   response MUST include `contract_version: 1` as a literal. Parse fails
 *   hard on mismatch. Used by new endpoints starting with the compute
 *   queue tick (`TickJobsResponseSchema`). This is the direction the
 *   codebase is migrating toward; existing endpoints will migrate in
 *   follow-up PRs.
 *
 * When adding a new analytics endpoint, prefer the strict style.
 */

import { z } from "zod";
import { exchangeEnum } from "./closed-sets";

// --- /api/validate-key ---
// Phase 167.1.2 (D-01, RESEARCH Pitfall 3): `venue_account_id` is NAMED here
// because it IS written to `api_keys.venue_account_id` by the two connect routes
// (validate-and-encrypt's persist arm, create-with-key's RPC argument). They
// read this one named field and nothing else. `.min(1)` refuses a blank id at
// the boundary (a blank is non-NULL to the venue-identity unique index and
// would collapse two accounts into one); the service already sends null
// instead of blank. The passthrough REMAINDER is still never spread into a
// write, which is what the sanctioned exception below covers.
//
// 167.1.2 REVIEW IN-02 / SF-M6 — the field FAILS SOFT. The id is an optional
// enrichment of a validation that already succeeded ("a missing id is None and
// never fails validation", services/exchange.py), so an id this field cannot
// accept (blank, over 128 characters, not a string) becomes null: the key
// connects unstamped, exactly as for a venue that reports no id, instead of the
// whole parse and so the whole connect failing. A blank still never reaches the
// write, because it becomes null rather than "". The log line names the issue
// codes only, never the value, which is an account identifier.
//
// 167.1.2 REVIEW-R2 SF2-M1 — the line is `console.error`, not `warn`. The
// service's `_normalise` never sends a blank, over-long or non-string id, so
// reaching this `.catch` is a contract break, and the key it belongs to
// connects without its duplicate-account identity. This is the level and the shape
// the seam's other contract break (`parseResponse` in analytics-client.ts)
// uses: `console.error`, no Sentry helper. ⚠️ Measured, not assumed: the
// Sentry setup (`src/instrumentation.ts`, the only Sentry init in the repo)
// registers no console integration, so
// neither line reaches Sentry; both reach the runtime's error-level logs only.
export const ValidateKeyResponseSchema = z.object({
  valid: z.boolean(),
  read_only: z.boolean(),
  exchange: z.string().optional(),
  permissions: z.array(z.string()).optional(),
  venue_account_id: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .nullable()
    .optional()
    .catch((ctx) => {
      console.error(
        "[analytics-schemas] /api/validate-key venue_account_id refused, connecting unstamped:",
        ctx.error.issues.map((issue) => issue.code).join(","),
      );
      return null;
    }),
}).passthrough(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: forward-compat; only the named venue_account_id field is written (to api_keys), the passthrough remainder is never spread into a write

// --- /api/encrypt-key ---
// The analytics service uses envelope encryption: every credential (key,
// secret, passphrase) is bundled into a single JSON blob encrypted by a
// per-row DEK (api_key_encrypted), and the DEK itself is KEK-encrypted
// (dek_encrypted). api_secret_encrypted / passphrase_encrypted / nonce
// stay null by design. Matches analytics-service/services/encryption.py.
//
// NEW-C40-01: Drop .passthrough() and use .strip() (default) so unknown
// Python fields are silently stripped instead of flowing through into the
// api_keys INSERT. A future analytics-service field addition (e.g.
// key_fingerprint, correlation_id, kek_alg) would previously cause
// PostgREST PGRST204 "Could not find column X" and hard-fail ALL key
// creation. Stripping at the schema boundary matches the named-destructure
// pattern already in create-with-key/route.ts:158-168.
//
// NEW-C40-02: kek_version is typed INTEGER NOT NULL in the DB. Accept only
// integers so a string like "v1" / "1.0" / "2 " fails loudly at parse time
// rather than producing an opaque 22P02 insert error. z.coerce.number()
// coerces a pure-numeric string "1" while rejecting "v1" / "1.0", matching
// create-with-key's own defensive `typeof kek_version === "number" ? ... : 1`
// pattern (route.ts:164-167). Integer+positive constraint mirrors the DB column.
export const EncryptKeyResponseSchema = z.object({
  api_key_encrypted: z.string(),
  api_secret_encrypted: z.string().nullable(),
  passphrase_encrypted: z.string().nullable(),
  dek_encrypted: z.string(),
  nonce: z.string().nullable(),
  kek_version: z.coerce.number().int().positive(),
});

// --- /internal/keys/{id}/rotate-secret ---
// Phase 164.5.3 / MT5CREDS D-04 — the credential-rotation seam's success body.
// The Python endpoint decrypts the stored row, re-validates the NEW secret
// against the live broker, and re-encrypts on success: its response is
// EncryptKeyResponseSchema's six ciphertext fields plus the ONE non-secret
// field the caller needs to backfill `api_keys.venue_account_id` when it was
// previously NULL — the login the seam just re-confirmed. Never a secret:
// `venue_account_id` is the broker LOGIN, not the password.
//
// Phase 228 (CONN-02): `secret_changed` says whether the typed password
// differs from the stored one, compared only after the broker accepted it.
// OPTIONAL because Vercel deploys before Railway: a required field would fail
// rotate-secret's own parse against the old Python service. Absent means the
// old seam, which always meant "write"; it is never coerced to false.
export const RotateSecretResponseSchema = EncryptKeyResponseSchema.extend({
  venue_account_id: z.string(),
  secret_changed: z.boolean().optional(),
});

// --- /api/portfolio-analytics ---
export const PortfolioAnalyticsResponseSchema = z.object({
  status: z.string(),
  portfolio_id: z.string().optional(),
}).passthrough(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: forward-compat status envelope; never spread into a write

// --- /api/portfolio-optimizer ---
// Audit-2026-05-07 M-0332 (type-design-analyzer c8): model `suggestions`
// in the schema so a Python contract change (e.g. rename
// suggestions→recommendations) fails the parse instead of silently
// emitting an empty array via the route's `Array.isArray(undefined)`
// fallback. Suggestions themselves are open-shaped because the Python
// side fans out per-candidate fields; we pin the wrapper contract.
export const PortfolioOptimizerResponseSchema = z.object({
  status: z.string().optional(),
  ok: z.boolean().optional(),
  portfolio_id: z.string().optional(),
  suggestions: z.array(z.record(z.string(), z.unknown())).optional(),
  persisted: z.boolean().optional(),
}).passthrough(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: forward-compat; suggestions are open-shaped by design (Python fans out per-candidate), wrapper pinned, never spread into a write

// --- /api/optimize-weights (Phase 28, OPT-01/02) ---
// Strict object (NOT passthrough): the weight-optimizer contract is fixed and
// the suggested weights are CONSUMED (written into the editable scenario draft),
// so any Python-side drift must fail the parse loudly rather than render a
// silently-wrong weight vector. `weights` is null on a degenerate / under-sampled
// input (the UI renders the honest empty state); `in_sample` is always true.
export const OptimizeWeightsResponseSchema = z.object({
  ok: z.boolean(),
  objective: z.enum(["min_vol", "max_sharpe"]),
  n: z.number(),
  k: z.number(),
  weights: z.record(z.string(), z.number()).nullable(),
  in_sample: z.boolean(),
  reason: z.string(),
});
export type OptimizeWeightsResponse = z.infer<typeof OptimizeWeightsResponseSchema>;

// --- /api/match/recompute ---
// Every branch carries a `status` discriminator so callers can switch on a
// single field instead of probing key presence. `.passthrough()` is retained
// for forward-compat with per-branch extra fields.
export const RecomputeMatchResponseSchema = z.object({
  status: z.enum(["disabled", "skipped", "ok"]),
  allocator_id: z.string().optional(),
}).passthrough(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: forward-compat per-branch extras; discriminated on status, never spread into a write

// --- /api/benchmark-refresh ---
// Phase 169.2 / plan 02 (D-08). The service answers 200 ONLY for a current,
// non-empty BTC series (every other outcome is a 500), so a 200 whose `stale`
// is anything but `false` is contract drift and must fail the parse rather
// than report a refresh that did not happen. `through` is the last real price
// date (ISO `YYYY-MM-DD`). `points` is the length of the series the service
// holds (`benchmark_refresh` returns `int(len(series))`); the service refuses
// an empty series, so it is at least 1. It is KEPT (review fix MD-06) and
// echoed by the cron route, so a refresh that came back far shorter than the
// fetcher's window is visible in the cron's own log line instead of being
// stripped here.
export const BenchmarkRefreshResponseSchema = z.object({
  symbol: z.literal("BTC"),
  through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stale: z.literal(false),
  points: z.number().int().positive(),
});
export type BenchmarkRefreshResponse = z.infer<typeof BenchmarkRefreshResponseSchema>;

// --- /api/fx-refresh ---
// Phase 290 / plan 03 (FX-01). The service answers 200 ONLY from a table
// read-back (every returned fixing stored with an equal value, and a rate for
// yesterday under the 4-day carry rule); every other outcome is a 500
// `FX_REFRESH_FAILED`. So a 200 whose symbol is not `EUR`, whose `through` is
// not an ISO date, whose `points` is not a positive integer or whose `source`
// is not one of the two readers the service has is contract drift and must
// fail the parse rather than report a refresh that did not happen. `through`
// is the newest stored fixing date and is legitimately 1 to 4 days old on a
// weekend or holiday; the 4-day rule is the SERVICE's, so no age check lives
// here. There is no `stale` field: FX has no cache fallback to report.
export const FxRefreshResponseSchema = z.object({
  symbol: z.literal("EUR"),
  through: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  points: z.number().int().positive(),
  source: z.enum(["ecb", "frankfurter"]),
});
export type FxRefreshResponse = z.infer<typeof FxRefreshResponseSchema>;

// ─────────────────────────────────────────────────────────────────────
// Strict primitive responses (Sprint 2 Task 2.9 and later)
//
// Parse failures THROW instead of warning. Used for RPC return values
// that are single primitives (UUIDs, counts) rather than objects — no
// contract_version needed because there is nothing to version.
// ─────────────────────────────────────────────────────────────────────

/**
 * --- enqueue_compute_job RPC response (Supabase RPC, not Railway HTTP) ---
 *
 * Returned by `supabase.rpc('enqueue_compute_job', { ... })`. The RPC
 * returns a UUID (the new or existing in-flight job id). Supabase wraps
 * RPC responses as `{ data: <uuid>, error: null }` — this schema
 * describes the inner `data` value only. Zod parse runs against the
 * `data` field inside `src/lib/compute-queue.ts::enqueueComputeJob`.
 */
export const EnqueueComputeJobResponseSchema = z.string().uuid();
export type EnqueueComputeJobResponse = z.infer<typeof EnqueueComputeJobResponseSchema>;

/**
 * --- get_user_compute_jobs RPC row (Supabase RPC, not Railway HTTP) ---
 *
 * Returned by `supabase.rpc('get_user_compute_jobs', { ... })`. The RPC
 * (migration 032 STEP 16 + migration 111 user_message + audit-2026-05-07
 * residual COALESCE filter) returns a SETOF rows shaped exactly as the
 * `RETURNS TABLE(...)` declaration in PL/pgSQL.
 *
 * audit-2026-05-07 M-0782: strict-versioned schema for the RPC response
 * so a future migration that adds, removes, or reorders a column fails
 * loudly at parse time instead of silently changing the contract.
 *
 * Current consumer status (api-contract specialist 2026-05-16):
 * This schema is parse-only via the live-DB Vitest contract test in
 * `src/__tests__/compute-jobs-audit-2026-05-07-residual.test.ts`. NO
 * production code path calls `supabase.rpc('get_user_compute_jobs')`
 * today — the admin UI under `src/app/(dashboard)/admin/compute-jobs/`
 * reads via service-role `.from('compute_jobs')`. The "fail loud on
 * drift" guarantee is therefore conditional on CI running the live-DB
 * suite. Wiring this RPC into a real read path (e.g. a user-facing
 * job-status surface) would convert the schema from regression-test-
 * only to a real boundary parser.
 *
 * Two notes on field semantics:
 *
 *  - `last_error` is hard-redacted to `null` inside the RPC body. The
 *    field is preserved in the shape (vs. omitted entirely) so admin UI
 *    code that reads via the service-role direct query path can share
 *    a row type with the user-facing path. We model it as `z.null()` —
 *    a parse against a real value would fail and flag the redaction
 *    layer regressing, which is exactly the regression we want to
 *    detect.
 *
 *  - `user_message` was added by migration 111 and is `string | null`
 *    depending on the row's `(status, error_kind)` combination — null
 *    for healthy / in-flight rows, populated for failures.
 */
export const GetUserComputeJobsRowSchema = z
  .object({
    id: z.string().uuid(),
    strategy_id: z.string().uuid().nullable(),
    portfolio_id: z.string().uuid().nullable(),
    kind: z.string(),
    parent_job_ids: z.array(z.string().uuid()),
    status: z.enum([
      "pending",
      "running",
      "done",
      "done_pending_children",
      "failed_retry",
      "failed_final",
    ]),
    attempts: z.number().int().nonnegative(),
    max_attempts: z.number().int().positive(),
    next_attempt_at: z.string(),
    claimed_at: z.string().nullable(),
    claimed_by: z.string().nullable(),
    // Hard-redacted to null inside the RPC body (mig 032 STEP 16). A
    // parse failure here means the redaction layer regressed — exactly
    // what we want surfaced.
    last_error: z.null(),
    // Pinned against compute_jobs_error_kind_check by
    // src/__tests__/contracts/check-zod-db-check-parity.test.ts (bidirectional).
    // 'orphaned' added with mig 20260826140000 (Phase 162 F-3): the reaper used
    // to classify a job whose WORKER DIED holding the claim as 'permanent', so
    // the user was told retrying would not help — false, and not self-healing.
    error_kind: z.enum(["transient", "permanent", "unknown", "orphaned"]).nullable(),
    idempotency_key: z.string().max(128).nullable(),
    exchange: exchangeEnum.nullable(),
    trade_count: z.number().int().nonnegative().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
    metadata: z.unknown().nullable(),
    user_message: z.string().nullable(),
  })
  // Strict: a future migration that appends a column must update this
  // schema in the same PR. Without .strict(), Zod silently strips
  // unknown fields and contract drift goes undetected.
  .strict();
export type GetUserComputeJobsRow = z.infer<typeof GetUserComputeJobsRowSchema>;

export const GetUserComputeJobsResponseSchema = z.array(
  GetUserComputeJobsRowSchema,
);
export type GetUserComputeJobsResponse = z.infer<
  typeof GetUserComputeJobsResponseSchema
>;

// ─────────────────────────────────────────────────────────────────────
// Versioned object responses (Sprint 2 Task 2.9 and later)
//
// Parse failures THROW. `contract_version` is a strict literal; drift
// throws loudly instead of rendering wrong data. New object-shape
// endpoints use this style. When bumping the version, update the literal
// here and fan out the consumer updates in the same PR.
// ─────────────────────────────────────────────────────────────────────

/**
 * --- /api/jobs/tick (Railway worker tick endpoint) ---
 *
 * Called every 60s by pg_cron (and every 5min by the Vercel fallback
 * cron when pg_cron's HTTP path fails). Claims up to N ready jobs via
 * `claim_compute_jobs` and runs each through the dispatch table. Returns
 * a summary of the tick. FIRST VERSIONED ENDPOINT.
 */
export const TickJobsResponseSchema = z
  .object({
    contract_version: z.literal(1),
    claimed: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    failed_retry: z.number().int().nonnegative(),
    failed_final: z.number().int().nonnegative(),
    reclaimed: z.number().int().nonnegative(),
    duration_ms: z.number().int().nonnegative(),
    worker_id: z.string().min(1),
  })
  // Strict: reject unknown extra fields rather than silently stripping.
  // This is the "fail loud on contract drift" guarantee the comment above
  // promises. Without .strict(), Zod strips unknowns and a future Python
  // change that adds a field like `secrets_leaked: "..."` would parse
  // fine and render as if nothing happened.
  .strict();
export type TickJobsResponse = z.infer<typeof TickJobsResponseSchema>;

// ─────────────────────────────────────────────────────────────────────
// Bridge response (Sprint 4 Phase 3)
//
// /api/portfolio-bridge response. Each candidate matches the strict
// BridgeCandidate shape in types.ts; parse failures on a known field throw.
// B9 (folds M-0907 / L-0043): the WRAPPER is intentionally `.passthrough()`
// (forward-compat, read-only — never spread into a write; the harmful WRITE-path
// mirror NEW-C40-01 on EncryptKeyResponseSchema was converted to strip). So this
// is NOT the "strict schema" the original docblock claimed — the passthrough
// carries an inline B9 sanctioned-exception and the candidates are fully typed
// by BridgeCandidateSchema.
// ─────────────────────────────────────────────────────────────────────

// audit-2026-05-07 M-0908: single source of truth for the bridge fit
// label set. The TS literal union previously declared in types.ts is
// derived from this schema via z.infer so adding a tier (e.g. 'Excellent
// fit') only requires updating one list — and Record<BridgeFitLabel,…>
// lookups in ReplacementCard stay exhaustive at compile time.
export const BridgeFitLabelSchema = z.enum([
  "Strong fit",
  "Good fit",
  "Moderate fit",
  "Weak fit",
]);
export type BridgeFitLabel = z.infer<typeof BridgeFitLabelSchema>;

const BridgeCandidateSchema = z.object({
  strategy_id: z.string(),
  strategy_name: z.string(),
  // 166.1 D7 (founder 2026-09-26): null = the delta does not exist (a leg
  // whose returns do not vary has no Sharpe or correlation). Rendered "—".
  sharpe_delta: z.number().nullable(),
  dd_delta: z.number().nullable(),
  corr_delta: z.number().nullable(),
  composite_score: z.number(),
  fit_label: BridgeFitLabelSchema,
  // 194.1 D-11 / D-15 (2026-11-08): the producer's verdict on the two records the Sharpe delta
  // compares. A known field that fails to parse throws the WHOLE Bridge response (see the header
  // above), so these three are typed PERMISSIVELY and no wire value of them (absent, null, a bogus
  // string, a number, a malformed record) can 500 the call, in either deploy order. The closed-set
  // read happens on the client, as the optimizer adapter reads `sharpe_lift_state`:
  // `parseLiftState` for the state and `parseWireFigureRecord` for the failing record.
  sharpe_delta_span_days: z.unknown().optional(),
  sharpe_delta_state: z.unknown().optional(),
  sharpe_delta_failing_record: z.unknown().optional(),
});

export const BridgeResponseSchema = z.object({
  candidates: z.array(BridgeCandidateSchema),
}).passthrough(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: forward-compat wrapper; candidates are strictly typed (BridgeCandidateSchema), wrapper never spread into a write

export type BridgeResponse = z.infer<typeof BridgeResponseSchema>;

// ─────────────────────────────────────────────────────────────────────
// Phase 15 / CSV-01..CSV-02 — CSV upload + finalize responses
//
// Loose `.passthrough()` style (matches the legacy analytics endpoints)
// because the analytics-service envelope shape will pick up additional
// metadata fields in Phase 16 / OBSERV-06 (`correlation_id` becomes a
// real value rather than null). Strict `.strict()` here would force
// every Phase 16 envelope expansion to bump the schema in lockstep.
// ─────────────────────────────────────────────────────────────────────

/**
 * Phase 15 / CSV-01 — Next.js /api/strategies/csv-finalize response.
 *
 * Returned by the route after a successful `finalize_csv_strategy_with_returns`
 * RPC call. The `status` field is bound to the post-finalize value of the
 * strategy_verifications row (typically `pending_review` / `validated`).
 */
export const CsvFinalizeResponseSchema = z.object({
  strategy_id: z.string(),
  status: z.string(),
}).passthrough(); // eslint-disable-line quantalyze/no-passthrough-on-ipc -- B9 sanctioned-exception: forward-compat; only strategy_id/status are read, never spread into a write

export type CsvFinalizeResponse = z.infer<typeof CsvFinalizeResponseSchema>;

// ─────────────────────────────────────────────────────────────────────
// Phase 140.3 / SEAMUX-07 — the live key-scope probe
//
// This one guards a PUBLISH GATE, not a rendered number, so its
// required/optional split is a security decision rather than a
// convenience. Read the docblock below before widening anything here.
// ─────────────────────────────────────────────────────────────────────

/**
 * --- POST /internal/keys/{key_id}/permissions — the live `{read, trade,
 * withdraw}` scope triple (analytics-service `routers/internal.py`) ---
 *
 * WHAT THIS SCHEMA GUARDS. Two Next-layer callers read this body, and one of
 * them turns it into a PUBLISH DECISION:
 *
 *   1. `strategies/finalize-wizard` force-refreshes the probe immediately
 *      before promoting a wizard draft to `pending_review`, and REFUSES the
 *      publish if the key has been broadened to trade/withdraw on the
 *      exchange dashboard since it was connected.
 *   2. `keys/[id]/permissions` proxies the same body to `KeyPermissionBadge`,
 *      which renders it as a live security claim about a money-bearing key —
 *      and memoizes it for 60 seconds.
 *
 * WHY `read` / `trade` / `withdraw` ARE REQUIRED. Both call sites used to read
 * this body through an unchecked `as` cast and then reject only on an explicit
 * `=== true`. A 2xx `{}`, or one renamed field, therefore left every scope
 * `undefined`, every gate passed, and a key holding trade/withdraw scope was
 * published as read-only-verified. **Absence IS the drift that publishes a
 * write-capable key**, so absence must be unparseable — not defaulted, not
 * coerced, and never degraded to `{}` the way `src/lib/api/errorSchema.ts`
 * degrades an error body (there the fallback direction is right, because it
 * governs error COPY; here it would be the vulnerability). A parse miss must
 * fail CLOSED, identically to a probe that did not run.
 *
 * WHY `probe_error` STAYS OPTIONAL. Its absence already carries a safe
 * meaning — "no probe error" — and the field is the service's own fail-CLOSED
 * signal (`services/key_permissions.py::_FAIL_CLOSED`), not part of the
 * scope verdict. Requiring it would fail closed on nothing that matters.
 *
 * Unknown extra fields are STRIPPED (zod's default), not passed through: this
 * body is consumed by a decision and forwarded to a client, and the
 * NEW-C40-01 rationale on `EncryptKeyResponseSchema` applies unchanged.
 */
export const LivePermissionsSchema = z.object({
  read: z.boolean(),
  trade: z.boolean(),
  withdraw: z.boolean(),
  probe_error: z.boolean().optional(),
  // Beside `probe_error`: the venue answered, but not clearly. Copy only.
  unreadable: z.boolean().optional(),
});
export type LivePermissions = z.infer<typeof LivePermissionsSchema>;

/**
 * The same body as seen by `GET /api/keys/[id]/permissions`, which additionally
 * FORWARDS the probe timestamp to `KeyPermissionBadge` (it renders it as
 * "checked N minutes ago").
 *
 * DERIVED with `.extend()` rather than declared as a rival object, so the three
 * boolean scopes have exactly ONE definition across both call sites — two
 * enumerations of one concept is the class-not-instance defect this programme
 * exists to close.
 *
 * `detected_at` is REQUIRED because every one of the emitter's six return arms
 * sets it (verified at source in `routers/internal.py`: the sfox empty-key,
 * sfox success, sfox auth-rejection, sfox transient, sfox ctor-failure and the
 * ccxt success arms). A body without it is contract drift, and the badge would
 * render a broken relative time from it.
 */
export const KeyPermissionsPayloadSchema = LivePermissionsSchema.extend({
  detected_at: z.string(),
});
export type KeyPermissionsPayload = z.infer<typeof KeyPermissionsPayloadSchema>;

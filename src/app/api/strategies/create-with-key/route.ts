import { NextRequest, NextResponse } from "next/server";
import { validateKey, encryptKey, rotateKeySecret } from "@/lib/analytics-client";
import { createClient } from "@/lib/supabase/server";
import { withAuth } from "@/lib/api/withAuth";
import { userActionLimiter, checkLimit, rateLimitDenyJson } from "@/lib/ratelimit";
import { STRATEGY_NAMES } from "@/lib/constants";
import { isUuid } from "@/lib/utils";
import {
  isSupportedExchange,
  isSfoxEnabledServer,
  isMt5EnabledServer,
  isCryptoExchange,
} from "@/lib/closed-sets";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import {
  pgConstraintName,
  VENUE_IDENTITY_CONSTRAINT,
  WIZARD_SESSION_CONSTRAINTS,
} from "@/lib/api/pgConstraintName";
import {
  classifyKeyValidationError,
  OUR_DEFECT_KEY_ERROR_CODES,
} from "@/lib/wizardErrors";
import { scrubSeamError } from "@/lib/seam-redaction";
// 154 / WIZCONT-02 — read-only, owner-filtered, and used for EXACTLY ONE column.
// See `resolveByVenueIdentity` for why the user-scoped client structurally
// cannot perform this read.
import { createAdminClient } from "@/lib/supabase/admin";
// 140.3-13b / SEAMUX-08 — the ONE lazy-Sentry helper, applied under the SINGLE
// capture policy written out IN FULL in `src/app/api/admin/match/eval/route.ts`
// by `140.3-13a`. Cited, never restated.
//
// ⚠️ THIS IS ONE OF THE TWO SECRET-BEARING ROUTES OF THIS HALF. Every capture
// below names `[api_key, apiSecretNormalized, passphraseOrNull]` in `secrets`,
// the SAME three values this file's `scrubSeamError` log sites already name.
// No module-level env list can know a request-body value, so that argument is
// the only thing standing between undici's header/body inlining (TRAP-1) and a
// live exchange credential leaving our infrastructure for a third party.
// `140.3-13a`'s M78b is the receipt for omitting it: the env-derived token
// still redacted — so the obvious assertion stayed GREEN — while the raw
// per-request secret shipped verbatim.
//
// The caught value is passed UNMODIFIED: `captureToSentry` scrubs at the
// chokepoint (SEAMCORE-06), and pre-scrubbing here would hand Sentry a string,
// destroying grouping and the stack.
import { captureToSentry } from "@/lib/sentry-capture";
// 161-06 / WIZERR-05 — the ONE decision about whether this failure response may
// advertise a wait, and whose it is. SHARED with this route's twin so the pair
// cannot diverge on it. `CircuitOpenError` moved in there with the branch that
// reads it, and the reason it must be imported from the dependency-free leaf
// rather than through `analytics-client`'s re-export moved with it: the route
// test files mock that module wholesale, where `instanceof` against an
// undefined binding throws.
import { keyRouteFailureHeaders } from "@/lib/api/seam-retry-after";
// Phase 228 (CONN-02) — the MT5 same-account arm validates the typed password
// through the rotate seam and writes the seam's ciphertext through the ONE
// owner-scoped persist shared with `PATCH /api/keys/[id]/rotate-secret`; the
// answer's `key_secret` field has one builder (`key-secret-outcome.ts`).
import { persistRotatedMt5Secret } from "@/lib/api/rotate-key-secret";
import { getCorrelationId } from "@/lib/correlation-id";
import { keySecretField, type KeySecretOutcome } from "@/lib/key-secret-outcome";
import type { User } from "@supabase/supabase-js";
import { venueLabel } from "@/lib/display-labels";
// 225-07 (CONN-03, MT5D-08): the server-aware same-account read, the D-18
// working-holder rule and the slot swap. See `resolveByVenueIdentity`.
import { isWorkingHolder } from "@/lib/account-share-note";
import {
  holderField,
  readOwnAccountHolder,
  type AccountHolder,
} from "@/lib/own-account-holder";
import {
  normaliseConnectedVenueServer,
  pickSameAccountHolder,
  readLiveSameLoginKeys,
  swapAccountSlot,
  afterSlotSwap,
  type PickMode,
} from "@/lib/venue-identity";

/**
 * POST /api/strategies/create-with-key — atomic wizard ConnectKeyStep
 * endpoint. Validates + encrypts a read-only exchange key server-side,
 * then calls the SECURITY DEFINER `create_wizard_strategy` RPC to
 * insert both the `api_keys` and `strategies` (source='wizard',
 * status='draft') rows in one transaction. Errors are mapped to stable
 * wizardErrors.ts codes — raw server messages never reach the client.
 */

/**
 * Phase 140 / SEAM-04. The Vercel default (and the project's dashboard setting
 * on 2026-07-25) already exceeds this, so declaring it cannot RAISE this route's
 * worst-case lambda hold — it exists so the headroom invariant has an in-repo
 * source of truth instead of a dashboard-changeable assumption. This route
 * spends at most two seam budgets back to back (`validate-key` then
 * `encrypt-key`), so the function deadline must comfortably exceed their sum;
 * 300s is the same figure `keys/sync` and the admin match routes declare.
 */
export const maxDuration = 300;

function pickPlaceholderCodename(): string {
  // The codename is overwritten at finalize time, so collisions during
  // the draft window are harmless.
  const index = Math.floor(Math.random() * STRATEGY_NAMES.length);
  return STRATEGY_NAMES[index];
}

/**
 * 154 / WIZCONT-02 — THE SECOND KEY OF THE SAME FENCE, resolved read-only.
 *
 * Answers "does this user ALREADY have a live key for this exact venue account,
 * and a strategy hanging off it?" — the question the `wizard_session_id` fence
 * cannot ask, because a re-connect from a context that lost localStorage brings
 * a BRAND NEW session token and sails straight past it (WIZCONT-02).
 *
 * ⭐ FAIL TOWARD THE EXISTING ROW. This function only ever READS. The existing
 * `api_keys` row carries `strategy_keys` membership and synced history other
 * strategies depend on, so "resolving" a collision by overwriting it would
 * orphan all of that — the DB index refuses the duplicate INSERT precisely so
 * nothing has to be overwritten (migration 20260812083206's own contract).
 *
 * ⛔ CORRECTED 2026-11-26 (Phase 228): `api_keys.venue_account_id` IS on the
 * authenticated column-SELECT allowlist now:
 * `supabase/migrations/20260920120000_api_keys_venue_account_id_grant.sql` grants
 * it, and the rotate leg's user-scoped re-read relies on that grant, as
 * `PATCH /api/keys/[id]/rotate-secret`'s pre-read already does. The same-account
 * fence read below still uses the admin client for its other reasons. The
 * paragraph is kept as lineage.
 *
 * ⛔ WHY THE ADMIN CLIENT, AND WHY IT IS NOT A SHORTCUT. `api_keys.venue_account_id`
 * is NOT on the column-SELECT allowlist: 20260410225608 revoked table-level
 * SELECT from `authenticated` and granted back a named list, extended since by
 * exactly three columns (`sync_error`, `last_429_at`, `disconnected_at`).
 * PostgreSQL requires SELECT privilege on every column a query REFERENCES — a
 * WHERE filter included, not just the projection — so this read is IMPOSSIBLE on
 * the user-scoped client. It would not degrade: it would answer 42501 on every
 * single call, the fence would log-and-fall-through forever, and a token-less
 * re-connect would land on a 409 instead of the existing row. That is the
 * failure this whole plan exists to remove.
 *
 * The precedent is this same flow, one phase old: the `attested_venue` read in
 * `finalize-wizard/route.ts` reaches the SIBLING non-allowlisted column through
 * `createAdminClient()` for the same structural reason (153.6-04 / PARITY-04).
 * ⭐ AND PHASE 156 HAS NOW MOVED IN THAT DIRECTION — CONNECT-REFACTOR routes this
 * route's `api_keys` INSERT through a service-role writer (the `rpcAdmin`
 * binding at the `.rpc` call below), so this read needed no unpicking.
 *
 * ⭐ AND THE OTHER HALF HAS LANDED TOO. Migration A
 * (`20260813150106_wizard_rpcs_service_role_writer.sql`) only ADMITTED a
 * `service_role` caller while leaving `authenticated`'s grant standing;
 * Migration B (`20260814120000_wizard_rpcs_revoke_authenticated.sql`) WITHDREW
 * it. `authenticated` holds no EXECUTE on `create_wizard_strategy`, and the
 * body's own gate refuses any caller whose `auth.role()` is not `service_role`,
 * so a direct PostgREST call answers 42501 and mints nothing. This route is now
 * the only POSSIBLE writer, not merely the sanctioned one.
 * ⛔ THE CEILING: the venue is the one this server observed a successful
 * read-only authentication at. NEVER "the venue cannot be forged" — any server
 * route holding `createAdminClient()` can still pass any uid and any venue
 * string, the standing `service_role` trust boundary (ADR-0001/ADR-0003).
 *
 * ⭐ THREE FILTERS, EACH LOAD-BEARING:
 *   · `.eq("user_id", …)` — the admin client BYPASSES RLS, so tenant scoping
 *     here IS this filter and nothing else. The value comes from `withAuth`'s
 *     server-side session and never from the request body.
 *   · `.eq("exchange", …)` — the index is keyed (user_id, exchange,
 *     venue_account_id); an account number is only unique WITHIN a venue.
 *   · `.is("disconnected_at", null)` — ⭐ MIRRORS THE INDEX PREDICATE EXACTLY.
 *     The partial UNIQUE is LIVE-scoped (`venue_account_id IS NOT NULL AND
 *     disconnected_at IS NULL`) because `api_keys` rows are RETAINED on
 *     disconnect (20260422101911). An app fence blind to that lifecycle would
 *     hand a re-connecting user a SOFT-DISCONNECTED key — which every cron
 *     dispatcher deliberately skips — so the new strategy would silently never
 *     sync. That is worse than the duplicate this fence prevents, and it is the
 *     exact defect the migration's HIGH-1 amendment fixed at the DB layer. The
 *     two predicates must be changed together or not at all.
 *
 * Answers `{ kind: "unresolved" }` for every "cannot resolve" case — no live
 * key, no strategy hanging off it, a read fault, or a missing service-role
 * credential. The caller then falls through to the RPC, exactly as the session
 * fence does on a failed read: the DB index still dedups, so a dark fence costs
 * correctness nothing. It never throws.
 */
/**
 * 154.1 / WIZCONT-02 review CR — "NOTHING TO RESUME" AND "SOMEONE ELSE HAS IT"
 * ARE NOT THE SAME ANSWER, and collapsing them to `null` is what shipped the
 * defect this type exists to make unrepresentable.
 *
 * The resolver used to return `{strategy_id, api_key_id} | null`, so the caller
 * could only ask "did you find a row?". With the draft filters added (below),
 * "no draft" would have swallowed the case that matters most — a re-connect
 * whose account is already held by a FINISHED strategy — and answered it with
 * `DRAFT_ALREADY_EXISTS`, whose copy promises a session in progress that does
 * not exist. Three states, three members:
 *
 *   · `draft`      — a resumable wizard draft. The WIZCONT-02 happy path: hand
 *                    the pair back and mark the response `deduped`.
 *   · `connected`  — the live key exists and a strategy hangs off it, but that
 *                    strategy has left `draft`. Refusable, with an honest code.
 *   · `orphaned`   — 161-05 / WIZERR-03. The live key exists and NOTHING hangs
 *                    off it: both strategy reads succeeded and both came back
 *                    empty. Refusable, with its own honest code.
 *   · `held`       — 167.1.2 REVIEW WR-04, narrowed by REVIEW-R2 CR-01. No
 *                    strategy row points at the live key, but a composite links
 *                    it through `strategy_keys`, so it is not an orphan.
 *                    Composite membership is the ONLY signal: see
 *                    `resolveOtherKeyUse` for why a poll-written table is not
 *                    one. Returned by `resolveByVenueIdentity` only (the reuse
 *                    arm's resolver never produces it). Refused with the
 *                    venue-neutral KEY_VENUE_ALREADY_CONNECTED.
 *   · `failing_holder` — 225-07 (Q1, D-18, D-25). The live key that holds the
 *                    account is not working. It is decided BEFORE any strategy
 *                    read: a validated new key takes the slot from it (see the
 *                    member's own comment) whether or not it carries a strategy.
 *                    OQ-2 (225-11): a demoted key that later recovers STAYS marked
 *                    a duplicate of the working holder while that holder works.
 *                    Nothing is disconnected, unpublished or re-pointed: the card
 *                    sentence names the holder and the derive counts the account
 *                    once, through the working holder (D-18). The only automatic
 *                    move back is MT5D-08 itself (plan 09), and a demoted key that
 *                    still carries its own strategy is the shape Q1 accepts.
 *
 *   · `unresolved` — genuinely nothing to say: no live key, a strategy-read
 *                    fault, or no service-role credential. Fall through.
 *
 *   · `read_failed` — 225 PR-2 review SF-M1 / IN-11. The same-login `api_keys`
 *                    read itself failed: NOT "nothing to say", because that read
 *                    is what refuses a same-owner duplicate once the server-aware
 *                    index ships. The pre- and post-validation fences answer a
 *                    retryable 503 before any write.
 *
 * ⭐ PER OWNER, ONLY (225-11, ONCE-02, Q3). Every member is decided from keys the
 * CALLER owns: `readLiveSameLoginKeys` filters on `user_id`, so another owner's
 * key on the same account is never read, named or swapped, and the connect then
 * stamps the identity, which is the cross-owner share link. No cross-owner marker
 * exists.
 *
 * ⛔ `orphaned` AND `unresolved` USED TO BE ONE ANSWER, and collapsing them was
 * the SECOND instance of the defect this type was created to make
 * unrepresentable — the first being `draft` vs `connected`. "Nothing holds this
 * key" is a MEASUREMENT (two successful reads, both empty); "we could not tell"
 * is the absence of one. The old shared answer fell through to the byte-pinned
 * `DRAFT_ALREADY_EXISTS` 409, whose sentence promises a wizard session that the
 * empty draft read has just proven is not there. ⚠️ The read-fault returns above
 * MUST stay `unresolved`: a failed read has observed nothing, and answering
 * `orphaned` from it would assert the same unearned claim in the other
 * direction (the rule the `connected` docblock states for itself).
 *
 * ⛔ `orphaned` CARRIES NOTHING. There is nothing to carry — no strategy, no
 * name — and the key id is deliberately not surfaced (T-154-06-C's rule applied
 * to a new member: non-secret is not the same as published).
 *
 * ⭐ PHASE 228 (CONN-02) — THE `rotate` MEMBER. Set ONLY by
 * `resolveByVenueIdentity`, on the WORKING-holder path, when the picked key's
 * stored server EQUALS the typed one (the exact tier). It names the one key the
 * pre-validation rotate leg may re-validate and rewrite in place. It is NEVER
 * inferred from the verdict kind, because `held` has two producers (a working
 * holder held through a composite, and a failing holder with a composite
 * dependent) and only the first may rotate. It is a server-side value that no
 * response may carry (T-154-06-C): the builders never read it.
 */
type VenueIdentityResolution =
  | { kind: "unresolved" }
  | {
      kind: "draft";
      strategy_id: string;
      api_key_id: string;
      // 225-05 / CONN-01 — the draft's own name, for the refusal body. Null
      // when it is not a non-blank string. Only `handleReuseExistingKey`'s
      // idempotent arm and the venue fence's refusal read this member.
      strategyName: string | null;
      // 225 PR-2 review WR-02 — the draft's own `wizard_session_id`, so the
      // POST-validation resolve can tell the caller's OWN same-session draft (a
      // resubmit that raced past the session fence during a long validate) from
      // another session's. Null when not a string. Read by that one site only.
      wizardSessionId: string | null;
      rotate?: { keyId: string };
    }
  // The three same-owner "this account is already yours" answers carry an
  // optional `holder` (the caller's OWN strategy or key, named for the refusal
  // body, `own-account-holder.ts`). It is added by `resolveByVenueIdentity` once
  // the verdict is established and never decides it; absent means the read
  // faulted or there was nothing to name.
  | {
      kind: "connected";
      strategyName: string | null;
      holder?: AccountHolder | null;
      rotate?: { keyId: string };
    }
  | { kind: "held"; holder?: AccountHolder | null; rotate?: { keyId: string } }
  | { kind: "orphaned"; holder?: AccountHolder | null; rotate?: { keyId: string } }
  // 225-07 (Q1, D-18, D-25 / MT5D-08) — the picked live key on this account is
  // NOT working (`isWorkingHolder` false: inactive, or sync_status revoked,
  // sign_in_failed or error). A failing key never keeps the account slot, so the
  // connect is not refused: it is validated, created WITHOUT an identity and
  // then takes the slot through `swapAccountSlot`, which marks this key a
  // duplicate of the new one. DECIDED FIRST, before any strategy read, because
  // Q1 admits a working key even when the failing holder carries a strategy.
  // Carries the holder id and nothing else: a refusal never needs it and no
  // response body may echo it.
  | { kind: "failing_holder"; holderId: string }
  // 225 PR-2 review SF-M1 / IN-11 (orchestrator decision 2) — the same-login
  // `api_keys` read itself FAILED, so nothing is known about whether the owner
  // already holds this account. It is NOT `unresolved`: once the server-aware
  // index ships a null-server holder no longer collides, so proceeding on a read
  // fault could admit a second live same-owner key. The pre- and post-validation
  // fences answer a retryable 503 before any write. Carries nothing.
  | { kind: "read_failed" };

/** Phase 228 — one of the four same-account verdicts, with `rotate` present. */
type RotateVerdict = Extract<
  VenueIdentityResolution,
  { kind: "draft" | "connected" | "held" | "orphaned" }
> & { rotate: { keyId: string } };

const UNRESOLVED: VenueIdentityResolution = { kind: "unresolved" };

const HOLDER_LOG_LABEL = "strategies/create-with-key";

/** 161-05 / WIZERR-03 — the payload-free orphan answer, held once like UNRESOLVED. */
const ORPHANED: VenueIdentityResolution = { kind: "orphaned" };

/** 167.1.2 REVIEW WR-04 — the payload-free "another use holds it" answer. */
const HELD: VenueIdentityResolution = { kind: "held" };

async function resolveByVenueIdentity(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  exchangeNormalized: string,
  venueAccountId: string,
  // 225-07 (CONN-03, Q2): the normalised broker server, or null. Rides with the
  // login into the pick and is never logged or returned.
  venueServer: string | null,
  secrets: readonly unknown[],
  mode: PickMode,
): Promise<VenueIdentityResolution> {
  let liveKeyId: string | null = null;
  // Phase 228 (CONN-02) — the key the rotate leg may rewrite: set only for a
  // WORKING holder on the EXACT server tier (see `VenueIdentityResolution`).
  let rotateTarget: { keyId: string } | undefined;

  try {
    const admin = createAdminClient();
    // 225-07 — A LIST, NOT `.maybeSingle()`. Two live same-login keys on
    // different servers are legal once the server-aware index ships, and
    // `maybeSingle` errors on two rows. The owner, exchange, login and
    // `disconnected_at IS NULL` filters live in `readLiveSameLoginKeys`, which
    // makes the owner filter mandatory in its signature; the rest of the
    // docblock above (tenant boundary, live-scoped predicate) applies to it.
    const { rows, error: liveKeyErr } = await readLiveSameLoginKeys(admin, {
      userId,
      exchange: exchangeNormalized,
      venueAccountId,
    });

    if (liveKeyErr) {
      // FAIL CLOSED (225 PR-2 review SF-M1 / IN-11). This read is what refuses a
      // same-owner duplicate once the server-aware index ships, so a read fault
      // must not be read as "no holder". The callers answer a retryable 503
      // before any write; the race arm, which runs only after the index refused
      // the INSERT, keeps its refusal fall-through.
      // ⛔ The error is scrubbed WITH this request's secrets because a PostgREST
      // error can echo the filter values back — and one of those filter values
      // is the login. Per-request candidates are redacted regardless of length
      // (the MIN_REDACTABLE_SECRET_LENGTH floor applies to ENV candidates only),
      // so a 6-digit MT5 login is genuinely removed and not merely reported.
      console.error(
        "[strategies/create-with-key] venue-identity fence SELECT failed; refusing the submit (nothing was written):",
        scrubSeamError(liveKeyErr, secrets),
      );
      captureToSentry(liveKeyErr, {
        tags: { surface: "strategies-create-with-key", step: "holder-read" },
        secrets,
      });
      return { kind: "read_failed" };
    }

    // The server rule (Q2): an exact server first, then a null-server key; a
    // same-login key on a different server is not this account at the fence.
    const picked = pickSameAccountHolder(rows, venueServer, mode);
    if (picked === null) return UNRESOLVED;
    // D-18 / Q1: a holder that is not working never keeps the slot. Decided
    // BEFORE any strategy read, so a failing holder carrying a strategy is
    // still replaceable by a validated working key.
    if (!isWorkingHolder(picked)) {
      // 225 PR-2 round-3 decision 2 (WR-06) — PRE-ADMISSION: a composite member
      // that depends on the failing holder makes `swap_account_slot` refuse
      // (ACCOUNT_SLOT_COMPOSITE_DEPENDENT, F-2), every time. Say so now, before
      // the validation, the encrypt and the insert, instead of rolling back a
      // key that could never take the slot. `held` answers the venue-neutral
      // KEY_VENUE_ALREADY_CONNECTED. The predicate is the swap's own. A fault in
      // this read fails closed like the same-login read above.
      const { data: dependent, error: dependentErr } = await admin
        .from("api_keys")
        .select("id")
        .eq("user_id", userId)
        .eq("account_shared_with_api_key_id", picked.id)
        .eq("account_share_kind", "composite_member")
        .limit(1)
        .maybeSingle();
      if (dependentErr) {
        console.error(
          "[strategies/create-with-key] composite-dependent read failed; refusing the submit (nothing was written):",
          scrubSeamError(dependentErr, secrets),
        );
        captureToSentry(dependentErr, {
          tags: { surface: "strategies-create-with-key", step: "holder-read" },
          secrets,
        });
        return { kind: "read_failed" };
      }
      if (dependent) {
        return {
          kind: "held",
          holder: await readOwnAccountHolder(supabase, userId, picked.id, HOLDER_LOG_LABEL),
        };
      }
      return { kind: "failing_holder", holderId: picked.id };
    }
    liveKeyId = picked.id;
    // Phase 228 (CONN-02 server rule, founder amendment 2026-11-26): rotate in
    // place ONLY when the holder's stored server equals the typed, normalised
    // one. The null-server legacy tier keeps today's refusal: the seam probes
    // the server stored in the ciphertext, so a right password typed beside a
    // different broker's server would be written and reported "updated".
    if (picked.venue_server !== null && picked.venue_server === venueServer) {
      rotateTarget = { keyId: picked.id };
    }
  } catch (adminErr) {
    // `createAdminClient()` THROWS when SUPABASE_SERVICE_ROLE_KEY is absent.
    // A missing credential must not 500 a connect that would otherwise succeed:
    // the DB index is still the backstop, so the honest degradation is a dark
    // fence plus a loud log — never a failed submit.
    console.error(
      "[strategies/create-with-key] venue-identity fence unavailable; proceeding to RPC (DB index still dedups):",
      scrubSeamError(adminErr, secrets),
    );
    return UNRESOLVED;
  }

  if (!liveKeyId) return UNRESOLVED;

  const byStrategy = await resolveStrategiesForKey(
    supabase,
    userId,
    liveKeyId,
    secrets,
    "venue-identity",
  );
  // 225 PR-2 round-3 decision 3 (WR-07) — FAIL CLOSED PAST THIS POINT. A WORKING
  // holder is picked, so what uses it decides the answer (the caller's own
  // draft, a refusal, or none). A read fault on `strategies` or `strategy_keys`
  // must not read as "unresolved": the post-validation fence would then send
  // the INSERT on with the identity attached, and once the server-aware index
  // ships, a tier-2 holder no longer refuses it. `read_failed` answers 503
  // before any write. The race arm treats it like `unresolved`, as before.
  if (byStrategy.kind === "unresolved") return { kind: "read_failed" };
  const rotateField = rotateTarget ? { rotate: rotateTarget } : {};
  if (byStrategy.kind === "connected") {
    return {
      ...byStrategy,
      holder: await readOwnAccountHolder(supabase, userId, liveKeyId, HOLDER_LOG_LABEL),
      ...rotateField,
    };
  }
  if (byStrategy.kind === "draft") return { ...byStrategy, ...rotateField };
  if (byStrategy.kind !== "orphaned") return byStrategy;
  const otherUse = await resolveOtherKeyUse(supabase, userId, liveKeyId, secrets);
  if (otherUse.kind === "unresolved") return { kind: "read_failed" };
  if (otherUse.kind === "held" || otherUse.kind === "orphaned") {
    const holder = await readOwnAccountHolder(supabase, userId, liveKeyId, HOLDER_LOG_LABEL);
    return {
      ...otherUse,
      // Founder 2026-11-26: on KEY_ORPHANED the named key also carries its id,
      // so the wizard finishes setup ON it (the reuse arm) instead of linking
      // to `/strategies`. Only on a key holder, so a faulted holder read keeps
      // today's byte-identical body; and only for the orphan, never `held`.
      holder:
        otherUse.kind === "orphaned" && holder?.kind === "key"
          ? { ...holder, api_key_id: liveKeyId }
          : holder,
      ...rotateField,
    };
  }
  return otherUse;
}

/**
 * 167.1.2 REVIEW WR-04 — "NO STRATEGY ROW" IS NOT ALWAYS AN ORPHAN.
 *
 * `resolveStrategiesForKey` reads `strategies.api_key_id` only. A composite
 * member has no such row: it is linked through `strategy_keys`. Until 167.1.2
 * only an MT5 login reached this fence; now every ccxt venue that reports an
 * account id does, so a manager whose own composite member already reads the
 * account would have been told KEY_ORPHANED, which is false for it.
 *
 * One read on the user-scoped client (RLS plus the explicit owner filter, the
 * posture `resolveStrategiesForKey` states for its own reads): `strategy_keys`,
 * any composite membership of the key. A row → `held`. Empty → `orphaned`, as
 * before. ⛔ A faulted read → `unresolved`: it establishes neither claim
 * (Rule 12).
 *
 * ⛔ 167.1.2 REVIEW-R2 CR-01 — NEVER ADD A POLL-WRITTEN TABLE HERE. Round 1 also
 * read `allocator_holdings` and answered `held` on any row, as if a row proved
 * the allocator Exchanges page had connected the key. It proves only that the
 * daily poll ran: `enqueue_poll_allocator_positions_for_all_keys` polls EVERY
 * live key (no role filter, no strategy filter), and the handler writes
 * `allocator_id` = the key's owner. So every true orphan with a balance read as
 * `held` from its first poll on and lost KEY_ORPHANED, the one refusal that
 * names "Finish setup". The table's unique key also omits `api_key_id`, so its
 * `api_key_id` is whichever key on that venue wrote last. The read was removed.
 * A key connected on another page with no strategy is correctly an orphan: the
 * KEY_ORPHANED copy says so ("…or connected it on another page"), and "Finish
 * setup" adopts it through the reuse arm. `route.test.ts` pins the read set of
 * this path so a new table cannot re-enter it unnoticed.
 */
async function resolveOtherKeyUse(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  liveKeyId: string,
  secrets: readonly unknown[],
): Promise<VenueIdentityResolution> {
  const { data: member, error: memberErr } = await supabase
    .from("strategy_keys")
    .select("api_key_id")
    .eq("owner_id", userId)
    .eq("api_key_id", liveKeyId)
    .limit(1)
    .maybeSingle();
  if (memberErr) {
    console.error(
      "[strategies/create-with-key] venue-identity strategy_keys resolve failed:",
      scrubSeamError(memberErr, secrets),
      memberErr.code,
    );
    return UNRESOLVED;
  }
  return member ? HELD : ORPHANED;
}

/**
 * 162-05 / D-162-3 — THE TWO-READ ORPHAN DISCIPLINE, EXTRACTED SO THERE IS
 * EXACTLY ONE OF IT.
 *
 * This is `resolveByVenueIdentity`'s entire tail, moved verbatim: same two
 * reads, same filters, same ordering, same read-fault posture, same order of
 * evaluation. Nothing about the venue-identity fence's behaviour changes — the
 * only thing the split adds is a second CALLER, the `reuse_api_key_id` arm,
 * which already HOLDS the key id and therefore needs the strategies half
 * without the `api_keys` lookup that finds it.
 *
 * ⛔ IT WAS EXTRACTED RATHER THAN COPIED for the reason 153.6 exists: the
 * discrimination between `draft`, `connected` and `orphaned` is the thing this
 * plan's refusals turn on, and a second hand-written copy of it is a pair that
 * drifts. `create_wizard_strategy` stays byte-untouched in SQL for the mirror
 * of this reason (162-05-DECISION.md); here the cheaper honest move is one
 * implementation with two callers, because the reads are identical rather than
 * merely similar.
 *
 * `logLabel` names WHICH fence is reporting a dark read, so a persistent fault
 * on one arm is not attributed to the other.
 */
async function resolveStrategiesForKey(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  liveKeyId: string,
  secrets: readonly unknown[],
  logLabel: string,
): Promise<VenueIdentityResolution> {
  // ⭐ BACK ONTO THE USER-SCOPED CLIENT, DELIBERATELY. `strategies` has no
  // column-grant obstacle, so this read does not need the admin client — and
  // routing it through RLS means the row we hand back is provably the caller's
  // own even if the owner filter above were ever weakened. Defence in depth at
  // zero cost.
  //
  // ⭐ 154.1 REVIEW CR — `source` AND `status` ARE THE TWO FILTERS THIS READ WAS
  // MISSING, and every sibling reader of a wizard draft already carries both
  // (`strategies/draft/[id]/route.ts` applies them on its preflight AND again on
  // the DELETE, precisely so a TOCTOU flip cannot clobber a promoted strategy).
  // Without them, oldest-first ordering resolves a re-connect onto the user's
  // ALREADY-FINALIZED strategy and hands the wizard a non-draft to resume:
  // `finalize_wizard_strategy` then raises `invalid_parameter_value` on its
  // `v_current_status <> 'draft'` check, which is a 409 that a page refresh
  // re-runs identically — permanently wedged — while the manager path finalizes
  // 200 and silently discards the typed metadata. Both halves of that come from
  // ONE missing pair of filters, so they are added here rather than guarded for
  // downstream.
  //
  // ⛔ THE ORDERING STAYS OLDEST-FIRST and is now scoped to drafts. Oldest first:
  // `strategies.api_key_id` carries no UNIQUE, so if a row ever shares a key the
  // ORIGINAL is the one to continue with — and a fence that picked
  // non-deterministically would be untestable.
  // 225-05 / CONN-01: `name` rides the SAME read (no new query) so the venue
  // fence can name the draft it refuses on.
  const { data: draftRow, error: draftRowErr } = await supabase
    .from("strategies")
    .select("id, name")
    .eq("user_id", userId)
    .eq("api_key_id", liveKeyId)
    .eq("source", "wizard")
    .eq("status", "draft")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (draftRowErr) {
    console.error(
      // ⚠️ THE LABEL IS INTERPOLATED, NOT HARD-CODED, since 162-05 gave this
      // resolver a SECOND caller. A dark read on the reuse arm logging
      // "venue-identity" would send the next debugger to the wrong fence — and
      // the two arms answer an `unresolved` differently (that one falls through
      // to the RPC, this one refuses), so which fence went dark is the first
      // thing a reader needs.
      `[strategies/create-with-key] ${logLabel} strategy resolve failed:`,
      scrubSeamError(draftRowErr, secrets),
      draftRowErr.code,
    );
    return UNRESOLVED;
  }

  if (draftRow?.id) {
    // 225 PR-2 review WR-02: the draft's `wizard_session_id`, so the
    // post-validation resolve can recognise the caller's own draft. Phase 305
    // (2026-12-23): its own service-role read, because client roles are not to
    // need SELECT on that column. RLS does not apply to it, so the user_id
    // filter must stay. A failed read, or a row gone since the read above,
    // answers UNRESOLVED like the draft read's own fault.
    const { data: sessionRow, error: sessionErr } = await createAdminClient()
      .from("strategies")
      .select("wizard_session_id")
      .eq("id", draftRow.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (sessionErr) {
      console.error(
        `[strategies/create-with-key] ${logLabel} draft session read failed:`,
        scrubSeamError(sessionErr, secrets),
        sessionErr.code,
      );
      return UNRESOLVED;
    }
    if (!sessionRow) {
      console.error(`[strategies/create-with-key] ${logLabel} draft session read found no row`);
      return UNRESOLVED;
    }
    return {
      kind: "draft",
      strategy_id: draftRow.id,
      api_key_id: liveKeyId,
      // Same shape guard as the `connected` member below: a non-string, or a
      // blank one, is "no name" rather than a stringified surprise in copy.
      strategyName:
        typeof draftRow.name === "string" && draftRow.name.trim().length > 0
          ? draftRow.name.trim()
          : null,
      wizardSessionId:
        typeof sessionRow.wizard_session_id === "string"
          ? sessionRow.wizard_session_id
          : null,
    };
  }

  // ⭐ NO DRAFT IS NOT YET AN ANSWER. Two very different situations reach this
  // line and the caller must be able to tell them apart:
  //   · nothing hangs off the key at all (an orphan, e.g. its draft was
  //     deleted) — 161-05 / WIZERR-03 now gives this its OWN answer. It used to
  //     read "fall through, let the RPC's INSERT trip the index and let the
  //     23505 arm answer", and that arm answered `DRAFT_ALREADY_EXISTS` — a
  //     sentence the empty draft read directly above has just DISPROVED;
  //   · a strategy DOES hold this account and has simply left `draft` — the case
  //     the filters above just started excluding, and the one that must be
  //     refused with a sentence that is true.
  // Collapsing them here is exactly the defect being closed, one level down.
  //
  // ⛔ NO `status`/`source` FILTER ON THIS READ, deliberately: it exists to
  // observe the rows the draft read cannot see. `name` is on the caller's own
  // row through RLS + the explicit owner filter, and it is the ONLY column that
  // leaves this function for the browser.
  const { data: ownerRow, error: ownerRowErr } = await supabase
    .from("strategies")
    .select("id, name")
    .eq("user_id", userId)
    .eq("api_key_id", liveKeyId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (ownerRowErr) {
    // Same posture as every other read fault here: we cannot tell which of the
    // two situations we are in, so we claim neither (Rule 12).
    console.error(
      `[strategies/create-with-key] ${logLabel} owner resolve failed:`,
      scrubSeamError(ownerRowErr, secrets),
      ownerRowErr.code,
    );
    return UNRESOLVED;
  }

  // 161-05 / WIZERR-03 — BOTH READS SUCCEEDED AND BOTH CAME BACK EMPTY, so this
  // is a MEASUREMENT and not an absence of one: a live key with no draft and no
  // strategy of any status behind it. ⛔ Reached only past the two `ownerRowErr`
  // / `draftRowErr` returns above, which is what keeps `orphaned` an observation
  // rather than a guess.
  if (!ownerRow?.id) return ORPHANED;

  return {
    kind: "connected",
    // `strategies.name` is NOT NULL at the database, so the guard is about the
    // SHAPE we were handed rather than about the column: a non-string here means
    // the read drifted, and a name we cannot vouch for must become "no name"
    // rather than a stringified surprise in user-facing copy.
    strategyName: typeof ownerRow.name === "string" ? ownerRow.name : null,
  };
}

/**
 * 154.1 / WIZCONT-02 review CR — THE ONE REFUSAL BODY, built once for BOTH arms.
 *
 * `resolveByVenueIdentity` is consulted twice (the pre-RPC fence and the 23505
 * race arm), so its `connected` answer has two emitting sites. TWIN-8 is this
 * file's own record of what happens when one 23505 fact grows a second meaning
 * and only one copy learns about it, so the body lives in one function and the
 * arms call it.
 *
 * ⛔ `strategy_name` IS OMITTED, NOT NULLED, when there is no name. The wire then
 * carries exactly what a pre-154.1 error body carried, and the client's
 * "absence means we were not told" rule (`WizardErrorContext.strategyName`) is a
 * property of the request rather than of a serializer dropping `null`.
 *
 * ⛔ AND THE VENUE ACCOUNT ID NEVER APPEARS HERE. It is not a parameter of this
 * function, which is the structural reason rather than a promise (T-154-06-C).
 */
function venueAlreadyConnectedResponse(
  strategyName: string | null,
  holder?: AccountHolder | null,
  secretOutcome?: KeySecretOutcome | null,
): NextResponse {
  // Built above the literal so the emitter stays inside the invariant scanner's
  // `error:` window (`wizardErrors.invariant.test.ts`, EMITTER_BODY_MAX_CHARS).
  // `strategy_name` first, then the caller's OWN strategy named and linked
  // (`own-account-holder.ts`), then (Phase 228) the caller's OWN password
  // outcome, last, and absent unless the rotate leg answered.
  const extra = {
    ...(strategyName === null ? {} : { strategy_name: strategyName }),
    ...holderField(holder),
    ...keySecretField(secretOutcome),
  };
  return NextResponse.json(
    {
      code: "VENUE_ALREADY_CONNECTED",
      error: "This account is already connected to an existing strategy.",
      ...extra,
    },
    { status: 409, headers: NO_STORE_HEADERS },
  );
}

/**
 * 225-05 / CONN-01 (founder D-23, "Say so") — THE ONE REFUSAL BODY FOR "THIS
 * ACCOUNT IS ALREADY IN ONE OF YOUR OWN UNFINISHED DRAFTS", built once for BOTH
 * emitting arms (the MT5 pre-validation fence and the 23505 venue-identity race
 * arm). Two copies of one body is how TWIN-8 happened.
 *
 * It replaced a silent `200 deduped` that handed the wizard the OTHER draft's
 * ids and dropped the key the user had just typed, which the user could not
 * explain. The new key is never stored on this path.
 *
 * ⛔ WHY NOT AN EXISTING CODE. `DRAFT_ALREADY_EXISTS` is the SAME-session
 * collision, and its remedies (resume, start fresh) act on THIS wizard
 * session's draft. The draft that holds the account is a DIFFERENT session's,
 * so those remedies would act on the wrong row. `VENUE_ALREADY_CONNECTED` says
 * the account is held by a connected strategy, which is false for a draft.
 *
 * ⛔ CORRECTED 2026-11-26 (Phase 228): the sentence below is kept as lineage and
 * is no longer literally true. This builder now takes the caller's OWN holder
 * and, from the rotate leg, the caller's OWN password outcome (`key_secret`).
 * It still takes NO IDENTITY: no login, server, key id or password can reach
 * it, which is the property the sentence below was written to guarantee.
 *
 * ⛔ IT TAKES NO IDENTITY PARAMETER, so the login, the server and every id are
 * structurally unable to leak through it (T-154-06-C / T-225-14). The only value
 * it carries is the caller's OWN draft's name (owner-scoped read), and that is
 * OMITTED, not nulled, when blank: the wizard then renders the unnamed
 * sentence, never empty quotes. `code` FIRST, as a literal, the order the
 * invariant scanner and the route's byte-pin read.
 */
function venueDraftInProgressResponse(
  draftName: string | null,
  secretOutcome?: KeySecretOutcome | null,
): NextResponse {
  const name = typeof draftName === "string" ? draftName.trim() : "";
  // Built above the literal (scanner window). Byte-identical to the pre-228
  // body when no outcome is passed (`keySecretField(undefined)` is `{}`).
  const extra = {
    ...(name.length === 0 ? {} : { strategy_name: name }),
    ...keySecretField(secretOutcome),
  };
  return NextResponse.json(
    {
      code: "VENUE_DRAFT_IN_PROGRESS",
      error: "This account is already in one of your unfinished drafts.",
      ...extra,
    },
    { status: 409, headers: NO_STORE_HEADERS },
  );
}

/**
 * 212-03 / SC5 — the KEY_ORPHANED 409, held ONCE and called from both emitting
 * sites: the pre-validation fence (MT5, identity known before `validateKey`)
 * and the 23505 race arm (ccxt venues and any race, identity known only after
 * validation). Same shape as `venueAlreadyConnectedResponse`, for the same
 * reason: two copies of one body is how TWIN-8 happened.
 *
 * ⛔ CORRECTED 2026-11-26 (Phase 228): the sentence below is kept as lineage and
 * is no longer literally true. This builder now takes the caller's OWN holder
 * and, from the rotate leg, the caller's OWN password outcome (`key_secret`).
 * It still takes NO IDENTITY: no login, server, key id or password can reach
 * it, which is the property the sentence below was written to guarantee.
 * ⛔ CORRECTED 2026-11-26 (founder, finish setup in place): "no key id" is no
 * longer true. A key holder now carries the caller's OWN stored key's uuid
 * (`api_key_id`, set in `resolveByVenueIdentity`), so the wizard can finish
 * setup on that key through the reuse arm. Still no login, server or password:
 * the venue identity never reaches this builder.
 *
 * ⛔ IT TAKES NO PARAMETERS, WHICH IS THE STRUCTURAL REASON NO VENUE ID CAN
 * LEAK INTO IT (T-154-06-C / T-212-04). `code` FIRST, as a literal: the order
 * the invariant scanner and the byte-pin in `route.test.ts` both read.
 */
function keyOrphanedResponse(
  holder?: AccountHolder | null,
  secretOutcome?: KeySecretOutcome | null,
): NextResponse {
  // The caller's OWN stored key: nickname, date added, the page where it is
  // listed and (2026-11-26) its own uuid (`own-account-holder.ts`). Not the venue
  // identity: no login or server rides it. Built above the literal to keep the emitter inside the scanner's
  // `error:` window. Phase 228: plus the caller's OWN password outcome, when the
  // rotate leg answered.
  const extra = { ...holderField(holder), ...keySecretField(secretOutcome) };
  return NextResponse.json(
    {
      code: "KEY_ORPHANED",
      error: "This key is already stored, but no strategy uses it.",
      ...extra,
    },
    { status: 409, headers: NO_STORE_HEADERS },
  );
}

/**
 * 225-11 (TWIN-8 one-builder rule) — THE ONE `KEY_VENUE_ALREADY_CONNECTED` BODY,
 * built once for ALL THREE arms that answer it: the post-validation `held` arm,
 * and the race arm's `held` and `failing_holder` answers. It used to be written
 * inline in the race arm (167.1.2 REVIEW WR-04) and plan 07 left `failing_holder`
 * sharing that one literal; two or three copies of one body is how TWIN-8
 * happened, so there is exactly one.
 *
 * The code is the venue-neutral refusal whose copy is true for a key held only
 * through a composite (`held`), and for the interim case where the login-only
 * index refused a connect beside a failing key on a DIFFERENT server. It is the
 * same body `keys/validate-and-encrypt` answers.
 *
 * ⛔ CORRECTED 2026-11-26 (Phase 228): the sentence below is kept as lineage and
 * is no longer literally true. This builder now takes the caller's OWN holder
 * and, from the rotate leg, the caller's OWN password outcome (`key_secret`).
 * It still takes NO IDENTITY: no login, server, key id or password can reach
 * it, which is the property the sentence below was written to guarantee.
 *
 * ⛔ IT TAKES NO PARAMETERS, WHICH IS THE STRUCTURAL REASON NO LOGIN, SERVER OR
 * KEY ID CAN LEAK INTO IT (T-154-06-C). `code` FIRST, as a literal, the order the
 * invariant scanner and the byte-pin in `route.test.ts` both read; the sentence
 * is the pre-existing one, verbatim.
 */
function keyVenueAlreadyConnectedResponse(
  holder?: AccountHolder | null,
  secretOutcome?: KeySecretOutcome | null,
): NextResponse {
  // The caller's OWN existing strategy or key (`own-account-holder.ts`), built
  // above the literal to keep the emitter inside the scanner's `error:` window.
  // Phase 228: plus the caller's OWN password outcome, when the rotate leg
  // answered.
  const extra = { ...holderField(holder), ...keySecretField(secretOutcome) };
  return NextResponse.json(
    {
      code: "KEY_VENUE_ALREADY_CONNECTED",
      error:
        "This exchange account is already connected on your account. Use the key you already have, or disconnect it first.",
      ...extra,
    },
    { status: 409, headers: NO_STORE_HEADERS },
  );
}

/**
 * 225 PR-2 review SF-M1 / IN-11 — THE ONE "WE COULD NOT CHECK THIS ACCOUNT" BODY,
 * answered by the pre- and post-validation fences when the same-login read
 * failed. 503, retryable, and returned before any write. `UNKNOWN` is the
 * recoverable catch-all the wizard already maps; no new code is minted. It takes
 * no parameters, so no login, server or id can leak into it.
 */
function holderReadFailedResponse(): NextResponse {
  return NextResponse.json(
    {
      code: "UNKNOWN",
      error: "We could not check whether this account is already connected. Please try again.",
    },
    { status: 503, headers: NO_STORE_HEADERS },
  );
}

/**
 * Phase 228 (CONN-02) — THE ROTATE LEG'S ANSWER FOR A WRITE IT CANNOT CONFIRM.
 *
 * The seam accepted the new password but the owner-scoped UPDATE did not land
 * (a write fault, zero matched rows, a venue-identity collision). The stored key
 * may or may not hold the new password, so the one thing this route must never
 * say is `updated` (P-228-03-01). `UNKNOWN` is the recoverable catch-all the
 * wizard already maps, and 500 is its status; no new code is minted. It takes no
 * parameters, so no login, server, id or password can leak into it. `code`
 * FIRST, as a literal.
 */
function keySecretNotConfirmedResponse(): NextResponse {
  return NextResponse.json(
    {
      code: "UNKNOWN",
      error: "We could not confirm that the new password was saved. Please try again.",
    },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}

/**
 * Phase 228 (CONN-02) — THE ROTATE LEG'S ONE REFUSAL SWITCH. The rotate leg
 * answers with the SAME refusal the arm gave before this phase (same code, same
 * body, same 409) plus `key_secret` when it has an outcome to report, so the
 * four builders stay the only emitters (TWIN-8) and the switch lives here once
 * instead of at each of the leg's exits. `outcome` is the caller's own
 * password outcome (or absent: "today's answer, nothing written").
 */
function rotateArmRefusal(
  verdict: RotateVerdict,
  outcome?: KeySecretOutcome | null,
): NextResponse {
  switch (verdict.kind) {
    case "draft":
      return venueDraftInProgressResponse(verdict.strategyName, outcome);
    case "connected":
      return venueAlreadyConnectedResponse(verdict.strategyName, verdict.holder, outcome);
    case "orphaned":
      return keyOrphanedResponse(verdict.holder, outcome);
    case "held":
      return keyVenueAlreadyConnectedResponse(verdict.holder, outcome);
  }
}

/**
 * ── 162-05 / D-162-3 — THE USE-EXISTING-KEY ARM ────────────────────────────
 *
 * WHAT IT CLOSES. `my-strategies` renders an orphaned key as a "No strategy
 * yet" row whose only control is "Finish setup →", which reopens this wizard
 * and lands on `KEY_ORPHANED` — a refusal whose own copy has to tell the user
 * that releasing the stored key is not something they can do from any page we
 * ship. That is an unwinnable loop, measured, and this arm is the write that
 * ends it: the user's OWN orphaned key becomes a draft strategy with zero
 * re-entered credentials.
 *
 * ⛔ CORRECTED 2026-11-14 (Phase 213 decision (b)): "releasing the stored key is
 * not something they can do from any page we ship" no longer holds. The
 * `/strategies` "No strategy yet" row now offers Disconnect, which keeps the
 * `api_keys` row and sets `disconnected_at`, and `resolveByVenueIdentity`'s
 * `.is("disconnected_at", null)` filter then stops seeing it, so the account can
 * be connected again (`route.test.ts`, "the way out opens"). The sentence above
 * is kept as lineage.
 *
 * ⛔ CREDENTIAL FIELDS ARE IGNORED HERE, AND THAT IS THE POINT. Nothing is
 * validated against a venue, nothing is encrypted, nothing touches `api_keys`.
 * The request carries SELECTION INTENT (which stored key) and nothing else, so
 * this arm returns before `validateKey`/`encryptKey` are even reachable and
 * spends neither seam budget. It is therefore also the one arm in this file
 * with no secrets to scrub.
 *
 * ⭐ THE TENANT BOUNDARY, IN THREE LAYERS — cross-tenant reuse (T-162-05-A,
 * high) needs all three to fail at once:
 *   1. `.eq("user_id", user.id)` on the ADMIN re-select. The admin client
 *      BYPASSES RLS, so tenant scoping there IS this filter and nothing else,
 *      and the value comes from `withAuth`'s server-side session — NEVER from
 *      the request body, which carries only the key id. This is the same
 *      sentence `resolveByVenueIdentity` states about its own filter, and it is
 *      load-bearing in the same way. `route.test.ts` pins it structurally and
 *      that pin was witnessed RED against the neutered filter.
 *   2. The USER-SCOPED re-read of the same row. `id`, `user_id` and
 *      `disconnected_at` are all on the `api_keys` column-SELECT allowlist
 *      (20260410225608 + 20260422101911), so unlike the venue-identity read
 *      this one CAN run — verified at HEAD before the layer was claimed rather
 *      than assumed. Routed through RLS, it proves the row is the caller's own
 *      even if layer 1 were weakened.
 *      ⛔ AND IT FAILS CLOSED. If that read faults we refuse: a security layer
 *      that cannot run must not be silently dropped, which is the difference
 *      between defence in depth and a dead read dressed as one.
 *   3. The in-RPC ownership assertion (`api_keys.user_id = p_user_id AND
 *      disconnected_at IS NULL`), SQL-gated by
 *      supabase/tests/test_create_wizard_strategy_for_key.sql.
 *
 * ⛔ THE CEILING IS UNCHANGED AND IS NOT CLOSED HERE: any server route holding
 * `createAdminClient()` can pass any uid. Standing service_role trust boundary
 * (ADR-0001/ADR-0003), accepted as T-162-05-E and documented in the migration
 * header. Never read the three layers above as "the uid cannot be forged".
 *
 * ⭐ THE SUCCESS ENVELOPE IS THE RESOLVER'S DRAFT ARM, DELIBERATELY —
 * `{ ok, strategy_id, api_key_id }`, the shape a resumable draft already
 * answers with. That is the contract plan 162-06's client consumes, and it is
 * what lets the client reduce the whole orphan population to the draft-resume
 * path it already implements instead of learning a second one.
 */
async function handleReuseExistingKey(
  user: User,
  reuseKeyId: unknown,
  wizardSessionId: unknown,
): Promise<NextResponse> {
  // ⛔ ONE GUARD FOR BOTH FIELDS, and it is about OUR REQUEST SHAPE rather than
  // about the user's key — which is why it may not wear a `KEY_*` verdict that
  // blames a credential. `wizard_session_id` is required on this arm exactly as
  // it is on the credential arm: the draft it mints is a wizard draft like any
  // other, and omitting it would leave the F6 fence and every downstream
  // session-keyed reader looking at a NULL.
  //
  // ⭐ 164.2-04 / criterion 4 — THE CONTRADICTION THE PARAGRAPH ABOVE DESCRIBED
  // IS CLOSED. This guard answered `KEY_MISSING_REQUIRED_FIELD` for two phases
  // while its own comment said it may not, and the copy that reached the reader
  // was "One of the required fields is empty." on the one screen in the wizard
  // that paints no fields at all. 162-06 review split that entry's BULLETS by
  // `fixRequires` and recorded in the entry itself that `fixRequires` gates
  // `fix[]` and nothing else, so the title and cause kept lying and the whole
  // fix belonged HERE. `PRESELECT_REQUEST_INVALID` is that fix: it names OUR
  // request, no field, no credential and no exchange.
  //
  // ⚠️ `code` FIRST, as a LITERAL — the shape `wizardErrors.invariant.test.ts`'s
  // scanner requires. This site IS inside that route's derived 400 population,
  // so the substitution moved `EXPECTED_SPLIT_CODES` (5 → 6) while
  // `expectedSites` stayed 13: one refusal, one sentence, same site.
  if (!isUuid(wizardSessionId) || !isUuid(reuseKeyId)) {
    return NextResponse.json(
      { code: "PRESELECT_REQUEST_INVALID", error: "wizard_session_id and reuse_api_key_id must be uuids" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // Limiter AFTER shape validation, so a malformed request does not burn one of
  // the caller's own tokens (B15 ordering: auth → validate → limit), and
  // through the chokepoint so a limiter misconfiguration answers 503 rather
  // than the 429 below.
  //
  // ⭐ 164.2-04 / criterion 4b — THE 429 NO LONGER BLAMES THE EXCHANGE EITHER.
  // See the credential arm's twin (the `THIS IS THE SHARPEST SITE IN THE CLASS`
  // block) for the full reasoning; both arms moved in the same commit because
  // they are the same bucket.
  const rl = await checkLimit(
    userActionLimiter,
    `strategies-create-with-key:${user.id}`,
  );
  if (!rl.success) {
    return rateLimitDenyJson(rl, {
      headers: NO_STORE_HEADERS,
      throttledBody: { code: "RATE_LIMITED", error: "Too many requests" },
      misconfiguredBody: {
        code: "SEAM_MISCONFIGURED",
        error: "Rate limiter unavailable",
      },
    });
  }

  const supabase = await createClient();

  // ── LAYER 1: the admin re-select. FAIL-HARD, unlike the venue-identity
  // fence's read: that one degrades to a dark fence because the DB index is
  // still a backstop for the duplicate it prevents, and there is no equivalent
  // backstop for an ownership decision. A missing service-role credential here
  // means we cannot establish ownership at all, so nothing may be written.
  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (adminErr) {
    console.error(
      "[strategies/create-with-key] no service-role credential for the reuse arm; refusing (nothing was written):",
      scrubSeamError(adminErr),
    );
    return NextResponse.json(
      { code: "SEAM_MISCONFIGURED", error: "Service credential unavailable" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const { data: adminKey, error: adminKeyErr } = await admin
    .from("api_keys")
    .select("id")
    .eq("id", reuseKeyId)
    // ⛔ THE TENANT BOUNDARY. The admin client bypasses RLS; this filter and
    // nothing else scopes the read, and its value is the withAuth session uid.
    .eq("user_id", user.id)
    // Mirrors the venue fence's predicate and the RPC's own assertion: a
    // soft-disconnected key is skipped by every cron dispatcher, so a draft
    // minted over one would silently never sync.
    .is("disconnected_at", null)
    .maybeSingle();

  if (adminKeyErr) {
    console.error(
      "[strategies/create-with-key] reuse arm key re-select failed; refusing (nothing was written):",
      scrubSeamError(adminKeyErr),
      adminKeyErr.code,
    );
    return NextResponse.json(
      { code: "UNKNOWN", error: "Could not create draft strategy" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // ── LAYER 2: the same row, through RLS. See the docblock — this read is live
  // (the three columns it references are all granted) and it fails CLOSED.
  const { data: ownedKey, error: ownedKeyErr } = await supabase
    .from("api_keys")
    .select("id")
    .eq("id", reuseKeyId)
    .eq("user_id", user.id)
    .is("disconnected_at", null)
    .maybeSingle();

  if (ownedKeyErr) {
    console.error(
      "[strategies/create-with-key] reuse arm user-scoped ownership re-read failed; refusing (nothing was written):",
      scrubSeamError(ownedKeyErr),
      ownedKeyErr.code,
    );
    return NextResponse.json(
      { code: "UNKNOWN", error: "Could not create draft strategy" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // ⛔ ONE REFUSAL FOR "not yours", "gone" AND "disconnected". Distinguishing
  // them would publish an ownership oracle for key ids, and the remedy is the
  // same in all three cases: the stored key named by this request is not a live
  // key of the caller's, so there is nothing to reuse.
  if (!adminKey?.id || !ownedKey?.id) {
    return NextResponse.json(
      { code: "KEY_REUSE_UNAVAILABLE", error: "That stored key is not available to reuse." },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  // ── the two-read orphan discipline, through the SAME resolver the venue
  // fence uses. `orphaned` is a MEASUREMENT (both reads succeeded, both empty),
  // never the absence of one — which is why a read fault answers `unresolved`
  // and is refused below rather than being treated as "nothing holds this key".
  const held = await resolveStrategiesForKey(
    supabase,
    user.id,
    adminKey.id,
    [],
    "reuse-existing-key",
  );

  if (held.kind === "draft") {
    // Already finished once — the idempotent answer, and the same envelope the
    // fresh mint below returns. `deduped` marks the arm the user cannot
    // otherwise explain, exactly as the venue fence uses it.
    return NextResponse.json(
      {
        ok: true,
        strategy_id: held.strategy_id,
        api_key_id: held.api_key_id,
        deduped: true,
      },
      { headers: NO_STORE_HEADERS },
    );
  }
  if (held.kind === "connected") {
    // ⭐ THE INCUMBENT CODE, NOT A NEW ONE. "This account is already connected
    // to an existing strategy" is true clause for clause here, and its remedy
    // (open the strategy that already uses it) is reachable — which is exactly
    // what `KEY_ORPHANED`'s docblock records as the test for reusing it.
    return venueAlreadyConnectedResponse(
      held.strategyName,
      await readOwnAccountHolder(supabase, user.id, adminKey.id, HOLDER_LOG_LABEL),
    );
  }
  if (held.kind === "unresolved") {
    // A read faulted, so we could not establish that nothing holds this key —
    // and this arm is about to WRITE on that basis. Refuse. (Rule 12: the
    // venue fence may fall through on a dark read because the DB index still
    // dedups; there is no index that refuses a second strategy over a key.)
    return NextResponse.json(
      { code: "UNKNOWN", error: "Could not create draft strategy" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // ── LAYER 3: the writer. Same fail-LOUD posture as the credential arm's
  // `rpcAdmin`: the write has no fallback, and routing it onto the user-scoped
  // client is the door Phase 156 closed.
  // @audit-skip: wizard draft — create_wizard_strategy_for_key writes a draft
  // strategy that is NOT user-visible until finalize, which is where the
  // user-visible creation is audited (mirrors the create_wizard_strategy skip
  // above; audit-2026-05-07 P692 + ADR-0023).
  const { data, error } = await admin.rpc("create_wizard_strategy_for_key", {
    p_user_id: user.id,
    p_api_key_id: adminKey.id,
    p_placeholder_name: pickPlaceholderCodename(),
    p_wizard_session_id: wizardSessionId,
  } as never);

  if (error) {
    console.error(
      "[strategies/create-with-key] reuse arm RPC error:",
      scrubSeamError(error),
      error.code,
    );
    // ⛔ SQLSTATE, NEVER THE MESSAGE. The three refusals the function raises are
    // discriminated by ERRCODE because a message is prose that a later edit
    // reformats silently — the same reason `pgConstraintName` exists in this
    // file rather than a substring match.
    if (error.code === "P0002") {
      // no_data_found — the row stopped being a live key of the caller's
      // between our reads and the write (TOCTOU), or the uid/key pair never
      // matched. Same answer as the pre-RPC refusal.
      return NextResponse.json(
        { code: "KEY_REUSE_UNAVAILABLE", error: "That stored key is not available to reuse." },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }
    if (error.code === "55006") {
      // object_in_use — something acquired the key between our read and the
      // write, OR it is a composite member, which the two-read resolver cannot
      // see (it reads `strategies.api_key_id`, and a composite links through
      // `strategy_keys`). The name is not ours to hand back here, and the code's
      // copy already omits it when absent.
      return venueAlreadyConnectedResponse(null);
    }
    if (error.code === "23505") {
      // The wizard-session fence — `strategies_user_wizard_session_source_uniq`
      // (20260728120000:167), a UNIQUE over (user_id, wizard_session_id, source)
      // WHERE wizard_session_id IS NOT NULL.
      //
      // ⭐ 164.2-04 / criterion 5 — TWO DIFFERENT FAILURES SHARED ONE SENTENCE,
      // AND THE SENTENCE WAS TRUE OF ONLY ONE OF THEM. `DRAFT_ALREADY_EXISTS`
      // says "A draft strategy with the same API key is already in progress",
      // but the index that fired says nothing whatever about which key the
      // colliding row holds. `src/lib/wizard/localStorage.ts` restores ONE
      // wizard-session token across sources and drafts, so the row we collide
      // with is routinely a draft over a DIFFERENT key of this caller's — and
      // the reader was then sent to look for a draft of the key they had just
      // picked, which does not exist. So: READ which key the colliding draft
      // actually holds, and answer the sentence that is true.
      //
      // ⛔ THIS IS THE COPY HALF ONLY. Both branches still answer 409 and the
      // caller still cannot proceed with the key they chose. Minting a fresh
      // session id, or re-resolving onto the draft this read just found, is the
      // FUNCTIONAL fix and belongs to Phase 164.2.1 SESSIONID-FENCE. Do not
      // grow this branch into it.
      //
      // ⚠️ THE READ IS DELIBERATELY NARROW (T-164.2-06). It is scoped by
      // `user_id = user.id`, so it can only ever see the caller's own row, and
      // it selects `api_key_id` ALONE — which is compared here and never put on
      // the wire. Neither response body carries a key id, a strategy id or a
      // name. `source` is pinned to 'wizard' because that is the literal
      // `create_wizard_strategy_for_key` INSERTs (20260826130000:241) and it is
      // the third column of the index; omitting it would read a CSV-path row
      // and compare the wrong draft.
      //
      // ⭐ THE OUTCOME IS ONE BOOLEAN; THE CAUSE IS NOT. `collidingReadFaulted`
      // is what the copy decision needs, but it collapses three DIFFERENT
      // operational facts — an RLS/permission refusal, a transient PostgREST
      // 5xx, and "the row simply is not there" — into one bit. An operator
      // reading only "an UNREADABLE key" cannot tell which happened, and
      // "no row found immediately after a 23505 fired" is itself a surprising
      // state that deserves its own line. So the REASON is recorded beside the
      // flag and logged: a genuine fault at `console.error`, the no-row case as
      // a warn alongside the copy decision it produced.
      //
      // ⛔ THE REASON IS FOR THE LOG ONLY. Neither the code, the message nor
      // the no-row fact may reach the response body (T-164.2-06) — both 409
      // bodies below are unchanged and still carry no key id and no cause.
      let collidingKeyId: string | null = null;
      let collidingReadFaulted = false;
      let collidingReadReason: string | null = null;
      let collidingReadFault: unknown = null;
      try {
        const { data: colliding, error: collidingError } = await admin
          .from("strategies")
          .select("api_key_id")
          .eq("user_id", user.id)
          .eq("wizard_session_id", wizardSessionId)
          .eq("source", "wizard")
          .maybeSingle();
        if (collidingError) {
          collidingReadFaulted = true;
          collidingReadFault = collidingError;
          collidingReadReason = `read-error:${collidingError.code ?? "no-code"}`;
        } else if (!colliding) {
          // Separated deliberately: the read SUCCEEDED and found nothing, one
          // statement after the unique index said something was there.
          collidingReadFaulted = true;
          collidingReadReason = "no-row";
        } else {
          collidingKeyId = (colliding as { api_key_id: string | null }).api_key_id;
        }
      } catch (collidingThrown) {
        collidingReadFaulted = true;
        collidingReadFault = collidingThrown;
        collidingReadReason = "threw";
      }

      if (collidingReadFault !== null) {
        console.error(
          "[strategies/create-with-key] reuse arm 23505: the colliding-draft " +
            `read FAULTED (${collidingReadReason}); falling back to the ` +
            "session sentence:",
          scrubSeamError(collidingReadFault),
        );
      }

      // ⭐ A DARK READ FALLS TO THE SESSION SENTENCE, NOT TO THE KEY ONE, and
      // that is the fail-safe direction rather than an arbitrary default: the
      // session collision is the constraint that DID fire, so that sentence is
      // established with or without this read. "the same API key" is the claim
      // that needs the read, so it is the one that may not be made without it.
      if (!collidingReadFaulted && collidingKeyId === adminKey.id) {
        console.warn(
          "[strategies/create-with-key] reuse arm 23505: colliding draft holds " +
            "the SAME key — DRAFT_ALREADY_EXISTS",
          { wizard_session_id: wizardSessionId, colliding_read: "ok" },
        );
        return NextResponse.json(
          { code: "DRAFT_ALREADY_EXISTS", error: "A wizard session with this key is already in progress." },
          { status: 409, headers: NO_STORE_HEADERS },
        );
      }
      console.warn(
        "[strategies/create-with-key] reuse arm 23505: colliding draft is over " +
          (collidingReadFaulted ? "an UNREADABLE key" : "a DIFFERENT key") +
          " — DRAFT_SESSION_COLLISION",
        {
          wizard_session_id: wizardSessionId,
          colliding_read: collidingReadReason ?? "ok",
        },
      );
      return NextResponse.json(
        { code: "DRAFT_SESSION_COLLISION", error: "A draft from an earlier wizard session is still open." },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }
    if (error.code === "42501") {
      return NextResponse.json(
        { code: "UNKNOWN", error: "Permission denied. Please sign out and back in." },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }
    captureToSentry(error, {
      tags: { surface: "strategies-create-with-key", step: "reuse-rpc-error" },
      extra: { pg_code: error.code },
    });
    return NextResponse.json(
      { code: "UNKNOWN", error: "Could not create draft strategy" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.strategy_id || !row?.api_key_id) {
    captureToSentry(
      new Error("create-with-key: create_wizard_strategy_for_key succeeded with no usable row"),
      {
        tags: { surface: "strategies-create-with-key", step: "reuse-rpc-contract" },
        extra: {
          row_present: row !== null && row !== undefined,
          has_strategy_id: Boolean(row?.strategy_id),
          has_api_key_id: Boolean(row?.api_key_id),
        },
      },
    );
    return NextResponse.json(
      { code: "UNKNOWN", error: "RPC returned no rows" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  // ⚠️ F2 RESIDUAL (Phase 213): the RPC's internal replay returns the same
  // (strategy_id, api_key_id) shape as a fresh mint, so no `deduped` can be set
  // here without a RETURNS TABLE change (a migration, out of scope). Reachable
  // only on an F6 read fault or a true concurrent double-submit of one session.
  return NextResponse.json(
    { ok: true, strategy_id: row.strategy_id, api_key_id: row.api_key_id },
    { headers: NO_STORE_HEADERS },
  );
}

export const POST = withAuth(async (req: NextRequest, user: User) => {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { code: "KEY_MISSING_REQUIRED_FIELD", error: "Invalid request body" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const {
    exchange,
    api_key,
    api_secret,
    passphrase,
    label,
    wizard_session_id,
    reuse_api_key_id,
  } = body as Record<string, unknown>;

  // 162-05 / D-162-3 — the use-existing-key arm branches HERE, before every
  // credential-shape guard below it, because it carries no credentials to
  // shape-check. Presence of the field is the whole discriminator: absent →
  // the credential path is byte-identical to what it was.
  if (reuse_api_key_id !== undefined && reuse_api_key_id !== null) {
    return handleReuseExistingKey(user, reuse_api_key_id, wizard_session_id);
  }

  if (typeof exchange !== "string" || !isSupportedExchange(exchange)) {
    return NextResponse.json(
      { code: "KEY_UNSUPPORTED_VENUE", error: "Unsupported exchange" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // SECURITY-SENSITIVE carve-out (119-CONTEXT Q1, LOCKED): sFOX authenticates with a
  // SINGLE Bearer token and carries NO api_secret (118-RESEARCH confirmed). For sfox
  // ONLY, the token is stored as api_key and the absent secret is normalized to "".
  // This relaxes the secret presence/length requirement for exactly one exchange —
  // every ccxt exchange (binance/okx/bybit/deribit) keeps the byte-identical <8-char
  // KEY_INVALID_FORMAT rejection below. Security-reviewed (T-119-08/09/11). The empty
  // secret flows through the SAME trim/validate/encrypt chokepoint
  // (`trimCredential` in analytics-client.ts; trimCredential("") === ""), not a parallel path.
  // Matches this file's existing `exchange.toLowerCase() === "okx"` convention.
  const isSfox = exchange.toLowerCase() === "sfox";
  // Computed BEFORE the api_key/api_secret shape checks (RED-TEAM): mt5's slots
  // are login/investor-password/broker-server, not ccxt-shaped, so the checks
  // must be mt5-aware from the start.
  const isMt5 = exchange.toLowerCase() === "mt5";

  // ccxt API keys are long secrets; an MT5 login is a short broker ACCOUNT NUMBER
  // (commonly 5-8 digits — a demo/spike account is frequently < 8), so mt5 requires
  // only a NON-BLANK login, mirroring the validate-and-encrypt mt5 shape. Without
  // this carve-out a legitimate short MT5 login is wrongly rejected here as a
  // missing api_key — and this is the route the wizard submits to, so the two
  // routes MUST NOT diverge (RED-TEAM). sfox + every ccxt venue keep the byte-
  // identical <8 rejection.
  // (142.2-07 / MT5-04: this guard's code is now KEY_MISSING_REQUIRED_FIELD.
  // The sentence named the old bucket code, which would have made this comment
  // the ONLY remaining claim in the file that a missing login is a format
  // problem.)
  if (
    typeof api_key !== "string" ||
    (isMt5 ? api_key.trim().length === 0 : api_key.length < 8)
  ) {
    return NextResponse.json(
      { code: "KEY_MISSING_REQUIRED_FIELD", error: "api_key is required" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // F2 (Phase 122 — STRUCTURAL server gate): sFOX is founder-gated until go-live.
  // The client flag NEXT_PUBLIC_SFOX_ENABLED only hides the wizard card; this
  // server flag makes a sfox CONNECT fail CLOSED (treated exactly like an
  // unsupported exchange) until SFOX_ENABLED=true is set server-side. A clean 400
  // BEFORE the rate-limit and the live validate/encrypt round-trip — never a
  // crash, never a false KEY_AUTH, never a live probe. ccxt paths are unaffected.
  if (isSfox && !isSfoxEnabledServer()) {
    return NextResponse.json(
      { code: "KEY_VENUE_NOT_ENABLED", error: "sFOX integration is not yet available." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // Phase 135 (MT5SRC-03) — STRUCTURAL server gate, mirroring the sfox arm above
  // and the identical gate in /api/keys/validate-and-encrypt. This is the route
  // the wizard ConnectKeyStep actually submits to, so the gate MUST live here too:
  // without it, an mt5 CONNECT in the documented client-on/server-off half-state
  // (NEXT_PUBLIC_MT5_ENABLED=true, MT5_ENABLED unset) falls through to the Python
  // /validate-key gate, whose MT5_DISABLED_DETAIL string matches no
  // classifyKeyValidationError branch → UNKNOWN → 500. The clean 400 below fails
  // CLOSED before the live validate/encrypt round-trip. isMt5EnabledServer() is
  // strict `MT5_ENABLED === "true"`. ccxt/sfox paths are unaffected (isMt5 false).
  if (isMt5 && !isMt5EnabledServer()) {
    return NextResponse.json(
      { code: "KEY_VENUE_NOT_ENABLED", error: "MT5 integration is not yet available." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // MT5 three-credential defense-in-depth (RED-TEAM — mirror of validate-and-encrypt):
  // mt5 requires ALL THREE non-blank slots (login/api_key, investor password/
  // api_secret, broker server/passphrase). The generic <8 secret check below is
  // ccxt-shaped and is skipped for mt5 (an investor password is broker-set and can
  // be short); this check is the mt5 presence enforcement instead. The worker's
  // is_mt5 branch remains the authoritative live enforcement.
  if (
    isMt5 &&
    (typeof api_secret !== "string" ||
      api_secret.trim().length === 0 ||
      typeof passphrase !== "string" ||
      passphrase.trim().length === 0)
  ) {
    return NextResponse.json(
      { code: "KEY_MISSING_REQUIRED_FIELD", error: "api_secret is required" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // Founder ruling 2026-11-25 (Phase 225 CONTEXT Q6, "Delete keys without Server,
  // dont accept keys without Server"), MT5 only: an MT5 key whose server does not
  // normalise to a stored value (control-character-only, which JS `trim()` keeps
  // and Python `strip()` removes, or over the 128 cap) is refused by name before
  // any validate, encrypt or write. Bybit, Deribit and OKX keys have no server by design.
  if (isMt5 && normaliseConnectedVenueServer(passphrase) === null) {
    return NextResponse.json(
      { code: "KEY_MT5_WRONG_SERVER", error: "MT5 broker server is invalid" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (!isSfox && !isMt5 && (typeof api_secret !== "string" || api_secret.length < 8)) {
    return NextResponse.json(
      { code: "KEY_INVALID_FORMAT", error: "api_secret is required" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // sfox: absent/empty secret → ""; ccxt: already a validated string above (no-op).
  const apiSecretNormalized: string =
    typeof api_secret === "string" ? api_secret : "";

  if (
    exchange.toLowerCase() === "okx" &&
    (typeof passphrase !== "string" || passphrase.length === 0)
  ) {
    return NextResponse.json(
      { code: "KEY_MISSING_REQUIRED_FIELD", error: "OKX requires a passphrase" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (!isUuid(wizard_session_id)) {
    return NextResponse.json(
      { code: "KEY_MISSING_REQUIRED_FIELD", error: "wizard_session_id required" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (api_key.length > 512 || apiSecretNormalized.length > 512) {
    return NextResponse.json(
      { code: "KEY_INPUT_TOO_LONG", error: "Key or secret too long" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (typeof passphrase === "string" && passphrase.length > 512) {
    return NextResponse.json(
      { code: "KEY_INPUT_TOO_LONG", error: "Passphrase too long" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (typeof label === "string" && label.length > 100) {
    return NextResponse.json(
      { code: "KEY_INPUT_TOO_LONG", error: "Label too long" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  // Rate-limit consumed only AFTER all input validation passes, so a
  // malformed request (rejected above with 400) does not burn one of the
  // caller's own tokens (B15 limiter-ordering: auth -> validate -> limit).
  const rl = await checkLimit(
    userActionLimiter,
    `strategies-create-with-key:${user.id}`,
  );
  if (!rl.success) {
    // 140.4-13 / SEAMRIM-05 — deny through the chokepoint so a limiter
    // misconfiguration answers 503 instead of the 429 below.
    //
    // ⚠️ THIS IS THE SHARPEST SITE IN THE CLASS. `KEY_RATE_LIMIT`'s copy tells
    // the user the throttle is "a transient, exchange-side throttle and not a
    // problem with your key". While Upstash is down that was emitted to EVERY
    // user on their FIRST click — our outage, blamed on their exchange. The
    // 429 body is UNCHANGED (`{code, error}` in that order, NO_STORE_HEADERS +
    // Retry-After) because it is the correct answer to a REAL throttle; what
    // changed is that a misconfiguration no longer reaches it.
    //
    // ⭐ 164.2-04 / criterion 4b — AND THE 429 ITSELF WAS NEVER A REAL THROTTLE
    // EITHER, so the sentence above is now corrected at its source rather than
    // left standing. `userActionLimiter` is OUR per-USER bucket, keyed
    // `strategies-create-with-key:<uid>`: no exchange is consulted, no exchange
    // is throttling anything, and `KEY_RATE_LIMIT`'s second fix line ("try a
    // different exchange account") is a remedy that provably cannot clear a
    // bucket keyed on the user. `RATE_LIMITED` already carried the honest
    // sentence — "the cap is ours, not your exchange's" — and was simply not on
    // this route's roster, so this is WIRING and not new copy (164.2 CONTEXT
    // correction 5). `KEY_RATE_LIMIT` stays reachable here through
    // `classifyKeyValidationError`, which IS a venue throttle and where its copy
    // is true; its entry and its envelope pin are untouched.
    //
    // ⚠️ THE ROSTER ROW IS OWED BY HAND, in the shape the `KEY_ORPHANED` block
    // further down this file records for 409: the coverage law in
    // `wizardErrors.invariant.test.ts` derives this route's emitters with a
    // `statusRe` fragment of "400", and the 409 twin beside it cannot see a 429
    // either — this code does not even ride a `NextResponse.json` literal, it
    // rides `throttledBody` inside `rateLimitDenyJson`. Omitting
    // `RATE_LIMITED` from `KNOWN_CREATE_WITH_KEY_CODES` would leave it failing
    // ConnectKeyStep's membership check and falling through to `UNKNOWN` —
    // whose copy IS recoverable — so the reader would get "Try the last action
    // again." with a Retry for our own cap. The `[164.2-04]` describe in that
    // same file is the hand-typed guard that reds when this row goes missing.
    return rateLimitDenyJson(rl, {
      headers: NO_STORE_HEADERS,
      throttledBody: { code: "RATE_LIMITED", error: "Too many requests" },
      misconfiguredBody: {
        code: "SEAM_MISCONFIGURED",
        error: "Rate limiter unavailable",
      },
    });
  }

  // F6 (H-0304/H-0311): idempotency fence BEFORE the expensive Railway
  // validate+encrypt. wizard_session_id is the client's stable idempotency
  // token (localStorage; regenerated only on an explicit draft delete). If a
  // draft already exists for this (user, session) — a double-click or browser
  // retry — return it immediately and skip the duplicate live-exchange
  // validate + key encryption, which otherwise burns the user's Railway probe
  // budget AND the exchange's per-key validate quota on every retry. The DB
  // layer (create_wizard_strategy's advisory-lock + select-existing fence and
  // the strategies_user_wizard_session_uniq backstop) still guarantees no
  // duplicate rows even if two first-time submits race past this check.
  // ⚠️ PHASE 156 — THIS BINDING SURVIVES ON PURPOSE, and its consumers are now a
  // short closed list: this idempotency fence, `resolveByVenueIdentity`'s
  // owner-scoped `strategies` reads, and the `asset_class` force-derive at the
  // end. All three are owner-scoped work that RLS should keep policing. The one
  // thing it no longer carries is the `create_wizard_strategy` write — that is
  // `rpcAdmin`'s, and routing it back here would re-open CONNECT-02.
  // (⛔ The composite twin's identical-looking binding WAS deleted, because
  // there the RPC was its only consumer. Do not "mirror" that deletion here.)
  // ⛔ CORRECTED 2026-12-23 (Phase 305): the idempotency fence no longer uses this
  // binding. It filters on `wizard_session_id`, on which client roles are not to
  // need SELECT, so it reads on the service-role client; the other two consumers
  // are unchanged.
  const supabase = await createClient();
  let existingDraft: { id: string; api_key_id: string | null } | null = null;
  let existingDraftErr: { code?: string } | null = null;
  try {
    // RLS does not apply here: the user_id filter is the ONLY tenant gate and must stay.
    ({ data: existingDraft, error: existingDraftErr } = await createAdminClient()
      .from("strategies")
      .select("id, api_key_id")
      .eq("user_id", user.id)
      .eq("wizard_session_id", wizard_session_id)
      .maybeSingle());
  } catch (adminErr) {
    // `createAdminClient()` throws without its credential. Same answer as a failed
    // read: go on, and the RPC arm below refuses with its named 503.
    existingDraftErr = adminErr as { code?: string };
  }
  if (existingDraftErr) {
    // Fence read failed — fall through to the RPC (whose advisory-lock +
    // select-existing fence still dedups, so no duplicate draft results), but
    // surface that the cheap pre-Railway short-circuit went dark so a
    // persistent read fault is debuggable instead of silently re-charging
    // Railway validate+encrypt on every retry (Rule 12 / the file's own
    // console.error convention).
    console.error(
      "[strategies/create-with-key] idempotency fence SELECT failed; proceeding to RPC (DB fence still dedups):",
      scrubSeamError(existingDraftErr),
      existingDraftErr.code,
    );
  }
  if (existingDraft?.id && existingDraft.api_key_id) {
    // ⛔ CORRECTED 2026-11-14 (Phase 213 decision (a)): this arm answers
    // `deduped: true` like every other route-owned arm that returns an existing
    // draft, so the client is told it did not get a new strategy. A boolean
    // only; no identifier crosses back (T-154-06-C).
    return NextResponse.json(
      {
        ok: true,
        strategy_id: existingDraft.id,
        api_key_id: existingDraft.api_key_id,
        deduped: true,
      },
      { headers: NO_STORE_HEADERS },
    );
  }

  const exchangeNormalized = exchange.toLowerCase();
  const passphraseOrNull =
    typeof passphrase === "string" && passphrase.length > 0 ? passphrase : null;
  const labelOrDefault =
    typeof label === "string" && label.trim().length > 0
      ? label.trim()
      : `${venueLabel(exchangeNormalized)} key`;

  /**
   * ── WIZCONT-02: ONE FENCE, TWO KEYS ──────────────────────────────────────
   *
   * The fence above keys on `wizard_session_id`, the client's localStorage
   * token. That is the right key for a double-click and the WRONG key for the
   * bug this closes: a re-connect from a context that LOST the token arrives
   * with a fresh session id, misses the fence entirely, and mints a second
   * strategy plus a second encrypted `api_keys` row for credentials we already
   * hold. This is the second key of the SAME fence, sitting beside the first
   * and sharing its failure posture exactly.
   *
   * ⭐ NARROW BY LOCKED DECISION, AND THE NARROWNESS IS THE HONEST PART. Only a
   * venue that hands back a STABLE NON-SECRET ACCOUNT ID at validation can be
   * fenced this way BEFORE validation, and that is MT5 alone: the broker
   * login, which `analytics-service/services/mt5_probe.py` asserts against the
   * gateway, is in the request itself.
   *
   * ⭐ 167.1.2 (D-01): a ccxt venue (OKX, Bybit, Binance, Deribit) now has an
   * identity too, but only AFTER validation: `/api/validate-key` reads it from
   * a response the validator already fetches and returns it as
   * `venue_account_id`. It is taken right after the read-only verdict below
   * (the named schema field, never a spread) and rides the RPC as
   * `p_venue_account_id`, so a second live key on one ccxt account trips the
   * venue-identity index and resolves through the race arm in the 23505 block
   * (own draft → VENUE_DRAFT_IN_PROGRESS since 225-05, connected strategy → VENUE_ALREADY_CONNECTED, orphan
   * → KEY_ORPHANED). sFOX has no known id and stays NULL (D-10).
   *
   * ⛔ ONE CAPTURE POINT, NOT A VENUE LITERAL SPRINKLED DOWNSTREAM. `isMt5` is
   * consulted here and nowhere below; every arm past this line is
   * venue-NEUTRAL and gated purely on `venueAccountId != null`. When a second
   * venue starts exposing an identity, this one expression changes.
   *
   * ⛔ AND NEVER `?? ""`. The login is `.trim()`ed to agree with the RPC's own
   * `NULLIF(btrim(p_venue_account_id), '')` normalisation, so a stray space
   * cannot make the dedup MISS. A blank is not an identity — `''` is non-NULL
   * and the partial index would govern it, collapsing two GENUINELY DIFFERENT
   * accounts onto one row (silent wrong-account attribution, the exact inverse
   * of this fence's purpose). The `api_keys_venue_account_id_nonblank` CHECK
   * refuses it at the DB, and the guard at :119 already rejected a blank MT5
   * login with a 400 long before here — so this expression cannot produce one.
   */
  let venueAccountId: string | null = isMt5 ? api_key.trim() : null;

  // 225-07 (CONN-03, Q2) — the broker server rides WITH the login, captured at
  // the same point: MT5's server is the `passphrase` slot (non-blank for MT5,
  // the three-credential check above enforces it), normalised to the stored
  // form (trim, lower-case, 128 cap, blank is null). Like the login it is never
  // logged or returned, and it joins every per-request secrets array below
  // because a PostgREST error can echo the normalised value back.
  const venueServer: string | null = isMt5 ? normaliseConnectedVenueServer(passphrase) : null;

  // 225-07 (Q1, D-25 / MT5D-08) — set when the account's live holder is NOT
  // working: the new credentials are validated below, created with no identity,
  // and then take the slot through `swapAccountSlot`.
  let failingHolderId: string | null = null;

  // Phase 228 (CONN-02) — set when the pre-validation fence picked the caller's
  // OWN WORKING holder on the EXACT stored server: the rotate leg below
  // re-validates the typed password through the rotate seam and rewrites that
  // key in place. Only the four same-account verdicts carry `rotate`, and only
  // the pre-validation fence records it; the post-validation resolve and the
  // 23505 race arm never do (the up-to-120 s validation is already spent).
  let rotateVerdict: RotateVerdict | null = null;

  if (venueAccountId) {
    const venueMatch = await resolveByVenueIdentity(
      supabase,
      user.id,
      exchangeNormalized,
      venueAccountId,
      venueServer,
      // The login doubles as a credential SLOT even though the column value is
      // non-secret by definition — err toward scrubbing it out of telemetry.
      [api_key, apiSecretNormalized, passphraseOrNull, venueAccountId, venueServer],
      "fence",
    );
    if (venueMatch.kind === "read_failed") return holderReadFailedResponse();
    if (venueMatch.kind === "failing_holder") {
      // Q1 — NOT a refusal. The holder is not working, so its slot is
      // available to a key that proves itself: fall through to `validateKey`
      // (the new credentials must be proven read-only BEFORE they take a slot,
      // T-225-19). The post-validation resolve re-reads and sets the holder id
      // used for the swap below (225-11), so this value is not trusted past
      // validation.
      failingHolderId = venueMatch.holderId;
    }
    if (
      (venueMatch.kind === "draft" ||
        venueMatch.kind === "connected" ||
        venueMatch.kind === "held" ||
        venueMatch.kind === "orphaned") &&
      venueMatch.rotate
    ) {
      // Phase 228 (CONN-02) — NOT a refusal yet: the typed password is checked
      // first by the rotate leg inside the `try` below, and only that leg
      // answers (with this same refusal body plus the password outcome).
      rotateVerdict = { ...venueMatch, rotate: venueMatch.rotate };
    }
    if (venueMatch.kind === "draft" && rotateVerdict === null) {
      // 225-05 / CONN-01 (D-23, "Say so") — REFUSE BY NAME. This account is in
      // one of the caller's OWN unfinished drafts from a DIFFERENT wizard
      // session (the same-session resume is answered by the fence above and is
      // D-23's carve-out). It used to answer a silent `200 deduped` that
      // dropped the key just typed; the user could not explain that, so it now
      // says so. Short-circuits before `validateKey`/`encryptKey` like its
      // siblings: zero writes, zero charged seam calls.
      // ⛔ The identity itself never crosses back (UI-SPEC / T-154-06-C).
      return venueDraftInProgressResponse(venueMatch.strategyName);
    }
    if (venueMatch.kind === "connected" && rotateVerdict === null) {
      // 154.1 REVIEW CR — REFUSE, AND SAY WHY TRUTHFULLY. This account is held
      // by a strategy that is no longer a draft, so there is nothing to resume
      // and nothing to continue: resuming onto it is what wedged the wizard
      // (`finalize_wizard_strategy` refuses a non-draft with a 409 a refresh
      // reproduces exactly) and what let the manager path finalize 200 while
      // discarding the metadata the user had just typed.
      //
      // ⛔ NOT `DRAFT_ALREADY_EXISTS`. Its copy — "A wizard session with this
      // key is already in progress" — is false in every clause here, and it
      // sends the user hunting for a draft that does not exist.
      //
      // ⭐ SHORT-CIRCUITS BEFORE THE CHARGED SEAM CALLS, exactly like the two
      // resolve arms above it: a refusal we can make from rows we already read
      // must not first burn a Railway probe and the venue's validate quota.
      return venueAlreadyConnectedResponse(venueMatch.strategyName, venueMatch.holder);
    }
    if (venueMatch.kind === "orphaned" && rotateVerdict === null) {
      // ⛔ CORRECTED 2026-11-26 (Phase 228): this arm is now reached ONLY when the
      // holder is NOT rotatable (the null-server legacy tier, or a different
      // server). The MT5 exact-tier working-holder arms validate the typed
      // password through the rotate seam and rewrite the key in place (founder
      // ruling, CONN-02), which REVERSES 212-03 SC5 for MT5. The text below is
      // kept as lineage.
      // 212-03 / SC5 — REFUSE BEFORE THE UP-TO-120 s `validateKey`. The identity
      // is known here (MT5 only), and the refusal is a fact about the caller's
      // OWN stored key that no credential check can change. The comment block
      // below records the 161-05 order this reverses.
      return keyOrphanedResponse(venueMatch.holder);
    }
    // 225 PR-2 round-3 decision 2 (WR-06): `held` is answered here, before the
    // validation, for the same reason as the arms above: it is a fact about the
    // caller's OWN stored keys that no credential check can change. It is what a
    // failing holder with a composite dependent resolves to (the swap would
    // refuse it every time); a working holder held only through a composite
    // resolves to it too.
    if (venueMatch.kind === "held" && rotateVerdict === null) {
      return keyVenueAlreadyConnectedResponse(venueMatch.holder);
    }
    // 167.1.2 REVIEW WR-04: `held` used to fall through here and be answered by
    // the race arm's own `held` branch.
    // ⛔ CORRECTED 2026-11-14 (Phase 212 SC5) — THE `orphaned` ARM ABOVE REVERSES
    // THE 161-05 / WIZERR-03 ORDER RECORDED HERE; the original reasoning is kept
    // below as lineage.
    // 161-05 / WIZERR-03 — `orphaned` DELIBERATELY DOES NOT SHORT-CIRCUIT HERE,
    // unlike the two arms above, and the asymmetry is a decision rather than an
    // oversight. Both of those answer a fact about the user's OWN existing
    // strategy, which no amount of credential-checking can change. The orphan
    // does not: the credentials in this request have not been authenticated
    // yet, and if they are wrong the user's real first problem is the
    // credentials. Refusing here would hand them the orphan to chase while a
    // bad secret sat unmentioned. Falling through lets `validateKey` speak
    // first, and the RPC's INSERT then trips the index and reaches the orphan
    // arm in the 23505 block below.
    // ⚠️ THE COST IS LATENCY, AND IT IS REAL: this fence only runs for MT5
    // (`venueAccountId` is non-null for mt5 alone), whose validate budget is
    // 120 s, so an orphaned MT5 user waits out a full validation before the
    // refusal. Recorded in the phase's deferred items rather than traded away.
    //
    // ⭐ PHASE 212 SC5 TOOK THE OTHER SIDE, because a 120 s wait to hear a
    // refusal that was already knowable is the worse failure. Why it is sound:
    // the orphan is a fact about the caller's OWN stored key. Right credentials
    // would be refused identically, so telling the orphan first is TRUE; and it
    // discloses nothing, because `resolveByVenueIdentity` is scoped by
    // `user.id` and `keyOrphanedResponse()` carries no identity. THE TRUTHFULNESS
    // COST, stated rather than hidden: a user with an orphaned key AND a wrong
    // password hears the orphan first and learns about the password only after
    // they have dealt with the orphan.
    // THE ARMS, named. Identity known BEFORE validation: this fence, the MT5
    // credential arm only, now refuses. Identity known only AFTER validation:
    // ccxt venues (the id comes from the validator response), sFOX (no id),
    // and any 23505 race, all unchanged and answered by the race arm. No
    // validation at all: the `reuse_api_key_id` arm (`handleReuseExistingKey`),
    // where an orphan is the very case it resumes, unchanged.
    // ⛔ CORRECTED 2026-11-26 (Phase 228): "`held` keeps the latency" and the
    // "refused before validation" wording of the 212-03 / SC5 notes above no
    // longer hold for an exact-server working holder: that arm runs the rotate
    // seam's probe (up to the same latency) and updates the key in place. Lineage
    // follows.
    // `composite/add-key` mints no `KEY_ORPHANED`. `held` keeps the latency
    // (its refusal needs the race arm's re-read) and is out of scope here.
  }

  // validate + encrypt are TOCTOU-safe back-to-back on the server side.
  try {
    // ── ⭐ PHASE 228 (CONN-02) — THE ROTATE LEG, in place of `validateKey` ─────
    // FOUNDER RULING 2026-11-26, "Validate and update in place" (228-CONTEXT.md
    // `### CONN-02`, ROADMAP `### Phase 228`): when the pre-validation fence
    // picked the caller's OWN WORKING holder on the EXACT stored server, a
    // reconnect with a typed password no longer just refuses. The typed password
    // goes through the rotate seam (`POST /internal/keys/{id}/rotate-secret`,
    // the same seam `PATCH /api/keys/[id]/rotate-secret` uses), which probes the
    // broker against the STORED login and server and raises the same three MT5
    // refusals (auth failed, master password, wrong server) BEFORE it
    // re-encrypts. A success is written in place by `persistRotatedMt5Secret`
    // and the answer is the arm's existing refusal plus `key_secret`. This
    // reverses 212-03 SC5 for MT5: the up-to-120 s validation comes back here,
    // a cost the founder accepted.
    //
    // THE FINAL ARM SET: `connected`, `orphaned`, working `held` and another
    // session's `draft`, exact server tier only. NOT rotated, and answering
    // exactly as before: the null-server legacy tier and a different-server
    // holder (`rotate` unset), a failing holder with or without a composite
    // dependent, the post-validation resolve and the 23505 race arm (the
    // validation is already spent), and the same-session draft (F6 answers it
    // first). ONE seam probe, never validateKey as well.
    //
    // KNOWN LIMIT (recorded, not fixed; CONTEXT Deferred): a sync that started
    // with the OLD password can still mark the key failed after the rotate's
    // `sync_status: idle`; the next sync clears it. The poll writers are
    // Phase 225-21's.
    //
    // The leg is the FIRST statement of this `try`, so a seam throw reaches the
    // catch below (classifier, headers, this request's secrets scrubbed). No
    // rate-limit token is added: the request already spent
    // `strategies-create-with-key:<uid>` and the seam keeps its own per-key one.
    if (rotateVerdict !== null) {
      const rotate = rotateVerdict;
      const rotateSecrets = [
        api_key,
        apiSecretNormalized,
        passphraseOrNull,
        venueAccountId,
        venueServer,
      ];
      let rotateAdmin: ReturnType<typeof createAdminClient>;
      try {
        rotateAdmin = createAdminClient();
      } catch (adminErr) {
        // BEFORE the probe: a missing service credential must not spend a
        // broker login and then fail to write the answer.
        console.error(
          "[strategies/create-with-key] rotate leg unavailable, no service credential; refusing (nothing was written):",
          scrubSeamError(adminErr, rotateSecrets),
        );
        captureToSentry(adminErr, {
          tags: { surface: "strategies-create-with-key", step: "rotate-admin" },
          secrets: rotateSecrets,
        });
        return NextResponse.json(
          { code: "SEAM_MISCONFIGURED", error: "Service credential unavailable" },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }

      // Ownership proven again through RLS (`id` + `user_id` + `exchange` +
      // live). `venue_account_id` is on the column-SELECT allowlist
      // (20260920120000_api_keys_venue_account_id_grant.sql), as rotate-secret's
      // own pre-read relies on.
      const { data: keyRow, error: keyRowErr } = await supabase
        .from("api_keys")
        .select("id, label, venue_account_id, disconnected_at, is_active")
        .eq("id", rotate.rotate.keyId)
        .eq("user_id", user.id)
        .eq("exchange", "mt5")
        .is("disconnected_at", null)
        .maybeSingle();
      if (keyRowErr) {
        console.error(
          "[strategies/create-with-key] rotate leg ownership re-read failed; refusing (nothing was written):",
          scrubSeamError(keyRowErr, rotateSecrets),
        );
        captureToSentry(keyRowErr, {
          tags: { surface: "strategies-create-with-key", step: "rotate-reread" },
          secrets: rotateSecrets,
        });
        return holderReadFailedResponse();
      }
      // No row: fail toward today's answer. Nothing was probed, nothing written.
      if (!keyRow) return rotateArmRefusal(rotate);
      const keyName = typeof keyRow.label === "string" ? keyRow.label : undefined;

      const parsed = await rotateKeySecret({
        keyId: rotate.rotate.keyId,
        userId: user.id,
        newSecret: apiSecretNormalized,
        correlationId: await getCorrelationId(),
      });

      // Explicit `false` only: an absent field (an older Python) writes, and
      // the answer is `updated` (UI-SPEC O4).
      if (parsed.secret_changed === false) {
        return rotateArmRefusal(rotate, { outcome: "unchanged", name: keyName });
      }

      // @audit-skip: the api_key.rotate_secret audit lands inside persistRotatedMt5Secret (src/lib/api/rotate-key-secret.ts), in the same function as its UPDATE.
      const persisted = await persistRotatedMt5Secret({
        admin: rotateAdmin,
        supabase,
        userId: user.id,
        keyId: rotate.rotate.keyId,
        keyRow,
        parsed,
      });
      if (persisted.kind === "ok") {
        return rotateArmRefusal(rotate, { outcome: "updated", name: keyName });
      }
      const persistSecrets = [...rotateSecrets, parsed.venue_account_id];
      if (persisted.kind === "holder_read_failed") {
        console.error(
          "[strategies/create-with-key] rotate leg same-account holder read failed; the password was not saved:",
          scrubSeamError(persisted.error, persistSecrets),
        );
        captureToSentry(persisted.error, {
          tags: { surface: "strategies-create-with-key", step: "rotate-holder-read" },
          secrets: persistSecrets,
        });
        return holderReadFailedResponse();
      }
      if (persisted.kind === "write_failed") {
        console.error(
          "[strategies/create-with-key] rotate leg persist UPDATE failed:",
          scrubSeamError(persisted.error, persistSecrets),
        );
        captureToSentry(persisted.error, {
          tags: { surface: "strategies-create-with-key", step: "rotate-persist" },
          secrets: persistSecrets,
        });
        return keySecretNotConfirmedResponse();
      }
      // `venue_collision` and `write_zero_rows`: the seam accepted the password
      // but the stored key does not provably hold it. Never `updated`.
      console.error(
        `[strategies/create-with-key] rotate leg persist not confirmed (${persisted.kind}); the password may not have been saved`,
      );
      return keySecretNotConfirmedResponse();
    }

    const validation = await validateKey(
      exchangeNormalized,
      api_key,
      apiSecretNormalized,
      passphraseOrNull ?? undefined,
      // TS-04 / SC7 — the SERVER-derived identity from withAuth's session, so
      // the Python limiter buckets this call to this tenant. Never a body field.
      { userId: user.id },
    );

    if (!validation.read_only) {
      // FIX 3 (Phase 110.1 / DOGFOOD-3): the Python /api/validate-key route
      // returns only { valid, read_only }; `permissions` is optional in the
      // schema and is NOT populated by that route. So the pre-fix code, which
      // always fell through to KEY_HAS_TRADING_PERMS on a bare read_only:false,
      // asserted an UNOBSERVED trade scope ("This key has trading permissions
      // enabled"). Only claim a specific scope when the validator ACTUALLY
      // observed one (permissions present & non-empty); otherwise report the
      // honest "could not be verified as read-only". The key is STILL rejected
      // either way — only the user-facing reason changes.
      const perms = validation.permissions?.map((p) => p.toLowerCase()) ?? [];
      const code =
        perms.length === 0
          ? "KEY_NOT_READ_ONLY"
          : perms.some((p) => p.includes("withdraw"))
            ? "KEY_HAS_WITHDRAW_PERMS"
            : "KEY_HAS_TRADING_PERMS";
      return NextResponse.json(
        // H-0305 consistency: ConnectKeyStep reads `code` only (maps it to copy
        // client-side), so omit `error` — all failure bodies are uniform { code }.
        { code },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    // 167.1.2 (D-01) — the ccxt identity, venue-NEUTRAL: whatever id the
    // validator read from THIS credential, or null when the venue returned
    // none (the create proceeds unstamped, and the parameter is then omitted).
    // An MT5 login captured above is never overwritten.
    if (venueAccountId === null) {
      venueAccountId = validation.venue_account_id ?? null;
    }

    // ⭐ 225-11 (ONCE-01 / D-01, Q1, D-25, CONN-03) — THE POST-VALIDATION RESOLVE,
    // FOR EVERY VENUE WHOSE IDENTITY IS NOW KNOWN. One more resolver call, in
    // "fence" mode, between the verdict and the write. It is the first time the
    // fence can speak for a ccxt venue (its id exists only after validation) and
    // it re-reads MT5 too, because that validation can take up to 120 s and the
    // account's holder may have moved since the pre-validation read.
    //
    // ⛔ `held` IS REFUSED HERE and no longer left to the index. Once plan 10's
    // server-aware index ships, a null-server holder and a server-stamped new key
    // do not collide there, so the index could no longer be the backstop for a
    // working holder (T-225-36).
    //
    // The LATEST read wins for the swap: `failingHolderId` is re-derived from
    // this result, so a holder that recovered during validation refuses instead
    // of being swapped, and one that vanished is simply not swapped (the key is
    // then created WITH its identity, as on any free account).
    // ⛔ ZERO WRITES on every refusal below: the RPC, the swap and every
    // `api_keys` write are after this point, so a strategy-linked key that also
    // feeds an allocator book keeps both uses (ONCE-02). The read is per owner by
    // `readLiveSameLoginKeys`' mandatory `user_id` filter; another owner's key on
    // the account is never read, so the connect succeeds and stamps the identity,
    // which is the share link (Q3). No cross-owner marker exists.
    if (venueAccountId !== null) {
      const postMatch = await resolveByVenueIdentity(
        supabase,
        user.id,
        exchangeNormalized,
        venueAccountId,
        venueServer,
        [api_key, apiSecretNormalized, passphraseOrNull, venueAccountId, venueServer],
        "fence",
      );
      failingHolderId = postMatch.kind === "failing_holder" ? postMatch.holderId : null;
      if (postMatch.kind === "read_failed") return holderReadFailedResponse();
      if (postMatch.kind === "draft") {
        // 225 PR-2 review WR-02 (orchestrator decision 3) — the session fence
        // runs ONCE, before validation, so a same-session resubmit (reload, second
        // tab, double submit) during a long validate passes it and then finds the
        // FIRST request's committed draft here. That draft is the caller's own
        // resume (D-23's carve-out), not "another unfinished draft": answer the
        // session fence's deduped body, byte for byte in shape. Only another
        // session's draft is refused by name.
        if (postMatch.wizardSessionId === wizard_session_id) {
          return NextResponse.json(
            {
              ok: true,
              strategy_id: postMatch.strategy_id,
              api_key_id: postMatch.api_key_id,
              deduped: true,
            },
            { headers: NO_STORE_HEADERS },
          );
        }
        return venueDraftInProgressResponse(postMatch.strategyName);
      }
      if (postMatch.kind === "connected") {
        return venueAlreadyConnectedResponse(postMatch.strategyName, postMatch.holder);
      }
      if (postMatch.kind === "held") {
        return keyVenueAlreadyConnectedResponse(postMatch.holder);
      }
      if (postMatch.kind === "orphaned") {
        return keyOrphanedResponse(postMatch.holder);
      }
      // `failing_holder` → the admission below; `unresolved` → the normal RPC.
    }

    // encryptKey() validates the response against EncryptKeyResponseSchema
    // (Zod) before returning — the fields below are already correctly typed
    // by the schema; no runtime casts needed (H-0308).
    const encrypted = await encryptKey(
      exchangeNormalized,
      api_key,
      apiSecretNormalized,
      passphraseOrNull ?? undefined,
      // TS-04 / SC7 — same server-derived identity. Key-connect spends TWO
      // tokens per attempt, so both halves must land in the same tenant bucket.
      { userId: user.id },
    );

    // Railway returns the encrypted payload using DB-native column
    // names (api_key_encrypted, api_secret_encrypted, etc.).
    const api_key_encrypted = encrypted.api_key_encrypted;
    const api_secret_encrypted = encrypted.api_secret_encrypted ?? null;
    const passphrase_encrypted = encrypted.passphrase_encrypted ?? null;
    const dek_encrypted = encrypted.dek_encrypted ?? null;
    const nonce = encrypted.nonce ?? null;
    const kek_version =
      typeof encrypted.kek_version === "number"
        ? encrypted.kek_version
        : 1;

    // Envelope-encryption contract: the Python service stores all credentials
    // (api_key + api_secret + passphrase) inside `api_key_encrypted` as a single
    // ciphertext blob, and intentionally returns `api_secret_encrypted: null`
    // (the envelope-encryption return in analytics-service/services/encryption.py). Migration 031 makes the
    // matching DB column nullable to accept this. Only `api_key_encrypted` is
    // required here.
    if (!api_key_encrypted) {
      // 140.3-13b / SEAMUX-08 — the CONTRACT-VIOLATION half of the policy: a 2xx
      // whose body cannot be used. `encryptKey` already Zod-validated the
      // response, so reaching here means the contract itself drifted — the one
      // party who can fix it is us, and the caller only sees a 502.
      //
      // A SYNTHETIC Error: the raw `encrypted` payload is ciphertext material
      // and is never handed to a third party. Only its KEY NAMES go in `extra`,
      // exactly as the console line beside it already does.
      captureToSentry(
        new Error(
          "create-with-key: encrypt 2xx returned no api_key_encrypted",
        ),
        {
          tags: { surface: "strategies-create-with-key", step: "encrypt-contract" },
          extra: { returned_keys: Object.keys(encrypted) },
          secrets: [api_key, apiSecretNormalized, passphraseOrNull, venueServer],
        },
      );
      console.error(
        "[strategies/create-with-key] Railway returned unexpected encrypted payload shape",
        Object.keys(encrypted),
      );
      return NextResponse.json(
        // H-0305 consistency: uniform { code } body; detail is in the server log above.
        { code: "UNKNOWN" },
        { status: 502, headers: NO_STORE_HEADERS },
      );
    }

    /**
     * ⭐ PHASE 156 / CONNECT-02 — THE WRITE LEAVES THE BROWSER'S CREDENTIAL.
     *
     * `create_wizard_strategy` is a service-role writer as of Migration A
     * (`20260813150106_wizard_rpcs_service_role_writer.sql`) and a
     * service-role-ONLY writer as of Migration B
     * (`20260814120000_wizard_rpcs_revoke_authenticated.sql`): the value written
     * as `p_exchange` is only a guarantee if the server is the one that wrote
     * it, and while a browser could once dial the RPC with a venue of its
     * choosing — making the closed-set gate, the `validateKey` read-only verdict
     * and the `encryptKey` binding above all bypassable — `authenticated` now
     * holds no EXECUTE on it. This binding is what makes the route the writer.
     * ⛔ THE CEILING: the venue is the one this server observed a successful
     * read-only authentication at. NEVER "the venue cannot be forged" — any
     * server route holding `createAdminClient()` can still pass any uid and any
     * venue string, the standing `service_role` trust boundary
     * (ADR-0001/ADR-0003).
     *
     * ⛔ TWO ADMIN CLIENTS NOW LIVE IN THIS FILE, WITH OPPOSITE FAILURE
     * POSTURES, AND THAT IS DELIBERATE — do not unify them.
     *   · `resolveByVenueIdentity`'s `admin` (:170) is FAIL-SOFT: a missing
     *     credential degrades to a dark fence and the connect still succeeds,
     *     because the partial UNIQUE index is a real backstop for the duplicate
     *     it prevents.
     *   · This one is FAIL-HARD: there is no backstop for a write that never
     *     happened, and the only alternative — falling back to the user-scoped
     *     `supabase` — re-opens the exact door Phase 156 exists to close and
     *     would make every gate in it pass vacuously.
     * Hence a DISTINCT name (`rpcAdmin`), a distinct scope, and a distinct
     * lifetime from the fence's `admin`.
     *
     * 503 `SEAM_MISCONFIGURED` is the code both this route (:504-511) and its
     * composite twin already emit for a server-side misconfiguration, so no new
     * member is minted into the wizard code union. It does not blame the user's
     * key, and its copy's promise — nothing submitted, nothing changed — is
     * literally true here: this returns BEFORE any RPC attempt.
     */
    let rpcAdmin: ReturnType<typeof createAdminClient>;
    try {
      rpcAdmin = createAdminClient();
    } catch (adminErr) {
      // Rule 12 — fail LOUD. Scrubbed with this request's own secrets, the same
      // way the fence at :200-203 logs its own miss; only the outcome differs.
      console.error(
        "[strategies/create-with-key] no service-role credential for the wizard write; refusing the submit (nothing was written):",
        scrubSeamError(adminErr, [
          api_key,
          apiSecretNormalized,
          passphraseOrNull,
          venueServer,
        ]),
      );
      return NextResponse.json(
        { code: "SEAM_MISCONFIGURED", error: "Service credential unavailable" },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }

    // The generated types declare these RPC params as non-null strings, but
    // the underlying SQL function (per migration 031 + the envelope-encryption
    // contract above) accepts nulls for api_secret/passphrase/dek/nonce.
    // Cast the args object to satisfy the typed-client contract without
    // altering the values the DB receives.
    // @audit-skip: wizard draft — create_wizard_strategy writes draft
    // strategies + api_keys not yet user-visible. The user-visible
    // creation is audited at finalize time in
    // src/app/api/strategies/finalize-wizard/route.ts. Per audit-2026-05-07
    // P692 + ADR-0023 (taxonomy follow-up tracked separately).
    const { data, error } = await rpcAdmin.rpc("create_wizard_strategy", {
      p_user_id: user.id,
      p_exchange: exchangeNormalized,
      p_label: labelOrDefault,
      p_api_key_encrypted: api_key_encrypted,
      p_api_secret_encrypted: api_secret_encrypted as string,
      p_passphrase_encrypted: passphrase_encrypted as unknown as string,
      p_dek_encrypted: dek_encrypted as unknown as string,
      p_nonce: nonce as unknown as string,
      p_kek_version: kek_version,
      p_placeholder_name: pickPlaceholderCodename(),
      p_wizard_session_id: wizard_session_id,
      // 154 / WIZCONT-02 — the 12th parameter (20260812083206). The RPC stamps
      // it as `NULLIF(btrim(…), '')` inside the SECURITY DEFINER body, which is
      // the only writer whose value survives the api_keys_scrub_venue_account_id
      // trigger. NULL for every venue that exposes no stable non-secret account
      // id, which is every ccxt venue today.
      //
      // ⛔ WHAT THIS DOES NOT BUY, STATED SO NOBODY LATER ASSUMES IT DOES.
      //
      // The REACHABILITY half is now CLOSED (Phase 156 / CONNECT-02, CONNECT-05):
      // this call rides `rpcAdmin`, and `20260814120000` withdrew
      // `authenticated`'s EXECUTE, so /rest/v1/rpc/create_wizard_strategy is
      // unreachable from a browser session and the ONLY value this parameter can
      // carry is the one the server derived above.
      //
      // ⛔ AND THE OTHER HALF DID NOT MOVE AT ALL — 156 RESTATED IT, it did not
      // close it. The RPC still does not validate the parameter and there is NO
      // in-database oracle for a venue account id: nothing in the database can
      // ask MT5 whether this login is real. The stored value is "what the server
      // passed", NEVER "what the venue confirmed". It raises the floor for the
      // ACCIDENTAL token-less re-entry this fence is about, and it is not an
      // anti-forgery control. This is the residual CR-01 class that survives
      // Phase 156, at exactly this scope and no wider — logged in `TODOS.md`
      // under "Phase 156 (CONNECT)". ⚠️ Distinct from the former TODOS A-3,
      // closed by Phase 225 PR-3 (the account index carries the broker
      // server), which was about this value's SHAPE; this is about its
      // PROVENANCE.
      //
      // ⚠️ DEPLOY ORDER: migration 20260812083206 must be LIVE before the
      // deployment carrying this line. PostgREST resolves rpc() by named
      // parameters — against the cached 11-parameter function this call answers
      // PGRST202 and EVERY connect-a-key submit fails. (It is live on PROD and
      // TEST as of 2026-08-12; the hazard is recorded for the next signature
      // change, not open today.)
      //
      // OMITTED rather than sent as null when there is no identity, so the
      // wire carries exactly what every pre-154 caller carried and the
      // parameter's own `DEFAULT NULL` supplies the value — the additive
      // guarantee is then a property of the request, not of a serializer
      // dropping `undefined`.
      //
      // 225-07 (CONN-03, MT5D-08) — TWO CASES, BOTH EXPLICIT:
      //   · an ADMISSION (`failingHolderId` set): NEITHER identity parameter is
      //     sent. `swap_account_slot` stamps the login and the server itself, in
      //     the same transaction that demotes the failing holder, and it refuses
      //     a new key that already carries an identity. Sending the login here
      //     would trip the live unique index against the very holder being
      //     replaced.
      //   · otherwise the login rides as before and the normalised server
      //     (`p_venue_server`, the 13th parameter) rides beside it when there is
      //     one. OMITTED rather than null, like the login, so SQL stores NULL
      //     (a wildcard for every app fence) and an older caller is unchanged.
      ...(venueAccountId === null || failingHolderId !== null
        ? {}
        : {
            p_venue_account_id: venueAccountId,
            ...(venueServer === null ? {} : { p_venue_server: venueServer }),
          }),
    });

    if (error) {
      console.error(
        "[strategies/create-with-key] RPC error:",
        // 154 / WIZCONT-02 — the request's own secrets are named here now, and
        // the reason is new with this plan: a 23505's `details` carries the
        // OFFENDING KEY VALUES, and for the venue-identity index one of those
        // values is the MT5 login. Per-request candidates are redacted
        // regardless of length (the MIN_REDACTABLE_SECRET_LENGTH floor is for
        // ENV candidates only), so a short broker login is genuinely removed
        // from this line rather than merely reported as unredactable.
        scrubSeamError(error, [
          api_key,
          apiSecretNormalized,
          passphraseOrNull,
          venueAccountId,
          venueServer,
        ]),
        error.code,
      );
      if (error.code === "23505") {
        /**
         * 154 / WIZCONT-02 (TWIN-8) — A 23505 IS NO LONGER ONE FACT.
         *
         * Until migration 20260812083206 this route saw exactly one unique
         * violation, so mapping every 23505 to DRAFT_ALREADY_EXISTS was true.
         * There are now two, they mean different things, and the copy for one
         * is simply wrong for the other. Read the name Postgres itself quoted
         * (from `message` only — see `pgConstraintName` for why never
         * `details`) and answer the fact that actually occurred.
         */
        const constraint = pgConstraintName(error);

        if (constraint === VENUE_IDENTITY_CONSTRAINT) {
          // THE RACE ARM. The fence above missed — two first-time submits
          // raced, or the key was created between the fence read and the RPC —
          // and the DB caught what the app could not. ⭐ FAIL TOWARD THE
          // EXISTING ROW: re-run the same resolver and hand back the row that
          // is already there. Never a write, never an overwrite; the existing
          // api_keys row carries strategy_keys membership and synced history.
          const venueMatch = venueAccountId
            ? await resolveByVenueIdentity(
                supabase,
                user.id,
                exchangeNormalized,
                venueAccountId,
                venueServer,
                [api_key, apiSecretNormalized, passphraseOrNull, venueAccountId, venueServer],
                // ⭐ 225-11 (CONN-03, Q2) — "after_index_refusal", NOT "fence". The
                // index has just refused this write, so the arm must name the key
                // that refused it, and the login-only index refuses on a login
                // alone: tier 3 of the pick (any live same-login key, even on a
                // different server) is what finds it. ⚠️ THE THIRD TIER ONLY
                // MATTERS WHILE THE LOGIN-ONLY INDEX IS LIVE and is DEAD after
                // plan 10 ships the server-aware index, which never refuses a
                // different-server write; the post-validation resolve above is
                // then the only path that refuses a working holder.
                "after_index_refusal",
              )
            : UNRESOLVED;
          if (venueMatch.kind === "draft") {
            // 225-05 / CONN-01 — the SAME by-name refusal as the pre-RPC arm,
            // through the SAME builder. The INSERT was refused by the index and
            // rolled back, so "the new key was not saved" holds here too.
            return venueDraftInProgressResponse(venueMatch.strategyName);
          }
          if (venueMatch.kind === "connected") {
            // 154.1 REVIEW CR — the SAME refusal as the pre-RPC arm, through the
            // SAME builder. Re-running the resolver is what makes this arm free:
            // it inherits the draft/non-draft discrimination without a second
            // implementation, so the race cannot answer a different sentence
            // from the fence for an identical database.
            //
            // ⭐ Reaching here means the INSERT was refused by the index and
            // rolled back by Postgres, so the "nothing new was created" clause
            // in this code's copy holds on this arm too — and on stronger ground
            // than on the pre-RPC one.
            return venueAlreadyConnectedResponse(venueMatch.strategyName, venueMatch.holder);
          }
          if (venueMatch.kind === "held" || venueMatch.kind === "failing_holder") {
            // 225-07 — `failing_holder` can only reach this arm in a race (the
            // pre-validation and post-validation arms admit it, and a key created
            // WITHOUT identity cannot trip the index). The INSERT was refused and
            // rolled back, so the same venue-neutral refusal is true for it.
            // INTERIM RULE (CONN-03): while the login-only index is live, this is
            // also where a failing key on a DIFFERENT server is met (tier 3 of
            // the pick), because the index refuses the new key regardless of
            // server and nothing here may swap across servers.
            // 167.1.2 REVIEW WR-04 (narrowed by REVIEW-R2 CR-01) — the live key
            // on this account has no strategy row but a composite uses it
            // (`strategy_keys`, read in `resolveOtherKeyUse`), so KEY_ORPHANED's
            // "no strategy uses it" is false for it. KEY_VENUE_ALREADY_CONNECTED
            // is the venue-neutral refusal whose copy holds for it: another
            // connected key of yours already reads this account, and the new
            // key was not saved (the INSERT above was refused and rolled back).
            // Same body `keys/validate-and-encrypt` answers, through the one
            // builder (225-11) that the post-validation `held` arm also uses.
            return keyVenueAlreadyConnectedResponse(
              venueMatch.kind === "held"
                ? venueMatch.holder
                : await readOwnAccountHolder(
                    supabase,
                    user.id,
                    venueMatch.holderId,
                    HOLDER_LOG_LABEL,
                  ),
            );
          }
          if (venueMatch.kind === "orphaned") {
            // 161-05 / WIZERR-03 — THE ORPHAN, DISCRIMINATED BEFORE THE PINNED
            // FENCE RATHER THAN BY EDITING IT. This arm used to fall through to
            // the `DRAFT_ALREADY_EXISTS` 409 at the bottom of this block, under
            // a rationale recorded here in 154.1: minting a code "would move the
            // copy-table pins (EXPECTED_TABLE_SIZE) for a state the user cannot
            // act on differently anyway".
            //
            // ⛔ THE SECOND HALF OF THAT WAS WRONG, and it is what WIZERR-03
            // corrects. The user CAN act differently — connect a different
            // account — so the fallthrough was buying a cheaper pin move with a
            // sentence the resolver had just disproved: `orphaned` is returned
            // only after the `source='wizard'` / `status='draft'` read came back
            // EMPTY, so "a wizard session with this key is already in progress"
            // is false at the moment we would say it.
            //
            // ⭐ THE FENCE 409 BELOW IS UNTOUCHED FOR ITS OWN CASE. This is a
            // new branch above it, not an edit to it (RESEARCH Pitfall 5): the
            // wizard-session constraint and the no-parseable-name case still
            // reach it byte-identical, which the negative control in
            // `route.test.ts` pins.
            //
            // ⭐ `code` FIRST, as a LITERAL — the shape
            // `wizardErrors.invariant.test.ts`'s scanner requires. It answers
            // 409, and that route's `statusRe` fragment is "400", so this
            // emitter is deliberately OUTSIDE the derived population (the same
            // as `DRAFT_ALREADY_EXISTS` and `VENUE_ALREADY_CONNECTED` beside
            // it). The shape is written correctly anyway so that widening the
            // fragment later reports this arm rather than silently missing it.
            //
            // ⚠️ AND THE ROSTER ROW IS OWED BY HAND FOR THE SAME REASON: the
            // coverage law cannot see a 409, so `KNOWN_CREATE_WITH_KEY_CODES`
            // gaining `KEY_ORPHANED` in this commit is what stops ConnectKeyStep
            // rejecting it as unrecognised and rendering UNKNOWN.
            return keyOrphanedResponse(venueMatch.holder);
          }
          // Unresolvable: the resolver is dark — a read faulted, or the
          // service-role credential is missing — so we could not establish
          // anything about what holds this key. Fall through to the 409 below.
          // ⛔ THE ORPHAN IS NO LONGER IN THIS BUCKET (161-05). What is left
          // here is the absence of a measurement, and the 154.1 rule still
          // governs it: we could not establish that a strategy holds the account
          // NOR that none does, so claiming either would be an unearned claim.
        } else if (
          constraint !== null &&
          !WIZARD_SESSION_CONSTRAINTS.has(constraint)
        ) {
          // ⛔ A NAMED CONSTRAINT WE DO NOT RECOGNISE — FAIL LOUD, NEVER
          // MIS-REPORT. Answering DRAFT_ALREADY_EXISTS here would tell the user
          // a specific, checkable thing that is false, and would bury the
          // arrival of a new constraint on this path in a 409 nobody reads.
          // The name is safe to log and to tag: it comes from `message`, which
          // Postgres composes from catalog names only.
          console.error(
            "[strategies/create-with-key] 23505 named an UNRECOGNISED constraint:",
            constraint,
          );
          captureToSentry(error, {
            tags: {
              surface: "strategies-create-with-key",
              step: "draft-rpc-unknown-constraint",
            },
            extra: { pg_code: error.code, constraint },
            secrets: [
              api_key,
              apiSecretNormalized,
              passphraseOrNull,
              venueAccountId,
              venueServer,
            ],
          });
          return NextResponse.json(
            { code: "UNKNOWN", error: "Could not create draft strategy" },
            { status: 500, headers: NO_STORE_HEADERS },
          );
        }
        // The wizard-session fence, or a 23505 whose message named no
        // constraint at all. ⭐ BYTE-IDENTICAL to the pre-154 arm — an
        // unparseable name is the UNKNOWN case and must keep the behaviour that
        // shipped, not invent a new one from an absence.
        return NextResponse.json(
          {
            code: "DRAFT_ALREADY_EXISTS",
            error:
              "A wizard session with this key is already in progress.",
          },
          { status: 409, headers: NO_STORE_HEADERS },
        );
      }
      if (error.code === "42501") {
        return NextResponse.json(
          {
            code: "UNKNOWN",
            error: "Permission denied. Please sign out and back in.",
          },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }
      // 140.3-13b / SEAMUX-08 — THE TERMINAL, UNCLASSIFIED RPC ARM. The two
      // branches above are Postgres conditions we already recognise and already
      // answer with their own status (23505 → 409 a real duplicate; 42501 → 403
      // a deliberate refusal, the DB analogue of a forwarded 4xx). Anything else
      // is a fault in a SECURITY DEFINER function only we can fix, and the user
      // is looking at a 500 with no explanation. `140.3-13a` applied the same
      // reading to `verify-strategy`'s persist arms.
      captureToSentry(error, {
        tags: { surface: "strategies-create-with-key", step: "draft-rpc-error" },
        extra: { pg_code: error.code },
        secrets: [api_key, apiSecretNormalized, passphraseOrNull, venueServer],
      });
      return NextResponse.json(
        { code: "UNKNOWN", error: "Could not create draft strategy" },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.strategy_id || !row?.api_key_id) {
      // 140.3-13b / SEAMUX-08 — CONTRACT VIOLATION, the DB-side twin of the
      // encrypt arm above: the RPC reported SUCCESS (no `error`) and returned a
      // body we cannot use. The key has already been validated and encrypted at
      // this point, so the caller has spent both seam budgets and gets nothing.
      captureToSentry(
        new Error("create-with-key: create_wizard_strategy succeeded with no usable row"),
        {
          tags: { surface: "strategies-create-with-key", step: "draft-rpc-contract" },
          extra: {
            row_present: row !== null && row !== undefined,
            has_strategy_id: Boolean(row?.strategy_id),
            has_api_key_id: Boolean(row?.api_key_id),
          },
          secrets: [api_key, apiSecretNormalized, passphraseOrNull, venueServer],
        },
      );
      return NextResponse.json(
        { code: "UNKNOWN", error: "RPC returned no rows" },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    /**
     * ⭐ 225-07 (Q1, D-25 / MT5D-08) — THE ADMISSION: A FAILING HOLDER GIVES UP
     * ITS SLOT TO THIS VALIDATED KEY.
     *
     * Reached only when the post-validation resolve (every venue since 225-11:
     * MT5 and ccxt alike) found a live key on this account that is not working
     * (`isWorkingHolder` false) and `validateKey` has proven THESE credentials
     * read-only. The draft above was created with no
     * identity; `swap_account_slot` now stamps the login and the server on it and
     * marks the failing key a duplicate of it, in one transaction. Nothing is
     * disconnected, unpublished or re-pointed. The swap itself re-checks D-18 on
     * the new key (ACCOUNT_SLOT_NEW_KEY_NOT_WORKING), so an unproven key cannot
     * take a slot even if this call were reached wrongly (T-225-19).
     *
     * ⭐ A REFUSED OR FAILED SWAP IS A REFUSAL, NOT A SUCCESS (225 PR-2 review
     * WR-01 + SF-M3, orchestrator decision 1). The admitted key was inserted with
     * NO identity, so the unique index cannot back-stop it: leaving it would
     * leave a second live same-owner key (with its own draft) on one account
     * while telling the user "connected" (concurrent admission, a composite
     * dependent, a holder that recovered). So the route undoes what THIS request
     * wrote, in code (no migration, no `p_swap_from_holder`): it deletes the key
     * it just inserted and then the draft it just created, and answers
     * `409 KEY_VENUE_ALREADY_CONNECTED`, the same builder as the `held` arm.
     *   · The key is deleted FIRST and only `WHERE venue_account_id IS NULL`. The
     *     RPC replays a same-session pair and cannot say whether it minted or
     *     replayed it, so a key that is already stamped is one a swap landed on
     *     (an earlier request of the same session, or a swap that landed and
     *     then lost its answer). Deleting it would destroy a live, slot-holding
     *     key, so zero rows deleted means nothing is undone. The FK is SET NULL,
     *     so the draft survives the key delete and is removed second.
     *   · Deleting rows THIS request created is not removing the user's data:
     *     the "keep data" rule protects what the user already had.
     *   · Logged with codes only. A delete that itself fails is a Sentry ERROR
     *     and the response is still the 409.
     * The swap failure itself is still logged at ERROR and sent to Sentry
     * (Rule 12), scrubbed with this request's secrets, the login and server
     * included.
     */
    if (failingHolderId !== null && venueAccountId !== null) {
      // @audit-skip: the demotion audit (api_key.account_duplicate_detected) and
      // the recompose enqueue land inside swapAccountSlot
      // (src/lib/venue-identity.ts), the one place that calls the RPC.
      const swap = await swapAccountSlot(rpcAdmin, {
        userId: user.id,
        exchange: exchangeNormalized,
        newKeyId: row.api_key_id,
        oldHolderId: failingHolderId,
        venueAccountId,
        venueServer,
      });
      if (!swap.ok) {
        // Set only by the zero-row arm below when the re-read finds the key
        // stamped: the swap landed, so the request continues to its success.
        let swapLanded = false;
        const swapSecrets = [
          api_key,
          apiSecretNormalized,
          passphraseOrNull,
          venueAccountId,
          venueServer,
        ];
        console.error(
          "[strategies/create-with-key] holder swap failed after the draft was created; rolling back this request's key and draft:",
          scrubSeamError(swap.error, swapSecrets),
        );
        captureToSentry(swap.error, {
          tags: { surface: "strategies-create-with-key", step: "holder-swap" },
          extra: { exchange: exchangeNormalized },
          secrets: swapSecrets,
        });
        // @audit-skip: compensating rollback of the key THIS request inserted
        // (a wizard draft's key, not yet user-visible); the create it undoes is
        // itself @audit-skip'd above and no user-visible state existed.
        const { data: removedKeys, error: keyDeleteErr } = await rpcAdmin
          .from("api_keys")
          .delete()
          .eq("id", row.api_key_id)
          .eq("user_id", user.id)
          .is("venue_account_id", null)
          .select("id");
        if (keyDeleteErr) {
          console.error(
            `[strategies/create-with-key] compensating delete of the new key failed: code=${keyDeleteErr.code}`,
          );
          captureToSentry(keyDeleteErr, {
            tags: { surface: "strategies-create-with-key", step: "holder-swap-rollback" },
            secrets: swapSecrets,
          });
        } else if ((removedKeys ?? []).length === 0) {
          // 225 PR-2 round-3 decision 1 (SF2-N1 / IN-12) — ZERO ROWS DELETED
          // MEANS THE KEY IS ALREADY STAMPED OR GONE. Re-read its
          // `venue_account_id` before answering: stamped means a swap landed on
          // it (a same-session replay that raced, or a swap that committed and
          // lost its answer), the key holds the slot, and "not saved" would be
          // false. That answers this request's normal success below. Anything
          // else keeps the 409. Paged with its own step either way.
          console.warn(
            "[strategies/create-with-key] compensating delete removed no key (already stamped or gone); nothing of this request's was undone",
          );
          captureToSentry(swap.error, {
            tags: { surface: "strategies-create-with-key", step: "holder-swap-rollback-noop" },
            secrets: swapSecrets,
          });
          const { data: stampedKey, error: stampReadErr } = await rpcAdmin
            .from("api_keys")
            .select("venue_account_id")
            .eq("id", row.api_key_id)
            .eq("user_id", user.id)
            .maybeSingle();
          if (stampReadErr) {
            console.error(
              `[strategies/create-with-key] re-read of the admitted key after a no-op rollback failed: code=${stampReadErr.code}`,
            );
          } else if (stampedKey?.venue_account_id != null) {
            swapLanded = true;
            // The key is stamped although this request's swap errored. Either
            // the swap committed and lost its answer, so `swapAccountSlot` never
            // ran its audit and recompose, or a same-session replay already
            // swapped and audited it. Run both here (225 N3-1): the recompose
            // enqueue is deduped, but the audit row can repeat in the replay case.
            // @audit-skip: the demotion audit lands inside afterSlotSwap (src/lib/venue-identity.ts).
            await afterSlotSwap(rpcAdmin, {
              userId: user.id,
              exchange: exchangeNormalized,
              newKeyId: row.api_key_id,
              oldHolderId: failingHolderId,
            });
          }
        } else {
          // @audit-skip: compensating rollback of the draft THIS request created
          // (source wizard, status draft, not yet user-visible).
          const { error: draftDeleteErr } = await rpcAdmin
            .from("strategies")
            .delete()
            .eq("id", row.strategy_id)
            .eq("user_id", user.id)
            .eq("source", "wizard")
            .eq("status", "draft");
          if (draftDeleteErr) {
            console.error(
              `[strategies/create-with-key] compensating delete of the new draft failed: code=${draftDeleteErr.code}`,
            );
            captureToSentry(draftDeleteErr, {
              tags: { surface: "strategies-create-with-key", step: "holder-swap-rollback" },
              secrets: swapSecrets,
            });
          } else {
            console.warn(
              "[strategies/create-with-key] holder swap refused; this request's key and draft were rolled back",
            );
          }
        }
        // 225 PR-2 round-3 decision 2 (WR-06) — SPLIT BY KIND, NO NEW COPY. A
        // refusal carries an `ACCOUNT_SLOT_` token (the same token
        // `account_identity.py`'s `_SLOT_REFUSAL` reads): the answer is
        // KEY_VENUE_ALREADY_CONNECTED, as before. A failure with no token (a
        // lock timeout, a network fault) is transient and a plain retry can
        // succeed, so it answers the retryable 503 UNKNOWN after the same
        // rollback, which is `WHERE venue_account_id IS NULL` and so safe.
        if (!swapLanded) {
          const swapMessage = (swap.error as { message?: unknown } | null | undefined)?.message;
          const isSlotRefusal =
            typeof swapMessage === "string" && /ACCOUNT_SLOT_[A-Z_]+/.test(swapMessage);
          return isSlotRefusal
            ? keyVenueAlreadyConnectedResponse(
                await readOwnAccountHolder(supabase, user.id, failingHolderId, HOLDER_LOG_LABEL),
              )
            : holderReadFailedResponse();
        }
      }
    }

    // #597 — force-derive the asset class on the freshly-created draft row. The
    // SECURITY DEFINER `create_wizard_strategy` RPC signature cannot carry
    // asset_class, so the row sits at the NOT NULL DEFAULT 'traditional' until
    // finalize force-derives it. Any compute fired during the wizard window
    // (e.g. sync-preview) would otherwise annualize on the wrong clock.
    //
    // MT5RECON-02: the stamp is now VENUE-AWARE — a crypto venue
    // (binance/okx/bybit/deribit/sfox) is 'crypto' (√365, byte-identical to
    // before), but mt5 is forex/CFD = 'traditional' (√252). "Every supported
    // exchange is crypto" is no longer true (mt5 joined SUPPORTED_EXCHANGES in
    // Phase 135), so `isCryptoExchange` (narrowed to the explicit CRYPTO_EXCHANGES
    // subset) is the single source of truth here. Owner-scoped (RLS +
    // belt-and-braces user_id filter). Mirrors finalize's venue-aware derive; an
    // mt5 draft annualized on √365 would inflate its Sharpe ~×1.20 vs peers.
    //
    // Non-blocking on failure: the column default leaves the row on √252 until
    // finalize re-derives it, so a transient write fault must not fail the whole
    // draft creation — just surface it for debugging (Rule 12).
    // @audit-skip: non-security annualization metadata (√365 crypto / √252
    // traditional) on a draft row that is NOT user-visible until finalize (which
    // audits the user-visible creation) — mirrors the finalize-wizard skip.
    const { error: assetClassErr } = await supabase
      .from("strategies")
      .update({
        asset_class: isCryptoExchange(exchange) ? "crypto" : "traditional",
      })
      .eq("id", row.strategy_id)
      .eq("user_id", user.id);
    if (assetClassErr) {
      console.warn(
        "[strategies/create-with-key] asset_class force-derive failed (non-blocking):",
        scrubSeamError(assetClassErr),
        assetClassErr.code,
      );
    }

    // H-0309 / M-0346: stable `ok: true` success discriminator so the wizard
    // client (and any future caller) can branch on `data.ok` uniformly across
    // create-with-key / finalize-wizard / keys-sync, matching the csv-finalize
    // envelope already on the wire. Error bodies keep their `{ code, error }`
    // shape and are discriminated by the absence of `ok` (res.ok / HTTP status).
    // ⚠️ F2 RESIDUAL (Phase 213): the RPC's internal replay returns the same
    // (strategy_id, api_key_id) shape as a fresh mint, so no `deduped` can be
    // set here without a RETURNS TABLE change (a migration, out of scope).
    // Reachable only on an F6 read fault or a true concurrent double-submit of
    // one session.
    return NextResponse.json(
      {
        ok: true,
        strategy_id: row.strategy_id,
        api_key_id: row.api_key_id,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    // SEAMCORE-06 / HI-02 — THROUGH THE LEAF, with this route's PER-REQUEST
    // secrets named.
    //
    // This catch wraps `validateKey` / `encryptKey` (and, since Phase 228, the
    // rotate seam call of the MT5 same-account arm), the calls whose request
    // bodies carry the raw exchange `api_key`, `api_secret` and `passphrase`,
    // and whose outgoing headers carry `X-Service-Key` and the minted
    // `X-Tenant-Claim`. undici embeds those headers in `err.message` and, in one
    // shape, in `err.name`. No module-level env list can know the body values,
    // so they are named explicitly, exactly as `validate-and-encrypt` does.
    //
    // It used to log `err.message` raw. The exposure was narrower than at
    // `validate-and-encrypt` only because `analytics-client` replaces the undici
    // message with a static NOT_REACHABLE_MESSAGE before it reaches here — a
    // property of a DIFFERENT file's catch ordering, not of this route. Any
    // direct throw, any `AnalyticsUpstreamError` echoing a request field, or any
    // refactor of that client re-opens it.
    // 167.1.2 REVIEW IN-05: `venueAccountId` too, as every other sink in this
    // route scrubs it. It is set from the validator before `encryptKey` runs,
    // so a throw from here on can echo it.
    console.error(
      "[strategies/create-with-key] caught exception:",
      scrubSeamError(err, [api_key, apiSecretNormalized, passphraseOrNull, venueAccountId, venueServer]),
    );

    // Classify into a stable wizardErrors code so the client never sees the raw
    // Railway message (H-0305). The mapping is the SHARED
    // classifyKeyValidationError (src/lib/wizardErrors.ts) — the SAME one
    // composite/add-key uses — so the single-key and "+ Add another key" paths
    // can never drift, and its HTTP status distinguishes client faults (400)
    // from upstream faults (502/503) for SLO consumers (H-0310).
    //
    // Phase 140 / SEAM-04: pass the caught VALUE, not `message`. The classifier
    // branches on `err instanceof CircuitOpenError` before its substring
    // cascade, and pre-stringifying here would destroy the type — sending a
    // breaker trip to the terminal UNKNOWN/500 ("something went wrong, our team
    // has been notified") during an infra outage.
    const { code, status } = classifyKeyValidationError(err);

    // 140.3-13b / SEAMUX-08 — THE TERMINAL ARM, expressed the only way it CAN be
    // expressed at this route.
    //
    // ⚠️ THIS ROUTE HAS NO LADDER OF TYPED `catch` BRANCHES to fall off the end
    // of — the shared `classifyKeyValidationError` IS the ladder, and its own
    // terminal is `{code:"UNKNOWN", status:500}`. So "the arm reached when the
    // caught value matched no typed branch" is, here, exactly `code ===
    // "UNKNOWN"`. Reading the classifier's verdict is what makes the policy
    // mechanical at this site instead of a re-implementation of its cascade.
    //
    // Most of what the classifier DID recognise is excluded for free and for
    // the policy's own reasons: `SERVICE_UNAVAILABLE_RETRY` is the breaker
    // short-circuit, `KEY_NETWORK_TIMEOUT` the timeout, and every
    // `KEY_INVALID_SIGNATURE` / `KEY_AUTH_FAILED` / `KEY_MT5_*` verdict is a
    // caller fault. None of those is our defect and none should page anyone.
    //
    // ⭐ BUT "RECOGNISED" STOPPED MEANING "NOT OURS" AT 153.7-02, WHICH IS WHY
    // THE PREDICATE IS A SET AND NO LONGER `code === "UNKNOWN"` (153.7 review
    // WR-02). That plan gave `INTERNAL` and `ADAPTER_INIT_FAILED` verdict rows
    // resolving to `SEAM_INTERNAL_FAULT`. Both are OUR defect by the Python
    // emitter's own words — `INTERNAL` is literally `validate_key_permissions`'
    // unclassified-exception escape — and before that commit both resolved to
    // `UNKNOWN` and PAGED. Classifying a fault better is not a reason to stop
    // hearing about it, so the population is now named explicitly in
    // `OUR_DEFECT_KEY_ERROR_CODES` (shared, one set, both key routes) instead of
    // being inferred from the classifier's terminal. The sentence above and the
    // code below now say the same thing again.
    //
    // ⚠️ PLACEMENT IS DELIBERATE — AFTER the classify call and BEFORE the
    // `headers` computation, so this route's breaker cell (CONTEXT: "the best in
    // the audit") is left exactly as it was: the caught VALUE still reaches the
    // shared classifier unmodified, the status is still derived from the
    // classifier, and the conditional `Retry-After` below still branches on the
    // same `err instanceof CircuitOpenError`.
    if (OUR_DEFECT_KEY_ERROR_CODES.has(code)) {
      captureToSentry(err, {
        tags: { surface: "strategies-create-with-key", step: "unclassified-key-error" },
        extra: { exchange: exchangeNormalized },
        secrets: [api_key, apiSecretNormalized, passphraseOrNull, venueServer],
      });
    }

    // Mirror the `Retry-After` the resilience core already publishes on its own
    // 503 envelope, so a breaker trip is retryable by contract and not just by
    // copy — AND, since 161-06 / WIZERR-05, relay the wait the UPSTREAM itself
    // advertised when it was the upstream and not the breaker that failed.
    //
    // ⭐ THE WHOLE DECISION LIVES IN `keyRouteFailureHeaders`, NOT HERE. Both
    // halves — the breaker cooldown and the seam's own wait — plus the
    // precedence between them and TRAP-3's absence rule are that function's
    // docblock. It is SHARED with `composite/add-key`, whose catch is this
    // one's twin: the two previously carried a hand-duplicated ternary kept in
    // step by comments in both files, which is exactly the arrangement
    // `strategyGate.ts` records diverging anyway.
    //
    // ⚠️ Placement is unchanged and still deliberate: AFTER the classify call
    // and BEFORE the return, so this route's breaker cell is left exactly as it
    // was — the caught VALUE still reaches the shared classifier unmodified and
    // the status is still the classifier's.
    const headers = keyRouteFailureHeaders(err);
    return NextResponse.json({ code }, { status, headers });
  }
});

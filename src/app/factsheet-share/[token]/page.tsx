// SECURITY BOUNDARY:
// This is a PUBLIC route and the ONLY tokenized factsheet surface
// (ruling D-04 — the tearsheet and PDF routes are deliberately OUT of scope and
// still 404 for a recipient). Four reads happen here, all on the admin
// (service_role) transport:
//   (1) `strategy_shares(strategy_id, generation, nonce)` filtered to
//       `revoked_at IS NULL` — the candidate set for the constant-time scan.
//       ⛔ `nonce` joined the MAC pre-image at the founder ruling of
//       2026-08-27 and is a MAC INPUT ONLY: it must never be rendered, logged,
//       put in a URL, or passed into the payload. It derives nothing without
//       SHARE_TOKEN_SECRET, but it is also the one column whose secrecy makes a
//       destroyed-and-recreated share row unforgeable, so leaking it hands an
//       attacker the only database-side value they cannot otherwise obtain;
//   (2) `fetchAndBuildPayloadWithReason(strategy_id, <identity predicate>)` — the SAME
//       builder the owner lane calls, invoked DIRECTLY;
//   (3) `compute_jobs(status, kind, created_at, claimed_at,
//       member_progress_at:metadata->>member_progress_at)` filtered to
//       `strategy_id = <the matched strategy id>`, newest first, limited to
//       COMPUTE_STATE_READ_LIMIT rows (Phase 167.2, KCS-11). It runs ONLY when
//       the payload is pending, after the match, and never through the cached
//       wrapper. Its sole output is which of two neutral sentences the pending
//       card says. The five fields are exactly what `deriveComputeState` needs:
//       never `last_error`, never `error_kind`, never `metadata` whole (it
//       carries source and correlation ids), never owner identity.
//   (4) `strategy_keys` — a head-only COUNT (`countCompositeMembers`) filtered
//       to `strategy_id = <the matched strategy id>`, inside (3)'s pending
//       branch only. It returns no rows and no columns, only whether the
//       strategy has composite members, so (3)'s job selection can prefer the
//       stitch job (Phase 167.2 review IN-03/IN-05). Added 2026-09-24.
//
// ⛔ THE SESSION READ (Phase 196 OQ-3, 2026-11-08). After the match, and only
// then, the page asks ONE question of the request client: does a session exist.
// The answer is one boolean that chooses the slim visitor header's chrome (the
// "Sign up" button and the sign-up line are shown without a session, never with
// one). It does not read a profile, a role or any owner state, it is never
// passed to `fetchAndBuildPayload` or `withViewerAum`, and it changes no data,
// no AUM rule and no owner control: every recipient gets the same payload.
// The rate-limit card and the 410 redirects run before it, so the enumeration
// defence is unchanged. The header links leave this URL, which is why
// `next.config.ts` sends `Referrer-Policy: no-referrer` for this path.
//
// ⛔ THE CONSTANT-TIME HMAC MATCH IS THE ONLY AUTHORIZATION. There is no RLS
// gate, and no status predicate on the payload read — deliberately, because
// the whole point is that an UNPUBLISHED strategy renders for the holder of a
// valid capability. If you are about to add a query here, ask what bounds it:
// (1) is bounded by `revoked_at IS NULL`, (2), (3) and (4) are bounded by the
// matched strategy id. NEVER read an arbitrary id, never widen the projection to owner
// identity / api_keys / holdings / AUM.
//
// ⛔ SL-1 — THIS MODULE HAS NO CACHE REACH, AND THAT IS THE STRUCTURAL ARGUMENT.
// It imports `@/lib/factsheet/fetch-and-build-payload` and does NOT import
// `factsheet/[id]/v2/page.tsx`, so `buildFactsheetPayloadCached` is not
// reachable from here at all. That matters because the `unstable_cache` key on
// the id route carries no viewer: its `keyParts` are the shape version, the id,
// the row's `computed_at` and the row's `computation_status`, and none of them
// is viewer-dependent (`buildFactsheetPayloadCached`; 167.2.1-REVIEW WR-02 made
// `computed_at` a real key member, and before that the key was the id alone;
// 166.3.1 D-05 added `computation_status`, because `computed_at` now moves only
// on a successful write).
// A viewer-dependent payload routed through that wrapper would be served to
// every subsequent ANONYMOUS visitor to `/factsheet/<id>` until the key moves
// (a status change or a successful compute) or the 3600s TTL runs out,
// silently, with the poisoning request being the owner's own and therefore
// rendering correctly.
// ⛔ Do not "reuse the cache for speed" here. Do not generalise the wrapper.

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import type { Metadata } from "next";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { publicIpLimiter, checkLimit, getClientIp } from "@/lib/ratelimit";
import { verifyShareToken } from "@/lib/strategy-share-token";
import {
  fetchAndBuildPayloadWithReason,
  type StrategyVisibility,
} from "@/lib/factsheet/fetch-and-build-payload";
import {
  COMPUTE_STATE_READ_LIMIT,
  FACTSHEET_CHAIN_KINDS,
  deriveComputeState,
  recipientArm,
  type ComputeJobRow,
  type ComputeState,
} from "@/lib/compute-state";
import { SHARE_CARD_COPY } from "@/lib/status-surface-copy";
import type { DegradeId } from "@/lib/degrade-warnings";
import { countCompositeMembers } from "@/lib/strategy-shape";
import { captureToSentry } from "@/lib/sentry-capture";
import { isAuthSessionMissingError, type SupabaseClient } from "@supabase/supabase-js";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { FactsheetView } from "@/app/factsheet/[id]/v2/FactsheetView";
import { withViewerAum } from "@/lib/factsheet/viewer-aum";
import { SignUpLine, VisitorHeader } from "@/components/factsheet/VisitorHeader";
import { LegalFooter } from "@/components/legal/LegalFooter";

/** The registry entry each arm of the share card is (a literal table, so the degrade scan sees the ids). */
const SHARE_CARD_ENTRY = {
  in_progress: "factsheet.share-card-in-progress",
  not_available: "factsheet.share-card-not-available",
} as const satisfies Record<keyof typeof SHARE_CARD_COPY, DegradeId>;

// DO NOT cache at the edge. Shared caches are keyed on the URL, not on the
// token's revocation state, so a cached response could be replayed after a
// revoke and resurrect a dead link. The `revoked_at IS NULL` filter below makes
// a revoke immediate; `force-dynamic` guarantees no ISR/edge entry outlives
// that write. (Same reasoning as `/scenario-share/[token]`.)
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Where every miss class on this lane ends up (D-08). A failed read is not a miss. */
const GONE_PATH = "/factsheet-share/gone";

/** 32-byte base64url digest, no padding — the shape `deriveShareToken` emits. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * ⛔ SL-1d — STATIC metadata, and deliberately threadbare.
 *
 * There is NO `generateMetadata` here and NO OG image reference, which is a
 * decision and not an oversight. `/api/og/factsheet/[id]` is CDN-cached,
 * URL-keyed and un-revocable behind a 7-day `stale-while-revalidate`; pointing
 * this page at it would publish a permanent public image of a private strategy
 * that no revoke could withdraw. The metadata also carries no strategy name —
 * a title is fetched by unauthenticated crawlers and cached by third parties,
 * so naming the strategy here would leak it outside the capability.
 *
 * (The sibling `/scenario-share` lane does the same in its `layout.tsx`. A preview
 * shows the site's one static share image, which names nothing.)
 */
export const metadata: Metadata = {
  title: "Factsheet",
  description: "A privately shared strategy factsheet.",
  robots: "noindex",
};

/**
 * One active share row. Projection is exactly what the scan needs — and no more.
 *
 * ⛔ `nonce` IS PART OF THE MAC PRE-IMAGE (founder ruling 2026-08-27) and must
 * be selected, or nothing verifies. It is a MAC INPUT, never a credential and
 * never rendered: it derives nothing without SHARE_TOKEN_SECRET, it does not
 * appear in the URL, and it must not reach the payload, the DOM or a log line.
 * The active index carries `INCLUDE (nonce)` so reading it costs no heap fetch.
 */
type ShareCandidate = {
  strategy_id: string;
  generation: number;
  nonce: string;
};

/**
 * ⛔ THE IDENTITY PREDICATE, NAMED AND COMMENTED SO IT CANNOT BE MISREAD.
 *
 * `fetchAndBuildPayload` runs on the SERVICE-ROLE admin client, where the
 * injected predicate is the ONLY visibility gate — which is exactly why the
 * parameter is required with no default. Passing identity here is not a missing
 * gate: authorization ALREADY happened, via the constant-time HMAC match below.
 * The token IS the authorization, and the entire feature is that an unpublished
 * strategy renders for its holder, so a `status='published'` predicate here
 * would make every share link 404 for precisely the strategies it exists for.
 *
 * ⛔ Scope: this constant is LOCAL to the recipient lane. Do not export it, do
 * not move it into `@/lib/visibility` beside `withPublishedOnly`, and above all
 * do not pass it — or anything like it — to `buildFactsheetPayloadCached`,
 * which is unreachable from this module by construction (see the header).
 */
const withTokenBearer: StrategyVisibility = (query) => query;

/**
 * Read every ACTIVE share row and constant-time-compare the presented token
 * against each candidate's derived token (D-07).
 *
 * WHY A SCAN AT ALL: the token is a pure MAC, and nothing token-derived is
 * stored (D-02 forbids a token at rest, raw or hashed), while D-01 keeps the
 * strategy id out of the URL. Together those leave the server with no lookup
 * key, so there is nothing to index on. `UNIQUE(strategy_id)` caps the
 * candidate set at one active row per strategy.
 *
 * EARLY EXIT IS FINE, and the reason is worth stating because "constant-time"
 * and "early exit" look contradictory. The timing signal an early exit could
 * leak is a byte-prefix oracle against ONE secret; here each comparison is
 * against a DIFFERENT candidate's derived token, so an attacker learns at most
 * how far down an ordering they matched — and to reach a comparison at all they
 * must already hold a token that verifies. `timingSafeEqual` inside
 * `verifyShareToken` is what closes the per-comparison oracle.
 *
 * ⚠️ REVISIT THRESHOLD: above ~1,000 active share rows (recorded in
 * `strategy-share-token.ts`). The O(1) alternative extends the token format and
 * needs founder sign-off — do not adopt it silently.
 */
async function findShareMatch(token: string): Promise<ShareCandidate | null> {
  const admin = createAdminClient();
  // The generated database.types.ts has not been regenerated for
  // `strategy_shares` (the table lands in plan 164-02), so the typed `.from()`
  // overload does not know it. Cast through unknown — the single place to
  // delete once the types regeneration lands (mirrors the
  // flip_capital_ownership_to_team_review cast in
  // src/app/api/strategies/[id]/ownership/route.ts).
  const { data, error } = await (
    admin.from as unknown as (table: "strategy_shares") => {
      select: (cols: string) => {
        is: (
          col: string,
          value: null,
        ) => Promise<{
          data: ShareCandidate[] | null;
          error: { message?: string } | null;
        }>;
      };
    }
  )("strategy_shares")
    .select("strategy_id, generation, nonce")
    .is("revoked_at", null);

  if (error) {
    // error-absent ≠ legit-absent. A PostgREST error returns {data:null,error}
    // WITHOUT throwing, and a silent empty candidate set would tell the holder
    // of a LIVE link that it is dead. So it throws to the error boundary, which
    // offers "Try again" (Phase 314 D-06).
    //
    // ⛔ The text is FIXED: no cause, no id, no token. This read runs before any
    // comparison, so every token gets the same error and an outage tells nobody
    // whether a token exists. The database message stays in the server log, and
    // `onRequestError` (src/instrumentation.ts) reports the throw, once.
    console.error("[factsheet-share/page] active share read failed", {
      message: error.message,
    });
    throw new Error("factsheet share read failed");
  }

  for (const candidate of data ?? []) {
    if (
      verifyShareToken(
        token,
        candidate.strategy_id,
        candidate.nonce,
        candidate.generation,
      )
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * One row of read (3), in the projection the read asks for. The heartbeat is
 * lifted out of `metadata` by a PostgREST JSON-path alias, so the rest of that
 * column (source, correlation ids) never leaves the database.
 */
type ShareComputeJobRow = {
  status: string | null;
  kind: string | null;
  created_at: string | null;
  claimed_at: string | null;
  member_progress_at: string | null;
};

/**
 * Read (3) of the header: the matched strategy's compute state, for the
 * pending card only (KCS-11).
 *
 * ⛔ BOUNDED BY THE MATCHED STRATEGY ID AND NOTHING ELSE, projecting five
 * fields. A widened projection or a second bound on this public route is a
 * founder decision (167.2 KCS-17), not an edit.
 *
 * Every way this can fail derives `unreadable`, which the page folds into the
 * sentence that promises nothing. A PostgREST error, a throw, and an answer
 * that is not a row array are logged by message only, like `findShareMatch`:
 * error-absent is not legit-absent, and a failed read read as "no jobs" would
 * be a claim with no evidence behind it.
 *
 * A module-level function rather than inline code so the server clock is read
 * outside the component body.
 */
async function readShareComputeState(
  strategyId: string,
): Promise<ComputeState> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("compute_jobs")
      .select(
        "status, kind, created_at, claimed_at, member_progress_at:metadata->>member_progress_at",
      )
      .eq("strategy_id", strategyId)
      // 167.2-REVIEW-SFH M-5: only the kinds the selection can pick. Without
      // it a strategy whose newest 100 rows are recurring cron kinds
      // (`reconcile_strategy`, `sync_funding`) derived `unreadable` on every
      // render. Adds no column; the matched id stays the one bound.
      .in("kind", [...FACTSHEET_CHAIN_KINDS, "stitch_composite"])
      .order("created_at", { ascending: false })
      .limit(COMPUTE_STATE_READ_LIMIT);

    // 167.2-REVIEW IN-03: a head count bounded by the same matched id (no row
    // and no column leaves it), so an old stitch answers only while the
    // strategy has members. A count that cannot be read keeps the stitch rule.
    const memberCount = await countCompositeMembers(
      admin as unknown as SupabaseClient,
      strategyId,
    );
    if (error || !Array.isArray(data)) {
      const message = error?.message ?? "compute_jobs answer was not a row array";
      // 167.2-REVIEW-SFH M-6: the matched strategy id joins the server log
      // (never the page), so a failure can be tied to a strategy, and the
      // failure is captured with tags only.
      console.error("[factsheet-share/page] compute-state read failed", {
        strategyId,
        message,
      });
      captureToSentry(new Error(message), {
        tags: { route: "factsheet-share/page", stage: "compute-state" },
      });
      return deriveComputeState({ readError: true });
    }

    // Re-shaped into `ComputeJobRow` so the stitch heartbeat rule in
    // `isStitchStalled` applies unchanged.
    const rows: ComputeJobRow[] = (data as ShareComputeJobRow[]).map((r) => ({
      status: r.status ?? undefined,
      kind: r.kind ?? undefined,
      created_at: r.created_at ?? undefined,
      claimed_at: r.claimed_at,
      metadata: { member_progress_at: r.member_progress_at },
    }));
    return deriveComputeState({
      rows,
      readExhaustive: rows.length < COMPUTE_STATE_READ_LIMIT,
      nowMs: Date.now(),
      preferStitch: !(memberCount.ok && memberCount.count === 0),
    });
  } catch (err) {
    console.error("[factsheet-share/page] compute-state read failed", {
      strategyId,
      message: err instanceof Error ? err.message : String(err),
    });
    captureToSentry(err, {
      tags: { route: "factsheet-share/page", stage: "compute-state" },
    });
    return deriveComputeState({ readError: true });
  }
}

/**
 * Whether the recipient holds a session (OQ-3, session wins). Chrome only: the
 * result picks the visitor header's "Sign up" and the sign-up line, and goes
 * nowhere else. Any failure reads as "no session", which shows the sign-up
 * chrome and changes nothing a recipient can see of the strategy.
 */
async function readRecipientSession(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error && !isAuthSessionMissingError(error)) {
      captureToSentry(error, { tags: { area: "factsheet-share-session", stage: "get-user" } });
    }
    return Boolean(user);
  } catch (err) {
    captureToSentry(err, { tags: { area: "factsheet-share-session", stage: "get-user" } });
    return false;
  }
}

export default async function FactsheetSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // 1. LIMIT FIRST — before any DB read and before any HMAC work (D-07). This
  //    ordering is the enumeration defence: without it, an attacker gets a free
  //    scan of every active share row per request. The denial renders a NEUTRAL
  //    "try again" card rather than the 410, so being rate-limited cannot be
  //    read as a signal about whether the token exists.
  const hdrs = await headers();
  const ip = getClientIp(hdrs);
  const rl = await checkLimit(publicIpLimiter, `factsheet-share:${ip}`);
  if (!rl.success) {
    return (
      <div className="flex min-h-full flex-col">
        {/* No session read on this path, so the header cannot offer "Sign up". */}
        <VisitorHeader showSignUp={false} />
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-16">
          <EmptyStateCard
            heading="Please try again shortly"
            body="Too many requests from your network right now. Wait a moment and reload this page."
          />
        </main>
        <div className="factsheet-v2-no-print">
          <LegalFooter />
        </div>
      </div>
    );
  }

  // 2. Format guard. A malformed token takes the SAME path as an unknown one —
  //    uniform WITHIN this lane — and does so without touching the database.
  if (!TOKEN_RE.test(token)) {
    console.warn("[factsheet-share/page] malformed token -> 410", {
      length: token.length,
    });
    redirect(GONE_PATH);
  }

  // 3. Bounded constant-time scan over ACTIVE rows only.
  const match = await findShareMatch(token);
  if (!match) {
    // Unknown and revoked converge here (a failed read threw above). A holder of
    // a dead link learns only that it is dead, which they already knew by trying it.
    console.warn("[factsheet-share/page] no active share matched -> 410");
    redirect(GONE_PATH);
  }

  // 3b. Session presence, for the visitor header only (OQ-3). After the match,
  //     so the rate limit and every 410 path never touch it.
  const signedIn = await readRecipientSession();

  // 4. The SAME builder the owner lane calls, invoked DIRECTLY — never through
  //    the cached wrapper, which this module cannot reach (see the header).
  const built = await fetchAndBuildPayloadWithReason(match.strategy_id, withTokenBearer);
  // A failed read is not "not available yet": retrying can clear it, so it goes to the
  // error boundary, as on the owner's page. The resolve stage has already reported it.
  if (built.payload === null && built.reason === "read_error") {
    throw new Error("factsheet share payload read failed");
  }
  const payload = built.payload;

  if (!payload) {
    // ⛔ NOT the 410. The token is VALID; the analytics payload simply is not
    // built yet (still computing, or a CSV strategy whose daily returns have
    // not been ingested). Telling the recipient the link is dead would be a
    // false statement about a live link, and "still computing" is exactly when
    // an owner is most likely to have shared it. Content-free: no strategy
    // name, no metrics, no owner chrome.
    console.warn("[factsheet-share/page] valid token, payload pending", {
      strategyId: match.strategy_id,
    });
    // KCS-11: say "being prepared" ONLY when a job will still do work. Every
    // other state, the unreadable one included, gets the sentence that
    // promises nothing: a link over a failed compute must not tell its
    // recipient the data is on its way.
    const computeState = await readShareComputeState(match.strategy_id);
    const arm =
      recipientArm(computeState) === "in_progress"
        ? "in_progress"
        : "not_available";
    return (
      <div className="flex min-h-full flex-col">
        <VisitorHeader showSignUp={!signedIn} />
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-16">
          {/* Phase 199 plan 18 (D-04): the card keeps its shipped JSX; a wrapper carries the
              registered id of its arm (class recipient: no key, no state). */}
          <div data-degrade-id={SHARE_CARD_ENTRY[arm]}>
            <EmptyStateCard
              heading={SHARE_CARD_COPY[arm].heading}
              body={SHARE_CARD_COPY[arm].body}
            />
          </div>
        </main>
        <div className="factsheet-v2-no-print">
          <LegalFooter />
        </div>
      </div>
    );
  }

  // 5. Recipient render. `recipientShare` suppresses the Copy-Link control and
  //    the outbound navigation STRUCTURALLY: there is no `?share=1` on this URL
  //    to sniff, and `useShareMode()` (which serves the id route, D-09) is left
  //    byte-unchanged. Both props are REQUEST-scoped render props — they are
  //    never folded into FactsheetPayload, because the payload is the object the
  //    shared public cache serves and lane state inside it would be published to
  //    everyone (the T-150-27 rule).
  return (
    <>
      <VisitorHeader showSignUp={!signedIn} />
      <main>
        <FactsheetView
          // 194 D-22: a share-link recipient is not an allocator or the manager; no AUM in the data.
          payload={withViewerAum(payload, false)}
          viewerNotice="shared_privately"
          recipientShare
          beforeFooterSlot={signedIn ? undefined : <SignUpLine />}
        />
      </main>
      <div className="factsheet-v2-no-print">
        <LegalFooter />
      </div>
    </>
  );
}

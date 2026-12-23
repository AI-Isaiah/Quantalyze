/**
 * Phase 167.2 / KCS-13, KCS-14 — the LOCKED copy for surfaces S4 to S9: the
 * /strategies key mark and share note, the owner pending factsheet's state and
 * remedy lines, the owner share note, the public pending sentence and the share
 * page's two arms.
 *
 * ⛔ Every string here is copied VERBATIM from 167.2-UI-SPEC.md § Copywriting
 * Contract and pinned character for character by status-surface-copy.test.ts
 * (the 167 D-11 house convention). Change a string only with its UI-SPEC row
 * and its pin, in the same commit. Special characters are named constants, as
 * in AllocatorSyncStatus.tsx: U+2014 em dash (the two share-page bodies) and
 * U+00B7 middle dot (the key-mark captions). Apostrophes are ASCII U+0027.
 * Numbers inside a sentence are rendered from their constants, never typed.
 *
 * TOTALITY: the state-line, remedy, shape-remedy and recipient-note tables are
 * `satisfies Record<…>` over their key unions, and `stateLineKeyOf` switches
 * exhaustively over the ComputeState discriminant, so a state with no row is a
 * compile error rather than a blank line on a page.
 *
 * No client directive: server pages call these functions.
 */

import { EXCHANGES } from "./closed-sets";
import type { ComputeJobRow, ComputeState, RecipientArm } from "./compute-state";
import { formatCloseDay } from "./factsheet/returns-unit";
// Type-only (Phase 167.2.1): erased at build, so this copy module pulls in
// none of the builder's server-side imports.
import type {
  NotBuildableDetail,
  NotBuildableReason,
} from "./factsheet/fetch-and-build-payload";
import type { ShareAffordanceMode } from "./share-affordance";
import type { StrategyShape } from "./strategy-shape";
import { STALL_THRESHOLD_MS } from "./sync-progress";

const EM_DASH = "—"; // U+2014 — NOT a hyphen-minus.
const MIDDLE_DOT = "·"; // U+00B7 — NOT a period or a bullet.

/** The stall threshold in whole minutes (720 000 ms → 12). */
const STALL_MINUTES = STALL_THRESHOLD_MS / 60_000;

// ── S6 — KCS-09 owner state lines ─────────────────────────────────────────

export type StateLineTone = "muted" | "amber" | "red";

/** One row per owner state line (UI-SPEC § KCS-09). */
type StateLineKey =
  | "queued"
  | "retrying"
  | "running_fetch"
  | "running_member"
  | "running_compute"
  | "running_unknown"
  | "stalled"
  | "failed_permanent"
  | "failed_transient"
  | "failed_orphaned"
  | "failed_unknown"
  | "failed_other"
  | "finished"
  | "finished_build_unreadable"
  | "finished_analytics_failed"
  | "never_started"
  | "unreadable";

/** `{n}` and `{m}` are the only slots; filled from the derived memberOf. */
const RUN_MEMBER_TEMPLATE =
  "Fetching trades for this composite strategy: key {n} of {m}.";

const STATE_LINES = {
  queued: {
    id: "KCS09-QUEUED",
    tone: "muted",
    text: "A computation for this strategy is queued and has not started yet.",
  },
  retrying: {
    id: "KCS09-RETRYING",
    tone: "amber",
    text: "The last attempt hit a temporary problem, and the service is retrying it automatically.",
  },
  running_fetch: {
    id: "KCS09-RUN-FETCH",
    tone: "muted",
    text: "Fetching this strategy's trades from the exchange.",
  },
  running_member: {
    id: "KCS09-RUN-MEMBER",
    tone: "muted",
    text: RUN_MEMBER_TEMPLATE,
  },
  running_compute: {
    id: "KCS09-RUN-COMPUTE",
    tone: "muted",
    text: "Computing this strategy's analytics from its trades.",
  },
  running_unknown: {
    id: "KCS09-RUN-UNKNOWN",
    tone: "muted",
    text: "The analytics service is working on this strategy.",
  },
  stalled: {
    id: "KCS09-STALLED",
    tone: "amber",
    text: `The computation for this composite strategy stopped reporting progress more than ${STALL_MINUTES} minutes ago.`,
  },
  failed_permanent: {
    id: "KCS09-FAIL-PERMANENT",
    tone: "red",
    text: "The last computation stopped on a problem that retrying alone will not resolve.",
  },
  failed_transient: {
    id: "KCS09-FAIL-TRANSIENT",
    tone: "amber",
    text: "The last computation stopped after its automatic retries ran out.",
  },
  failed_orphaned: {
    id: "KCS09-FAIL-ORPHANED",
    tone: "amber",
    text: "The last computation stopped before it finished because the process running it went away.",
  },
  failed_unknown: {
    id: "KCS09-FAIL-UNKNOWN",
    tone: "amber",
    text: "The last computation stopped, and the service could not tell why.",
  },
  failed_other: {
    id: "KCS09-FAIL-OTHER",
    tone: "amber",
    text: "The last computation did not finish.",
  },
  finished: {
    id: "KCS09-FINISHED",
    tone: "amber",
    text: "The last computation finished, but we could not build the factsheet from its results.",
  },
  // 167.2.1-REVIEW-R2 WR-03 — the jobs finished, but the owner build could not
  // READ the row (`read_error`, or `not_visible` under the owner predicate), so
  // nothing was built from the results and KCS09-FINISHED's "we could not
  // build the factsheet from its results" would be false. States only what is known, beside
  // KCS12-PROBE-UNREADABLE's "We could not check …".
  finished_build_unreadable: {
    id: "KCS09-FINISHED-UNREADABLE",
    tone: "muted",
    text: "The last computation finished. We could not read its results to build the factsheet.",
  },
  // 164.6.6.3.3 D-08 (UI-SPEC section 4.1) — the jobs finished, but the stored
  // analytics row reads `failed`: the data itself could not be computed from,
  // and waiting does not change that, so the tone is red (DESIGN.md: red is a
  // permanent failure). Names the cause the owner can act on and nothing
  // internal: no status, job or error word. The "logged" promise is made true
  // by the writer-failure census (plan 07).
  finished_analytics_failed: {
    id: "KCS09-FINISHED-ANALYTICS-FAILED",
    tone: "red",
    text: "Analytics couldn't be computed from this data. We've logged the error.",
  },
  never_started: {
    id: "KCS09-NEVER",
    tone: "muted",
    text: "No computation is running for this strategy, and none is on record.",
  },
  unreadable: {
    id: "KCS09-UNREADABLE",
    tone: "muted",
    text: "We could not read this strategy's computation status.",
  },
} as const satisfies Record<
  StateLineKey,
  { id: string; tone: StateLineTone; text: string }
>;

/**
 * 167.2.1-REVIEW-R2 WR-03 — what the owner page knows about its own build,
 * beside the compute-job state. `buildUnreadable` is true when the owner
 * build's admin read failed or found no row, so the page never learned
 * whether the stored results can build. Only KCS09-FINISHED claims a build
 * outcome, so it is the only line this changes; every other line is about the
 * jobs alone and stays true.
 */
export type OwnerBuildFacts = {
  buildUnreadable: boolean;
  /**
   * 164.6.6.3.3 D-08 — the stored analytics row's `computation_status` is
   * `failed`. Optional so callers that never learn it keep compiling. Like
   * `buildUnreadable` it changes only KCS09-FINISHED, the one line that claims
   * a build outcome; `buildUnreadable` wins when both are set, because an
   * unread row cannot be called failed.
   */
  analyticsFailed?: boolean;
};

function stateLineKeyOf(
  state: ComputeState,
  build?: OwnerBuildFacts,
): StateLineKey {
  switch (state.state) {
    case "queued":
      return "queued";
    case "retrying":
      return "retrying";
    case "running":
      if (state.memberOf) return "running_member";
      if (state.phase === "fetch") return "running_fetch";
      if (state.phase === "compute") return "running_compute";
      return "running_unknown";
    case "stalled":
      return "stalled";
    case "failed":
      switch (state.errorKind) {
        case "permanent":
          return "failed_permanent";
        case "transient":
          return "failed_transient";
        case "orphaned":
          return "failed_orphaned";
        case "unknown":
          return "failed_unknown";
        default:
          return "failed_other";
      }
    case "finished":
      if (build?.buildUnreadable) return "finished_build_unreadable";
      if (build?.analyticsFailed) return "finished_analytics_failed";
      return "finished";
    case "never_started":
      return "never_started";
    case "unreadable":
      return "unreadable";
  }
}

/**
 * Phase 199 plan 18 (D-04, SC-4, UI-SPEC "Factsheet", owner state lines) — the lines that report
 * a computation that did not complete name the day it was last attempted: the failed arms and the
 * stalled arm. A queued, retrying or running line is about now, a finished, never-started or
 * unreadable line is about the build or the read, so none of those takes a day.
 */
const DATED_STATE_KEYS: ReadonlySet<StateLineKey> = new Set<StateLineKey>([
  "stalled",
  "failed_permanent",
  "failed_transient",
  "failed_orphaned",
  "failed_unknown",
  "failed_other",
]);

/** Both shipped openings, `The last computation …` (failed) and `The computation …` (stalled). */
const DATED_OPENING = /^The (?:last )?computation /;

/** True when `day` renders as a real day: a malformed one is never printed as a guess. */
function usableDay(day: string | null | undefined): day is string {
  return typeof day === "string" && formatCloseDay(day) !== "\u2014";
}

/**
 * Whether `ownerStateLine(state, build, day)` prints a day: the state is a failed or stalled one
 * and `day` is a usable ISO day. The page asks this to pick the registry entry that matches the
 * line it is about to print.
 */
export function ownerStateIsDated(
  state: ComputeState,
  day?: string | null,
): boolean {
  return DATED_STATE_KEYS.has(stateLineKeyOf(state)) && usableDay(day);
}

/**
 * The UTC day (`YYYY-MM-DD`) a compute job was last attempted: `claimed_at`, else `created_at`
 * (UI-SPEC "Row note, the Health detail"). Null for no job, an absent stamp or one that does not
 * parse, so the caller prints the shipped sentence and never a guessed day.
 */
export function lastAttemptDay(
  job: Pick<ComputeJobRow, "claimed_at" | "created_at"> | null | undefined,
): string | null {
  const raw = job?.claimed_at ?? job?.created_at;
  if (typeof raw !== "string") return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}

/**
 * The owner's state line and its tone (UI-SPEC § KCS-09, § Color). `day` is the last attempt's
 * ISO day (`lastAttemptDay`): the failed and stalled lines then open `The last computation, on
 * {day}, …` and keep the rest of their shipped sentence; without a usable day they are the
 * shipped sentence. The id and the tone never depend on it.
 */
export function ownerStateLine(
  state: ComputeState,
  build?: OwnerBuildFacts,
  day?: string | null,
): {
  id: string;
  text: string;
  tone: StateLineTone;
} {
  const key = stateLineKeyOf(state, build);
  const line = STATE_LINES[key];
  if (key === "running_member" && state.state === "running" && state.memberOf) {
    const text = RUN_MEMBER_TEMPLATE.replace(
      "{n}",
      String(state.memberOf.n),
    ).replace("{m}", String(state.memberOf.m));
    return { id: line.id, text, tone: line.tone };
  }
  if (DATED_STATE_KEYS.has(key) && usableDay(day)) {
    return {
      id: line.id,
      text: line.text.replace(
        DATED_OPENING,
        `The last computation, on ${formatCloseDay(day)}, `,
      ),
      tone: line.tone,
    };
  }
  return { id: line.id, text: line.text, tone: line.tone };
}

// ── S6 — KCS-09 fixed remedies and KCS-21 shape remedies ──────────────────

export type OwnerRemedy = {
  id: string;
  before: string;
  link?: { text: string; href: string };
  after: string;
};

const RELOAD_REMEDY = {
  id: "KCS09-RELOAD",
  before: "Reload this page to see the latest status.",
  after: "",
} as const satisfies OwnerRemedy;

const CONTACT_PERMANENT_REMEDY = {
  id: "KCS09-CONTACT-PERMANENT",
  before: "Use the contact form to have it resolved.",
  after: "",
} as const satisfies OwnerRemedy;

const CONTACT_CHECK_REMEDY = {
  id: "KCS09-CONTACT-CHECK",
  before: "Use the contact form to have it checked.",
  after: "",
} as const satisfies OwnerRemedy;

/**
 * KCS09-UNREADABLE's remedy. Also rendered when a state needs a shape remedy
 * but the shape could not be read (planner decision, 167.2-01): naming a
 * control the screen may not paint is the false-remedy class KCS-21 exists to
 * prevent, so no shape is guessed and no new copy is authored.
 */
const RETRY_READ_REMEDY = {
  id: "KCS09-UNREADABLE",
  before: "Reload this page to try again.",
  after: "",
} as const satisfies OwnerRemedy;

/** Which remedy each state line takes (UI-SPEC § KCS-09, last column). */
type RemedyRule =
  | "reload"
  | "shape"
  | "contact_permanent"
  | "contact_check"
  | "retry_read";

const REMEDY_RULES = {
  queued: "reload",
  retrying: "reload",
  running_fetch: "reload",
  running_member: "reload",
  running_compute: "reload",
  running_unknown: "reload",
  stalled: "shape",
  failed_permanent: "contact_permanent",
  failed_transient: "shape",
  failed_orphaned: "shape",
  failed_unknown: "shape",
  failed_other: "shape",
  finished: "contact_check",
  // A read failure is not a data fault: "have it checked" would send the owner
  // to support for an outage. The one remedy is to read again.
  finished_build_unreadable: "retry_read",
  // The data is the cause (UI-SPEC section 4.1): retrying alone will not help.
  finished_analytics_failed: "contact_permanent",
  never_started: "shape",
  unreadable: "retry_read",
} as const satisfies Record<StateLineKey, RemedyRule>;

function shapeRemedy(shape: StrategyShape, strategyId: string): OwnerRemedy {
  const editHref = `/strategies/${encodeURIComponent(strategyId)}/edit`;
  const remedies = {
    single: {
      id: "KCS21-SINGLE",
      before: "Start a new computation with Resync on this strategy's ",
      link: { text: "edit page", href: editHref },
      after: ". Use the contact form if it does not complete.",
    },
    unlinked: {
      id: "KCS21-UNLINKED",
      before: "Link a key with Change key… on this strategy's ",
      link: { text: "edit page", href: editHref },
      after:
        " (add one on your Profile API keys tab first if you have none) to start a new computation. Use the contact form if it does not complete.",
    },
    composite: {
      id: "KCS21-COMPOSITE",
      before:
        "A composite strategy has no self-serve re-run. Use the contact form to start a new computation.",
      after: "",
    },
    csv: {
      id: "KCS21-CSV",
      before:
        "A CSV strategy's data is fixed at upload. To publish a corrected series, ",
      link: {
        text: "upload a new CSV strategy",
        href: "/strategies/new/wizard?source=csv",
      },
      after: ", or use the contact form.",
    },
  } satisfies Record<StrategyShape, OwnerRemedy>;
  return remedies[shape];
}

/**
 * The owner's one remedy line for a state (UI-SPEC § KCS-09 and § KCS-21).
 * Rendered text = before + link.text + after; `link` is an inline anchor.
 */
export function ownerRemedy(
  state: ComputeState,
  shape: StrategyShape | "unknown",
  strategyId: string,
  build?: OwnerBuildFacts,
): OwnerRemedy {
  switch (REMEDY_RULES[stateLineKeyOf(state, build)]) {
    case "reload":
      return { ...RELOAD_REMEDY };
    case "contact_permanent":
      return { ...CONTACT_PERMANENT_REMEDY };
    case "contact_check":
      return { ...CONTACT_CHECK_REMEDY };
    case "retry_read":
      return { ...RETRY_READ_REMEDY };
    case "shape":
      return shape === "unknown"
        ? { ...RETRY_READ_REMEDY }
        : shapeRemedy(shape, strategyId);
  }
}

// ── S5 / S7 — KCS-12 share notes ──────────────────────────────────────────

/**
 * KCS12-MINT-B-LEAD (Phase 238 FACT-05): the first sentence of a private-link
 * note for a row that is not available and not computing (state failed,
 * stalled, finished or never_started). It is the retired KCS12-MINT-B sentence
 * with `yet` removed, because `yet` promises a change when nothing is running.
 * A page composes the note itself: this lead, one space, then the row's action
 * sentence (`ACTION_SENTENCES`; the `/strategies` page and the owner pending
 * page). The string API answers the same arm with this lead plus the
 * contact-check remedy. Do not import `degrade-warnings` here: it
 * value-imports this module.
 */
export const KCS12_MINT_B_LEAD =
  "Right now, a private link to this strategy shows that its factsheet is not available.";

/**
 * KCS12-PUBLIC-LEAD (Phase 238 FACT-05): KCS12-MINT-B-LEAD's counterpart for a
 * published strategy's public URL, consumed by the `/strategies` page and by
 * the string API's `not_available` answer for a public URL.
 */
export const KCS12_PUBLIC_LEAD =
  "Right now, this strategy's factsheet link shows that the factsheet is not available.";

/**
 * KCS12-PUBLIC-UNKNOWN (Phase 238 FACT-05): the public-URL note for a row whose
 * compute state was not read. It conditions its action on the one fact it
 * cannot see, and points at the one remedy open to every shape and viewer. It
 * is also the string API's public-URL `unreadable` answer.
 */
export const KCS12_PUBLIC_UNKNOWN =
  "Right now, this strategy's factsheet link shows that the factsheet is not available. If no computation is running, use the contact form to have it checked.";

/**
 * KCS12-MINT-B-UNKNOWN (Phase 238 FACT-05, founder ruling 2026-11-24 "Neutral
 * 'unknown' note"): the private-link note for a row whose compute state was not
 * read (the jobs read failed). It replaces KCS12-UNREADABLE, whose "They appear
 * there once a computation succeeds" promised numbers about a state nobody
 * read. Its tail is KCS12-PUBLIC-UNKNOWN's. Its lead is not KCS12-MINT-B-LEAD,
 * because the private link has two cards ("being prepared" while a computation
 * runs, "not available" otherwise) and an unread state cannot tell which one
 * the recipient sees; "opens a page without its factsheet" is true for both.
 */
export const KCS12_MINT_B_UNKNOWN =
  "Right now, a private link to this strategy opens a page without its factsheet. If no computation is running, use the contact form to have it checked.";

// Phase 238 (FACT-05): KCS12-MINT-B ("... not available yet. The numbers appear
// there once a computation succeeds.") is RETIRED. `not_available` is reached
// by failed, stalled, finished and never_started states, and a wait sentence
// is false for every one of them. The string API stays total with an answer
// that is true in every state and for every role: the lead plus the contact
// form, the one remedy open to all (it is also `ownerRemedyAction`'s fallback).
const MINT_TOKEN_NOTES = {
  in_progress:
    "Right now, a private link to this strategy shows that its factsheet is being prepared. The numbers appear there once a computation succeeds.",
  not_available: `${KCS12_MINT_B_LEAD} ${CONTACT_CHECK_REMEDY.before}`,
  unreadable: KCS12_MINT_B_UNKNOWN,
} as const satisfies Record<RecipientArm, string>;

// KCS12-PUBLIC (words unchanged): the public URL while a computation is
// actually in progress. The other two public arms are arm-aware since 238.
const PUBLIC_URL_NOTE =
  "Right now, this strategy's factsheet link shows that the factsheet is not available yet. The numbers appear there once a computation succeeds.";

const PUBLIC_URL_NOTES = {
  in_progress: PUBLIC_URL_NOTE,
  not_available: `${KCS12_PUBLIC_LEAD} ${CONTACT_CHECK_REMEDY.before}`,
  unreadable: KCS12_PUBLIC_UNKNOWN,
} as const satisfies Record<RecipientArm, string>;

/**
 * What a recipient of this strategy's link sees right now (KCS12-MINT-A,
 * KCS12-MINT-B-UNKNOWN (KCS12-UNREADABLE's successor) and the lead-plus-contact-check `not_available` answer for a
 * private link; for a published strategy's public URL KCS12-PUBLIC while in
 * progress, the lead-plus-contact-check answer when not available and
 * KCS12-PUBLIC-UNKNOWN when unreadable). KCS12-MINT-B is retired (Phase 238).
 * KCS12-PUBLIC keeps its old words and is returned ONLY for the public-url
 * `in_progress` arm. A page that knows the row's state composes lead + action
 * itself and does not read the `not_available` answer.
 *
 * Phase 167.2.1 (D-02) adds four rows to this family for a row that is
 * computed but whose factsheet cannot build: KCS12-UNBUILDABLE-SHORT,
 * KCS12-UNBUILDABLE-COMPOSITE, KCS12-PUBLIC-UNBUILDABLE-SHORT and
 * KCS12-PUBLIC-UNBUILDABLE-COMPOSITE. They are chosen by
 * `recipientShareNoteFor`; this function never returns them. 167.2.1-REVIEW-SFH
 * H-2 adds KCS12-UNBUILDABLE-UNREADABLE-SHORT and -COMPOSITE (also chosen by
 * `recipientShareNoteFor`), and KCS12-PROBE-UNREADABLE and
 * KCS12-PUBLIC-PROBE-UNREADABLE (`probeUnreadableShareNote`).
 */
export function recipientShareNote(
  mode: ShareAffordanceMode,
  arm: RecipientArm,
): string {
  return mode === "public-url" ? PUBLIC_URL_NOTES[arm] : MINT_TOKEN_NOTES[arm];
}

/**
 * Phase 167.2.1 (D-02) — why a computed row's factsheet cannot build, in the
 * two kinds the copy distinguishes: a single-key series too short to build
 * (`too_short`), or stored results we cannot build from (`cannot_build`): a
 * composite, or since 167.2.1-REVIEW-SFH M-3 a single-key series whose stored
 * entries are malformed.
 */
export type UnbuildableNoteKind =
  | "too_short"
  | "cannot_build"
  | "analytics_failed"
  | "finished_not_built";

/**
 * The note kind for a probe reason, or null when the reason is not a
 * build-time refusal of a computed row (`read_error` and `not_visible` are
 * decided by the caller, D-05). `not_computed` is `analytics_failed` only when
 * the resolve stage said the analytics row FAILED (`detail.analyticsFailed`,
 * 164.6.6.3.3 D-08); otherwise it is null and the caller keeps the arm note.
 *
 * 170.1 D-08: a `not_computed` row whose compute JOBS read finished
 * (`detail.jobsFinished`, supplied by the caller from the derived
 * ComputeState) is `finished_not_built`: the jobs ran, the factsheet did not
 * build, and waiting changes nothing. `analyticsFailed` still wins.
 *
 * 167.2.1-REVIEW-SFH L-1: every reason is listed and the switch ends in a
 * `never` check, so a new `NotBuildableReason` is a compile error here instead
 * of silently answering "no kind" (which renders uncomputed copy for a
 * computed row).
 */
export function unbuildableNoteKindOf(
  reason: NotBuildableReason,
  detail?: Pick<NotBuildableDetail, "analyticsFailed"> & {
    jobsFinished?: boolean;
  },
): UnbuildableNoteKind | null {
  switch (reason) {
    case "too_few_points":
      return "too_short";
    case "composite_unbuildable":
    case "malformed_series":
      return "cannot_build";
    case "read_error":
    case "not_visible":
      return null;
    // 164.6.6.3.3 D-08: an analytics row that FAILED is a fact about the data,
    // and the recipient's page is the same placeholder whatever the jobs say.
    // A running or pending row (neither fact) keeps the arm-derived note,
    // decided by the caller. 170.1 D-08: jobs that FINISHED without a built
    // factsheet are `finished_not_built`.
    case "not_computed":
      if (detail?.analyticsFailed) return "analytics_failed";
      if (detail?.jobsFinished) return "finished_not_built";
      return null;
    default: {
      const unhandled: never = reason;
      throw new Error(`unbuildableNoteKindOf: unhandled reason ${String(unhandled)}`);
    }
  }
}

// The "2" is MIN_FACTSHEET_SERIES_POINTS; status-surface-copy.test.ts pins the
// sentences to that constant, so the copy cannot drift from the gate. "yet" is
// dropped on purpose: waiting does not change this row (D-02).
//
// 167.2.1-REVIEW CR-01: the reason is stated from what the probe measured, the
// STORED RESULTS, and never from "the last computation". The owner page prints
// this note under a state line derived from compute JOBS, and those can read
// "none is on record" (done jobs are purged after 30 days) or "stopped on a
// problem" while the analytics row still reads complete. A sentence about the
// stored results is true beside every one of those lines.
// 167.2.1-REVIEW IN-02: active voice, and the remedies point at the contact form.
// 167.2.1-REVIEW-SFH-R2 N-5: the SHORT line is about the stored results the
// builder READS ("we build its factsheet from"), not all of them. A short but
// valid `daily_returns` beside a long `returns_series` is too short: the
// builder reads `daily_returns` and never falls back, so "its stored results
// hold fewer than 2 days" was false about that row's other column.
//
// 164.6.6.3.3 D-08 (UI-SPEC section 4.2): `analytics_failed` states what the
// recipient sees without the words "not available" in its first sentence, then
// uses D-08's public sentence verbatim as the second. Neither names a status,
// a job, an error or a computation. Apostrophes are ASCII U+0027.
const MINT_UNBUILDABLE_NOTES = {
  too_short:
    "Right now, a private link to this strategy shows that its factsheet is not available. The stored results we build its factsheet from hold fewer than 2 days of returns, and a factsheet needs at least 2.",
  cannot_build:
    "Right now, a private link to this strategy shows that its factsheet is not available. We cannot build a factsheet from its stored results. Use the contact form to have them checked.",
  analytics_failed:
    "Right now, a private link to this strategy opens a page without its factsheet. Analytics are not available for this strategy. Use the contact form to have it resolved.",
  finished_not_built:
    "Right now, a private link to this strategy shows that its factsheet is not available. The last computation finished, but we could not build the factsheet from its results. Use the contact form to have it checked.",
} as const satisfies Record<UnbuildableNoteKind, string>;

const PUBLIC_UNBUILDABLE_NOTES = {
  too_short:
    "Right now, this strategy's factsheet link shows that the factsheet is not available. The stored results we build its factsheet from hold fewer than 2 days of returns, and a factsheet needs at least 2.",
  cannot_build:
    "Right now, this strategy's factsheet link shows that the factsheet is not available. We cannot build a factsheet from its stored results. Use the contact form to have them checked.",
  analytics_failed:
    "Right now, this strategy's factsheet link opens a page without the numbers. Analytics are not available for this strategy. Use the contact form to have it resolved.",
  finished_not_built:
    "Right now, this strategy's factsheet link shows that the factsheet is not available. The last computation finished, but we could not build the factsheet from its results. Use the contact form to have it checked.",
} as const satisfies Record<UnbuildableNoteKind, string>;

// 167.2.1-REVIEW-SFH H-2 — a private link to an unbuildable row whose job
// read failed. The recipient's card is not known (being prepared, or not
// available), but that it is a placeholder IS: the row cannot build. So the
// line claims the placeholder and states the stored-results reason, and never
// KCS12-UNREADABLE's tail "They appear there once a computation succeeds",
// which is false for a row whose computation already succeeded.
const MINT_UNBUILDABLE_UNREADABLE_NOTES = {
  too_short:
    "Right now, a private link to this strategy shows a placeholder page instead of the numbers. The stored results we build its factsheet from hold fewer than 2 days of returns, and a factsheet needs at least 2.",
  cannot_build:
    "Right now, a private link to this strategy shows a placeholder page instead of the numbers. We cannot build a factsheet from its stored results. Use the contact form to have them checked.",
  analytics_failed:
    "Right now, a private link to this strategy shows a placeholder page instead of the numbers. Analytics are not available for this strategy. Use the contact form to have it resolved.",
  // Type-forced: `unbuildableNoteKindOf` yields this kind only for a finished
  // job, and a finished job's state read did not fail, so this arm combination
  // is not reached today. The string is the UI-SPEC row, kept so the map stays total.
  finished_not_built:
    "Right now, a private link to this strategy shows a placeholder page instead of the numbers. The last computation finished, but we could not build the factsheet from its results. Use the contact form to have it checked.",
} as const satisfies Record<UnbuildableNoteKind, string>;

// 167.2.1-REVIEW-SFH H-2 — the buildability check itself failed (the probe
// threw, or its admin read errored or found no row), so what a recipient sees
// is NOT KNOWN. KCS12-PUBLIC ("… not available yet …") and KCS12-UNREADABLE
// ("… shows a placeholder page …") both assert a recipient view the page could
// not check, and on a published computed row the public factsheet most likely
// renders fine. These lines claim only the failed check, in the voice of
// KCS-KEYSTATUS-UNREADABLE, and name the one remedy the owner has.
const PROBE_UNREADABLE_NOTES = {
  "mint-token":
    "We could not check what a private link to this strategy shows right now. Reload this page to check again.",
  "public-url":
    "We could not check what this strategy's factsheet link shows right now. Reload this page to check again.",
} as const satisfies Record<ShareAffordanceMode, string>;

/**
 * 167.2.1-REVIEW-SFH H-2 — KCS12-PROBE-UNREADABLE and
 * KCS12-PUBLIC-PROBE-UNREADABLE: the note for a computed row whose
 * buildability could not be checked. Deliberately NOT a `RecipientArm`: an
 * arm is what the recipient sees, and here that is exactly what is unknown.
 * `recipientShareNote` cannot express it (it ignores the arm for a public
 * URL, 167.2 IN-04), which is why this is its own function.
 */
export function probeUnreadableShareNote(mode: ShareAffordanceMode): string {
  return PROBE_UNREADABLE_NOTES[mode];
}

/**
 * Phase 167.2.1 (D-02) — the selection rule. With no unbuildable kind this is
 * `recipientShareNote(mode, arm)`. For an unbuildable row, a public URL takes
 * its PUBLIC-UNBUILDABLE line whatever the arm (167.2 IN-04: no RPC); a
 * private link takes its UNBUILDABLE line only on arm `not_available`, which is
 * exactly when the share page shows its "not available" card. Arm
 * `in_progress` keeps KCS12-MINT-A (a recompute is running and the recipient
 * sees "being prepared"). Arm `unreadable` takes
 * KCS12-UNBUILDABLE-UNREADABLE-SHORT or -COMPOSITE (167.2.1-REVIEW-SFH H-2):
 * the card is unknown, the placeholder and its reason are not, and
 * KCS12-UNREADABLE's "once a computation succeeds" is false for this row.
 */
export function recipientShareNoteFor(
  mode: ShareAffordanceMode,
  arm: RecipientArm,
  kind: UnbuildableNoteKind | null,
): string {
  if (kind === null) return recipientShareNote(mode, arm);
  if (mode === "public-url") return PUBLIC_UNBUILDABLE_NOTES[kind];
  if (arm === "not_available") return MINT_UNBUILDABLE_NOTES[kind];
  if (arm === "unreadable") return MINT_UNBUILDABLE_UNREADABLE_NOTES[kind];
  return recipientShareNote(mode, arm);
}

// ── S9 — KCS-11 share page arms ───────────────────────────────────────────

/**
 * The share page's two arms. An unreadable state takes `not_available`
 * (fail closed on the promise). Neither body names a cause, a state, an
 * owner action or a number of minutes.
 */
export const SHARE_CARD_COPY = {
  in_progress: {
    heading: "This factsheet isn't ready yet",
    body: `The link works ${EM_DASH} the strategy's performance data is being prepared. This page shows the factsheet once it is ready.`,
  },
  not_available: {
    heading: "This factsheet isn't available yet",
    body: `The link works ${EM_DASH} the strategy's performance data is not available yet. Check with the person who shared this link before trying again.`,
  },
} as const satisfies Record<
  Exclude<RecipientArm, "unreadable">,
  { heading: string; body: string }
>;

// ── S8 — KCS-10 public pending sentence ───────────────────────────────────

/** True in every state, no timing, no internal state (KCS10-PUBLIC). */
export const KCS10_PUBLIC_SENTENCE =
  "The detailed factsheet for this strategy is not available yet.";

// ── Phase 190 — the factsheet updating line ───────────────────────────────

/**
 * The one quiet line in the factsheet header while a re-run is in progress
 * over a stored result (phase 190 D-03: it sits after the recency line, so
 * the chip and recency pair stays intact). The wording is the founder's
 * decision D-06 (2026-11-03); UI-SPEC id FQ190-UPDATING.
 *
 * "the latest", not "new": a re-run can recompute unchanged inputs, so
 * "new data" would claim a change nobody measured (SC-6 applied to copy).
 * No trailing ellipsis: in this codebase the ellipsis marks in-flight button
 * labels that resolve on screen, and this line does not. No date or
 * duration: the FreshnessChip beside it already shows the last good
 * computed_at, and promising a time is exactly what SC-6 forbids.
 */
export const ANALYTICS_UPDATING_LINE =
  "Updating with the latest data. These figures are from the last completed computation.";

// ── Review-fix round 1 (2026-09-24) — /strategies read failures ───────────

/**
 * KCS-LIST-UNREADABLE (UI-SPEC § Review-fix amendments, 167.2-REVIEW-SFH H-1).
 * The /strategies list read failed. Never "No strategies yet": an owner with
 * live strategies must not be told they have none.
 */
export const STRATEGIES_LIST_UNREADABLE =
  "We could not load your strategies. Reload this page to try again.";

/**
 * KCS-KEYSTATUS-UNREADABLE (UI-SPEC § Review-fix amendments,
 * 167.2-REVIEW-SFH H-3). The key-status or member read failed, so an absent
 * key pill no longer means "healthy"; this one page-level line says so.
 */
export const KEY_STATUS_UNREADABLE_NOTE =
  "We could not check key status right now. Open a strategy to see its keys.";

// ── S4 — KCS-06 key-mark caption ──────────────────────────────────────────

/**
 * The left caption beside a key-level pill on a /strategies row: KCS06-ONE
 * (`Exchange key · {label}`) for one key, KCS06-MANY
 * (`Exchange keys · {label A}, {label B}`) for two or more.
 *
 * Phase 199 plan 12 (D-03, CD-04): it names KEYS, not exchanges. The labels are
 * built by the caller with `apiKeyLabelById` (`{Exchange} — {nickname}`, or the
 * masked id tail when there is no nickname), so two keys of one exchange read
 * as two keys, and a Key problem names the key to fix. The labels are echoed as
 * given, in the order given, one per key: nothing is looked up or de-duplicated
 * here, and a hand-joined exchange and nickname never reaches this function.
 */
export function untrustedKeyCaption(keyLabels: readonly string[]): string {
  const noun = keyLabels.length >= 2 ? "Exchange keys" : "Exchange key";
  return `${noun} ${MIDDLE_DOT} ${keyLabels.join(", ")}`;
}

// ── Phase 192 PUBLICTRUTH — the shared public sentences ───────────────────
//
// Source: 192-UI-SPEC.md § Copywriting Contract (shared sentences). One
// constant per public fact, rendered by the home page, /for-quants and Terms,
// so a fact cannot be true on one surface and stale on another. Pinned
// character for character by status-surface-copy.test.ts. ASCII apostrophes
// only. Each clause was checked against the `D-01 code facts:` line of
// 192-EVIDENCE.md before it shipped.

/**
 * S-KEY. The one short key-storage sentence. Every clause is true at HEAD
 * (192-EVIDENCE.md, `D-01 code facts: S-KEY clauses true`); a clause the
 * evidence marks false is deleted, never softened.
 */
export const KEY_STORAGE_SENTENCE =
  "We store your read-only API key encrypted, under a data key of its own, and only our analytics service can decrypt it.";

/** S-KEY link. Follows the sentence; `key-handling` is an anchor id on /security. */
export const KEY_STORAGE_LINK = {
  href: "/security#key-handling",
  label: "How we store keys",
} as const;

/**
 * S-COST. States cost without inventing a fee figure or a legal term: the
 * success fee is "may apply" and the agreement owns the detail.
 */
export const LISTING_COST_SENTENCE =
  "Listing a strategy is free. A success fee may apply to matched allocations, as set out in the manager agreement.";

/**
 * S-SOURCE (Phase 314 D-02). The one sentence a public page uses to say where the figures come
 * from. The product accepts all three sources, so no public page may claim fewer.
 */
export const SOURCE_SENTENCE =
  "Each track record states its source: exchange API, CSV upload or self-reported.";

/**
 * S-EXCH. The venues a manager can connect, derived from EXCHANGES so the
 * list follows NEXT_PUBLIC_SFOX_ENABLED and no venue name or count is typed
 * into copy. EXCHANGES is already display labels (closed-sets.ts maps each
 * code through EXCHANGE_DISPLAY), so no map is needed here.
 */
export const EXCHANGE_LIST = new Intl.ListFormat("en", {
  style: "long",
  type: "disjunction",
}).format(EXCHANGES);

import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  draftMatchesSource,
  readLatestWizardDraft,
} from "@/lib/wizard/draft-query";
import { readDraftSession } from "@/lib/wizard/draft-session";
import { holdCapture } from "@/lib/hold-capture";
import { isUuid } from "@/lib/utils";
import { WizardClient } from "./WizardClient";

/**
 * /strategies/new/wizard — the Task 1.2 onboarding wizard entry point.
 *
 * Server Component. Responsibilities:
 *   1. Auth gate. `(dashboard)` layout already enforces authenticated
 *      access, but we check again because this route is load-bearing
 *      for SEC-005 — an unauthenticated drop-in would bypass the key
 *      creation flow.
 *   2. Load the most recent wizard draft for the current user (if any)
 *      so WizardClient can decide whether to show the Resume banner
 *      or start fresh.
 *   3. Render the wizard client island directly. The wizard reflows
 *      CSS-first and is usable at all widths (WIZARD-01) — there is no
 *      viewport hard-block; the former <640px email-capture gate was
 *      removed in Phase 46 so phone users complete onboarding.
 */

export const metadata: Metadata = {
  title: "Connect your strategy",
  description:
    "Connect a read-only exchange API key to verify your strategy and list it for allocators.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

interface WizardPageProps {
  searchParams: Promise<{ source?: string; draft?: string | string[] }>;
}

export default async function WizardPage({ searchParams }: WizardPageProps) {
  // Read `?source=csv` from the server-side searchParams so we can pass a
  // stable key down to <WizardClient> and force a remount on the API↔CSV
  // boundary. Reading on the client via useSearchParams() does NOT remount
  // the component on same-route query-string nav (the bug the user hit
  // when clicking "Upload a CSV track record instead" from ConnectKeyStep):
  // useSearchParams() updates the value, but useState lazy initializers
  // (which set `step` from `source` once on mount) never re-run, so `step`
  // gets stuck on `"connect_key"` even after `source` flips to `"csv"`.
  // Keying the client island by `source` here gives Next a stable signal
  // to remount the subtree when the query string crosses the branch.
  const sp = await searchParams;
  const source: "api" | "csv" = sp?.source === "csv" ? "csv" : "api";

  // Which draft to resume, from the banner on /strategies. Anything that is not an id is ignored.
  const draftId = isUuid(sp?.draft) ? sp.draft : undefined;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(
      `/login?next=${encodeURIComponent(`/strategies/new/wizard${draftId ? `?draft=${draftId}` : ""}`)}`,
    );
  }

  // Pull the most recent wizard draft (if any). The WizardClient will
  // decide whether to show the Resume banner based on whether this
  // row matches the localStorage pointer.
  //
  // Phase 154 / WIZCONT-01: the query itself now lives in
  // `@/lib/wizard/draft-query` so this page and the overlay's route handler
  // (`/api/strategies/wizard-draft`) cannot drift apart — one shape, two
  // callers.
  //
  // ⚠️ The helper has TWO error postures, and this page must handle both. The
  // main select RETURNS `{ error }` (`draft-query.ts:156`), but an UNKNOWABLE
  // draft kind — a `strategy_keys` count fault, or a null count — THROWS
  // (`draft-query.ts:172`, `:106`). The route-handler twin has always wrapped
  // the call in try/catch and says so at its catch arm; this page did not, so
  // a transient count fault replaced the ENTIRE wizard with the error boundary
  // while the overlay serving the same helper degraded politely. An earlier
  // version of this comment asserted the helper "RETURNS the error rather than
  // throwing" — that was true of one path and false of the other.
  //
  // Both callers now fail the same way: no draft offered, wizard still usable.
  // Failing closed is the right posture (a draft whose branch cannot be
  // established must not be offered on a GUESSED branch), but failing closed is
  // not the same as failing loudly at the user.
  //
  // Phase 154 / WIZCONT-01: the helper's branch-matching rule is APPLIED here.
  // `?source=csv` and the API branch are two different flows, and a draft is
  // offered only on the branch it belongs to — an api/composite draft handed to
  // the CSV branch would resume the user into a step their upload cannot feed.
  // The rule is IMPORTED, never re-derived: `api_key_id === null` alone cannot
  // tell a CSV draft from a composite one (A4 / Pitfall W-2).
  let draft: Awaited<ReturnType<typeof readLatestWizardDraft>>["draft"] = null;
  let kind: Awaited<ReturnType<typeof readLatestWizardDraft>>["kind"] = null;
  // 297 review M2: a FAILED read (returned select error, or the throw below) is not the same
  // fact as "no draft". The wizard still renders fresh and usable, but the owner is told the
  // saved draft could not be loaded, so a draft that vanished is not read as a draft that never
  // existed. The failed draft is never handed to WizardClient, so it stays out of finalize.
  let draftReadFailed = false;
  try {
    const read = await readLatestWizardDraft(supabase, user.id, holdCapture, draftId);
    ({ draft, kind } = read);
    draftReadFailed = read.error !== null;
    if (read.draft) {
      draft = { ...read.draft, wizard_session_id: await readDraftSession(read.draft, user.id) };
    }
  } catch (err) {
    draft = null;
    draftReadFailed = true;
    // Never surface the raw message — it can carry internal detail (H-0305),
    // and this is a Server Component, so an uncaught throw here is the whole
    // page. Degrade to "no draft": the wizard still renders and the user can
    // start fresh, exactly as the overlay does on the same fault.
    console.error(
      "[strategies/new/wizard] draft read failed; rendering without a draft:",
      err instanceof Error ? err.message : "Draft read failed",
    );
  }
  const draftIsOnThisBranch =
    draft !== null && kind !== null && draftMatchesSource(kind, source);
  const initialDraft = draftIsOnThisBranch ? draft : null;
  const initialDraftKind = draftIsOnThisBranch ? kind : null;

  return (
    /*
      Suspense boundary is mandatory: WizardClient calls useSearchParams()
      which, under Next 16 + React 19, bails the WHOLE client tree (up to
      the nearest Suspense or the root layout) to CSR when a route is
      statically rendered. With no boundary here, the boundary becomes the
      root layout — meaning EVERY paint up to root re-runs client-side.
      That re-run created a hydration window where WizardClient mounted
      with searchParams=null (SSR's view), computed source="api", then
      the client re-resolved searchParams to "csv" but the step state had
      already been initialized to "connect_key" — and neither the api nor
      csv step rendered cleanly afterward. The user-visible symptom: the
      wizard chrome (header + step pills + footer) rendered fine but the
      CsvUploadStep body was empty.

      `force-dynamic` does NOT skip this requirement in Next 16 — the
      Suspense gate applies to client-side searchParams resolution
      regardless of server-render mode. Wrapping WizardClient in its own
      Suspense scopes the CSR bail-out to the wizard subtree only and
      gives React 19 a stable hydration anchor for the step state.

      fallback={null} matches the previous SSR markup (the wizard chrome
      is inside WizardClient, so a non-null fallback would briefly flash a
      different shell). The chrome is cheap to render so a momentary
      blank is acceptable; if we ever want a skeleton, mirror the chrome
      exactly to avoid layout shift.
    */
    <>
      {draftReadFailed ? (
        <p
          className="mb-3 text-caption text-text-muted"
          data-testid="wizard-draft-read-failed"
        >
          We couldn&apos;t load your saved draft. Reload to try again.
        </p>
      ) : null}
      {draftId !== undefined && !draftReadFailed && initialDraft === null ? (
        <p role="status" className="mb-3 text-caption text-text-secondary">
          We could not open that draft here. It may have been submitted or
          deleted, or it has no saved exchange key yet. You can start again below.
        </p>
      ) : null}
      <Suspense key={`${source}:${draftId ?? ""}`} fallback={null}>
        <WizardClient
          key={`${source}:${draftId ?? ""}`}
          initialDraft={initialDraft}
          initialDraftKind={initialDraftKind}
        />
      </Suspense>
    </>
  );
}

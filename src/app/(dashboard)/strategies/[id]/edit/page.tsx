import { createClient } from "@/lib/supabase/server";
import { StatusPage } from "@/components/error/StatusPage";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/layout/PageHeader";
import { Breadcrumb } from "@/components/layout/Breadcrumb";
import { StrategyForm } from "@/components/strategy/StrategyForm";
import { StrategyNameBlock } from "@/components/strategy/StrategyNameBlock";
import { ApiKeyManager } from "@/components/strategy/ApiKeyManager";
import { CsvStrategyEditNote } from "@/components/strategy/CsvStrategyEditNote";
import { KeyPermissionBadge } from "@/components/connect/KeyPermissionBadge";
import type { OwnerStrategy } from "@/lib/types";
import { publicNamePreview } from "@/lib/strategy-display";
import {
  readCompositeMemberKeyIds,
  resolveStrategyShape,
  type CompositeHistory,
} from "@/lib/strategy-shape";
import { readOwnerCompositeHistory } from "@/lib/compute-jobs-read";
import { captureToSentry } from "@/lib/sentry-capture";
import { STRATEGY_PUBLIC_COLUMNS } from "@/lib/constants";
import { readViewerAum } from "@/lib/dollar-figures";
import { holdCapture } from "@/lib/hold-capture";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import type { Metadata } from "next";

// Tab title = the name the H1 shows. The page serves the owner's own strategy
// only (`.eq("user_id", user.id)`), so the read mirrors that predicate; no
// user, an error or a missing row all give "Edit strategy", never the id, and
// a read error is captured.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { title: "Edit strategy" };
  const { data, error } = await supabase
    .from("strategies")
    .select("name")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    captureToSentry(new Error(error.message), {
      tags: { route: "strategies/[id]/edit/page", stage: "generate-metadata" },
    });
  }
  if (error || !data?.name) return { title: "Edit strategy" };
  return { title: `Edit: ${data.name}` };
}

export default async function EditStrategyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Phase 297 (DOLLARREAD, 2026-12-20): no wildcard. A wildcard expands to every column,
  // `aum` included, and once the PR-3 revoke narrows the table grant on that column the whole
  // read answers 42501 for the owner too. The owner's own figure comes through the gated
  // function below instead. `api_key_id` stays named: the owner needs it and the DBACC-04 pin
  // (api-key-id-owner-read-pin.test.ts) reads it from this select.
  const { data: strategy, error: strategyError } = await supabase
    .from("strategies")
    .select(`${STRATEGY_PUBLIC_COLUMNS}, api_key_id`)
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle<OwnerStrategy & { source: string | null }>();

  // Phase 315: a failed read goes to the error page. It said "Strategy not found."
  // 22P02 is an id that is not a uuid, which no strategy has.
  if (strategyError && strategyError.code !== "22P02") {
    throw new Error(strategyError.message);
  }
  if (!strategy) {
    return (
      <StatusPage
        eyebrow="Strategy"
        title="Strategy not found"
        actions={<ButtonLink href="/strategies">Back to strategies</ButtonLink>}
      >
        There is no strategy with this address in your account.
      </StatusPage>
    );
  }

  // Phase 297: the owner's own AUM through the gated function, as the owner. A read that did
  // not answer for this id THROWS to the strategies error boundary instead of rendering the
  // form: the form seeds its AUM field from `strategy.aum` and saves an empty field as NULL,
  // so a form rendered without the stored figure would erase it on the next save.
  const aumById = await readViewerAum(supabase, [strategy.id], holdCapture);
  if (aumById === null || !aumById.has(strategy.id)) {
    throw new Error(
      "The strategy's stated figures could not be read; the form was not rendered so a save cannot clear them.",
    );
  }
  const ownerStrategy = { ...strategy, aum: aumById.get(strategy.id) ?? null };

  // Phase 167.2 / KCS-23: is this strategy a composite? Its key card must then
  // offer no control that rewrites `strategies.api_key_id` (Use & Sync, Resync,
  // Add Key), because that write silently turns a composite into a single-key
  // strategy. Read on the request client (RLS `strategy_keys_owner`) and only
  // for an API-key-backed strategy: a CSV strategy renders no key card.
  // An unreadable count is "unknown", NOT a page failure: the card then offers
  // no link control (it might be a composite) but keeps `Update password`,
  // `Delete` and each key's pill, because the "Sign-in failed" pill on
  // /strategies links here for exactly that remedy. The message is logged
  // server-side only; the card receives the shape and no error text.
  let keyShape: "single" | "composite" | "unknown" = "single";
  // 167.2-REVIEW CR-02: the member KEY IDS, not just their count, so the card
  // lists only the keys the composite reads from (KCS23-COMPOSITE says it
  // "reads from every key below"). One read gives both: the count is their
  // number.
  let compositeMemberKeyIds: string[] | undefined;
  if (strategy.source !== "csv") {
    // The generated types predate `strategy_keys`; the cast is type-only and
    // RLS still applies to this request client (see strategy-shape.ts).
    const members = await readCompositeMemberKeyIds(
      supabase as unknown as SupabaseClient,
      strategy.id,
    );
    if (members.ok) {
      // 167.2-REVIEW-SFH M-7: a zero count with no linked key is cross-checked
      // against the job history (a stitch on record, or an unreadable
      // history, fails closed to "unknown"); see `resolveStrategyShape`. The
      // extra read runs only in that case, so a linked single-key strategy and
      // a composite pay nothing for it.
      let compositeHistory: CompositeHistory = "none";
      if (members.keyIds.length === 0 && !strategy.api_key_id) {
        // 167.2-REVIEW-R2 CR-01 / SFH-R2 R2-H1: the history read has its own
        // widening rule (`readOwnerCompositeHistory` re-asks at the RPC cap
        // when the first window is not exhaustive and holds no stitch), so a
        // mature unlinked strategy with 100+ job rows resolves to "single",
        // not "unknown". It never throws.
        // SFH-R2 R2-M2: every answer that is not "none" makes the shape
        // "unknown" and removes every link control, so each one is logged
        // (with the id) and captured (tags only), as the member-read arm is.
        const read = await readOwnerCompositeHistory(
          supabase as unknown as SupabaseClient,
          strategy.id,
        );
        compositeHistory = read.history;
        if (read.message !== null) {
          console.error("[strategies/edit/page] composite history is not clean; the key card offers no link control", {
            id: strategy.id,
            history: read.history,
            message: read.message,
          });
          captureToSentry(new Error(read.message), {
            tags: { route: "strategies/edit/page", stage: "composite-history" },
          });
        }
      }
      const shape = resolveStrategyShape({
        source: strategy.source,
        apiKeyId: strategy.api_key_id,
        memberCount: { ok: true, count: members.keyIds.length },
        compositeHistory,
      });
      // The card's tri-state: "single" means NOT a composite (single-key or
      // unlinked, both linkable from this card).
      keyShape =
        shape === "composite" ? "composite" : shape === "unknown" ? "unknown" : "single";
      if (keyShape === "composite") compositeMemberKeyIds = members.keyIds;
    } else {
      console.error("[strategies/edit/page] composite member count failed", {
        id: strategy.id,
        message: members.message,
      });
      // 167.2-REVIEW-SFH H-2: captured like the owner factsheet's identical
      // read (`readOwnerPendingStatus`, stage "strategy-shape"), so a card
      // whose sync controls vanished is visible in production, not only in a
      // server log. The strategy id stays in the log, as that site does.
      captureToSentry(new Error(members.message), {
        tags: { route: "strategies/edit/page", stage: "strategy-shape" },
      });
      keyShape = "unknown";
    }
  }

  return (
    <>
      <Breadcrumb
        items={[
          { label: "Strategies", href: "/strategies" },
          { label: strategy.name },
        ]}
      />
      <PageHeader title={`Edit: ${strategy.name}`} />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2">
          {/* Phase 200 / D-09: the one rename place. The preview is computed
              here, server-side, by the same helper the factsheet title uses. */}
          <StrategyNameBlock
            strategyId={strategy.id}
            name={strategy.name}
            status={strategy.status}
            preview={publicNamePreview(strategy)}
          />
          <StrategyForm strategy={ownerStrategy} mode="edit" />
        </div>
        <div className="space-y-6">
          {/*
            2026-05-17 UAT: render only the panel that matches the
            strategy's actual data source. Pre-fix the page rendered
            ApiKeyManager AND CsvUpload unconditionally, so a CSV-uploaded
            strategy (`source = 'csv'`) showed an irrelevant Exchange API
            Keys panel and an offer to "Add Key" — confusing for managers
            who never connected an exchange. Mirrors the wizard's
            source-branching: 'csv' strategies own a pnl CSV, every other
            source (`legacy`, `wizard`, `admin_import`, `allocator_connected`,
            `okx`, `binance`, `bybit`) is API-key-backed.

            Note: `api_key_id` is allowed to be null even for non-CSV
            strategies (e.g. wizard-source in draft state, broker rows
            mid-finalize), so we key off `source` rather than presence of
            api_key_id. The key-scope badge stays gated on api_key_id
            since it has no live badge when the column is null.
          */}
          {strategy.source === "csv" ? (
            <CsvStrategyEditNote />
          ) : (
            <>
              <ApiKeyManager
                strategyId={strategy.id}
                strategyName={strategy.name}
                currentKeyId={strategy.api_key_id ?? null}
                keyShape={keyShape}
                strategyStatus={strategy.status}
                compositeMemberKeyIds={compositeMemberKeyIds}
              />
              {/*
                Sprint 5 Task 5.8: live key-scope viewer. Only the strategy
                owner can reach this page (the .eq("user_id", user.id)
                filter above gates it), so it's safe to render the badge
                here without an additional ownership check — the API route
                does its own.
              */}
              {strategy.api_key_id && (
                <KeyPermissionBadge apiKeyId={strategy.api_key_id} />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

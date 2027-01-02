"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ClosedRow } from "@/components/ui/ClosedRow";
import { Explanation } from "@/components/ui/Explanation";
import { DataPanel } from "@/components/ui/DataPanel";
import { Term } from "@/components/ui/Term";
import { allocationAum, buildStrategyRows } from "@/lib/aum-breakdown";
import { apiKeyLabelById } from "@/lib/api-key-label";
import { formatNumber, formatPercent, cn, formatDay } from "@/lib/utils";
import type { MyAllocationDashboardPayload } from "@/lib/queries";
import { limitDp, mandateLimits, mandateSentence, type MandateLimit } from "./lib/mandate-limits";

/**
 * The Overview's Mandate panel (198 D-02, design build step 7): the allocator's three limits
 * against the allocation as it is, and the other criteria behind one closed line. The figures are
 * read from the same payload the panels above read; while the history rebuilds they are dashes.
 * The mandate itself is edited on the profile page, never here.
 */

const AUM_TIER_LABEL = { high: "$10M+", medium: "$1M – $10M", low: "<$1M" } as const;

const LIMITS: Record<MandateLimit["key"], { label: ReactNode; format: (v: number, limit?: boolean) => string }> = {
  weight: {
    label: "Max weight per strategy",
    format: (v, limit) => formatPercent(v, limit ? limitDp(v) : 1, { signed: false }),
  },
  drawdown: {
    label: "Max drawdown tolerance",
    format: (v, limit) => formatPercent(v, limit ? limitDp(v) : 2, { signed: false }),
  },
  correlation: {
    // D-01: the registered word opens its definition; "ceiling" stays plain.
    label: (
      <>
        <Term k="correlation">Correlation</Term> ceiling
      </>
    ),
    format: (v) => formatNumber(v, 2),
  },
};

function LimitGauge({ limit: l }: { limit: MandateLimit }) {
  const { label, format } = LIMITS[l.key];
  const current = l.current ?? 0;
  // The limit stands at four fifths of the bar unless a figure needs more room.
  const full = Math.max((l.limit ?? 0) / 0.8, current, l.peak ?? 0);
  const at = (v: number) => `${full > 0 ? (Math.min(Math.max(v, 0), full) / full) * 100 : 0}%`;
  return (
    <div data-testid={`mandate-limit-${l.key}`} className="min-w-0 bg-surface px-4 py-3 max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-baseline max-sm:gap-x-3 [&>div]:max-sm:col-span-2">
      {/* Two lines while three stand side by side in little room, so the bars stay on one line. */}
      <p className="text-h3 max-sm:text-small font-semibold leading-tight text-text-primary @2xl:min-h-[2lh] @4xl:min-h-0">{label}</p>
      <p className="mt-0.5 max-sm:mt-0 text-small text-text-secondary">
        <span className="font-metric text-h3 font-medium tabular-nums text-text-primary max-sm:text-fixed-18 max-sm:font-semibold">
          {l.current === null ? "—" : format(l.current)}
        </span>{" "}
        {l.limit === null ? (
          "no limit set"
        ) : (
          <>
            {l.over === true ? "above" : l.over === false ? "inside" : "limit"}{" "}
            <strong className="font-semibold text-text-primary">{format(l.limit, true)}</strong>
          </>
        )}
      </p>
      {l.limit !== null && (
        <div aria-hidden="true" className="relative mt-2 h-2 bg-track">
          {l.peak !== undefined && (
            <div className="absolute inset-y-0 left-0 bg-text-muted/40" style={{ width: at(l.peak) }} />
          )}
          <div
            className={cn("absolute inset-y-0 left-0", l.over === true ? "bg-warning" : "bg-text-muted")}
            style={{ width: at(current) }}
          />
          <div className="absolute -inset-y-1 w-0.5 bg-text-primary" style={{ left: at(l.limit) }} />
        </div>
      )}
      <Explanation short={l.short === undefined ? l.detail : l.short} className="mt-2 wrap-anywhere max-sm:mt-1.5">
        {l.detail}
      </Explanation>
    </div>
  );
}

function Criterion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-explanation text-text-secondary">{label}</dt>
      <dd className="mt-0.5 text-text-primary">{children}</dd>
    </div>
  );
}

export function MandateTabPanel(props: MyAllocationDashboardPayload) {
  // `props.mandate` is the canonical `AllocatorOwnPreferences` projection
  // (src/lib/queries.ts) — the admin-only `founder_notes` / `edited_by_user_id`
  // columns are `Omit`-ted at the type level, so reading it directly cannot
  // surface founder PII.
  const mandate = props.mandate ?? null;
  const aum = allocationAum(props.equityHistoryState, props.equityDailyPoints);
  const rows =
    aum === null
      ? null
      : buildStrategyRows(
          props.keyTerminals ?? null,
          props.unpricedNativeAccounts ?? [],
          apiKeyLabelById(props.apiKeys ?? []),
        );
  // Connected accounts with unknown capital that are no row: "inside" must not pass over them. One
  // that is empty or dust was measured, and so was one that another key of the same account reads.
  const keys = props.apiKeys ?? [];
  const removed = new Set(keys.filter((k) => k.disconnected_at != null).map((k) => k.id));
  const account = (id: string) => keys.find((k) => k.id === id)?.account_shared_with_api_key_id ?? id;
  const measured = new Set((rows ?? []).map((r) => account(r.apiKeyId)));
  const leftOut = new Set(
    [
      ...(props.keyOmissions ?? []).filter((o) => o.reason !== "dust" && o.reason !== "nonpositive"),
      ...keys
        .filter((k) => k.sync_status === "revoked" || k.sync_status === "sign_in_failed")
        .map((k) => ({ apiKeyId: k.id })),
      ...(props.unpricedNativeAccounts ?? []).filter((a) => a.kind !== "history"),
      ...(props.failingKeyExits ?? []),
    ]
      .map((a) => a.apiKeyId)
      .filter((id) => !removed.has(id) && !measured.has(account(id)))
      .map(account),
  ).size;
  const limits = mandateLimits(
    mandate,
    aum,
    rows,
    props.equityDailyReturns ?? [],
    props.perKeyReturnsByApiKeyId ?? {},
    leftOut,
  );
  const exclusions = mandate?.style_exclusions ?? [];
  const types = mandate?.preferred_strategy_types ?? [];
  const minAum = mandate?.liquidity_preference ? AUM_TIER_LABEL[mandate.liquidity_preference] : null;
  const summary = [types.join(", "), minAum, exclusions.length > 0 && `without ${exclusions.join(", ")}`].filter(Boolean).join(" · ");

  const changed = mandate?.mandate_edited_at ? `Changed ${formatDay(mandate.mandate_edited_at)}` : null;

  return (
    <DataPanel
      id="mandate"
      data-tab-panel="mandate"
      headingLevel={2}
      section
      title={
        <>
          Your <Term k="mandate">mandate</Term>
        </>
      }
      sentence={mandateSentence(limits, aum?.asOfDay ?? null)}
      phoneSentence={mandateSentence(limits, null)}
      stamp={changed}
      phoneStamp={false}
      actions={
        <Link href="/profile?tab=mandate" className="text-small text-accent hover:underline" aria-label="Edit mandate">
          <span className="max-sm:hidden">Edit mandate</span>
          <span className="sm:hidden">Edit</span>
        </Link>
      }
      flush
      className="@container mb-3.5 scroll-mt-4"
    >
      <div className="grid gap-px bg-border @2xl:grid-cols-3">
        {limits.map((l) => (
          <LimitGauge key={l.key} limit={l} />
        ))}
      </div>
      <ClosedRow title="Other criteria and how they apply" note={summary || "None set"}>
        <div className="border-t border-border px-4 py-3 text-small">
          {(minAum !== null || exclusions.length > 0 || types.length > 0) && (
            <dl className="mb-2 grid gap-x-4 gap-y-2 @2xl:grid-cols-3">
              {types.length > 0 && <Criterion label="Preferred strategy types">{types.join(", ")}</Criterion>}
              {exclusions.length > 0 && <Criterion label="Style exclusions">{exclusions.join(", ")}</Criterion>}
              {minAum !== null && <Criterion label="Minimum AUM">{minAum}</Criterion>}
            </dl>
          )}
          <p className="text-explanation text-text-secondary">
            Changes apply at once to the mandate check and the replacement suggestions.
            {changed && <span className="sm:hidden"> {changed}.</span>}
          </p>
        </div>
      </ClosedRow>
    </DataPanel>
  );
}

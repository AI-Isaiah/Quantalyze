"use client";

import { useState, type ReactNode } from "react";
import { formatUsdSigned, signAtCents } from "@/lib/dollar-validation";
import { useBreakpoint } from "@/hooks/useBreakpoint";
import { cn } from "@/lib/utils";
import type { FlaggedRows } from "../lib/flagged-position-map";

/**
 * Whether to show the phone's rows. While a note or an outcome form is open the form in use stays:
 * turning the phone would unmount it and drop what is typed.
 */
export function usePhoneRows(formOpen: boolean): boolean {
  const isPhone = useBreakpoint() === "mobile";
  const [shown, setShown] = useState(isPhone);
  if (!formOpen && shown !== isPhone) setShown(isPhone);
  return formOpen ? shown : isPhone;
}

/** One row of a list on a phone: its figures on at most two lines, the rest behind a tap. */
export function PhoneRow({ id, children, detail, held = false }: { id: string; children: ReactNode; detail: ReactNode; held?: boolean }) {
  const [wanted, setOpen] = useState(false);
  const open = wanted || held;
  // Once opened it stays mounted: closing the row must not drop a draft or a failed save.
  const [opened, setOpened] = useState(false);
  return (
    <li data-phone-row={id} className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!wanted);
          setOpened(true);
        }}
        className="flex w-full items-center gap-2 px-4 py-3.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <span className="min-w-0 flex-1">{children}</span>
        <span aria-hidden="true" className="w-2 text-micro text-text-muted">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {opened && <div className={open ? "grid gap-2 px-4 pb-4 text-small" : "hidden"}>{detail}</div>}
    </li>
  );
}

/** One fact of an opened row. */
export function PhoneFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="flex justify-between gap-4">
      <span className="text-text-muted">{label}</span>
      <span className="min-w-0 text-right text-text-primary wrap-anywhere">{children}</span>
    </p>
  );
}

export interface PhonePosition {
  id: string;
  venue: string;
  symbol: string;
  /** Groups the rows of one account, and names it above them. */
  apiKeyId: string;
  account: string | null;
  flagged: boolean;
  /** Replaces the fact when the key needs attention: a warning is not left to the tap. */
  warning: string | null;
  /** The position has no price: said on the row, whatever else stands there. */
  noPrice?: boolean;
  fact: string;
  value: ReactNode;
  /** Null prints the dash; undefined, for cash, prints nothing. */
  pnl: number | null | undefined;
  /** The key needs attention, so the figures are struck through. */
  struck: boolean;
  /** A note in the detail is not stored yet: the row stays open and shows it. */
  held?: boolean;
  detail: ReactNode;
}

function pnlTone(pnl: number | null): string {
  const sign = signAtCents(pnl);
  return sign === "negative" ? "text-negative" : sign === "positive" ? "text-positive" : "";
}

/** Positions on a phone. An account with several of them is named once, above its rows. */
export function PhonePositions({ label, figures, positions }: { label: string; figures: string; positions: PhonePosition[] }) {
  const accounts = new Map<string, PhonePosition[]>();
  for (const p of positions) accounts.set(p.apiKeyId, [...(accounts.get(p.apiKeyId) ?? []), p]);
  const named = [...accounts.values()].some((rows) => rows.length > 1);
  return (
    <div>
      {[...accounts.values()].map((rows, i) => (
        <div key={rows[0].apiKeyId} className="border-b border-border last:border-b-0">
          {(named || i === 0) && (
            <p className="flex items-baseline justify-between gap-3 pl-4 pr-8 pt-3 text-explanation text-text-muted">
              <span className="min-w-0 truncate">{named && (rows[0].account ?? rows[0].venue)}</span>
              {i === 0 && (
                <span aria-hidden="true" className="shrink-0 text-micro uppercase tracking-wider">
                  {figures}
                </span>
              )}
            </p>
          )}
          <ul aria-label={rows[0].account ? `${label}, ${rows[0].account}` : label}>
            {rows.map((p) => (
              <PhoneRow key={p.id} id={p.id} detail={p.detail} held={p.held}>
                <span className="flex items-baseline justify-between gap-3 text-small">
                  <span className="flex min-w-0 items-center gap-2 font-medium text-text-primary">
                    <span className="truncate">{named ? p.symbol : `${p.venue} · ${p.symbol}`}</span>
                    {p.flagged && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning">
                        <span className="sr-only">Flagged</span>
                      </span>
                    )}
                  </span>
                  <span className={`shrink-0 font-metric tabular-nums ${p.struck ? "text-text-muted line-through" : "text-text-primary"}`}>
                    {p.value}
                  </span>
                </span>
                <span className="mt-1 flex items-baseline justify-between gap-3 text-explanation text-text-muted">
                  <span className="flex min-w-0 whitespace-pre">
                    <span className={cn("truncate", p.warning && "text-warning")}>{p.warning ?? p.fact}</span>
                    {p.noPrice && <span className="shrink-0"> · no price</span>}
                  </span>
                  {p.pnl !== undefined && (
                    <span className={cn("shrink-0 font-metric tabular-nums", p.struck ? "line-through" : pnlTone(p.pnl))}>
                      <span className="sr-only">P&amp;L </span>
                      {formatUsdSigned(p.pnl)}
                    </span>
                  )}
                </span>
              </PhoneRow>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** What the flag asks for, in the opened row on a phone. */
export function PhoneOutcomeButton({ flagged, rowId }: { flagged: FlaggedRows; rowId: string }) {
  return (
    <button
      type="button"
      aria-expanded={flagged.openRowId === rowId}
      onClick={() => flagged.onToggle(rowId)}
      className="min-h-[44px] text-accent"
    >
      Flagged: record outcome…
    </button>
  );
}

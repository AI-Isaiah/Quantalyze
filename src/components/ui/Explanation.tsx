"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The sentence that explains a figure or a chart. On a phone it is one short line, and a tap opens
 * the whole of it; `short={null}` leaves it out there, for what the figures beside it already show.
 */
export function Explanation({
  short,
  className,
  children,
}: {
  short: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("text-explanation text-text-secondary max-sm:text-text-muted", short === null && "max-sm:hidden", className)}>
      <p className={cn("text-balance", !open && "max-sm:hidden")}>{children}</p>
      {short !== null && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-my-1 flex min-h-6 w-full items-center gap-1 text-left focus-visible:outline-2 focus-visible:outline-accent sm:hidden"
        >
          <span className="min-w-0 wrap-anywhere">{open ? "Less" : short}</span>
          <span aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
      )}
    </div>
  );
}

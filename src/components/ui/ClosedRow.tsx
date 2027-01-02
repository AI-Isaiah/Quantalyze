"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One closed line inside a panel: what it holds, and Show. The content mounts when it is first
 * opened, so a long chapter costs nothing until somebody asks for it, and it stays mounted after.
 * Its title has the size of an open heading of the same level: 2 a section, 3 a part of one.
 */
export function ClosedRow({
  title,
  note,
  phoneNote = note,
  headingLevel = 3,
  className = "border-t border-border",
  children,
}: {
  title: ReactNode;
  /** What is inside, in a few words. */
  note?: ReactNode;
  /** The note on a phone, one line; null leaves it out there. */
  phoneNote?: ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  const contentId = useId();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={className}>
      <Heading>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={seen ? contentId : undefined}
          onClick={() => {
            setOpen(!open);
            setSeen(true);
          }}
          className="flex min-h-11 w-full items-baseline gap-x-3 px-4 py-3 text-left hover:bg-page focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >
          <span aria-hidden="true" className="font-mono text-explanation text-text-muted">
            {open ? "▾" : "▸"}
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
            <span className={cn(headingLevel === 2 ? "text-h2" : "text-h3", "text-balance font-semibold leading-tight text-text-primary")}>
              {title}
            </span>
            {note != null && <span className="text-explanation text-text-secondary max-sm:hidden">{note}</span>}
            {phoneNote != null && (
              <span className="min-w-0 truncate text-explanation text-text-muted sm:hidden">{phoneNote}</span>
            )}
          </span>
          <span className="text-explanation text-text-secondary">{open ? "Hide" : "Show"}</span>
        </button>
      </Heading>
      {seen && (
        <div id={contentId} hidden={!open}>
          {children}
        </div>
      )}
    </div>
  );
}

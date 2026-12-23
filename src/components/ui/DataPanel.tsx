import { useId, type HTMLAttributes, type ReactNode } from "react";
import { Eyebrow, eyebrowClassName } from "./Eyebrow";
import { cn } from "@/lib/utils";

interface DataPanelProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** What the panel shows. Without it the eyebrow becomes the heading. */
  title?: ReactNode;
  eyebrow?: ReactNode;
  /** The date or source of the figures, e.g. `As of 22 Dec 2026`. */
  stamp?: ReactNode;
  /** Controls that act on this panel only. */
  actions?: ReactNode;
  /** One caption line under the body: a limit, a threshold, a source. */
  note?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  /** No padding around the body: a table that runs to the panel's edges. */
  flush?: boolean;
}

/**
 * A region of the document: square, flat, 1px hairline (DESIGN.md, Cards vs Data
 * panels). Every chart, table and KPI strip sits in one, and so does its skeleton,
 * so nothing changes shape when the data arrives. `Card` is for things you click.
 */
export function DataPanel({
  title,
  eyebrow,
  stamp,
  actions,
  note,
  headingLevel = 3,
  flush = false,
  className,
  children,
  ...props
}: DataPanelProps) {
  const headingId = useId();
  const Heading = `h${headingLevel}` as const;
  const heading = title ?? eyebrow;
  const hasHeader = heading != null || stamp != null || actions != null;

  return (
    <section
      aria-labelledby={heading != null ? headingId : undefined}
      className={cn("min-w-0 border border-border bg-surface", className)}
      {...props}
    >
      {hasHeader && (
        <div
          className={cn(
            "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-3",
            flush && "border-b border-border pb-3",
          )}
        >
          {heading != null && (
            <div className="min-w-0">
              {title != null && eyebrow != null && <Eyebrow>{eyebrow}</Eyebrow>}
              <Heading
                id={headingId}
                className={
                  title != null
                    ? "text-h3 font-semibold text-text-primary"
                    : eyebrowClassName()
                }
              >
                {heading}
              </Heading>
            </div>
          )}
          {(stamp != null || actions != null) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {stamp != null && (
                <p className="text-micro font-mono text-text-muted">{stamp}</p>
              )}
              {actions}
            </div>
          )}
        </div>
      )}
      <div className={cn(!flush && "p-4")}>{children}</div>
      {note != null && (
        <p className="border-t border-border px-4 py-2 text-caption text-text-muted">
          {note}
        </p>
      )}
    </section>
  );
}

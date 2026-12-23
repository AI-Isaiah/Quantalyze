"use client";

import { useId, type ReactNode } from "react";
import { CloseButton } from "./CloseButton";
import { Eyebrow } from "./Eyebrow";
import { useDialog } from "./useDialog";
import { cn } from "@/lib/utils";

const WIDTH = {
  md: "sm:max-w-md",
  lg: "sm:max-w-[620px]",
  xl: "sm:max-w-[760px]",
} as const;

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: ReactNode;
  /** One sentence under the title; read out with it when the drawer opens. */
  description?: ReactNode;
  children: ReactNode;
  /** Stays in view at the bottom while the body scrolls. */
  footer?: ReactNode;
  width?: keyof typeof WIDTH;
  /** A request is in flight: Esc, the backdrop and the close button do nothing. */
  busy?: boolean;
  closeLabel?: string;
}

/**
 * A panel from the right edge, for work that needs the page behind it (DESIGN.md,
 * Modals). Full width on a phone. Confirmations use `Modal`.
 */
export function Drawer({
  open,
  onClose,
  title,
  eyebrow,
  description,
  children,
  footer,
  width = "lg",
  busy = false,
  closeLabel,
}: DrawerProps) {
  const dialogRef = useDialog(open);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      ref={dialogRef}
      // `close` and `cancel` do not bubble in the DOM, but React hands them to ancestors:
      // a dialog opened from inside this drawer must not close the drawer with it.
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        // The browser lets a page refuse Esc once: a second press closes the dialog
        // whatever `cancel` says. Reopen it, or a failure would have nowhere to show.
        if (busy && open) e.currentTarget.showModal();
        else onClose();
      }}
      onCancel={(e) => {
        if (busy && e.target === e.currentTarget) e.preventDefault();
      }}
      // The panel fills the dialog's box, so only the backdrop has the dialog itself as
      // target. Mouse DOWN, so a text selection that ends on the backdrop closes nothing.
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget || busy) return;
        // The press's own default would move focus to the page, away from the opener.
        e.preventDefault();
        onClose();
      }}
      aria-labelledby={titleId}
      aria-describedby={description != null ? descriptionId : undefined}
      className={cn(
        "ui-drawer my-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-none whitespace-normal bg-transparent text-left p-0 backdrop:bg-black/40",
        WIDTH[width],
      )}
    >
      <div className="flex h-full flex-col border-l border-border bg-surface shadow-elevated">
        <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
          <div className="min-w-0">
            {eyebrow != null && <Eyebrow>{eyebrow}</Eyebrow>}
            <h2 id={titleId} className="text-h3 font-semibold text-text-primary">
              {title}
            </h2>
            {description != null && (
              <p id={descriptionId} className="mt-1 text-caption text-text-muted">
                {description}
              </p>
            )}
          </div>
          <CloseButton label={closeLabel} onClick={onClose} disabled={busy} />
        </header>
        {/* `relative` keeps `sr-only` children (absolute) inside this scroll box. */}
        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain p-6">
          {children}
        </div>
        {footer != null && (
          <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-border px-6 py-4">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
}

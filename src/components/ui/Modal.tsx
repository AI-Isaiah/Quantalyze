"use client";

import { useId, type ReactNode } from "react";
import { CloseButton } from "./CloseButton";
import { useDialog } from "./useDialog";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** A request is in flight: Esc and the close button do nothing. */
  busy?: boolean;
  title: string;
  children: ReactNode;
}

/** A confirmation or a short form. Work that needs the page behind it is a `Drawer`. */
export function Modal({ open, onClose, busy = false, title, children }: ModalProps) {
  const dialogRef = useDialog(open);
  const titleId = useId();

  return (
    <dialog
      ref={dialogRef}
      // React hands a nested dialog's `close` and `cancel` to this one too (see Drawer).
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        if (busy && open) e.currentTarget.showModal();
        else onClose();
      }}
      onCancel={(e) => {
        if (busy && e.target === e.currentTarget) e.preventDefault();
      }}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100%-2rem)] max-w-lg whitespace-normal text-left bg-transparent p-0 backdrop:bg-black/40"
    >
      <div className="rounded-lg border border-border bg-surface p-6 shadow-elevated">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id={titleId} className="text-h3 font-semibold text-text-primary">
            {title}
          </h2>
          <CloseButton onClick={onClose} disabled={busy} />
        </div>
        {children}
      </div>
    </dialog>
  );
}

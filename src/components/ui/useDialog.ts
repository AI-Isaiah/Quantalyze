import { useEffect, useRef } from "react";

/**
 * Opens a native `<dialog>` with `showModal()`. The browser then supplies what the
 * hand-made overlays each rebuilt or missed: the page behind is inert, Tab stays
 * inside, Esc fires `cancel`, and closing returns focus to the control that opened it.
 *
 * The one case it does not cover is a parent that unmounts the dialog while it is
 * open (`{open && <Drawer open … />}`): the element leaves the page without a
 * close, so focus is put back here.
 */
export function useDialog(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      openerRef.current = document.activeElement as HTMLElement | null;
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
    return () => {
      if (open && !dialog.isConnected) openerRef.current?.focus?.();
    };
  }, [open]);

  return ref;
}

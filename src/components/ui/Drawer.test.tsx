import { beforeAll, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { Drawer } from "./Drawer";
import { Modal } from "./Modal";

beforeAll(() => {
  // jsdom has no showModal()/close().
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

function setup(props: Partial<React.ComponentProps<typeof Drawer>> = {}) {
  const onClose = vi.fn();
  render(
    <Drawer open onClose={onClose} title="Filters" {...props}>
      <button>Inside</button>
    </Drawer>,
  );
  return { onClose, dialog: screen.getByRole("dialog", { name: "Filters" }) as HTMLDialogElement };
}

describe("<Drawer>", () => {
  it("opens as a native modal: that is what traps focus and makes the page inert", () => {
    const spy = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    setup();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("closes from the backdrop and the close button, not from a press inside", () => {
    const { onClose, dialog } = setup();
    fireEvent.mouseDown(screen.getByText("Inside"));
    expect(onClose).not.toHaveBeenCalled();
    // Default prevented, or the browser takes focus from the opener right after.
    expect(fireEvent.mouseDown(dialog)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("while busy, Esc, the backdrop and the close button all do nothing", () => {
    const { onClose, dialog } = setup({ busy: true });
    // The browser closes the dialog unless `cancel` is prevented.
    expect(fireEvent(dialog, new Event("cancel", { cancelable: true }))).toBe(false);
    fireEvent.mouseDown(dialog);
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ["Drawer", Drawer],
    ["Modal", Modal],
  ])("%s: a browser close while busy (a second Esc) is reopened, not reported", (_name, Part) => {
    const onClose = vi.fn();
    render(
      <Part open onClose={onClose} title="Send intro" busy>
        x
      </Part>,
    );
    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    dialog.open = false;
    fireEvent(dialog, new Event("close"));
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open when a dialog opened inside it closes", () => {
    const onDrawerClose = vi.fn();
    const onModalClose = vi.fn();
    render(
      <Drawer open onClose={onDrawerClose} title="Candidates">
        <Modal open onClose={onModalClose} title="Send intro">
          x
        </Modal>
      </Drawer>,
    );
    fireEvent(screen.getByRole("dialog", { name: "Send intro" }), new Event("close"));
    expect(onModalClose).toHaveBeenCalledTimes(1);
    expect(onDrawerClose).not.toHaveBeenCalled();
  });

  it("gives focus back to the opener when the parent unmounts it while open", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          {open && (
            <Drawer open onClose={() => setOpen(false)} title="Filters">
              <input aria-label="Name" />
            </Drawer>
          )}
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByText("Open");
    opener.focus();
    fireEvent.click(opener);
    screen.getByLabelText("Name").focus();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(opener).toHaveFocus();
  });
});

describe("<Modal>", () => {
  it("has its title as accessible name (WCAG 4.1.2)", () => {
    render(
      <Modal open onClose={() => {}} title="Archive strategy">
        x
      </Modal>,
    );
    expect(screen.getByRole("dialog", { name: "Archive strategy" })).toBeInTheDocument();
  });
});

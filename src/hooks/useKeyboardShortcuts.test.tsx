import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Drawer } from "@/components/ui/Drawer";
import { useKeyboardShortcuts } from "./useKeyboardShortcuts";

function Page({ drawer, onKey }: { drawer: boolean; onKey: () => void }) {
  useKeyboardShortcuts([{ key: "d", handler: onKey }]);
  return drawer ? (
    <Drawer open onClose={() => {}} title="Send intro">
      x
    </Drawer>
  ) : null;
}

describe("useKeyboardShortcuts", () => {
  it("fires on the page, and not behind an open dialog", () => {
    const onKey = vi.fn();
    const { rerender } = render(<Page drawer={false} onKey={onKey} />);
    fireEvent.keyDown(document.body, { key: "d" });
    expect(onKey).toHaveBeenCalledTimes(1);

    rerender(<Page drawer onKey={onKey} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "d" });
    expect(onKey).toHaveBeenCalledTimes(1);
  });
});

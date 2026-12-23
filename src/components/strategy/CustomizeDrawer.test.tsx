/**
 * Phase 13 / Plan 13-02 / DISCO-02 — CustomizeDrawer component tests.
 *
 * Behaviour contract (per 13-02-PLAN.md Task 1 + 13-UI-SPEC.md State Matrix):
 *   1. open=false → drawer not in DOM (returns null).
 *   2. open=true → drawer rendered with role="dialog" + aria-modal="true" +
 *      aria-labelledby="customize-heading".
 *   3. ESC key closes (calls onClose).
 *   4. Click on backdrop closes (calls onClose).
 *   5. Click close-X closes; close-X aria-label = "Close customize panel".
 *   6. Heading text = "Customize" (NOT "Customize View").
 *   7. Description includes "Saved per device".
 *   8. Save button visible text = "Save view".
 *   9. Save button aria-label = "Save view" (WCAG 2.5.3).
 *  10. Save button disabled when draft === persisted (deep equality).
 *  11. Save button enables when draft differs.
 *  12. Reset button visible text = "Reset to defaults".
 *  13. Reset replaces draft with DEFAULTS; does NOT call onClose.
 *  14. Section headers exist for: "Default view", "Default sort", "Hide example strategies".
 *  15. Save click calls onSave.
 */

import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

import { CustomizeDrawer } from "./CustomizeDrawer";
import { DEFAULTS, type DiscoveryViewPreferences } from "@/lib/discovery-prefs";

function renderDrawer(overrides: Partial<{
  open: boolean;
  draft: DiscoveryViewPreferences;
  persisted: DiscoveryViewPreferences;
  onClose: () => void;
  setDraft: (d: DiscoveryViewPreferences) => void;
  onSave: () => void;
  showAum: boolean;
}> = {}) {
  const onClose = overrides.onClose ?? vi.fn();
  const setDraft = overrides.setDraft ?? vi.fn();
  const onSave = overrides.onSave ?? vi.fn();
  const draft = overrides.draft ?? { ...DEFAULTS };
  const persisted = overrides.persisted ?? { ...DEFAULTS };
  const open = overrides.open ?? true;

  const utils = render(
    <CustomizeDrawer
      open={open}
      onClose={onClose}
      draft={draft}
      setDraft={setDraft}
      persisted={persisted}
      onSave={onSave}
      showAum={overrides.showAum}
    />,
  );
  return { ...utils, onClose, setDraft, onSave, draft, persisted };
}

describe("CustomizeDrawer", () => {
  it("offers an AUM default sort by default, and none when showAum is false (297 WR-01)", () => {
    const values = () =>
      Array.from((screen.getByLabelText("Default sort key") as HTMLSelectElement).options).map((o) => o.value);
    const shown = renderDrawer();
    expect(values()).toContain("aum");
    shown.unmount();
    renderDrawer({ showAum: false });
    expect(values()).not.toContain("aum");
    expect(values()).toContain("sharpe");
  });

  it("renders nothing when open=false", () => {
    const { container } = renderDrawer({ open: false });
    expect(container.firstChild).toBeNull();
  });

  it("is a modal dialog named Customize", () => {
    renderDrawer({ open: true });
    expect(screen.getByRole("dialog", { name: "Customize" })).toBeInTheDocument();
  });

  it("Escape (the browser closes the dialog) and a press on the backdrop call onClose", () => {
    const onClose = vi.fn();
    renderDrawer({ onClose });
    fireEvent(screen.getByRole("dialog"), new Event("close"));
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("clicking the close-X button calls onClose", () => {
    const onClose = vi.fn();
    renderDrawer({ onClose });
    const closeX = screen.getByRole("button", { name: "Close" });
    fireEvent.click(closeX);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("heading text is 'Customize' (not 'Customize View')", () => {
    renderDrawer();
    expect(screen.getByRole("heading", { name: "Customize" })).toBeInTheDocument();
  });

  it("description includes 'Saved per device'", () => {
    renderDrawer();
    expect(screen.getByText(/Saved per device/i)).toBeDefined();
  });

  it("Save button visible text is 'Save view'", () => {
    renderDrawer();
    const saveBtn = screen.getByRole("button", { name: "Save view" });
    expect(saveBtn.textContent).toContain("Save view");
  });

  it("Save button aria-label is 'Save view' (WCAG 2.5.3 — Label in Name)", () => {
    renderDrawer();
    const saveBtn = screen.getByRole("button", { name: "Save view" });
    expect(saveBtn.getAttribute("aria-label")).toBe("Save view");
  });

  it("Save button is disabled when draft === persisted", () => {
    renderDrawer({
      draft: { ...DEFAULTS },
      persisted: { ...DEFAULTS },
    });
    const saveBtn = screen.getByRole("button", { name: "Save view" });
    expect(saveBtn.hasAttribute("disabled")).toBe(true);
  });

  it("Save button enables when draft differs from persisted (e.g., draft.view='grid', persisted.view='table')", () => {
    renderDrawer({
      draft: { ...DEFAULTS, view: "grid" },
      persisted: { ...DEFAULTS, view: "table" },
    });
    const saveBtn = screen.getByRole("button", { name: "Save view" });
    expect(saveBtn.hasAttribute("disabled")).toBe(false);
  });

  it("Reset button visible text is 'Reset to defaults'", () => {
    renderDrawer();
    const resetBtn = screen.getByRole("button", { name: "Reset to defaults" });
    expect(resetBtn.textContent).toContain("Reset to defaults");
  });

  it("clicking Reset replaces draft with DEFAULTS and does NOT call onClose", () => {
    const setDraft = vi.fn();
    const onClose = vi.fn();
    renderDrawer({
      setDraft,
      onClose,
      draft: { ...DEFAULTS, view: "grid", hide_examples: false },
    });
    const resetBtn = screen.getByRole("button", { name: "Reset to defaults" });
    fireEvent.click(resetBtn);
    expect(setDraft).toHaveBeenCalledWith(DEFAULTS);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("renders section headers for 'Default view', 'Default sort', and 'Hide example strategies'", () => {
    renderDrawer();
    expect(screen.getByText("Default view")).toBeDefined();
    expect(screen.getByText("Default sort")).toBeDefined();
    expect(screen.getByText("Hide example strategies")).toBeDefined();
  });

  it("clicking Save calls onSave", () => {
    const onSave = vi.fn();
    renderDrawer({
      draft: { ...DEFAULTS, view: "grid" },
      persisted: { ...DEFAULTS, view: "table" },
      onSave,
    });
    const saveBtn = screen.getByRole("button", { name: "Save view" });
    fireEvent.click(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("restores focus to the previously-focused element on close", () => {
    const opener = document.createElement("button");
    opener.textContent = "Opener";
    document.body.appendChild(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);
    const { rerender } = render(
      <CustomizeDrawer
        open
        onClose={() => {}}
        draft={{ ...DEFAULTS }}
        setDraft={() => {}}
        persisted={{ ...DEFAULTS }}
        onSave={() => {}}
      />,
    );
    rerender(
      <CustomizeDrawer
        open={false}
        onClose={() => {}}
        draft={{ ...DEFAULTS }}
        setDraft={() => {}}
        persisted={{ ...DEFAULTS }}
        onSave={() => {}}
      />,
    );
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

/**
 * StrategyFilters: the "All filters" drawer keyboard contract (Phase 201 D-12,
 * CLAR-06, UI-SPEC Interaction contract 7).
 *
 * Closing by Escape, the Close button or the backdrop DISCARDS the unapplied draft (it
 * is not Apply) and returns focus to the button that opened it.
 *
 * Phase 312 (Q S21, WCAG 2.4.3) replaces decision A-9, which kept this a plain div with
 * no dialog role: a keyboard user opened it and stayed on the page behind it. It is the
 * shared `Drawer` now, whose focus trap and Escape are the browser's own.
 */

import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

import {
  StrategyFilters,
  EMPTY_ADVANCED_FILTERS,
  type AdvancedFilters,
} from "./StrategyFilters";

function renderFilters(overrides: { advancedFilters?: AdvancedFilters } = {}) {
  const onAdvancedFiltersChange = vi.fn<(f: AdvancedFilters) => void>();
  render(
    <StrategyFilters
      search=""
      onSearchChange={vi.fn()}
      showExamples
      onToggleExamples={vi.fn()}
      sortKey="sharpe"
      onSortKeyChange={vi.fn()}
      sortDir="desc"
      onSortDirChange={vi.fn()}
      viewMode="table"
      onViewModeChange={vi.fn()}
      advancedFilters={overrides.advancedFilters ?? EMPTY_ADVANCED_FILTERS}
      onAdvancedFiltersChange={onAdvancedFiltersChange}
    />,
  );
  return { onAdvancedFiltersChange };
}

/** Open the panel the way a keyboard user does: focus the button, then activate it. */
function openPanel(): HTMLElement {
  const button = screen.getByRole("button", { name: /^All filters/ });
  button.focus();
  fireEvent.click(button);
  expect(screen.getByRole("heading", { name: "All filters" })).toBeTruthy();
  return button;
}

/**
 * In a browser the user's click or Tab lands focus INSIDE the panel, and closing
 * unmounts that element, which drops focus to <body>. jsdom does not move focus on
 * a synthetic click, so a focus-return arm must place it there itself or it passes
 * with the code absent.
 */
function moveFocusIntoPanel() {
  const close = screen.getByRole("button", { name: "Close" });
  close.focus();
  expect(document.activeElement).toBe(close);
}

function pressEscape() {
  // What the browser does on Escape: it closes the dialog and fires `close`.
  fireEvent(screen.getByRole("dialog"), new Event("close"));
}

describe("StrategyFilters — All filters panel Escape (D-12)", () => {
  it("Escape closes the open panel", () => {
    renderFilters();
    openPanel();
    pressEscape();
    expect(screen.queryByRole("heading", { name: "All filters" })).toBeNull();
  });

  it("Escape discards the unapplied draft: nothing is applied and reopening shows the applied values", () => {
    const { onAdvancedFiltersChange } = renderFilters();
    openPanel();
    fireEvent.click(screen.getByText("Long-Only"));
    expect((screen.getByLabelText("Long-Only") as HTMLInputElement).checked).toBe(true);

    pressEscape();
    expect(screen.queryByRole("heading", { name: "All filters" })).toBeNull();
    expect(onAdvancedFiltersChange).not.toHaveBeenCalled();

    openPanel();
    expect((screen.getByLabelText("Long-Only") as HTMLInputElement).checked).toBe(false);
  });

  it("Apply filters still applies the draft", () => {
    const { onAdvancedFiltersChange } = renderFilters();
    openPanel();
    fireEvent.click(screen.getByText("Long-Only"));
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    expect(onAdvancedFiltersChange).toHaveBeenCalledTimes(1);
    expect(onAdvancedFiltersChange.mock.calls[0][0].types).toContain("Long-Only");
    expect(screen.queryByRole("heading", { name: "All filters" })).toBeNull();
  });
});

describe("StrategyFilters — focus returns to the opener (D-12)", () => {
  it("after Escape", () => {
    renderFilters();
    const button = openPanel();
    moveFocusIntoPanel();
    pressEscape();
    expect(screen.queryByRole("heading", { name: "All filters" })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("after the Close button", () => {
    renderFilters();
    const button = openPanel();
    moveFocusIntoPanel();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("heading", { name: "All filters" })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("after a press on the backdrop", () => {
    renderFilters();
    const button = openPanel();
    moveFocusIntoPanel();
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(screen.queryByRole("heading", { name: "All filters" })).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe("StrategyFilters: the panel is a named modal dialog (Phase 312, WCAG 2.4.3)", () => {
  it("opens as a modal named All filters", () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    renderFilters();
    openPanel();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "All filters" })).toBeTruthy();
    showModal.mockRestore();
  });
});

// Phase 201 plan 16 (D-02): in "All filters" only the term's own words are a Form A trigger; the unit
// that follows ("CAGR %") stays plain text, so the label reads the same.
describe("StrategyFilters - All filters labels are terms (D-02)", () => {
  const LABELS = [
    { text: "CAGR %", term: "cagr", words: "CAGR" },
    { text: "Max DD %", term: "max_drawdown", words: "Max DD" },
    { text: "Volatility %", term: "volatility", words: "Volatility" },
    { text: "Sharpe", term: "sharpe", words: "Sharpe" },
    { text: "Calmar", term: "calmar", words: "Calmar" },
  ];

  it.each(LABELS)("$text wraps only $words", ({ text, term, words }) => {
    renderFilters();
    openPanel();
    const label = screen
      .getAllByText((_, el) => el?.tagName === "SPAN" && el.textContent === text)
      .find((el) => el.querySelector("[data-term]"));
    const trigger = label?.querySelector("[data-term]");
    expect(trigger?.getAttribute("data-term")).toBe(term);
    expect(trigger?.textContent).toBe(words);
  });

  it("a label that names no registered term gets no trigger", () => {
    renderFilters();
    openPanel();
    const label = screen
      .getAllByText((_, el) => el?.tagName === "SPAN" && el.textContent === "Return %")
      .at(0);
    expect(label).toBeTruthy();
    expect(label?.querySelector("[data-term]")).toBeNull();
  });
});

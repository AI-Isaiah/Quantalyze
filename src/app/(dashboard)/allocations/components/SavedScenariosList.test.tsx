/**
 * Phase 23 Plan 05 / Task 1 — RED tests for SavedScenariosList.
 *
 * The saved-scenarios surface on the Scenario tab (PERSIST-03): list rows with
 * Open / Rename / Delete + selection checkboxes + a "Live allocation" pseudo-row + a
 * "Compare selected" CTA, and an honest EmptyStateCard when none exist.
 *
 * Honesty + UI-SPEC invariants pinned here:
 *   - Empty list → EmptyStateCard heading "No saved scenarios yet" matches the
 *     UI-SPEC body (the #509 heading-matches-body lesson).
 *   - Rename → inline edit input (NOT a modal) → PATCH with the TRIMMED name;
 *     empty / >120 shows the validation copy and does NOT PATCH.
 *   - Delete → small inline "Delete "{name}"?" confirm (NOT a modal) → DELETE →
 *     row removed from the list.
 *   - Selection checkboxes are keyboard-focusable + name-labeled; a "Live allocation"
 *     pseudo-row participates in selection.
 *   - "Compare selected" disabled until >= 2 selections, enabled at >= 2; on
 *     click it raises the selected rows + includeLiveBook to the parent.
 *
 * Rows do NOT stamp N/overlap (only name + timestamp) — N is a per-COLUMN stamp
 * in the compare table, not cheaply available on the list metadata.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import { SavedScenariosList } from "./SavedScenariosList";
import type { SavedScenarioListRow } from "./SavedScenariosList";

// fetch is the wire to the Plan-02 CRUD routes (PATCH rename / DELETE).
const mockFetch = vi.fn();
// Phase 140.5-01 / SEAMPROSE-04 — installed PER TEST, not at module scope.
// `vitest.config.ts` sets `unstubGlobals: true`, which restores stubbed globals
// before every test, so a stub applied once at import time is gone by the time
// the first test runs. Re-applying it here also removes a real leak: a stub set
// at module scope is never undone, so it reaches every later file in the same
// worker (DEF-16-1).
beforeEach(() => {
  vi.stubGlobal("fetch", mockFetch);
});

const ROWS: SavedScenarioListRow[] = [
  {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Conservative blend",
    schema_version: 2,
    created_at: "2026-06-01T10:00:00Z",
    updated_at: "2026-06-02T10:00:00Z",
    draft: { schema_version: 2 },
  },
  {
    id: "22222222-2222-2222-2222-222222222222",
    name: "Aggressive tilt",
    schema_version: 2,
    created_at: "2026-06-03T10:00:00Z",
    updated_at: "2026-06-03T12:00:00Z",
    draft: { schema_version: 2 },
  },
];

function okJson(body: unknown) {
  return { ok: true, json: async () => body } as Response;
}

describe("SavedScenariosList (Plan 23-05 Task 1)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(okJson({}));
  });

  // -------------------------------------------------------------------------
  // T_SL1 — Empty state: heading matches body (EmptyStateCard, #509 lesson).
  // -------------------------------------------------------------------------
  it("T_SL1 empty list renders the EmptyStateCard with the UI-SPEC heading + body", () => {
    render(
      <SavedScenariosList rows={[]} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    expect(screen.getByText("No saved scenarios yet")).toBeInTheDocument();
    expect(
      screen.getByText(/Compose a draft above, then choose/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/reopen into the composer and can be compared/i),
    ).toBeInTheDocument();
    // No rows, no compare CTA usable.
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_SL2 — One row per scenario: name + timestamp; right-side affordances.
  // -------------------------------------------------------------------------
  it("T_SL2 renders one row per scenario with name + Open/Rename/Delete", () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    expect(screen.getByText("Conservative blend")).toBeInTheDocument();
    expect(screen.getByText("Aggressive tilt")).toBeInTheDocument();
    // Two real rows each carry Open / Rename / Delete affordances.
    expect(screen.getAllByRole("button", { name: /^Open$/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^Rename$/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^Delete$/ })).toHaveLength(2);
  });

  // -------------------------------------------------------------------------
  // WR-04 (Phase 29 review) — a malformed/empty timestamp must NOT render
  // "Saved Invalid Date". The pre-fix `updated.getTime() > created.getTime()`
  // compared NaN > NaN (false) and fell through to `Saved ${fmt(<Invalid
  // Date>)}`, which renders the literal string "Invalid Date" to the user.
  // NON-VACUOUS: this fails on the pre-fix code (the row text contains "Invalid
  // Date") and passes once timestampLabel guards on Number.isFinite.
  // -------------------------------------------------------------------------
  it("WR-04 a row with a malformed timestamp renders 'Saved' (never 'Saved Invalid Date')", () => {
    const badRow: SavedScenarioListRow = {
      id: "33333333-3333-3333-3333-333333333333",
      name: "Corrupt timestamp blend",
      schema_version: 2,
      created_at: "not-a-date",
      updated_at: "",
      draft: { schema_version: 2 },
    };
    render(
      <SavedScenariosList rows={[badRow]} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    const row = screen.getByText("Corrupt timestamp blend").closest("li");
    expect(row).not.toBeNull();
    const rowEl = row as HTMLElement;
    // Honest fallback — a bare "Saved", and crucially NOT "Invalid Date".
    expect(within(rowEl).getByText("Saved")).toBeInTheDocument();
    expect(rowEl.textContent).not.toContain("Invalid Date");
  });

  // WR-04 — a row where created_at is malformed but updated_at is valid still
  // renders a real "Saved <date>" off the finite timestamp (not "Invalid Date"
  // and not silently dropping a usable date).
  it("WR-04 a row with one finite timestamp renders 'Saved <date>' off the finite one", () => {
    const halfBadRow: SavedScenarioListRow = {
      id: "44444444-4444-4444-4444-444444444444",
      name: "Half-corrupt blend",
      schema_version: 2,
      created_at: "garbage",
      updated_at: "2026-06-10T10:00:00Z",
      draft: { schema_version: 2 },
    };
    render(
      <SavedScenariosList
        rows={[halfBadRow]}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
      />,
    );
    const rowEl = screen
      .getByText("Half-corrupt blend")
      .closest("li") as HTMLElement;
    expect(rowEl.textContent).not.toContain("Invalid Date");
    expect(within(rowEl).getByText(/^Saved\s+\S/)).toBeInTheDocument();
    // D-11 / U-14: the one helper date, year included.
    expect(within(rowEl).getByText("Saved Jun 10, 2026")).toBeInTheDocument();
  });

  // D-11 / U-14: the saved-on date prints through `formatDay` (`Oct 9, 2026`),
  // never the runtime-locale string. A row whose updated time is later reads
  // "Updated <date>"; an unedited row reads "Saved <date>".
  it("D11 saved-on dates print as the helper date (Oct 9, 2026), UTC day, year included", () => {
    const edited: SavedScenarioListRow = {
      id: "55555555-5555-5555-5555-555555555555",
      name: "Edited blend",
      schema_version: 2,
      created_at: "2026-10-01T10:00:00Z",
      updated_at: "2026-10-09T23:30:00Z",
      draft: { schema_version: 2 },
    };
    const unedited: SavedScenarioListRow = {
      id: "66666666-6666-6666-6666-666666666666",
      name: "Untouched blend",
      schema_version: 2,
      created_at: "2026-10-09T00:30:00Z",
      updated_at: "2026-10-09T00:30:00Z",
      draft: { schema_version: 2 },
    };
    render(
      <SavedScenariosList
        rows={[edited, unedited]}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
      />,
    );
    expect(screen.getByText("Updated Oct 9, 2026")).toBeInTheDocument();
    expect(screen.getByText("Saved Oct 9, 2026")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SL3 — Open delegates the row to the parent (composer Open handler).
  // -------------------------------------------------------------------------
  it("T_SL3 Open raises the row to onOpen (delegates to the composer Open handler)", () => {
    const onOpen = vi.fn();
    render(
      <SavedScenariosList rows={ROWS} onOpen={onOpen} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Open$/ })[0]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ id: ROWS[0].id, name: ROWS[0].name }),
    );
  });

  // -------------------------------------------------------------------------
  // T_SL4 — Rename: inline edit (NOT a modal) → PATCH with the TRIMMED name.
  // -------------------------------------------------------------------------
  it("T_SL4 Rename reveals an inline input and PATCHes the trimmed name", async () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Rename$/ })[0]);
    // Inline input, NOT a modal.
    expect(screen.queryByRole("dialog")).toBeNull();
    const input = screen.getByLabelText(/rename scenario/i);
    fireEvent.change(input, { target: { value: "  Renamed blend  " } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toContain(`/api/allocator/scenario/saved/${ROWS[0].id}`);
    expect((init as RequestInit).method).toBe("PATCH");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      name: "Renamed blend",
    });
    // The new name is reflected in the row.
    await screen.findByText("Renamed blend");
  });

  // -------------------------------------------------------------------------
  // T_SL5 — Rename validation: empty / >120 shows copy and does NOT PATCH.
  // -------------------------------------------------------------------------
  it("T_SL5 empty or over-long rename shows the validation copy and does not PATCH", () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Rename$/ })[0]);
    const input = screen.getByLabelText(/rename scenario/i);

    // Empty (whitespace) → validation copy, no PATCH.
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(
      screen.getByText("Enter a name to save this scenario."),
    ).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();

    // Too long → validation copy, no PATCH.
    fireEvent.change(input, { target: { value: "x".repeat(121) } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(
      screen.getByText("Scenario names are limited to 120 characters."),
    ).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // T_SL6 — Delete: small inline danger confirm (NOT a modal) → DELETE →
  //         row removed.
  // -------------------------------------------------------------------------
  it("T_SL6 Delete shows an inline confirm (no modal) then DELETEs and removes the row", async () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    const firstRow = screen
      .getByText("Conservative blend")
      .closest("[data-testid='saved-scenario-row']") as HTMLElement;
    fireEvent.click(within(firstRow).getByRole("button", { name: /^Delete$/ }));
    // Inline confirm, NOT a modal.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText('Delete "Conservative blend"?')).toBeInTheDocument();
    // Confirm + Cancel are both reachable within the targeted row.
    expect(
      within(firstRow).getByRole("button", { name: /^Cancel$/ }),
    ).toBeInTheDocument();
    // Confirm the delete (the destructive button within the confirm region).
    const confirm = within(firstRow).getByRole("button", { name: /^Delete$/ });
    fireEvent.click(confirm);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toContain(`/api/allocator/scenario/saved/${ROWS[0].id}`);
    expect((init as RequestInit).method).toBe("DELETE");
    // Row removed from the list.
    await waitFor(() =>
      expect(screen.queryByText("Conservative blend")).toBeNull(),
    );
    expect(screen.getByText("Aggressive tilt")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SL7 — Delete Cancel dismisses the confirm without DELETE.
  // -------------------------------------------------------------------------
  it("T_SL7 Cancel dismisses the delete confirm without DELETE", () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Delete$/ })[0]);
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    expect(
      screen.queryByText('Delete "Conservative blend"?'),
    ).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.getByText("Conservative blend")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SL7b — Rename FAILURE is loud: an honest alert, no false success signal,
  //          and the row is NOT optimistically renamed (fail-loud honesty).
  // -------------------------------------------------------------------------
  it("T_SL7b Rename failure shows an honest alert and does not signal success", async () => {
    // The PATCH route returns non-ok — the only fetch this test makes.
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as Response);
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={ROWS}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Rename$/ })[0]);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Renamed blend" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));

    // Honest, visible failure (role=alert), with the rename-specific copy.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't rename this scenario");
    // onMutated fires ONLY on success — it must NOT fire on a failed rename
    // (proves the optimistic setLocalRows after the !ok return never ran).
    expect(onMutated).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // T_SL7c — Delete FAILURE is loud: honest alert, the row is NOT optimistically
  //          removed, and no false success signal.
  // -------------------------------------------------------------------------
  it("T_SL7c Delete failure shows an honest alert and keeps the row", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as Response);
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={ROWS}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    const firstRow = screen
      .getByText("Conservative blend")
      .closest("[data-testid='saved-scenario-row']") as HTMLElement;
    fireEvent.click(within(firstRow).getByRole("button", { name: /^Delete$/ }));
    fireEvent.click(within(firstRow).getByRole("button", { name: /^Delete$/ }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't delete this scenario");
    // Row NOT optimistically removed on failure.
    expect(screen.getByText("Conservative blend")).toBeInTheDocument();
    expect(onMutated).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // T_SL8 — Selection checkboxes are keyboard-focusable + name-labeled; a
  //         Live allocation pseudo-row participates.
  // -------------------------------------------------------------------------
  it("T_SL8 selection checkboxes are name-labeled + focusable; Live allocation pseudo-row participates", () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    // Each real row's checkbox is labeled by its scenario name.
    const cb1 = screen.getByRole("checkbox", { name: /Conservative blend/i });
    const cb2 = screen.getByRole("checkbox", { name: /Aggressive tilt/i });
    expect(cb1).toBeInTheDocument();
    expect(cb2).toBeInTheDocument();
    // Keyboard-focusable (not disabled, focusable element).
    cb1.focus();
    expect(cb1).toHaveFocus();
    // A Live allocation pseudo-row participates in selection.
    expect(
      screen.getByRole("checkbox", { name: /Live allocation/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Live allocation")).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SL9 — Compare selected: disabled <2, enabled >=2; raises selection.
  // -------------------------------------------------------------------------
  it("T_SL9 Compare selected disabled <2, enabled >=2, raises the selection to onCompare", () => {
    const onCompare = vi.fn();
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={onCompare} />,
    );
    const compareCta = screen.getByRole("button", {
      name: /Compare selected/i,
    });
    // 0 selected → disabled.
    expect(compareCta).toBeDisabled();
    expect(
      screen.getByText(
        "Select 2 or more scenarios (or the live allocation) to compare.",
      ),
    ).toBeInTheDocument();

    // 1 selected → still disabled.
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Conservative blend/i }),
    );
    expect(compareCta).toBeDisabled();

    // 2 selected → enabled.
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Aggressive tilt/i }),
    );
    expect(compareCta).toBeEnabled();

    fireEvent.click(compareCta);
    expect(onCompare).toHaveBeenCalledTimes(1);
    const arg = onCompare.mock.calls[0][0];
    expect(arg.rows.map((r: SavedScenarioListRow) => r.id)).toEqual([
      ROWS[0].id,
      ROWS[1].id,
    ]);
    expect(arg.includeLiveBook).toBe(false);
  });

  // -------------------------------------------------------------------------
  // T_SL10 — Live allocation + one real row counts as 2 (pseudo-row participates).
  // -------------------------------------------------------------------------
  it("T_SL10 Live allocation + one scenario enables compare and reports includeLiveBook=true", () => {
    const onCompare = vi.fn();
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={onCompare} />,
    );
    const compareCta = screen.getByRole("button", {
      name: /Compare selected/i,
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Live allocation/i }));
    expect(compareCta).toBeDisabled(); // only 1 (live allocation)
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Conservative blend/i }),
    );
    expect(compareCta).toBeEnabled(); // live allocation + 1 real = 2

    fireEvent.click(compareCta);
    const arg = onCompare.mock.calls[0][0];
    expect(arg.includeLiveBook).toBe(true);
    expect(arg.rows.map((r: SavedScenarioListRow) => r.id)).toEqual([
      ROWS[0].id,
    ]);
  });

  // -------------------------------------------------------------------------
  // T_SL11 — Delete confirm scoped to ONE row (no cross-row confirm bleed).
  // -------------------------------------------------------------------------
  it("T_SL11 delete confirm is scoped to the targeted row only", () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    const firstRow = screen
      .getByText("Conservative blend")
      .closest("[data-testid='saved-scenario-row']") as HTMLElement;
    fireEvent.click(
      within(firstRow).getByRole("button", { name: /^Delete$/ }),
    );
    expect(screen.getByText('Delete "Conservative blend"?')).toBeInTheDocument();
    // The second row has NOT entered a confirm state.
    expect(screen.queryByText('Delete "Aggressive tilt"?')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_SL12 — A hard list-load failure (listLoadError + empty rows) renders an
  //          honest ERROR state, NOT the "No saved scenarios yet" empty card.
  //          An unloaded list must never masquerade as an empty list (#509).
  // -------------------------------------------------------------------------
  it("T_SL12 listLoadError with empty rows shows an honest error alert with a retry, NOT the empty card", () => {
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={[]}
        listLoadError
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    // Distinct error copy via the canonical role="alert" path.
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Couldn't load your saved scenarios.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onMutated).toHaveBeenCalledTimes(1);
    // The fabricated "no scenarios" empty state must NOT appear.
    expect(screen.queryByText("No saved scenarios yet")).toBeNull();
    expect(
      screen.queryByText(/Compose a draft above, then choose/i),
    ).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_SL13 — listLoadError is IGNORED when prior rows are cached: a transient
  //          refetch failure must not blow away an already-loaded list.
  // -------------------------------------------------------------------------
  it("T_SL13 listLoadError with cached rows keeps the rows rendered (no error state)", () => {
    render(
      <SavedScenariosList
        rows={ROWS}
        listLoadError
        onOpen={vi.fn()}
        onCompare={vi.fn()}
      />,
    );
    // The cached rows still render; no error alert displaces them.
    expect(screen.getByText("Conservative blend")).toBeInTheDocument();
    expect(screen.getByText("Aggressive tilt")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

// ===========================================================================
// Phase 25 / Plan 03 (SHARE-01 + SHARE-03) — per-row Share affordance.
//
// State machine (UI-SPEC Interaction State Matrix, allocator side):
//   none → Share (accent primary) → generating ("Generating…") → on success
//   mint+copy the returned URL → copied ("Link copied", role=status) →
//   settle to active (Copy link secondary + Revoke danger).
//   Revoke → inline confirm ("Revoke this share link? …") → on success → none.
//
// Honesty contract (mirrors T_SL7b/T_SL7c + ShareableLink audit-#43):
//   - generate failure → role=alert "Couldn't create a share link…"; onMutated
//     NOT fired.
//   - revoke failure → role=alert "Couldn't revoke this link…"; share stays
//     active; onMutated NOT fired.
//   - the "Link copied" badge fires ONLY on a real clipboard success.
// ===========================================================================

describe("SavedScenariosList — Share affordance (Plan 25-03)", () => {
  let clipboardWrite: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(okJson({}));
    // A clipboard that succeeds by default; individual tests override it.
    clipboardWrite = vi.fn(async () => undefined);
    Object.assign(navigator, {
      clipboard: { writeText: clipboardWrite },
    });
  });

  // -------------------------------------------------------------------------
  // T_SH_UI1 — none state: a single accent "Share" button per row.
  // -------------------------------------------------------------------------
  it("T_SH_UI1 renders a Share button per row when no active share exists", () => {
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    expect(screen.getAllByRole("button", { name: /^Share$/ })).toHaveLength(2);
    // No active-share controls until a share exists.
    expect(screen.queryByRole("button", { name: /^Copy link$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Revoke$/ })).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_SH_UI2 — active state derived from row data (no per-row probe fetch):
  //            a row with has_active_share shows Copy link + Revoke, no Share.
  // -------------------------------------------------------------------------
  it("T_SH_UI2 a row with an active share (from row data) shows Copy link + Revoke", () => {
    const rows: SavedScenarioListRow[] = [
      { ...ROWS[0], has_active_share: true },
      ROWS[1],
    ];
    render(
      <SavedScenariosList rows={rows} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    // No network fetch fires just to determine active-share state.
    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Copy link$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Revoke$/ })).toBeInTheDocument();
    // The active row no longer offers a bare Share button; the other row does.
    expect(screen.getAllByRole("button", { name: /^Share$/ })).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // T_SH_UI3 — Share success: POST /share, copy the returned URL, "Link
  //            copied!" (role=status) fires on a real clipboard success, then
  //            settles to active controls.
  // -------------------------------------------------------------------------
  it("T_SH_UI3 Share posts to /share, copies the URL, shows 'Link copied', settles to active", async () => {
    const shareUrl = "https://share.example.com/scenario-share/tok123";
    mockFetch.mockResolvedValueOnce(okJson({ url: shareUrl }));
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={ROWS}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Share$/ })[0]);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toContain("/api/allocator/scenario/share");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      scenario_id: ROWS[0].id,
    });

    // The returned URL is copied to the clipboard.
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith(shareUrl));
    // "Link copied" is announced via role=status (only on real clipboard success).
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Link copied");
    // After the transient copied state, the active controls are present.
    expect(
      screen.getByRole("button", { name: /^Revoke$/ }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SH_UI4 — Generate FAILURE: role=alert "Couldn't create a share link…",
  //            onMutated NOT fired (the T_SL7b/T_SL7c contract).
  // -------------------------------------------------------------------------
  it("T_SH_UI4 generate failure shows an honest alert and does not fire onMutated", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as Response);
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={ROWS}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Share$/ })[0]);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't create a share link");
    expect(onMutated).not.toHaveBeenCalled();
    // No clipboard write on a failed generate (no URL to copy).
    expect(clipboardWrite).not.toHaveBeenCalled();
    // The row stays in the none state (Share still offered, no active controls).
    expect(screen.queryByRole("button", { name: /^Revoke$/ })).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_SH_UI5 — Copy-failed: when BOTH clipboard paths fail, the link is still
  //            generated but a role=alert "Copy failed…" is shown (audit-#43:
  //            the success badge never fires on a silent failure).
  // -------------------------------------------------------------------------
  it("T_SH_UI5 a clipboard failure shows 'Copy failed' (never a false 'Link copied')", async () => {
    const shareUrl = "https://share.example.com/scenario-share/tok456";
    mockFetch.mockResolvedValueOnce(okJson({ url: shareUrl }));
    clipboardWrite.mockRejectedValueOnce(new Error("denied"));
    // execCommand fallback also fails.
    const execCommand = vi.fn(() => false);
    Object.assign(document, { execCommand });
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Share$/ })[0]);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Copy failed");
    // The false-success badge must NOT appear.
    expect(screen.queryByText("Link copied")).toBeNull();
    // The link WAS generated — active controls are present so the user can
    // still Copy link manually.
    expect(
      screen.getByRole("button", { name: /^Revoke$/ }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SH_UI6 — Revoke: inline confirm (NOT a modal) → POST /share/revoke → on
  //            success the row returns to the none state.
  // -------------------------------------------------------------------------
  it("T_SH_UI6 Revoke shows an inline confirm then POSTs /share/revoke and returns to none", async () => {
    const rows: SavedScenarioListRow[] = [
      { ...ROWS[0], has_active_share: true },
    ];
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={rows}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Revoke$/ }));
    // Inline confirm, NOT a modal.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText(/Revoke this share link\? Anyone with the link will lose access\./i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Keep link$/ })).toBeInTheDocument();

    // Confirm the revoke.
    const confirmRevoke = screen
      .getAllByRole("button", { name: /^Revoke$/ })
      .at(-1) as HTMLElement;
    fireEvent.click(confirmRevoke);

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0];
    expect(String(url)).toContain("/api/allocator/scenario/share/revoke");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      scenario_id: ROWS[0].id,
    });
    // On success the row returns to the none state (Share offered again).
    await screen.findByRole("button", { name: /^Share$/ });
    expect(onMutated).toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // T_SH_UI7 — Revoke FAILURE: role=alert "Couldn't revoke this link…", the
  //            share STAYS active, onMutated NOT fired.
  // -------------------------------------------------------------------------
  it("T_SH_UI7 revoke failure shows an honest alert, keeps the share active, does not fire onMutated", async () => {
    const rows: SavedScenarioListRow[] = [
      { ...ROWS[0], has_active_share: true },
    ];
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as Response);
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={rows}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Revoke$/ }));
    const confirmRevoke = screen
      .getAllByRole("button", { name: /^Revoke$/ })
      .at(-1) as HTMLElement;
    fireEvent.click(confirmRevoke);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't revoke this link");
    expect(onMutated).not.toHaveBeenCalled();
    // The share stays active — Copy link is still offered.
    expect(
      screen.getByRole("button", { name: /^Copy link$/ }),
    ).toBeInTheDocument();
  });

  it("T_SH_UI7a revoke without a session says that the link is still open", async () => {
    const rows: SavedScenarioListRow[] = [
      { ...ROWS[0], has_active_share: true },
    ];
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({}),
    } as Response);
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={rows}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Revoke$/ }));
    const confirmRevoke = screen
      .getAllByRole("button", { name: /^Revoke$/ })
      .at(-1) as HTMLElement;
    fireEvent.click(confirmRevoke);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This link is still open: you are signed out");
    expect(onMutated).not.toHaveBeenCalled();
    // The share stays active — Copy link is still offered.
    expect(
      screen.getByRole("button", { name: /^Copy link$/ }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // T_SH_UI7b — Revoke IDEMPOTENCY: a 404 (already-revoked / stale flag /
  //             double-revoke) is convergence-to-revoked, NOT a failure. The
  //             share is gone, so the row transitions to no-active-share,
  //             onMutated fires, and NO misleading role=alert error is shown.
  // -------------------------------------------------------------------------
  it("T_SH_UI7b revoke 404 converges to revoked (no error alert, row goes to none, onMutated fires)", async () => {
    const rows: SavedScenarioListRow[] = [
      { ...ROWS[0], has_active_share: true },
    ];
    // The revoke route returns 404 — the share is already gone (a benign
    // double-revoke / stale has_active_share). This is the only fetch.
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({}),
    } as Response);
    const onMutated = vi.fn();
    render(
      <SavedScenariosList
        rows={rows}
        onOpen={vi.fn()}
        onCompare={vi.fn()}
        onMutated={onMutated}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Revoke$/ }));
    const confirmRevoke = screen
      .getAllByRole("button", { name: /^Revoke$/ })
      .at(-1) as HTMLElement;
    fireEvent.click(confirmRevoke);

    // The row converges to the none state — Share is offered again (the share
    // IS gone, so the active controls must NOT linger as if revoke failed).
    await screen.findByRole("button", { name: /^Share$/ });
    // onMutated fires (same end-state as a 200) so the parent refetch reconciles.
    expect(onMutated).toHaveBeenCalled();
    // NO misleading error toast — a 404 here is convergence, not a failure.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Couldn't revoke this link/i)).toBeNull();
    // The active controls are gone (no Copy link / Revoke after convergence).
    expect(screen.queryByRole("button", { name: /^Copy link$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Revoke$/ })).toBeNull();
  });

  // -------------------------------------------------------------------------
  // T_SH_UI8 — Revoke "Keep link" dismisses the confirm without a POST.
  // -------------------------------------------------------------------------
  it("T_SH_UI8 'Keep link' dismisses the revoke confirm without a POST", () => {
    const rows: SavedScenarioListRow[] = [
      { ...ROWS[0], has_active_share: true },
    ];
    render(
      <SavedScenariosList rows={rows} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Revoke$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Keep link$/ }));
    expect(
      screen.queryByText(/Revoke this share link\?/i),
    ).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
    // The share stays active.
    expect(
      screen.getByRole("button", { name: /^Copy link$/ }),
    ).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // WR-03 — "Copy link" must NOT silently rotate the share token.
  //   (a) After generating this session, Copy link re-copies the SAME cached
  //       URL with NO second POST to /share — so a recipient's link survives.
  //   (b) On a share active only from row data (prior session / reload, no
  //       cached URL), Copy link surfaces an explicit "replace" confirm and
  //       does NOT mint until the user confirms — the rotation is never silent.
  // -------------------------------------------------------------------------
  const shareGenerateCalls = () =>
    mockFetch.mock.calls.filter(
      ([u]) => String(u).endsWith("/api/allocator/scenario/share"),
    ).length;

  it("WR-03a Copy link re-copies the same cached URL without a second /share POST", async () => {
    const shareUrl = "https://share.example.com/scenario-share/tok-stable";
    mockFetch.mockResolvedValueOnce(okJson({ url: shareUrl }));
    render(
      <SavedScenariosList rows={ROWS} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /^Share$/ })[0]);
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith(shareUrl));
    const copyBtn = await screen.findByRole("button", { name: /^Copy link$/ });
    const generatesAfterShare = shareGenerateCalls();
    expect(generatesAfterShare).toBe(1);

    clipboardWrite.mockClear();
    fireEvent.click(copyBtn);
    // Same URL copied again...
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith(shareUrl));
    // ...and NO new mint: the generate route was not POSTed a second time, so
    // the token was not rotated and the recipient's link still works.
    expect(shareGenerateCalls()).toBe(generatesAfterShare);
  });

  it("WR-03b Copy link on a prior-session active share asks before replacing (no silent rotation)", async () => {
    const rows: SavedScenarioListRow[] = [
      { ...ROWS[0], has_active_share: true },
    ];
    render(
      <SavedScenariosList rows={rows} onOpen={vi.fn()} onCompare={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Copy link$/ }));
    // No mint — the explicit replace-confirm appears instead of a silent rotate.
    expect(shareGenerateCalls()).toBe(0);
    expect(
      screen.getByText(/previous link will stop working/i),
    ).toBeInTheDocument();

    // "Keep current link" backs out with no mint.
    fireEvent.click(
      screen.getByRole("button", { name: /^Keep current link$/ }),
    );
    expect(shareGenerateCalls()).toBe(0);

    // Re-open the confirm and explicitly replace → exactly one mint.
    fireEvent.click(screen.getByRole("button", { name: /^Copy link$/ }));
    mockFetch.mockResolvedValueOnce(
      okJson({ url: "https://share.example.com/scenario-share/tok-new" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Generate new link$/ }),
    );
    await waitFor(() => expect(shareGenerateCalls()).toBe(1));
  });
});

/**
 * Phase 154 / WIZCONT-01 — the SSR wizard page APPLIES the branch rule.
 *
 * WHY THIS FILE EXISTS (the wiring, not the helper). `draft-query.test.ts`
 * already pins `draftMatchesSource` as a full truth table and
 * `readLatestWizardDraft` as a query shape. Neither of those can fail if the
 * page stops calling them, calls them with the wrong `source`, or drops
 * `initialDraftKind` on the floor — and dropping the kind is not cosmetic:
 * `WizardClient` resumes an api/composite draft on `sync_preview` and a CSV
 * draft on `csv_upload`, so a lost kind lands a composite draft in the CSV
 * upload step, which is WIZCONT-01 itself. The single-source grep gate
 * (`src/__tests__/wizard-draft-query-single-source.test.ts`) proves the page
 * does not hand-roll a SECOND query; it says nothing about what the page does
 * with the answer. This spec is that half.
 *
 * ORACLE INDEPENDENCE: `draftMatchesSource` is deliberately NOT mocked — the
 * real rule runs, so the cases below assert the branch OUTCOME the founder
 * sees (offered / not offered) rather than "the page called a function".
 *
 * Rule-9 falsifier (measured before landing): delete the
 * `draftMatchesSource(kind, source)` term and the CSV-branch case goes RED
 * with the api draft offered on the CSV branch; drop `initialDraftKind` from
 * the JSX and the composite case goes RED with `initialDraftKind: undefined`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import type { InitialDraft, WizardDraftKind } from "@/lib/wizard/draft-query";

vi.mock("server-only", () => ({}));

const { getUserMock, readDraftMock, readDraftSessionMock, clientPropsSpy } = vi.hoisted(() => ({
  readDraftSessionMock: vi.fn(),
  getUserMock: vi.fn(),
  readDraftMock: vi.fn(),
  clientPropsSpy: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

// Only the READ is doubled. `draftMatchesSource` stays real (see the docblock).
vi.mock("@/lib/wizard/draft-query", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/wizard/draft-query")>();
  return {
    ...actual,
    readLatestWizardDraft: (...args: unknown[]) => readDraftMock(...args),
  };
});

vi.mock("@/lib/wizard/draft-session", () => ({
  readDraftSession: (...args: unknown[]) => readDraftSessionMock(...args),
}));

// The client island is where the props land; capture them rather than mounting
// the whole wizard (its own behavior is pinned in WizardClient.test.tsx).
vi.mock("./WizardClient", () => ({
  WizardClient: (props: Record<string, unknown>) => {
    clientPropsSpy(props);
    return React.createElement("div", { "data-testid": "wizard-client" });
  },
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";

const DRAFT: InitialDraft = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Draft strategy",
  description: null,
  category_id: null,
  strategy_types: null,
  subtypes: null,
  markets: null,
  supported_exchanges: null,
  leverage_range: null,
  aum: null,
  max_capacity: null,
  api_key_id: null,
  asset_class: null,
};

async function renderPage(source?: string, draft?: string) {
  const mod = await import("./page");
  const ui = await mod.default({
    searchParams: Promise.resolve({ ...(source && { source }), ...(draft && { draft }) }),
  });
  render(ui);
  return clientPropsSpy.mock.calls.at(-1)?.[0] as
    | { initialDraft: InitialDraft | null; initialDraftKind: WizardDraftKind | null }
    | undefined;
}

describe("[154 / WIZCONT-01] /strategies/new/wizard — the page applies the branch rule", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    readDraftMock.mockResolvedValue({ draft: null, kind: null, error: null });
    readDraftSessionMock.mockResolvedValue("token-of-the-draft");
  });

  // Phase 315: the banner on /strategies lists every draft, so the link says which one.
  it("asks for the draft the link names, and ignores a value that is not an id", async () => {
    await renderPage(undefined, DRAFT.id);
    expect(readDraftMock.mock.calls.at(-1)?.[3]).toBe(DRAFT.id);
    await renderPage(undefined, "../admin");
    expect(readDraftMock.mock.calls.at(-1)?.[3]).toBeUndefined();
  });

  it("says so when the draft the link names cannot be opened", async () => {
    await renderPage(undefined, DRAFT.id);
    expect(screen.getByRole("status").textContent).toContain("We could not open that draft");
  });

  it("offers no draft when its own token cannot be read, because the next key would start a second one", async () => {
    readDraftMock.mockResolvedValue({ draft: DRAFT, kind: "composite", error: null });
    readDraftSessionMock.mockRejectedValue(new Error("denied"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const props = await renderPage();
    expect(props?.initialDraft).toBeNull();
    errorSpy.mockRestore();
  });

  it("forwards the draft AND its kind on the branch it belongs to", async () => {
    readDraftMock.mockResolvedValue({
      draft: DRAFT,
      kind: "composite",
      error: null,
    });

    const props = await renderPage();

    expect(props?.initialDraft).toEqual({ ...DRAFT, wizard_session_id: "token-of-the-draft" });
    expect(readDraftSessionMock).toHaveBeenCalledWith(DRAFT, USER_ID);
    // The kind is the load-bearing prop: without it WizardClient re-derives
    // "csv" from `api_key_id === null` and resumes a composite draft into the
    // CSV upload step.
    expect(props?.initialDraftKind).toBe("composite");
  });

  it("WITHHOLDS an api/composite draft from the CSV branch (a resume its upload cannot feed)", async () => {
    readDraftMock.mockResolvedValue({
      draft: DRAFT,
      kind: "composite",
      error: null,
    });

    const props = await renderPage("csv");

    expect(props?.initialDraft).toBeNull();
    expect(props?.initialDraftKind).toBeNull();
  });

  it("WITHHOLDS a CSV draft from the API branch, symmetrically", async () => {
    readDraftMock.mockResolvedValue({ draft: DRAFT, kind: "csv", error: null });

    const props = await renderPage();

    expect(props?.initialDraft).toBeNull();
    expect(props?.initialDraftKind).toBeNull();

    // Non-vacuity: the SAME draft IS offered once the branches agree.
    clientPropsSpy.mockClear();
    const onCsv = await renderPage("csv");
    expect(onCsv?.initialDraft).toEqual({ ...DRAFT, wizard_session_id: "token-of-the-draft" });
    expect(onCsv?.initialDraftKind).toBe("csv");
  });

  it("reads with the CALLER's id through the RLS-scoped client, never an admin one", async () => {
    await renderPage();

    expect(readDraftMock).toHaveBeenCalledTimes(1);
    expect(readDraftMock.mock.calls[0][1]).toBe(USER_ID);
  });

  it("DEGRADES to start-fresh when the read faults — never a 500", async () => {
    // The helper RETURNS the select error rather than throwing precisely so the
    // page can keep rendering; a page that consumed it as a draft, or rethrew,
    // would turn a transient PostgREST blip into a dead onboarding entry point.
    readDraftMock.mockResolvedValue({
      draft: null,
      kind: null,
      error: { code: "42501", message: "permission denied" },
    });

    const props = await renderPage();

    expect(props?.initialDraft).toBeNull();
    expect(props?.initialDraftKind).toBeNull();
  });

  it("DEGRADES to start-fresh when the read THROWS (the 297 gated aum read is unknowable) — never a 500, never a draft with an empty AUM", async () => {
    // readLatestWizardDraft throws when the draft's stated figure cannot be read: a draft
    // offered with an unfilled AUM field would be finalized with NULL. The page catches the
    // throw and renders the wizard fresh, the same posture as the unknowable-membership throw.
    readDraftMock.mockRejectedValue(
      new Error("wizard draft figures are unknowable: the gated dollar-figure read did not answer for the draft"),
    );
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const props = await renderPage();

    expect(props?.initialDraft).toBeNull();
    expect(props?.initialDraftKind).toBeNull();
    errSpy.mockRestore();
  });

  // 297 review M2: a failed draft read is not "no draft". The owner's in-progress draft would
  // otherwise vanish with no notice. The wizard stays usable and fresh in every case.
  it("tells the owner the saved draft could not be loaded when the read THROWS, and still renders a fresh wizard", async () => {
    readDraftMock.mockRejectedValue(new Error("wizard draft figures are unknowable"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const props = await renderPage();

    expect(screen.getByTestId("wizard-draft-read-failed")).toHaveTextContent(
      "We couldn't load your saved draft. Reload to try again.",
    );
    expect(screen.getByTestId("wizard-client")).toBeInTheDocument();
    expect(props?.initialDraft).toBeNull();
    expect(props?.initialDraftKind).toBeNull();
    errSpy.mockRestore();
  });

  it("tells the owner the same when the draft select RETURNS an error", async () => {
    readDraftMock.mockResolvedValue({
      draft: null,
      kind: null,
      error: { code: "42501", message: "permission denied" },
    });

    await renderPage();

    expect(screen.getByTestId("wizard-draft-read-failed")).toBeInTheDocument();
  });

  it("shows no notice when there is simply no draft, or when a draft loads", async () => {
    await renderPage();
    expect(screen.queryByTestId("wizard-draft-read-failed")).toBeNull();

    readDraftMock.mockResolvedValue({ draft: DRAFT, kind: "composite", error: null });
    await renderPage();
    expect(screen.queryByTestId("wizard-draft-read-failed")).toBeNull();
  });

  it("redirects an unauthenticated visitor and reads NO draft (SEC-005)", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });

    await expect(renderPage()).rejects.toThrow(
      "REDIRECT:/login?next=%2Fstrategies%2Fnew%2Fwizard",
    );
    expect(readDraftMock).not.toHaveBeenCalled();
  });
});

/** @vitest-environment jsdom */
/**
 * H-0182 — WizardClient top-level state machine.
 *
 * The 429-line orchestrator shipped with no unit/integration test. These
 * pin the deterministic, regression-prone branches that don't require
 * driving a full step transition through the network:
 *   (b) onAuthStateChange("SIGNED_OUT") sets the session-expired banner AND
 *       fires wizard_error with code="SESSION_EXPIRED";
 *   (d) initialDraft present + LS pointer mismatch → Resume banner (NOT a
 *       silent "use loaded step"), and Resume fires wizard_resume;
 *   plus the wizard_start telemetry gating on `hydrated`.
 */
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// --- Navigation ---
const pushMock = vi.fn();
const refreshMock = vi.fn();
// Phase 15: mutable so a test can drive the ?source=csv branch. Default ""
// = api branch (matches the original hardcoded value).
let searchParamsString = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock,
    back: vi.fn(),
    forward: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(searchParamsString),
}));

// --- Analytics ---
const trackMock = vi.fn();
vi.mock("@/lib/for-quants-analytics", () => ({
  trackForQuantsEventClient: (...args: unknown[]) => trackMock(...args),
}));

// --- Supabase auth: capture the onAuthStateChange callback so a test can
// drive a SIGNED_OUT event. ---
let authCallback: ((event: string) => void) | null = null;
const unsubscribeMock = vi.fn();
// H-0187/M-0238: count subscribes so a regression that re-adds `step` to the
// auth-effect deps (resubscribing on every step transition) fails loudly.
const onAuthStateChangeMock = vi.fn((cb: (event: string) => void) => {
  authCallback = cb;
  return { data: { subscription: { unsubscribe: unsubscribeMock } } };
});
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: (cb: (event: string) => void) => onAuthStateChangeMock(cb),
    },
  }),
}));

// --- localStorage helpers: control resume overrides per-test. ---
let resumeOverrides: Record<string, unknown> = {};
const clearWizardStateMock = vi.fn();
// Phase 15: capture saveWizardState so the CSV autosave test can assert the
// debounced write of the typed strategy name.
const saveWizardStateMock = vi.fn(async (..._args: unknown[]) => true);
// WIZ-03: a spy (not a bare arrow) so a test can assert whether the wizard
// regenerated its session id.
// 161-04 / WIZERR-02: this used to read "Only the DESTRUCTIVE 'Try another key'
// path calls it after mount". Since the remedy stopped deleting, NEITHER review
// affordance mints a session id — the only post-mount callers are the CONFIRMED
// delete and the local-only clear inside `handleDeleteDraft`.
const newWizardSessionIdMock = vi.fn(() => "ssr-session-throwaway");
vi.mock("@/lib/wizard/localStorage", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    loadWizardState: vi.fn(async () => null),
    saveWizardState: saveWizardStateMock,
    clearWizardState: () => clearWizardStateMock(),
    newWizardSessionId: () => newWizardSessionIdMock(),
    deriveWizardResumeOverrides: () => resumeOverrides,
  };
});

// WIZ-03: stub the two step children so this WizardClient-level test drives the
// step machine + callback wiring directly, not the children's internals.
// SyncPreviewStep exposes BOTH review affordances as separate buttons so each
// WizardClient callback (onReviewKeys, onTryAnotherKey — 161-04 / WIZERR-02:
// both non-destructive now; this comment used to contrast them as
// "non-destructive vs destructive") can be exercised in isolation. Keeping them
// as two buttons still matters: they are two props, and a collapse must be
// visible. MultiKeyConnectStep renders a marker so "step is now connect_key" is
// observable. None of the pre-existing tests assert either child's content, so
// these stubs are inert for them.
// WIZ-04: a minimal snapshot the sync-complete trigger fires so the stepper
// tests can drive syncSnapshot != null (⇒ metadata/review become navigable).
const SYNC_SNAPSHOT = {
  tradeCount: 42,
  csvRowCount: 0,
  earliestTradeAt: null,
  latestTradeAt: null,
  detectedMarkets: ["BTC"],
  exchange: "binance",
  metrics: [],
  sparkline: null,
  computedAt: null,
};

const syncOverride = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock("./steps/SyncPreviewStep", () => ({
  SyncPreviewStep: (props: {
    wizardSessionId: string;
    onComplete: (snapshot: typeof SYNC_SNAPSHOT) => void;
    onReviewKeys?: () => void;
    onTryAnotherKey: () => void;
    cachedSnapshot?: typeof SYNC_SNAPSHOT | null;
  }) => (
    <div data-testid="mock-sync-preview">
      <span data-testid="sync-session">{props.wizardSessionId}</span>
      {/* F1: expose whether WizardClient handed us a cached snapshot. A stale
          snapshot surviving a member change would render "present" here. */}
      <span data-testid="cached-snapshot">
        {props.cachedSnapshot ? "present" : "null"}
      </span>
      {/* WIZ-04: drive handleSyncComplete so syncSnapshot is set and the
          stepper's forward review cell becomes navigable. Inert for the
          pre-existing tests, which never click it. */}
      <button
        type="button"
        data-testid="sync-complete"
        onClick={() => props.onComplete({ ...SYNC_SNAPSHOT, ...syncOverride.value })}
      >
        Complete sync
      </button>
      <button
        type="button"
        data-testid="sync-review-keys"
        onClick={() => props.onReviewKeys?.()}
      >
        Review your keys
      </button>
      <button
        type="button"
        data-testid="sync-try-another"
        onClick={() => props.onTryAnotherKey()}
      >
        Try another key
      </button>
    </div>
  ),
}));

vi.mock("./steps/MultiKeyConnectStep", () => ({
  MultiKeyConnectStep: (props: {
    wizardSessionId: string;
    onSuccess?: (result: {
      strategyId: string;
      apiKeyId: string;
      exchange: string;
      // 154-06 / WIZCONT-02 — optional, exactly as `ConnectKeySuccess` declares
      // it, so the mock cannot claim a shape the real component never sends.
      deduped?: boolean;
      // 213 / WR-02 — optional, exactly as `ConnectKeySuccess` declares it.
      heldSession?: boolean;
    }) => void;
    onDirtyChange?: (dirty: boolean) => void;
    csvCard?: boolean;
  }) => (
    <div data-testid="mock-connect-step" data-csv-card={String(props.csvCard)}>
      <span data-testid="connect-session">{props.wizardSessionId}</span>
      {/* F1: drive handleConnectSuccess (a re-connect after a member change).
          WizardClient must invalidate any cached syncSnapshot on this path. */}
      <button
        type="button"
        data-testid="connect-success"
        onClick={() =>
          props.onSuccess?.({
            strategyId: "strat-reconnected",
            apiKeyId: "key-reconnected",
            exchange: "okx",
          })
        }
      >
        Connect success
      </button>
      {/* 154-06 / WIZCONT-02: the same advance, but carrying the server's
          dedup marker — the token-less re-connect that resolved onto a
          strategy the user already had. */}
      <button
        type="button"
        data-testid="connect-success-deduped"
        onClick={() =>
          props.onSuccess?.({
            strategyId: "strat-existing",
            apiKeyId: "key-existing",
            exchange: "okx",
            deduped: true,
          })
        }
      >
        Connect success (deduped)
      </button>
      {/* 213 / CR-02: the F6 session fence answering a resubmit (key B, after
          Try another key) with the draft this session ALREADY held — the same
          strategy/key ids `connect-success` landed, now carrying deduped. */}
      <button
        type="button"
        data-testid="connect-success-deduped-held"
        onClick={() =>
          props.onSuccess?.({
            strategyId: "strat-reconnected",
            apiKeyId: "key-reconnected",
            exchange: "okx",
            deduped: true,
          })
        }
      >
        Connect success (deduped onto the held draft)
      </button>
      {/* 213 / WR-02: a dedup answered after an attempt that ended unanswered
          (Stop waiting / deadline). The session never held a strategyId, and
          the result is a strategy the session did not hold, so only the
          step's `heldSession` flag can tell the wizard. */}
      <button
        type="button"
        data-testid="connect-success-deduped-heldsession"
        onClick={() =>
          props.onSuccess?.({
            strategyId: "strat-orphaned-by-abort",
            apiKeyId: "key-orphaned-by-abort",
            exchange: "okx",
            deduped: true,
            heldSession: true,
          })
        }
      >
        Connect success (deduped after an unanswered attempt)
      </button>
      {/* F2: drive the dirty signal so the stepper-gating test can prove a
          forward jump is blocked while connect_key holds unsaved edits. */}
      <button
        type="button"
        data-testid="connect-dirty"
        onClick={() => props.onDirtyChange?.(true)}
      >
        Mark dirty
      </button>
      <button
        type="button"
        data-testid="connect-clean"
        onClick={() => props.onDirtyChange?.(false)}
      >
        Mark clean
      </button>
    </div>
  ),
}));

// WIZ-04: stub the metadata + review steps so the stepper-navigation tests
// observe the active step without depending on either step's internals. The
// pre-existing tests never reach these steps, so the stubs are inert for them.
// Phase 110: the stubs now expose advance triggers (onComplete / onContinue)
// so the contribution-mode terminal tests can drive metadata → review → submit
// WITHOUT the steps' internals. Pre-existing tests only assert the testid's
// presence and never click the triggers, so they stay green.
const METADATA_DRAFT_STUB = {
  name: "Aurora",
  description: "desc",
  categoryId: "cat-aaa",
  strategyTypes: ["Directional"],
  subtypes: [],
  markets: ["BTC"],
  supportedExchanges: ["Binance"],
  leverageRange: "1x-3x",
  aum: "1000000",
  maxCapacity: "5000000",
  assetClass: "crypto",
};

// Phase 150 / OWN-03 D-07: the mock surfaces `showCapitalQuestion` for the same
// reason it surfaces `entryContext` on the submit steps — the render gate is
// DERIVED here, and MetadataStep's own spec can only prove what it does with the
// prop it is handed, never what this file decides to hand it.
vi.mock("./steps/MetadataStep", () => ({
  MetadataStep: (props: {
    showCapitalQuestion?: boolean;
    serverAssetClass: string | null;
    onComplete?: (draft: typeof METADATA_DRAFT_STUB) => void;
  }) => (
    <div data-testid="mock-metadata-step">
      <span data-testid="metadata-server-asset-class">{String(props.serverAssetClass)}</span>
      <span data-testid="metadata-show-capital-question">
        {String(props.showCapitalQuestion ?? false)}
      </span>
      <button
        type="button"
        data-testid="metadata-complete"
        onClick={() => props.onComplete?.(METADATA_DRAFT_STUB)}
      >
        Complete metadata
      </button>
    </div>
  ),
}));

vi.mock("./steps/ReviewStep", () => ({
  ReviewStep: (props: { onContinue?: () => void }) => (
    <div data-testid="mock-review-step">
      <button
        type="button"
        data-testid="review-continue"
        onClick={() => props.onContinue?.()}
      >
        Continue to submit
      </button>
    </div>
  ),
}));

// Phase 110: stub the two finalize steps so the contribution terminal-path
// tests can (a) observe the entryContext WizardClient threads down and
// (b) fire onSubmitted to drive handleSubmitSuccess without a real POST.
vi.mock("./steps/SubmitStep", () => ({
  SubmitStep: (props: {
    entryContext?: string;
    onSubmitted: (strategyId: string) => void;
  }) => (
    <div data-testid="mock-submit-step">
      <span data-testid="submit-entry-context">{props.entryContext ?? "manager"}</span>
      <button
        type="button"
        data-testid="submit-onsubmitted"
        onClick={() => props.onSubmitted("strat-final")}
      >
        Fire onSubmitted
      </button>
    </div>
  ),
}));

vi.mock("./steps/CsvSubmitStep", () => ({
  CsvSubmitStep: (props: {
    entryContext?: string;
    onSubmitted: (strategyId: string) => void;
  }) => (
    <div data-testid="mock-csv-submit-step">
      <span data-testid="csv-submit-entry-context">
        {props.entryContext ?? "manager"}
      </span>
      <button
        type="button"
        data-testid="csv-submit-onsubmitted"
        onClick={() => props.onSubmitted("csv-strat-final")}
      >
        Fire csv onSubmitted
      </button>
    </div>
  ),
}));

const DRAFT = {
  id: "draft-1",
  name: "Aurora",
  description: "desc",
  category_id: "cat-aaa",
  strategy_types: ["Directional"],
  subtypes: [],
  markets: ["BTC"],
  supported_exchanges: ["binance"],
  leverage_range: "1x-3x",
  aum: 1_000_000,
  max_capacity: 5_000_000,
  api_key_id: "key-1",
  asset_class: "crypto",
};

let WizardClient: typeof import("./WizardClient").WizardClient;

beforeEach(async () => {
  authCallback = null;
  resumeOverrides = {};
  searchParamsString = "";
  trackMock.mockClear();
  pushMock.mockClear();
  clearWizardStateMock.mockClear();
  saveWizardStateMock.mockClear();
  onAuthStateChangeMock.mockClear();
  unsubscribeMock.mockClear();
  newWizardSessionIdMock.mockClear();
  ({ WizardClient } = await import("./WizardClient"));
});

describe("[H-0182] WizardClient — session expiry", () => {
  it("SIGNED_OUT sets the session-expired banner and fires wizard_error", async () => {
    render(<WizardClient initialDraft={null} />);
    // Let the mount + hydration effects settle (wizard_start fires).
    await waitFor(() => expect(authCallback).not.toBeNull());

    act(() => {
      authCallback!("SIGNED_OUT");
    });

    expect(await screen.findByText(/Your session expired\./i)).toBeInTheDocument();
    const errCall = trackMock.mock.calls.find(
      (c) => (c as unknown[])[0] === "wizard_error",
    ) as unknown[] | undefined;
    expect(errCall).toBeDefined();
    expect((errCall![1] as { code: string }).code).toBe("SESSION_EXPIRED");
  });

  it("the banner goes away once the person has signed in again in the other tab", async () => {
    render(<WizardClient initialDraft={null} />);
    await waitFor(() => expect(authCallback).not.toBeNull());
    act(() => authCallback!("SIGNED_OUT"));
    expect(await screen.findByText(/Your session expired\./i)).toBeInTheDocument();

    act(() => authCallback!("SIGNED_IN"));

    expect(screen.queryByText(/Your session expired\./i)).toBeNull();
  });

  it("a non-SIGNED_OUT auth event does NOT show the session-expired banner", async () => {
    render(<WizardClient initialDraft={null} />);
    await waitFor(() => expect(authCallback).not.toBeNull());

    act(() => {
      authCallback!("TOKEN_REFRESHED");
    });

    expect(screen.queryByText(/Your session expired\./i)).toBeNull();
  });
});

describe("Phase 315 — a wizard session belongs to the draft on screen", () => {
  const sessionAtStart = () =>
    (
      trackMock.mock.calls.find((c) => (c as unknown[])[0] === "wizard_start") as
        | [string, { wizard_session_id: string }]
        | undefined
    )?.[1].wizard_session_id;

  it("a multi-key draft carries its own token, not the stored pointer's and not a fresh one", async () => {
    // A key added on this screen is filed by the token: another draft's token replaces that
    // draft's keys, a fresh one starts a second draft.
    resumeOverrides = { wizardSessionId: "session-of-another-draft" };
    render(
      <WizardClient
        initialDraft={{ ...DRAFT, api_key_id: null, wizard_session_id: "session-of-draft-1" }}
        initialDraftKind="composite"
      />,
    );
    await waitFor(() => expect(sessionAtStart()).toBe("session-of-draft-1"));
  });

  it("a single-key draft does not take its row's token: a new key must be checked again", async () => {
    render(<WizardClient initialDraft={{ ...DRAFT, wizard_session_id: "session-of-draft-1" }} />);
    await waitFor(() => expect(sessionAtStart()).toBeDefined());
    expect(sessionAtStart()).not.toBe("session-of-draft-1");
  });

  it("connecting after a draft that could not be opened puts the new draft in the address", async () => {
    searchParamsString = "draft=gone";
    window.history.replaceState(null, "", "/strategies/new/wizard?draft=gone");
    try {
      render(<WizardClient initialDraft={null} />);
      fireEvent.click(await screen.findByTestId("connect-success"));
      expect(window.location.search).toBe("?draft=strat-reconnected");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("[H-0182] WizardClient — resume banner on LS pointer mismatch", () => {
  it("shows the Resume banner ALONE (no step mounted under it) when override flags it", async () => {
    resumeOverrides = { showResumeBanner: true };
    render(<WizardClient initialDraft={DRAFT} />);

    expect(await screen.findByTestId("wizard-resume")).toBeInTheDocument();
    expect(screen.getByTestId("wizard-start-fresh")).toBeInTheDocument();
    // 218-SC-6: the choice must not be pre-made by a mounted step.
    expect(screen.queryByTestId("mock-sync-preview")).toBeNull();
    expect(screen.queryByTestId("wizard-csv-dropzone")).toBeNull();
    expect(screen.queryByTestId("mock-connect-step")).toBeNull();
  });

  it("an MT5 draft's banner makes no secret claim: Resume lands on a step with no secret input (218-SC-7)", async () => {
    resumeOverrides = { showResumeBanner: true };
    render(
      <WizardClient
        initialDraft={{ ...DRAFT, supported_exchanges: ["mt5"] }}
      />,
    );

    const banner = (await screen.findByTestId("wizard-resume")).closest("div")
      ?.parentElement as HTMLElement;
    expect(
      within(banner).getByText("A draft from an earlier session is ready."),
    ).toBeInTheDocument();
    expect(banner.textContent).not.toMatch(/API secret|investor password/i);
  });

  it("a CSV draft's banner keeps the re-select copy (218-SC-7)", async () => {
    resumeOverrides = { showResumeBanner: true };
    searchParamsString = "source=csv";
    render(
      <WizardClient
        initialDraft={{ ...DRAFT, api_key_id: null }}
        initialDraftKind="csv"
      />,
    );

    expect(
      await screen.findByText(
        "A CSV upload draft from an earlier session is ready. Re-select the file and continue.",
      ),
    ).toBeInTheDocument();
  });

  it("Resume fires wizard_resume and hides the banner", async () => {
    resumeOverrides = { showResumeBanner: true };
    render(<WizardClient initialDraft={DRAFT} />);
    const resume = await screen.findByTestId("wizard-resume");

    fireEvent.click(resume);

    await waitFor(() => {
      const call = trackMock.mock.calls.find(
        (c) => (c as unknown[])[0] === "wizard_resume",
      );
      expect(call).toBeDefined();
    });
    expect(screen.queryByTestId("wizard-resume")).toBeNull();
  });

  it("does NOT resubscribe the auth listener on a step transition (H-0187/M-0238)", async () => {
    resumeOverrides = { showResumeBanner: true };
    render(<WizardClient initialDraft={DRAFT} />);
    await waitFor(() => expect(authCallback).not.toBeNull());
    // The listener mounts exactly once.
    expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);

    // Resume → handleResume → setStep("sync_preview"): a real step transition.
    fireEvent.click(await screen.findByTestId("wizard-resume"));
    await waitFor(() =>
      expect(screen.queryByTestId("wizard-resume")).toBeNull(),
    );

    // The pre-fix deps `[wizardSessionId, step]` tore down + re-subscribed the
    // supabase-js auth channel on this transition, leaving a window where a
    // token-refresh SIGNED_OUT fired unheard. With `step` read via a ref and
    // `[wizardSessionId]` deps, the subscription must survive the step change.
    expect(onAuthStateChangeMock).toHaveBeenCalledTimes(1);
    expect(unsubscribeMock).not.toHaveBeenCalled();

    // And the listener still reports the LIVE step via the ref, not a stale one.
    act(() => authCallback!("SIGNED_OUT"));
    const errCall = trackMock.mock.calls.find(
      (c) => (c as unknown[])[0] === "wizard_error",
    ) as unknown[] | undefined;
    expect(errCall).toBeDefined();
    expect((errCall![1] as { step: string }).step).toBe("sync_preview");
  });

  it("does NOT show the Resume banner when no override is set", async () => {
    resumeOverrides = {};
    render(<WizardClient initialDraft={null} />);
    // Let hydration settle.
    await waitFor(() =>
      expect(
        trackMock.mock.calls.some((c) => (c as unknown[])[0] === "wizard_start"),
      ).toBe(true),
    );
    expect(screen.queryByTestId("wizard-resume")).toBeNull();
  });
});

/**
 * Phase 154-05 / WIZCONT-01 (TWIN-6) — "the draft is not consulted before the
 * step is chosen", the CSV half.
 *
 * The pre-154 initializer read `if (source === "csv") return "csv_upload";`
 * BEFORE it looked at `initialDraft`, so a CSV draft never resumed: the branch
 * chose its step without ever learning a draft existed, and `handleResume`
 * hard-coded `sync_preview` — an API-branch step with no key behind it.
 *
 * These cases assert the ORDER through its consequences, not through the
 * source: what the founder sees when a draft of each kind is offered.
 */
describe("[154-05 / TWIN-6] WizardClient — the draft decides the step, not the branch", () => {
  // A CSV draft: no api_key_id (the column is null for BOTH csv and composite,
  // which is exactly why the KIND has to be passed rather than re-derived).
  const CSV_DRAFT = {
    ...DRAFT,
    id: "draft-csv-1",
    name: "Aurora CSV",
    api_key_id: null,
  };
  const COMPOSITE_DRAFT = {
    ...DRAFT,
    id: "draft-composite-1",
    api_key_id: null,
  };

  it("a CSV draft shows the banner ALONE, then Resume mounts csv_upload with the draft bound", async () => {
    resumeOverrides = { showResumeBanner: true };
    searchParamsString = "source=csv";
    render(<WizardClient initialDraft={CSV_DRAFT} initialDraftKind="csv" />);

    // The founder gets the explicit choice (never a silent jump).
    expect(await screen.findByTestId("wizard-resume")).toBeInTheDocument();
    expect(screen.getByTestId("wizard-start-fresh")).toBeInTheDocument();
    // Banner-only: no step is mounted under the choice (218-SC-6).
    expect(screen.queryByTestId("wizard-csv-dropzone")).toBeNull();
    // The banner body is the CSV copy (UI-SPEC state contract 1).
    expect(
      screen.getByText(/A CSV upload draft from an earlier session is ready/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("wizard-resume"));
    await waitFor(() =>
      expect(screen.queryByTestId("wizard-resume")).toBeNull(),
    );
    // The step is csv_upload — the CSV draft's own step.
    expect(screen.getByTestId("wizard-csv-dropzone")).toBeInTheDocument();
    // …and the SERVER draft is bound behind it: `strategyId` seeds `canDelete`,
    // so the chrome's delete-draft control only exists when a draft is loaded.
    expect(screen.getByTestId("wizard-delete-draft")).toBeInTheDocument();
  });

  it("Resume on a CSV draft stays on csv_upload — it never lands on sync_preview", async () => {
    resumeOverrides = { showResumeBanner: true };
    searchParamsString = "source=csv";
    render(<WizardClient initialDraft={CSV_DRAFT} initialDraftKind="csv" />);

    fireEvent.click(await screen.findByTestId("wizard-resume"));
    await waitFor(() =>
      expect(screen.queryByTestId("wizard-resume")).toBeNull(),
    );

    expect(screen.getByTestId("wizard-csv-dropzone")).toBeInTheDocument();
    // handleResume used to hard-code sync_preview for every draft, which would
    // drop a CSV resume onto an API step with no key behind it.
    expect(screen.queryByTestId("mock-sync-preview")).toBeNull();
  });

  it("a COMPOSITE draft shows the banner alone, then Resume lands on sync_preview, never csv_upload (A4)", async () => {
    resumeOverrides = { showResumeBanner: true };
    render(
      <WizardClient
        initialDraft={COMPOSITE_DRAFT}
        initialDraftKind="composite"
      />,
    );

    // api_key_id is null here too — a kind-blind `api_key_id === null ? csv`
    // rule would have routed this member-bearing draft to the upload step.
    expect(await screen.findByTestId("wizard-resume")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-sync-preview")).toBeNull();
    expect(screen.queryByTestId("wizard-csv-dropzone")).toBeNull();

    fireEvent.click(screen.getByTestId("wizard-resume"));
    expect(await screen.findByTestId("mock-sync-preview")).toBeInTheDocument();
    expect(screen.queryByTestId("wizard-csv-dropzone")).toBeNull();
  });

  it("no draft on the CSV branch still starts fresh on csv_upload (unchanged)", async () => {
    resumeOverrides = {};
    searchParamsString = "source=csv";
    render(<WizardClient initialDraft={null} />);

    expect(await screen.findByTestId("wizard-csv-dropzone")).toBeInTheDocument();
    expect(screen.queryByTestId("wizard-resume")).toBeNull();
    // No draft ⇒ no strategyId ⇒ no delete control. The positive counterpart to
    // the first case's assertion, so "renders nothing at all" cannot pass both.
    expect(screen.queryByTestId("wizard-delete-draft")).toBeNull();
  });
});

describe("[H-0182] WizardClient — wizard_start telemetry", () => {
  it("fires wizard_start once after hydration with resume=false for a fresh start", async () => {
    render(<WizardClient initialDraft={null} />);
    await waitFor(() => {
      const call = trackMock.mock.calls.find(
        (c) => (c as unknown[])[0] === "wizard_start",
      );
      expect(call).toBeDefined();
    });
    const startCalls = trackMock.mock.calls.filter(
      (c) => (c as unknown[])[0] === "wizard_start",
    );
    expect(startCalls).toHaveLength(1);
    expect((startCalls[0]![1] as { resume: boolean }).resume).toBe(false);
  });
});

describe("[Phase 15] WizardClient — CSV strategy-name autosave (BUG P1)", () => {
  it("persists the typed CSV strategy name (debounced) so a tab refresh keeps it", async () => {
    // Root cause: pre-fix the CSV strategy name only reached localStorage
    // inside the csv_upload onSuccess handler (after a successful file
    // validate). A user who typed a name and refreshed BEFORE validating
    // lost it — Phase 15 VERIFICATION item #4. The fix reports name edits up
    // (onNameChange) and debounce-autosaves them from WizardClient. This test
    // drives the ?source=csv branch, types a name, and asserts the autosave
    // write — it fails pre-fix because typing never triggered saveWizardState.
    searchParamsString = "source=csv";
    render(<WizardClient initialDraft={null} />);

    const input = await screen.findByTestId("csv-strategy-name");
    fireEvent.change(input, { target: { value: "BTC Vol Carry" } });

    await waitFor(() => {
      const autosave = saveWizardStateMock.mock.calls.find((c) => {
        const arg = (c as unknown[])[0] as {
          step?: string;
          source?: string;
          strategyName?: string;
        };
        return (
          arg?.step === "csv_upload" &&
          arg?.source === "csv" &&
          arg?.strategyName === "BTC Vol Carry"
        );
      });
      expect(autosave).toBeDefined();
    });
  });

  it.each([
    [true, /^Name saved/],
    [false, /^Not saved yet$/],
  ])("stored: %s decides whether the name is called saved", async (stored, words) => {
    searchParamsString = "source=csv";
    saveWizardStateMock.mockResolvedValue(stored);
    try {
      render(<WizardClient initialDraft={null} />);
      fireEvent.change(await screen.findByTestId("csv-strategy-name"), {
        target: { value: "BTC Vol Carry" },
      });
      await waitFor(() => expect(saveWizardStateMock).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.getByText(words)).toBeInTheDocument();
    } finally {
      saveWizardStateMock.mockResolvedValue(true);
    }
  });

  it("opening the wizard announces no save", async () => {
    render(<WizardClient initialDraft={null} />);
    await waitFor(() => expect(authCallback).not.toBeNull());
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByTestId("wizard-progress-saved-toast")).toBeNull();
  });

  it("does NOT autosave an empty/whitespace-only name", async () => {
    // Guard: the debounce early-returns on a blank name so we never write an
    // empty strategyName envelope (which would resume to a blank field anyway).
    searchParamsString = "source=csv";
    render(<WizardClient initialDraft={null} />);

    const input = await screen.findByTestId("csv-strategy-name");
    fireEvent.change(input, { target: { value: "   " } });

    // Give the debounce window time to (not) fire.
    await new Promise((r) => setTimeout(r, 500));
    const blankWrite = saveWizardStateMock.mock.calls.find((c) => {
      const arg = (c as unknown[])[0] as { step?: string; strategyName?: string };
      return arg?.step === "csv_upload";
    });
    expect(blankWrite).toBeUndefined();
  });

  it("coalesces rapid edits — only the final typed name is persisted (debounce cleanup)", async () => {
    // The 400ms debounce must clearTimeout the prior pending write on each
    // keystroke, so a burst of edits produces ONE write with the final value,
    // not one per character. Both changes land synchronously before the timer
    // fires, so the intermediate "A" timer is cancelled before it can run.
    searchParamsString = "source=csv";
    render(<WizardClient initialDraft={null} />);

    const input = await screen.findByTestId("csv-strategy-name");
    fireEvent.change(input, { target: { value: "A" } });
    fireEvent.change(input, { target: { value: "Aurora Capital" } });

    await waitFor(() => {
      const finalWrite = saveWizardStateMock.mock.calls.find((c) => {
        const arg = (c as unknown[])[0] as { step?: string; strategyName?: string };
        return arg?.step === "csv_upload" && arg?.strategyName === "Aurora Capital";
      });
      expect(finalWrite).toBeDefined();
    });

    // The intermediate "A" timer must have been cleared before firing.
    const intermediateWrite = saveWizardStateMock.mock.calls.find((c) => {
      const arg = (c as unknown[])[0] as { strategyName?: string };
      return arg?.strategyName === "A";
    });
    expect(intermediateWrite).toBeUndefined();
  });
});

describe("[94-03] WizardClient — non-destructive composite review (WIZ-03)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // RED before Task 1: WizardClient passed NO onReviewKeys prop, so the mock's
  // `props.onReviewKeys?.()` was a no-op — the step stayed sync_preview and
  // mock-connect-step never appeared. GREEN once onReviewKeys wires
  // setStep("connect_key") + persistPointer.
  it("Review your keys navigates to connect_key WITHOUT deleting the draft or minting a new session", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    render(<WizardClient initialDraft={DRAFT} />);

    // initialDraft present → the wizard mounts on sync_preview.
    const reviewBtn = await screen.findByTestId("sync-review-keys");
    const sessionBefore = screen.getByTestId("sync-session").textContent;
    // newWizardSessionId is called once at mount (the useState initializer).
    const sessionGensAtMount = newWizardSessionIdMock.mock.calls.length;

    fireEvent.click(reviewBtn);

    // Step transitioned to connect_key (where the composite rehydrates, WIZ-02).
    expect(await screen.findByTestId("mock-connect-step")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-sync-preview")).toBeNull();

    // Non-destructive: NO DELETE fetch to the draft route was issued.
    const deleteCalls = fetchSpy.mock.calls.filter(
      (c) =>
        String(c[0]).includes("/api/strategies/draft/") &&
        (c[1] as RequestInit | undefined)?.method === "DELETE",
    );
    expect(deleteCalls).toHaveLength(0);

    // Session id survives the round-trip: no NEW session was minted after mount,
    // and the connect step received the same id the sync step held.
    expect(newWizardSessionIdMock.mock.calls.length).toBe(sessionGensAtMount);
    expect(screen.getByTestId("connect-session").textContent).toBe(sessionBefore);
  });

  // ⚠️ RE-ARGUED 161-04 / WIZERR-02. This slot held "Try another key
  // (single-key destructive path) still issues the draft DELETE" — a pin on
  // research Pitfall 3, that the WIZ-03 split must not blanket-remove the
  // single-key delete. WIZERR-02 removes that delete DELIBERATELY (a remedy
  // offered on every refusal may not destroy the user's draft), so the old pin
  // asserted the defect. It is not deleted quietly: the no-DELETE half moved to
  // the `[161-04 / WIZERR-02]` describe at the foot of this file, WITH the
  // negative control proving deletion still works where it is confirmed.
  //
  // What survives here is Pitfall 3's actual worry — that the two affordances
  // are SEPARATE callbacks and must not be collapsed into one. Their bodies are
  // now the same shape, so the observable that keeps them distinguishable is the
  // telemetry: the key remedy is counted, the composite review is not. Collapse
  // `onTryAnotherKey` onto `onReviewKeys` and this goes red.
  it("the two review affordances stay distinct: only Try another key is counted as a key remedy", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 200 }),
    );

    render(<WizardClient initialDraft={DRAFT} />);

    fireEvent.click(await screen.findByTestId("sync-review-keys"));
    expect(
      trackMock.mock.calls.filter((c) => c[0] === "wizard_try_different_key"),
      "Review your keys is not a key remedy and must not be counted as one.",
    ).toHaveLength(0);

    // Back to sync_preview to reach the other affordance from the same mount.
    fireEvent.click(await screen.findByTestId("wizard-step-sync_preview"));
    fireEvent.click(await screen.findByTestId("sync-try-another"));

    await waitFor(() =>
      expect(
        trackMock.mock.calls.filter((c) => c[0] === "wizard_try_different_key"),
      ).toHaveLength(1),
    );
  });
});

describe("[94-04] WizardClient — clickable stepper (WIZ-04)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Forward-skip block (T-94-15 / research Pitfall 4). At connect_key with no
  // strategyId, NO forward step is complete, so none is navigable — the render
  // guards at :699/:724 (strategyId && syncSnapshot && metadataDraft) can never
  // be reached with missing deps. This is the RED-under-mutation pin: neuter
  // stepNavigable to always-true and the forward cells appear ⇒ these fail.
  it("blocks forward navigation to steps whose prerequisites are missing", async () => {
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    // Active step (connect_key) is inert (no button); every forward step is
    // non-navigable because its data prerequisites are absent.
    expect(screen.queryByTestId("wizard-step-connect_key")).toBeNull();
    expect(screen.queryByTestId("wizard-step-sync_preview")).toBeNull();
    expect(screen.queryByTestId("wizard-step-metadata")).toBeNull();
    expect(screen.queryByTestId("wizard-step-review")).toBeNull();
    expect(screen.queryByTestId("wizard-step-submit")).toBeNull();
  });

  // "Change nothing, go forward" (T-94-16). After reaching review-eligible
  // state, a backward click then a forward click redoes NO work: handleStepSelect
  // is setStep + persistPointer only, and syncSnapshot/metadataDraft persist in
  // WizardClient state — so the round-trip issues zero network calls (no
  // /api/keys/sync POST, no add-key/set-members POST).
  it("returns forward to a completed step after a backward click with no refetch", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    // initialDraft seeds strategyId + metadataDraft; syncSnapshot starts null.
    render(<WizardClient initialDraft={DRAFT} />);
    await screen.findByTestId("mock-sync-preview");

    // review is not navigable yet — syncSnapshot is missing (forward-skip block).
    expect(screen.queryByTestId("wizard-step-review")).toBeNull();

    // Complete sync → syncSnapshot set, step advances to metadata.
    fireEvent.click(screen.getByTestId("sync-complete"));
    await screen.findByTestId("mock-metadata-step");

    // Now every lower-ordinal step is complete ⇒ review is navigable.
    await screen.findByTestId("wizard-step-review");

    // Inventory network calls, then run the back → forward round-trip.
    const callsBeforeRoundTrip = fetchSpy.mock.calls.length;

    fireEvent.click(screen.getByTestId("wizard-step-sync_preview"));
    await screen.findByTestId("mock-sync-preview");

    fireEvent.click(await screen.findByTestId("wizard-step-review"));
    await screen.findByTestId("mock-review-step");

    // No work redone: the stepper round-trip issued no new fetch calls.
    expect(fetchSpy.mock.calls.length).toBe(callsBeforeRoundTrip);
  });
});

describe("[94.1 F1] WizardClient — stale snapshot invalidation on re-connect", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Root cause: handleConnectSuccess set strategyId/apiKeyId/step but NOT
  // syncSnapshot. Combined with `cachedSnapshot={syncSnapshot}` + SyncPreviewStep's
  // unconditional cached-snapshot short-circuit, a user who went back, CHANGED a
  // key/window, and re-continued re-entered sync_preview with the OLD snapshot
  // (member set {A,B}) even though the fresh set was {A,B,C} — finalizing a
  // composite whose displayed provenance ≠ its actual keys. The fix adds
  // setSyncSnapshot(null) so the re-entry re-probes the DB for the CURRENT set.
  //
  // RED without the fix: syncSnapshot survives the re-connect, so
  // SyncPreviewStep receives the stale object → cached-snapshot reads "present".
  it("clears the cached syncSnapshot when a (re)connect succeeds so SyncPreviewStep re-probes instead of rendering the stale snapshot", async () => {
    // initialDraft → mounts on sync_preview with strategyId already set.
    render(<WizardClient initialDraft={DRAFT} />);
    await screen.findByTestId("mock-sync-preview");

    // Complete a sync → syncSnapshot is set (would be the stale cache), advance
    // to metadata.
    fireEvent.click(screen.getByTestId("sync-complete"));
    await screen.findByTestId("mock-metadata-step");

    // Back-nav to connect_key via the clickable stepper (backward always free).
    fireEvent.click(await screen.findByTestId("wizard-step-connect_key"));
    await screen.findByTestId("mock-connect-step");

    // The user changed the key set and re-continued → handleConnectSuccess.
    fireEvent.click(screen.getByTestId("connect-success"));

    // Back on sync_preview: the cached snapshot must have been invalidated so
    // the step re-probes the DB for the CURRENT member set (no stale render).
    await screen.findByTestId("mock-sync-preview");
    expect(screen.getByTestId("cached-snapshot")).toHaveTextContent("null");
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * 154-06 / WIZCONT-02 — the dedup notice (UI-SPEC State Contract 4).
 *
 * ⚠️ IT IS PINNED HERE AND NOT IN `ConnectKeyStep.test.tsx` FOR A MECHANICAL
 * REASON. The dedup arrives on the SUCCESS path, and success is the step
 * advance — `handleConnectSuccess` calls `setStep("sync_preview")`, so
 * `ConnectKeyStep` unmounts in the same commit and any strip of its own could
 * never paint. Only a test that drives the REAL parent, and therefore the real
 * step change, can tell a rendered notice from dead markup.
 * ═══════════════════════════════════════════════════════════════════════════
 */
describe("[154-06 / WIZCONT-02] WizardClient — the dedup notice", () => {
  /** Hand-typed from 154-UI-SPEC.md's Copywriting table — never imported. */
  const DEDUP_COPY =
    "We continued with the strategy this setup already created, on the key it was first connected with. The details you just entered did not change that key. To connect different credentials, delete this draft first.";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the neutral strip after a connect the server resolved onto the existing strategy", async () => {
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    fireEvent.click(screen.getByTestId("connect-success-deduped"));
    await screen.findByTestId("mock-sync-preview");

    const strip = screen.getByTestId("wizard-dedup-notice");
    expect(strip).toHaveTextContent(DEDUP_COPY);
    // 228 / CONN-02: the fallback arm is reached WITHOUT this submission having
    // validated or stored the typed credentials, so it must not claim they are
    // connected, checked, or that nothing was saved (each is false on one of
    // the two arms that reach it).
    const text = strip.textContent ?? "";
    expect(text).not.toContain("already connected");
    expect(text).not.toContain("checked");
    expect(text).not.toContain("not saved");
  });

  it("is NEUTRAL, not an error: no ErrorEnvelope, and none of the warning/negative tokens", async () => {
    // Nothing failed — the user pressed Connect with credentials we already
    // hold and we continued with the strategy they already had. The semantic
    // gate in DESIGN.md/UI-SPEC reserves amber for recoverable in-flight states
    // and red for terminal failures; this is neither.
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    fireEvent.click(screen.getByTestId("connect-success-deduped"));
    await screen.findByTestId("mock-sync-preview");

    expect(screen.queryByTestId("error-envelope")).toBeNull();
    const cls = screen.getByTestId("wizard-dedup-notice").className;
    expect(cls).not.toContain("warning");
    expect(cls).not.toContain("negative");
    // The session-expired strip's tokens, byte-for-byte — the donor UI-SPEC
    // names, so the notice cannot drift into a bespoke style.
    expect(cls).toContain("border-border");
    expect(cls).toContain("bg-page");
    expect(cls).toContain("text-caption");
    expect(cls).toContain("text-text-secondary");
  });

  it("VACUITY FENCE: an ordinary connect renders NO strip", async () => {
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    fireEvent.click(screen.getByTestId("connect-success"));
    await screen.findByTestId("mock-sync-preview");

    expect(screen.queryByTestId("wizard-dedup-notice")).toBeNull();
    expect(screen.queryByText(DEDUP_COPY)).toBeNull();
  });

  it("is SELF-CLEARING: a later ordinary connect takes the notice down", async () => {
    // A `true` that only ever got set would eventually be a claim about a
    // different submit than the one on screen.
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    fireEvent.click(screen.getByTestId("connect-success-deduped"));
    await screen.findByTestId("mock-sync-preview");
    expect(screen.getByTestId("wizard-dedup-notice")).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId("wizard-step-connect_key"));
    await screen.findByTestId("mock-connect-step");
    fireEvent.click(screen.getByTestId("connect-success"));
    await screen.findByTestId("mock-sync-preview");

    expect(screen.queryByTestId("wizard-dedup-notice")).toBeNull();
  });
});

/**
 * 213 KEYFLOW / CR-02 (founder option 1, 2026-11-14) — the F6 session fence
 * answers a cross-key resubmit with the ORIGINAL draft (`deduped: true`, the
 * same strategyId), never validating key B. "These credentials are already
 * connected" is false there, so the strip must say what happened.
 */
describe("[213 CR-02] WizardClient — dedup onto the draft this session already held", () => {
  const OLD_COPY =
    "These credentials are already connected. We continued with your existing strategy instead of creating a duplicate.";
  // 228 / CONN-02: the fallback arm's corrected sentence (hand-typed).
  const FALLBACK_COPY =
    "We continued with the strategy this setup already created, on the key it was first connected with. The details you just entered did not change that key. To connect different credentials, delete this draft first.";
  const KEPT_COPY =
    "We kept the strategy this setup already created, on its original key. To connect different credentials, delete this draft first.";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("draft on key A, Try another key, submit key B answered with A's strategyId: shows the honest sentence, not the old one", async () => {
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    // Key A connects: the session now holds strat-reconnected.
    fireEvent.click(screen.getByTestId("connect-success"));
    await screen.findByTestId("mock-sync-preview");
    expect(screen.queryByTestId("wizard-dedup-notice")).toBeNull();

    // Try another key, then key B is submitted; F6 returns A's ids, deduped.
    fireEvent.click(screen.getByTestId("sync-try-another"));
    await screen.findByTestId("mock-connect-step");
    fireEvent.click(screen.getByTestId("connect-success-deduped-held"));
    await screen.findByTestId("mock-sync-preview");

    const strip = screen.getByTestId("wizard-dedup-notice");
    expect(strip).toHaveTextContent(KEPT_COPY);
    expect(screen.queryByText(OLD_COPY)).toBeNull();
  });

  // 213 / R3-M2 — supersedes the WR-02 pin below, which asserted KEPT_COPY on
  // the heldSession-only arm. That sentence ("this setup already created, on
  // its original key") is a guess there: the first attempt may have written
  // nothing, and the dedup may be onto an earlier setup's strategy. The copy
  // must be true in both cases.
  const HELD_ONLY_COPY =
    "We continued with a strategy that already exists for these credentials or this setup instead of creating a duplicate. To connect different credentials, delete that draft first.";

  it("213 WR-02 / R3-M2: Stop waiting / deadline / lost response on a fresh session, then a deduped resubmit: shows the neutral sentence, neither the old one nor the specific kept one", async () => {
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    // No successful connect first: this session never held a strategyId.
    fireEvent.click(screen.getByTestId("connect-success-deduped-heldsession"));
    await screen.findByTestId("mock-sync-preview");

    expect(screen.getByTestId("wizard-dedup-notice")).toHaveTextContent(
      HELD_ONLY_COPY,
    );
    expect(screen.queryByText(OLD_COPY)).toBeNull();
    expect(screen.queryByText(KEPT_COPY)).toBeNull();
  });

  it("213 R3-M2: heldSession with a strategy the session did NOT hold still shows the neutral sentence, never the specific kept one", async () => {
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    // The session holds strat-reconnected; the heldSession dedup lands on
    // strat-orphaned-by-abort, so the id comparison cannot confirm anything.
    fireEvent.click(screen.getByTestId("connect-success"));
    await screen.findByTestId("mock-sync-preview");
    fireEvent.click(screen.getByTestId("sync-try-another"));
    await screen.findByTestId("mock-connect-step");
    fireEvent.click(screen.getByTestId("connect-success-deduped-heldsession"));
    await screen.findByTestId("mock-sync-preview");

    expect(screen.getByTestId("wizard-dedup-notice")).toHaveTextContent(
      HELD_ONLY_COPY,
    );
    expect(screen.queryByText(KEPT_COPY)).toBeNull();
  });

  it("a deduped result for a strategy this session did NOT hold renders the corrected fallback, never the retired sentence", async () => {
    render(<WizardClient initialDraft={null} />);
    await screen.findByTestId("mock-connect-step");

    // The session holds strat-reconnected; the dedup lands on strat-existing.
    fireEvent.click(screen.getByTestId("connect-success"));
    await screen.findByTestId("mock-sync-preview");
    fireEvent.click(screen.getByTestId("sync-try-another"));
    await screen.findByTestId("mock-connect-step");
    fireEvent.click(screen.getByTestId("connect-success-deduped"));
    await screen.findByTestId("mock-sync-preview");

    const strip = screen.getByTestId("wizard-dedup-notice");
    expect(strip).toHaveTextContent(FALLBACK_COPY);
    expect(screen.queryByText(OLD_COPY)).toBeNull();
    expect(screen.queryByText(KEPT_COPY)).toBeNull();
  });
});

describe("[94.1 F2] WizardClient — dirty connect_key blocks forward stepper jump", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Root cause: stepCompleted/stepNavigable derived completion purely from
  // WizardClient state (strategyId/syncSnapshot/metadataDraft) with NO knowledge
  // of unsaved MultiKeyConnectStep panel edits. A user who reached review, went
  // back to connect_key, edited a panel, then clicked the review/submit stepper
  // cell (instead of Continue) jumped forward — the client-only edits were never
  // POSTed and the strategy finalized with old members + old snapshot. The fix
  // threads an onDirtyChange signal into stepCompleted('connect_key').
  //
  // RED without the fix: connect_key stays "complete" while dirty, so the
  // forward review/submit cells remain navigable and this assertion fails.
  it("blocks the forward review/submit stepper cells while connect_key holds unsaved edits, and restores them when clean", async () => {
    // initialDraft seeds strategyId + metadataDraft; syncSnapshot starts null.
    render(<WizardClient initialDraft={DRAFT} />);
    await screen.findByTestId("mock-sync-preview");

    // Complete sync → syncSnapshot set, advance to metadata. Now every
    // lower-ordinal step is complete ⇒ review becomes navigable.
    fireEvent.click(screen.getByTestId("sync-complete"));
    await screen.findByTestId("mock-metadata-step");
    await screen.findByTestId("wizard-step-review");

    // Back-nav to connect_key (backward always allowed).
    fireEvent.click(screen.getByTestId("wizard-step-connect_key"));
    await screen.findByTestId("mock-connect-step");

    // Sanity: with connect_key clean, the forward review cell is still navigable.
    await screen.findByTestId("wizard-step-review");

    // The user edits a panel → connect_key reports dirty. Forward jumps must be
    // blocked (review + submit cells disappear); the stale-member finalize hole
    // is closed. Backward remains free.
    fireEvent.click(screen.getByTestId("connect-dirty"));
    await waitFor(() =>
      expect(screen.queryByTestId("wizard-step-review")).toBeNull(),
    );
    expect(screen.queryByTestId("wizard-step-submit")).toBeNull();
    expect(screen.queryByTestId("wizard-step-metadata")).toBeNull();

    // Committing (or clearing) the edit re-opens forward navigation.
    fireEvent.click(screen.getByTestId("connect-clean"));
    await screen.findByTestId("wizard-step-review");
  });
});

describe("[110-03] WizardClient — contribution-mode terminal paths", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Drive the API branch to the submit step: mount on sync_preview (DRAFT
  // seeds strategyId + metadataDraft), complete sync → metadata → review →
  // submit via the enriched step stubs.
  async function driveToSubmit() {
    fireEvent.click(await screen.findByTestId("sync-complete"));
    fireEvent.click(await screen.findByTestId("metadata-complete"));
    fireEvent.click(await screen.findByTestId("review-continue"));
    return screen.findByTestId("mock-submit-step");
  }

  it("threads entryContext='contribution' to SubmitStep and finalizes via onSuccess with NO router.push (T-110-09)", async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(
      <WizardClient
        initialDraft={DRAFT}
        entryContext="contribution"
        onSuccess={onSuccess}
        onClose={onClose}
      />,
    );

    await driveToSubmit();
    // WizardClient handed the contribution context down to the finalize step.
    expect(screen.getByTestId("submit-entry-context")).toHaveTextContent(
      "contribution",
    );

    // Finalize success routes through the injected callback, NOT a navigation
    // to the 109 manager-guarded /strategies route.
    fireEvent.click(screen.getByTestId("submit-onsubmitted"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("strat-final"));
    expect(pushMock).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers the CSV card to a manager and not in the drawer, whose own switch does that", () => {
    const { unmount } = render(<WizardClient initialDraft={null} />);
    expect(screen.getByTestId("mock-connect-step").dataset.csvCard).toBe("true");
    unmount();
    render(<WizardClient initialDraft={null} entryContext="contribution" onClose={vi.fn()} />);
    expect(screen.getByTestId("mock-connect-step").dataset.csvCard).toBe("false");
  });

  it("defaults entryContext to 'manager' and keeps the /strategies navigation when no override is given", async () => {
    render(<WizardClient initialDraft={DRAFT} />);

    await driveToSubmit();
    expect(screen.getByTestId("submit-entry-context")).toHaveTextContent(
      "manager",
    );

    // Manager mode still navigates to the list page (byte-compatible behavior).
    fireEvent.click(screen.getByTestId("submit-onsubmitted"));
    await waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith("/strategies?wizard_submitted=1"),
    );
  });

  // 311 D-11 — finalize-wizard ignores the picker on this branch, so the step must be
  // handed the class the server will store or Review names a day basis nobody stores.
  it.each([
    ["a composite", { exchange: null, composite: { members: [] } }, "crypto"],
    ["a single MT5 key", { exchange: "mt5" }, "traditional"],
    ["a single crypto key", { exchange: "okx" }, "crypto"],
  ])("[311 D-11] hands MetadataStep the class the server stores for %s", async (_n, snapshot, expected) => {
    syncOverride.value = snapshot;
    try {
      render(<WizardClient initialDraft={DRAFT} />);
      fireEvent.click(await screen.findByTestId("sync-complete"));
      expect(await screen.findByTestId("metadata-server-asset-class")).toHaveTextContent(expected);
    } finally {
      syncOverride.value = {};
    }
  });

  // ── Phase 150 / OWN-03 D-07 — the capital question's RENDER GATE ─────────
  //
  // MetadataStep's own spec proves what the step does with each value of
  // `showCapitalQuestion`. Neither of these cases existed until the Phase-150
  // gate's mutation campaign measured the hole: replacing the derivation with a
  // literal `true` left all 28 wizard spec files / 420 assertions GREEN, because
  // MetadataStep is mocked here and the mock did not surface the prop. The
  // property is a CALL-SITE decision, so only a call-site oracle can see it.
  //
  // Why it matters rather than merely differing: on the manager path the person
  // at the keyboard is onboarding SOMEONE ELSE's key. "Whose capital is this?"
  // is not their question to answer, and the answer is the single input that
  // unlocks the money action (D-03-A: `own_capital` is the only allocatable
  // mark). A manager idly leaving the default would be stating a fact about a
  // client's money.
  it("[OWN-03 D-07] does NOT ask the capital question on the manager entry path", async () => {
    render(<WizardClient initialDraft={DRAFT} />);

    fireEvent.click(await screen.findByTestId("sync-complete"));
    expect(
      await screen.findByTestId("metadata-show-capital-question"),
    ).toHaveTextContent("false");
  });

  it("[OWN-03 D-01] asks the capital question on the allocator contribution path", async () => {
    render(
      <WizardClient
        initialDraft={DRAFT}
        entryContext="contribution"
        onSuccess={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByTestId("sync-complete"));
    // The positive arm is what makes the negative above a GATE rather than a
    // dead prop: without it, deleting the question entirely would also pass.
    expect(
      await screen.findByTestId("metadata-show-capital-question"),
    ).toHaveTextContent("true");
  });

  it("sourceOverride='csv' drives the CSV branch WITHOUT any route searchParams (Pitfall 3)", async () => {
    // The overlay has no route searchParams — it passes the branch explicitly.
    // With searchParamsString empty (the URL says 'api'), sourceOverride='csv'
    // must still render the CSV upload step. This pins that the overlay owns the
    // toggle. The csv-finalize `entry_context` payload is pinned in
    // CsvSubmitStep.test.tsx (the fetch body lives in that step).
    searchParamsString = "";
    render(
      <WizardClient
        initialDraft={null}
        entryContext="contribution"
        sourceOverride="csv"
        onSuccess={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByTestId("csv-strategy-name")).toBeInTheDocument();
  });

  it("bfcache fail-safe with no draft pointer calls onClose (NOT router.push) in contribution mode (T-110-09)", async () => {
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(
      <WizardClient
        initialDraft={null}
        entryContext="contribution"
        onSuccess={onSuccess}
        onClose={onClose}
      />,
    );
    await waitFor(() => expect(authCallback).not.toBeNull());

    // loadWizardState is mocked to resolve null → no draft pointer → fail-safe.
    const evt = new Event("pageshow");
    Object.defineProperty(evt, "persisted", { value: true });
    act(() => {
      window.dispatchEvent(evt);
    });

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(pushMock).not.toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════
// Phase 140.3-10 / TRAP-4 — a destructive control is never one click away
// from an error state.
//
// `start_fresh` is the only actionable control on `GATE_DRAFT_GONE`, and
// `/api/keys/sync`'s 404 arm has just been given that name. Before this plan
// `handleStartFresh` called `handleDeleteDraft()` DIRECTLY — so the control an
// error state offers was strictly more dangerous than the chrome's
// Delete-draft button one component away, which has always gone through a
// confirm dialog.
//
// ⚠️ THESE ARE THE FALSIFIERS FOR THE GUARD. Deleting the confirmation (i.e.
// restoring `await handleDeleteDraft()` in `handleStartFresh`) must redden
// them — a guard nobody can falsify is not a guard. Observed as M66b.
//
// jsdom implements neither HTMLDialogElement.showModal() nor .close(); the
// stubs below are the repo's existing pattern (Modal.test.tsx:23-39). They
// also make `dialog.open` the observable, which matters: the Modal renders its
// title into the DOM whether or not it is open, so asserting on the TEXT would
// pass with the dialog shut and is not an oracle.
// ══════════════════════════════════════════════════════════════════════════
if (typeof HTMLDialogElement !== "undefined") {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
      (this as unknown as { open: boolean }).open = true;
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
      (this as unknown as { open: boolean }).open = false;
    };
  }
}

describe("[140.3-10 / TRAP-4] Start fresh is confirmed before it destroys anything", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function draftDeletes(spy: ReturnType<typeof vi.spyOn>) {
    return (spy.mock.calls as unknown[][]).filter(
      (c) =>
        String(c[0]).includes("/api/strategies/draft/draft-1") &&
        (c[1] as RequestInit | undefined)?.method === "DELETE",
    );
  }

  /** The confirm dialog's OPEN state — not merely its presence in the DOM. */
  function confirmDialogIsOpen(): boolean {
    const dialog = screen
      .getByText(/Delete this draft\?/i)
      .closest("dialog") as HTMLDialogElement | null;
    return Boolean(dialog?.hasAttribute("open"));
  }

  it("clicking Start fresh DELETES NOTHING — it opens the confirm dialog", async () => {
    resumeOverrides = { showResumeBanner: true };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    render(<WizardClient initialDraft={DRAFT} />);
    fireEvent.click(await screen.findByTestId("wizard-start-fresh"));

    // The dialog the chrome's Delete-draft button already used.
    await waitFor(() =>
      expect(
        confirmDialogIsOpen(),
        "An error state's own control must not be able to destroy a draft in " +
          "one click when the equivalent chrome button asks first.",
      ).toBe(true),
    );

    expect(
      draftDeletes(fetchSpy),
      "Nothing may be destroyed before the user confirms.",
    ).toHaveLength(0);
    expect(clearWizardStateMock).not.toHaveBeenCalled();
  });

  // 294 KEYREMOVAL: the draft route keeps a key that is older than the draft, that another strategy uses or that has
  // holdings, and never touches the keys of a draft that uses key windows (its api_key_id is NULL).
  it("says which API keys go with the draft and which are kept", async () => {
    resumeOverrides = { showResumeBanner: true };
    render(<WizardClient initialDraft={DRAFT} />);
    fireEvent.click(await screen.findByTestId("wizard-start-fresh"));
    await waitFor(() => expect(confirmDialogIsOpen()).toBe(true));
    const dialog = screen.getByText(/Delete this draft\?/i).closest("dialog") as HTMLDialogElement;
    expect(dialog.querySelector("p")!.textContent).toBe(
      "Your draft will be removed. Any API key in it is removed too, unless you connected it before this draft, another strategy uses it, we have stored positions for it, or the draft uses key windows. You will start over from step 1.",
    );
  });

  it("cancelling leaves the draft AND the way back to it intact", async () => {
    resumeOverrides = { showResumeBanner: true };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    render(<WizardClient initialDraft={DRAFT} />);
    fireEvent.click(await screen.findByTestId("wizard-start-fresh"));
    await waitFor(() => expect(confirmDialogIsOpen()).toBe(true));

    fireEvent.click(screen.getByText("Cancel"));

    await waitFor(() => expect(confirmDialogIsOpen()).toBe(false));
    expect(draftDeletes(fetchSpy)).toHaveLength(0);
    // The old handler hid the resume banner UP FRONT, before the delete. With
    // the confirmation added, doing that would strand a user who cancels: the
    // draft still exists and Resume would be gone. The banner's lifetime now
    // tracks the DRAFT's, not the button click's.
    expect(
      screen.getByTestId("wizard-resume"),
      "Cancelling must leave the user exactly where they were.",
    ).toBeInTheDocument();
  });

  it("confirming DOES delete — the affordance still works, it just asks first", async () => {
    resumeOverrides = { showResumeBanner: true };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    render(<WizardClient initialDraft={DRAFT} />);
    fireEvent.click(await screen.findByTestId("wizard-start-fresh"));
    await waitFor(() => expect(confirmDialogIsOpen()).toBe(true));

    // Scoped to the DIALOG: the chrome's own "Delete draft" trigger carries
    // the same label, and a bare getByText would be ambiguous — and would
    // silently start clicking the wrong control the day one of them moves.
    const dialog = screen
      .getByText(/Delete this draft\?/i)
      .closest("dialog") as HTMLDialogElement;
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete draft" }),
    );

    await waitFor(() => expect(draftDeletes(fetchSpy)).toHaveLength(1));
    // And the resume banner is dismissed on the CONFIRMED delete, so it never
    // offers to resume a draft that no longer exists.
    await waitFor(() =>
      expect(screen.queryByTestId("wizard-resume")).toBeNull(),
    );
  });

  it.each([
    ["a 401 (signed out)", () => Promise.resolve(new Response("{}", { status: 401 }))],
    ["a network failure", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("a delete refused with %s keeps the dialog open and says so", async (_label, answer) => {
    // Closing the dialog on a failure reads as "deleted" while the draft and
    // its linked key are still stored.
    vi.spyOn(console, "error").mockImplementation(() => {});
    resumeOverrides = { showResumeBanner: true };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(answer);

    render(<WizardClient initialDraft={DRAFT} />);
    fireEvent.click(await screen.findByTestId("wizard-start-fresh"));
    await waitFor(() => expect(confirmDialogIsOpen()).toBe(true));
    const dialog = screen
      .getByText(/Delete this draft\?/i)
      .closest("dialog") as HTMLDialogElement;
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete draft" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "We could not confirm that the draft was deleted. If you are signed out, sign in again in another tab, then try again.",
    );
    expect(draftDeletes(fetchSpy)).toHaveLength(1);
    expect(confirmDialogIsOpen()).toBe(true);
    expect(clearWizardStateMock).not.toHaveBeenCalled();
  });

  // ⚠️ RE-ARGUED 161-04 / WIZERR-02. This slot held "ANTI-REGRESSION — the
  // INTENTIONAL delete path is untouched and still deletes", which pinned that
  // TRAP-4 had not over-corrected by routing `onTryAnotherKey` through the
  // dialog too. Its premise was that a SECOND intentional delete existed,
  // outside the confirmation. WIZERR-02 retires that premise the stronger way:
  // not by confirming the remedy's delete, but by removing it. TRAP-4's law —
  // "an ERROR STATE's own control must not destroy a draft in one click" — is
  // therefore satisfied by construction on that control.
  //
  // The replacement pins what TRAP-4 actually cares about now: the trap surface
  // is CLOSED (every reachable delete goes through the dialog) AND closing it
  // did not cost the wizard its ability to delete. Both halves in one mount, in
  // sequence, because the failure worth catching is an over-eager class fix that
  // makes the first half true by breaking the second.
  it("ANTI-REGRESSION — the trap surface is closed, and closing it did not break deletion", async () => {
    resumeOverrides = { showResumeBanner: true };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    render(<WizardClient initialDraft={DRAFT} />);

    // 218: the step is held under the banner, so answer the banner first.
    fireEvent.click(await screen.findByTestId("wizard-resume"));

    // (1) The remedy formerly known as destructive: no delete, and no dialog
    // either — there is nothing to confirm.
    fireEvent.click(await screen.findByTestId("sync-try-another"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      draftDeletes(fetchSpy),
      "An error state's own control must not destroy a draft in one click.",
    ).toHaveLength(0);
    expect(confirmDialogIsOpen()).toBe(false);

    // (2) The SAME mount can still delete, through the one confirmed path
    // (the chrome's Delete-draft control shares the dialog with Start fresh,
    // whose banner the Resume click above removed). If a class fix had merely
    // broken deletion, (1) would pass and this would not.
    fireEvent.click(screen.getByTestId("wizard-delete-draft"));
    await waitFor(() => expect(confirmDialogIsOpen()).toBe(true));
    const dialog = screen
      .getByText(/Delete this draft\?/i)
      .closest("dialog") as HTMLDialogElement;
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete draft" }),
    );
    await waitFor(() => expect(draftDeletes(fetchSpy)).toHaveLength(1));
  });
});

/**
 * 161-04 / WIZERR-02 — "Try another key" is a REMEDY, and a remedy may not
 * destroy anything.
 *
 * These two cases are a matched pair and must be read as one. The positive case
 * alone would be satisfied by a wizard that had simply lost the ability to
 * delete drafts at all; the NEGATIVE CONTROL is what distinguishes "the remedy
 * stopped deleting" from "an over-eager class fix broke deletion". Delete one
 * and the other stops meaning what it says.
 *
 * These pin the WIRING — the real `WizardClient` callback reached through the
 * real `SyncPreviewStep` prop and the real confirm dialog. A test of a
 * hand-built callback would prove nothing about the call site.
 */
describe("[161-04 / WIZERR-02] Try another key destroys nothing; the deliberate delete still deletes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function draftDeletes(spy: ReturnType<typeof vi.spyOn>) {
    return (spy.mock.calls as unknown[][]).filter(
      (c) =>
        String(c[0]).includes("/api/strategies/draft/draft-1") &&
        (c[1] as RequestInit | undefined)?.method === "DELETE",
    );
  }

  /**
   * Tolerant variant of the TRAP-4 helper: this describe asserts the dialog is
   * ABSENT/CLOSED on a path that never opens it, so a `getByText` that throws
   * would be the wrong shape.
   */
  function confirmDialogIsOpen(): boolean {
    const heading = screen.queryByText(/Delete this draft\?/i);
    const dialog = heading?.closest("dialog") as HTMLDialogElement | null;
    return Boolean(dialog?.hasAttribute("open"));
  }

  it("clicking Try another key issues NO draft DELETE, and the draft stays bound to the wizard", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    render(<WizardClient initialDraft={DRAFT} />);

    // initialDraft present → the wizard mounts on sync_preview, where the
    // gate-failure envelope offers the remedy.
    const tryAnother = await screen.findByTestId("sync-try-another");
    const sessionBefore = screen.getByTestId("sync-session").textContent;
    // Guard the identity assertion below: `"x" === ""` is false but
    // `expect("").toBe("")` passes, so a blank id would make the session-survival
    // check compare nothing against nothing.
    expect(sessionBefore, "the mounted session id must be a real string").toBeTruthy();
    const sessionGensAtMount = newWizardSessionIdMock.mock.calls.length;

    fireEvent.click(tryAnother);

    // (1) A pure step transition back to connect_key.
    expect(await screen.findByTestId("mock-connect-step")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-sync-preview")).toBeNull();

    // (2) Nothing was destroyed. `wizardFetch` has no `await` before its
    // `fetch` call, so a fire-and-forget `void handleDeleteDraft()` puts the
    // DELETE on the spy inside the click handler's own tick — this assertion is
    // not racing a pending promise. The microtask flush is belt-and-braces for
    // a delete deferred by one tick.
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      draftDeletes(fetchSpy),
      "A remedy-labeled control must not delete the user's draft.",
    ).toHaveLength(0);
    expect(clearWizardStateMock).not.toHaveBeenCalled();

    // (3) The draft is still BOUND, not merely un-deleted on the server. The
    // chrome's delete control is gated on `canDelete={Boolean(strategyId)}`, so
    // its presence is the observable that `strategyId` survived the transition.
    expect(
      screen.getByTestId("wizard-delete-draft"),
      "strategyId must survive — the wizard still holds the draft it was on.",
    ).toBeInTheDocument();

    // (4) No session id was minted (the onReviewKeys precedent). Regenerating it
    // is what made a FAILED background delete replay as a clean slate (LOW-2);
    // with no delete attempted, client belief and server state agree.
    expect(newWizardSessionIdMock.mock.calls.length).toBe(sessionGensAtMount);
    expect(screen.getByTestId("connect-session").textContent).toBe(sessionBefore);

    // (5) And no confirmation was interposed either — there is nothing to
    // confirm. This is NOT the TRAP-4 shape (destructive-but-confirmed); it is
    // non-destructive.
    expect(confirmDialogIsOpen()).toBe(false);

    // (6) The resume pointer FOLLOWS the user to connect_key, as it does on the
    // onReviewKeys precedent. This is a deliberate addition, not incidental: the
    // old callback did not persist because it was deleting the draft outright.
    // Now that the draft survives, a pointer still naming `sync_preview` would
    // be a small copy of the very divergence LOW-2 was about — the client on one
    // step, the persisted belief on another.
    await waitFor(() =>
      expect(
        saveWizardStateMock.mock.calls.some(
          (c) =>
            (c[0] as { step?: string; strategyId?: string } | undefined)
              ?.step === "connect_key" &&
            (c[0] as { strategyId?: string } | undefined)?.strategyId ===
              "draft-1",
        ),
        "the surviving draft's resume pointer must follow the user to connect_key",
      ).toBe(true),
    );
  });

  it("NEGATIVE CONTROL — the confirm-dialog danger button still issues the DELETE", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    render(<WizardClient initialDraft={DRAFT} />);

    // The chrome's own Delete-draft control — the deliberate path, entered the
    // way a user enters it. (The TRAP-4 describe covers the `start_fresh`
    // entrance to the same dialog; this covers the chrome entrance.)
    fireEvent.click(await screen.findByTestId("wizard-delete-draft"));
    await waitFor(() => expect(confirmDialogIsOpen()).toBe(true));

    // Opening confirms nothing.
    expect(draftDeletes(fetchSpy)).toHaveLength(0);

    // Scoped to the DIALOG: the chrome trigger carries the same label, and a
    // bare getByText would silently start clicking the wrong control.
    const dialog = screen
      .getByText(/Delete this draft\?/i)
      .closest("dialog") as HTMLDialogElement;
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete draft" }),
    );

    await waitFor(() =>
      expect(
        draftDeletes(fetchSpy),
        "WIZERR-02 removes destruction from the REMEDY, not from the wizard.",
      ).toHaveLength(1),
    );
  });
});

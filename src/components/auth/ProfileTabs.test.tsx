/**
 * Phase 11 Plan 06 / S6 / D-05 — ProfileTabs Security tab integration tests.
 *
 * Locked contract:
 *   - ALL_TABS includes a `security` entry with `allocatorOnly: true`
 *   - Non-allocator users do NOT see the Security tab
 *   - Allocator users DO see the Security tab
 *   - When activeTab === 'security', AuditLogSubsection renders inside
 *     the tab body
 *   - parseTabParam('security', isAllocator=true) → 'security' (allowed)
 *   - parseTabParam('security', isAllocator=false) → 'personal' (gated)
 *
 * The router/searchParams hooks from next/navigation are stubbed because
 * jsdom has no router context.
 */

import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProfileTabs } from "./ProfileTabs";
import type { Profile } from "@/lib/types";
import { termDefinition } from "@/lib/glossary";

// next/navigation hooks are not available in jsdom — supply minimal stubs.
// routerReplace is a STABLE hoisted spy (a fresh vi.fn() per useRouter() call
// would be unassertable) so the manual-activation test can assert nav timing.
const { routerReplace } = vi.hoisted(() => ({ routerReplace: vi.fn() }));
const searchParamsState = {
  tab: null as string | null,
  emailChange: null as string | null,
  passwordSet: null as string | null,
};
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/profile",
  useSearchParams: () => ({
    get: (k: string) =>
      k === "tab"
        ? searchParamsState.tab
        : k === "email_change"
          ? searchParamsState.emailChange
          : k === "password_set"
            ? searchParamsState.passwordSet
            : null,
    toString: () =>
      searchParamsState.tab ? `tab=${searchParamsState.tab}` : "",
  }),
}));

// The API keys panel mounts AllocatorExchangeManager, which builds a Supabase
// browser client on render. The panel's contents are not under test here (the
// manager has its own suites); the client only has to exist.
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: vi.fn(), rpc: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() }),
}));

// AuditLogSubsection's fetch is stubbed so the tab-render test doesn't
// trigger an actual network request when the security tab mounts.
const mockFetch = vi.fn();
beforeEach(() => {
  // stubGlobal, not `globalThis.fetch = …` — only a stub is undone by
  // `unstubGlobals: true` (vitest.config.ts). A direct assignment leaks this
  // mock to every later file in the worker.
  vi.stubGlobal("fetch", mockFetch as unknown as typeof globalThis.fetch);
  searchParamsState.tab = null;
  searchParamsState.emailChange = null;
  searchParamsState.passwordSet = null;
});
afterEach(() => {
  vi.clearAllMocks();
});

const PROFILE_FIXTURE: Profile = {
  id: "11111111-1111-1111-1111-111111111111",
  email: "test@example.test",
  display_name: "Test",
  full_name: "Test User",
  role: "allocator",
  bio: null,
  years_trading: null,
  aum_range: null,
  organization_id: null,
  created_at: new Date("2026-01-01").toISOString(),
  updated_at: new Date("2026-01-01").toISOString(),
} as unknown as Profile;

describe("ProfileTabs — Security tab visibility (S6 / D-05)", () => {
  // 50-RESEARCH Pitfall 2 — the consolidated ProfileTabs renders triggers via
  // the Radix-backed Tabs primitive, whose Trigger is role="tab" (the
  // hand-rolled version used bare <button>, implicit role=button). These tab
  // queries are mechanically ported getByRole("button") -> getByRole("tab"); the
  // behavioral contract (allocator-only Security tab visibility, tab order, URL
  // gating) is unchanged. Note: the in-panel "Download audit log CSV" control in
  // Test 3 is a real <button> and correctly stays role="button".
  it("Test 1 — allocator sees the Security tab", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    expect(
      screen.getByRole("tab", { name: "Security" }),
    ).toBeInTheDocument();
  });

  it("Test 2 — non-allocator does NOT see the Security tab", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={false} />);
    expect(screen.queryByRole("tab", { name: "Security" })).toBeNull();
  });

  it("Test 3 — when ?tab=security and user is allocator, AuditLogSubsection renders", () => {
    searchParamsState.tab = "security";
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    // The subsection's own heading is the most stable assertion target.
    expect(
      screen.getByRole("heading", { name: "Audit log" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /Download audit log CSV/,
      }),
    ).toBeInTheDocument();
  });

  it("Test 4 — when ?tab=security and user is NOT allocator, falls back to Personal Info tab", () => {
    searchParamsState.tab = "security";
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={false} />);
    // Audit log heading must NOT render — security path is gated by
    // ALLOCATOR_ONLY_KEYS in parseTabParam, so the visibility predicate
    // falls through to the personal tab (ProfileForm).
    expect(screen.queryByRole("heading", { name: "Audit log" })).toBeNull();
  });

  it("Test 5 — Security tab appears AFTER API keys and BEFORE Account in tab order", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    const buttons = screen.getAllByRole("tab").map((b) => b.textContent);
    const exchangesIdx = buttons.indexOf("API keys");
    const securityIdx = buttons.indexOf("Security");
    const accountIdx = buttons.indexOf("Account");
    expect(exchangesIdx).toBeGreaterThanOrEqual(0);
    expect(securityIdx).toBeGreaterThan(exchangesIdx);
    expect(accountIdx).toBeGreaterThan(securityIdx);
  });

  // M-0393 (audit-2026-05-07) — the allocator-only Mandate gate. A
  // non-allocator who hits /profile?tab=mandate must be coerced to the
  // Personal tab and must NOT render MandateForm (whose POST to
  // /api/preferences has only a shallow server-side role check). These
  // tests pin parseTabParam's mandate branch specifically (the existing
  // Test 4 only exercises the `security` key).
  it("M-0393 — non-allocator with ?tab=mandate is coerced to Personal (no MandateForm)", () => {
    searchParamsState.tab = "mandate";
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={false} />);
    // MandateForm's ticket-size label must be absent — the tab gate kept it
    // from mounting and the personal ProfileForm renders instead.
    expect(
      screen.queryByLabelText("Typical ticket size (USD)"),
    ).toBeNull();
    // The Mandate tab button itself must not even render for non-allocators.
    expect(screen.queryByRole("tab", { name: "Mandate" })).toBeNull();
  });

  it("M-0393 — allocator with ?tab=mandate DOES render MandateForm", () => {
    searchParamsState.tab = "mandate";
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    // The allocator path mounts MandateForm — its ticket-size label appears.
    expect(
      screen.getByLabelText("Typical ticket size (USD)"),
    ).toBeInTheDocument();
  });

  // 50-REVIEW (red-team) — ProfileTabs uses activationMode="manual": arrow-key
  // navigation moves focus but must NOT commit the tab (its onValueChange does a
  // router.replace() and the Exchanges panel mounts a Supabase-backed component).
  // Selection commits only on Enter/Space/click. Pins that arrow-focus is
  // side-effect-free and activation still works.
  it("50-REVIEW — manual activation: arrow-focus does not navigate; Enter commits", async () => {
    const user = userEvent.setup();
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    screen.getByRole("tab", { name: "Personal Info" }).focus();
    routerReplace.mockClear();

    // Arrow to the next tab — focus moves, but manual mode must NOT commit.
    await user.keyboard("{ArrowRight}");
    expect(routerReplace).not.toHaveBeenCalled();
    // The newly-focused tab is still NOT the selected one.
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "Personal Info",
    );

    // Activating with Enter commits the focused tab → exactly one navigation.
    await user.keyboard("{Enter}");
    expect(routerReplace).toHaveBeenCalledTimes(1);
  });

  // 50-REVIEW (a11y BLOCKER) — every TabsTrigger must control a real
  // role="tabpanel". The first port rendered the bodies as bare conditionals
  // OUTSIDE <TabsContent>, so Radix's Trigger emitted aria-controls at panel
  // ids that never existed in the DOM (6 dangling aria-controls, 0 tabpanels) —
  // a NEW WCAG 4.1.2 / 1.3.1 regression vs the pre-port hand-rolled <button>s.
  // This pins the trigger<->panel round-trip so a future un-wrapping fails loud.
  it("50-REVIEW — active tab controls a real tabpanel (no dangling aria-controls)", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);

    // The default active tab is Personal Info.
    const activeTab = screen.getByRole("tab", { selected: true });
    expect(activeTab).toHaveTextContent("Personal Info");

    // Radix renders exactly the active panel, and it is a real tabpanel.
    const panel = screen.getByRole("tabpanel");
    expect(panel).toBeInTheDocument();

    // Round-trip the WAI-ARIA wiring: the active trigger's aria-controls
    // resolves to the panel, and the panel's aria-labelledby resolves to the
    // active trigger. A body rendered outside <TabsContent> breaks both.
    expect(activeTab).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", activeTab.id);
  });

  it("Phase 11 IN-06 — activeTab derives per-render from searchParams (back/forward parity)", () => {
    // Mount with ?tab=security — Audit log heading visible.
    searchParamsState.tab = "security";
    const { rerender } = render(
      <ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />,
    );
    expect(
      screen.getByRole("heading", { name: "Audit log" }),
    ).toBeInTheDocument();

    // Simulate browser back: searchParams flips to ?tab=mandate.
    // Under the previous useState(initialTab) snapshot pattern, the
    // Audit-log heading would persist because activeTab stayed locked
    // to its mount-time value. With the IN-06 derive-per-render fix the
    // re-render reflects the new searchParams and the security panel
    // unmounts.
    searchParamsState.tab = "mandate";
    rerender(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    expect(
      screen.queryByRole("heading", { name: "Audit log" }),
    ).toBeNull();

    // Simulate browser forward: searchParams returns to ?tab=security.
    // The security panel must re-mount.
    searchParamsState.tab = "security";
    rerender(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    expect(
      screen.getByRole("heading", { name: "Audit log" }),
    ).toBeInTheDocument();
  });
});

// Phase 200 D-06 / LEAN-04: the one key manager is the `exchanges` tab, renamed
// `API keys` and shown to every role that can hold keys. A manager has no
// allocator-only tabs, but the keys tab and the Profile order are pinned per
// role so a future gate cannot quietly take the manager's key controls away.
describe("ProfileTabs — API keys tab for every role (200-07, D-06)", () => {
  const MANAGER_PROFILE = { ...PROFILE_FIXTURE, role: "manager" } as unknown as Profile;
  const BOTH_PROFILE = { ...PROFILE_FIXTURE, role: "both" } as unknown as Profile;
  const exchanges = { initialKeys: [], activePortfolio: null, hasHoldings: null, role: "manager" as const };
  const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent);

  it("ORDER-MANAGER — a manager sees Personal Info, API keys, Account (no allocator-only tabs)", () => {
    render(<ProfileTabs profile={MANAGER_PROFILE} isAllocator={false} exchanges={exchanges} />);
    expect(tabNames()).toEqual(["Personal Info", "API keys", "Account"]);
  });

  it("ORDER-ALLOCATOR — an allocator sees Personal Info, Mandate, API keys, Security, Account", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    expect(tabNames()).toEqual([
      "Personal Info",
      "Mandate",
      "API keys",
      "Security",
      "Account",
    ]);
  });

  it("ORDER-BOTH — a both-role user sees the allocator order", () => {
    render(<ProfileTabs profile={BOTH_PROFILE} isAllocator={true} />);
    expect(tabNames()).toEqual([
      "Personal Info",
      "Mandate",
      "API keys",
      "Security",
      "Account",
    ]);
  });

  it("MANAGER-DEEP-LINK — /profile?tab=exchanges selects API keys for a manager and its panel is that tab's", () => {
    searchParamsState.tab = "exchanges";
    render(<ProfileTabs profile={MANAGER_PROFILE} isAllocator={false} exchanges={exchanges} />);
    // Plan 08's `Add or remove keys` link and 8 inbound links land here: the
    // default tab would be "Personal Info".
    const selected = screen.getByRole("tab", { selected: true });
    expect(selected).toHaveTextContent("API keys");
    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveAttribute("aria-labelledby", selected.id);
  });

  it("MANAGER-STILL-GATED — a manager with ?tab=mandate or ?tab=security still lands on Personal Info", () => {
    for (const tab of ["mandate", "security"]) {
      searchParamsState.tab = tab;
      const { unmount } = render(
        <ProfileTabs profile={MANAGER_PROFILE} isAllocator={false} exchanges={exchanges} />,
      );
      expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("Personal Info");
      unmount();
    }
  });
});

// Phase 201 plan 18 (U-01, D-06): the Mandate tab is a control, so the term is
// explained by Form B: a Tooltip around the existing tab trigger, with the
// registry text. A Form A span inside a tab would add a second tab stop to one
// control. The arm fails when the Tooltip goes (no bubble), when a focusable
// child appears inside the tab, and when another tab picks up a bubble.
describe("ProfileTabs: the Mandate tab explains mandate (Form B)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("focusing the Mandate tab shows the registry definition after 150 ms and the tab describes itself by it", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    const tab = screen.getByRole("tab", { name: "Mandate" });
    fireEvent.focus(tab);
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(150);
    });
    const bubble = screen.getByRole("tooltip");
    expect(bubble.textContent).toBe(termDefinition("mandate"));
    expect(tab).toHaveAttribute("aria-describedby", bubble.id);
  });

  it("the tab stays one control: role tab, no focusable descendant, no Form A span", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    const tab = screen.getByRole("tab", { name: "Mandate" });
    expect(tab.querySelector("[tabindex], a, button, [data-term]")).toBeNull();
    expect(document.querySelectorAll("[data-term]")).toHaveLength(0);
  });

  it("no other tab carries a definition", () => {
    render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
    for (const name of ["Personal Info", "API keys", "Security", "Account"]) {
      fireEvent.focus(screen.getByRole("tab", { name }));
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(screen.queryByRole("tooltip")).toBeNull();
    }
  });
});

// Phase 219 (D-01, D-02, D-05): the Account tab leads with the sign-in email
// from Supabase Auth, ahead of the deletion request.
describe("ProfileTabs: the Account tab sign-in email (Phase 219)", () => {
  it("D-02: shows the auth email and never the derived profiles.email", () => {
    searchParamsState.tab = "account";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="auth@quantalyze.test"
        pendingEmail={null}
      />,
    );

    const panel = screen.getByRole("tabpanel");
    expect(screen.getByTestId("account-email")).toHaveTextContent(
      "auth@quantalyze.test",
    );
    // PROFILE_FIXTURE.email is test@example.test: it must not reach the panel.
    expect(panel.textContent).not.toContain(PROFILE_FIXTURE.email);
  });

  it("D-01: the Sign-in email section precedes the account deletion request", () => {
    searchParamsState.tab = "account";
    render(<ProfileTabs profile={PROFILE_FIXTURE} accountEmail="auth@quantalyze.test" />);

    const heading = screen.getByRole("heading", { name: "Sign-in email" });
    const deletion = screen.getByRole("button", { name: "Request account deletion" });
    expect(
      heading.compareDocumentPosition(deletion) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("D-05: a pending address renders the pending panel on load", () => {
    searchParamsState.tab = "account";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="auth@quantalyze.test"
        pendingEmail="next@quantalyze.test"
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("next@quantalyze.test");
  });

  // MD-01: /auth/callback sends the first email-change link back with
  // ?email_change=partial; the tab turns the marker into the pending-panel note.
  it("MD-01: ?email_change=partial shows the first-link note beside the pending panel", () => {
    searchParamsState.tab = "account";
    searchParamsState.emailChange = "partial";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="auth@quantalyze.test"
        pendingEmail="next@quantalyze.test"
      />,
    );

    expect(screen.getByTestId("account-email-first-link")).toBeInTheDocument();
  });

  // T13 (GD-04): the confirmed marker reaches the section; with no pending
  // address Auth has finished, and the note names the server-read email.
  it("GD-04: ?email_change=confirmed with nothing pending shows the done note", () => {
    searchParamsState.tab = "account";
    searchParamsState.emailChange = "confirmed";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="new@quantalyze.test"
        pendingEmail={null}
      />,
    );

    expect(screen.getByTestId("account-email-confirmed")).toHaveTextContent(
      "Your sign-in email is now new@quantalyze.test.",
    );
  });

  // GR1-MD-02: /reset-password sends a signed-in user back here with the marker.
  it("GR1-MD-02: ?password_set=1 shows the password-set note on the Account tab", () => {
    searchParamsState.tab = "account";
    searchParamsState.passwordSet = "1";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="new@quantalyze.test"
        pendingEmail={null}
      />,
    );

    expect(screen.getByTestId("account-password-set")).toHaveTextContent(
      "Your password is set.",
    );
  });

  it("GD-04: ?email_change=confirmed with a pending address shows the pending panel and no done note", () => {
    searchParamsState.tab = "account";
    searchParamsState.emailChange = "confirmed";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="auth@quantalyze.test"
        pendingEmail="next@quantalyze.test"
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("next@quantalyze.test");
    expect(screen.queryByTestId("account-email-confirmed")).toBeNull();
  });

  it("GD-04: the partial marker does not produce the done note", () => {
    searchParamsState.tab = "account";
    searchParamsState.emailChange = "partial";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="auth@quantalyze.test"
        pendingEmail={null}
      />,
    );

    expect(screen.queryByTestId("account-email-confirmed")).toBeNull();
  });

  it("MD-01: without the marker the note is absent", () => {
    searchParamsState.tab = "account";
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        accountEmail="auth@quantalyze.test"
        pendingEmail="next@quantalyze.test"
      />,
    );

    expect(screen.queryByTestId("account-email-first-link")).toBeNull();
  });
});

// Phase 294 KEY-01: this component sits between the profile page, which builds the
// pending-recompute lines, and the key rows that show them. A prop it does not forward
// is silently dropped (it is optional), and no key row ever says a recompute is pending.
describe("ProfileTabs — the API keys tab receives the recompute notes (294-15)", () => {
  it("shows a key row's note from the page's lines", () => {
    searchParamsState.tab = "exchanges";
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ feeds: {} }), { status: 200 }));
    render(
      <ProfileTabs
        profile={PROFILE_FIXTURE}
        isAllocator={true}
        exchanges={{
          initialKeys: [
            {
              id: "key-1",
              exchange: "okx",
              label: "OKX Main",
              is_active: true,
              sync_status: "complete",
              last_sync_at: null,
              account_balance_usdt: null,
              created_at: "2026-01-01T00:00:00Z",
            },
          ],
          activePortfolio: null,
          hasHoldings: null,
          role: "allocator",
          recomputeNotes: [
            {
              keyId: "key-1",
              keyLabel: "OKX Main",
              action: "reconnected",
              changedAt: "2026-10-01T11:00:00+00:00",
              state: "pending",
              figuresComputedAt: "2026-09-30T00:45:00+00:00",
              scheduleTimeUtc: "00:40",
              nextRunDay: "2026-10-03",
            },
          ],
        }}
      />,
    );
    expect(screen.getByTestId("recompute-note").textContent).toContain(
      "after OKX Main was reconnected.",
    );
  });
});

// Phase 315: the Organizations tab could not create, invite or accept (row security refuses each
// one) and said nothing. An old link to it opens the first tab.
it("offers no Organizations tab, and an old link to it opens Personal Info", () => {
  searchParamsState.tab = "organizations";
  render(<ProfileTabs profile={PROFILE_FIXTURE} isAllocator={true} />);
  expect(screen.queryByRole("tab", { name: "Organizations" })).toBeNull();
  expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("Personal Info");
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { UserRolesPanel } from "./UserRolesPanel";

/**
 * P465 (audit-2026-05-07) — coverage for UserRolesPanel.
 *
 * The component is the client-side UI for /admin/users/[id] role
 * provisioning. Three behaviors are load-bearing for the security model:
 *
 *   (a) Self-admin-revoke guard: when `isSelf && currentRoles.includes('admin')`
 *       the Revoke button is disabled at the DOM level. The server has a
 *       matching 400 guard, but the client guard prevents an accidental
 *       click that would expensively round-trip and surface "You can't
 *       lock yourself out" to the only admin in the room.
 *   (b) Renders the current set of roles, with an "Active" badge per
 *       held role and a Grant button for unheld roles.
 *   (c) On a successful POST, the component fires router.refresh()
 *       (optimistic update via the App Router data layer — the parent
 *       page re-fetches the role set from the server).
 */

const routerRefreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: routerRefreshMock,
    push: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

const TARGET_USER_ID = "00000000-0000-0000-0000-000000000999";

beforeEach(() => {
  routerRefreshMock.mockClear();
  vi.restoreAllMocks();
});

describe("<UserRolesPanel> — P465", () => {
  it("self-admin-revoke guard: Revoke button is disabled when isSelf && admin held", () => {
    render(
      <UserRolesPanel
        targetUserId={TARGET_USER_ID}
        targetName="Quant Eve (eve@example.test)"
        currentRoles={["admin"]}
        isSelf={true}
      />,
    );

    // The admin row's action button reads "Revoke" because admin is held.
    // It must be disabled — and the explanatory copy must be visible so
    // the admin understands WHY they can't click it (matches DESIGN.md
    // helper-text pattern).
    const revokeBtn = screen.getByRole("button", { name: /^Revoke$/i });
    expect(revokeBtn).toBeDisabled();
    expect(
      screen.getByText(/cannot revoke your own admin role/i),
    ).toBeInTheDocument();
  });

  it("does NOT disable revoke when isSelf=false (an admin revoking another admin)", () => {
    // An admin viewing /admin/users/<someone-else> should be able to
    // revoke that other user's admin role. Guard must not over-fire.
    render(
      <UserRolesPanel
        targetUserId={TARGET_USER_ID}
        targetName="Quant Eve (eve@example.test)"
        currentRoles={["admin"]}
        isSelf={false}
      />,
    );
    const revokeBtn = screen.getByRole("button", { name: /^Revoke$/i });
    expect(revokeBtn).not.toBeDisabled();
  });

  it("renders an Active badge for each currently-held role and Grant button for unheld", () => {
    render(
      <UserRolesPanel
        targetUserId={TARGET_USER_ID}
        targetName="Quant Eve (eve@example.test)"
        currentRoles={["allocator"]}
        isSelf={false}
      />,
    );

    // The "Active" badge is rendered once, on the allocator row.
    const activeBadges = screen.getAllByText(/^Active$/i);
    expect(activeBadges).toHaveLength(1);

    // The non-held roles (admin, quant_manager, analyst) each render a
    // Grant button. Total = APP_ROLES.length - 1.
    const grantBtns = screen.getAllByRole("button", { name: /^Grant$/i });
    expect(grantBtns.length).toBeGreaterThanOrEqual(3);

    // The allocator row's button reads "Revoke" not "Grant".
    expect(
      screen.getByRole("button", { name: /^Revoke$/i }),
    ).toBeInTheDocument();
  });

  it("calls router.refresh() after a successful grant POST (optimistic update)", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    render(
      <UserRolesPanel
        targetUserId={TARGET_USER_ID}
        targetName="Quant Eve (eve@example.test)"
        currentRoles={[]}
        isSelf={false}
      />,
    );

    // Any role but Admin: those are granted with one click.
    const grantBtns = screen.getAllByRole("button", { name: /^Grant$/i });
    fireEvent.click(grantBtns[grantBtns.length - 1]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // The POST URL targets the per-user roles endpoint.
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain(`/api/admin/users/${TARGET_USER_ID}/roles`);
    expect(init.method).toBe("POST");

    // On success the component re-fetches via the App Router data layer
    // rather than reaching into state — the parent page re-reads the
    // canonical role set.
    await waitFor(() => {
      expect(routerRefreshMock).toHaveBeenCalledTimes(1);
    });
  });

  it("prints the grant date through the one date helper, 'Apr 16, 2026', never raw ISO (F-11)", () => {
    render(
      <UserRolesPanel
        targetUserId={TARGET_USER_ID}
        targetName="Quant Eve (eve@example.test)"
        currentRoles={["admin"]}
        isSelf={false}
        roleMetadata={{ admin: { granted_at: "2026-04-16T23:30:00Z", granter_email: "boss@example.com" } }}
      />,
    );
    expect(screen.getByText(/Granted Apr 16, 2026 by boss@example\.com/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/2026-04-16/);
  });
});

// jsdom has no showModal()/close(); a real <dialog> fires `close` when it closes.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}

/** UX-22: one click on "Grant" made a user an admin, with no question. */
describe("<UserRolesPanel> - the Admin role asks first", () => {
  const PERSON = "Quant Eve (eve@example.test)";

  function mount(held: boolean) {
    const fetchMock = vi
      .spyOn(global, "fetch")
      .mockImplementation(async () => Response.json({ success: true }));
    render(
      <UserRolesPanel
        targetUserId={TARGET_USER_ID}
        targetName={PERSON}
        currentRoles={held ? ["admin"] : []}
        isSelf={false}
      />,
    );
    const row = within(screen.getByText("Admin").closest("li")!);
    fireEvent.click(row.getByRole("button", { name: held ? "Revoke" : "Grant" }));
    return fetchMock;
  }

  describe.each([
    ["grant", false, "Grant Admin"],
    ["revoke", true, "Revoke Admin"],
  ])("%s", (action, held, confirmLabel) => {
    it("one click sends nothing and names the person and what Admin can do", () => {
      const fetchMock = mount(held);
      expect(fetchMock).not.toHaveBeenCalled();
      const text = screen.getByRole("dialog").textContent;
      expect(text).toContain(PERSON);
      expect(text).toMatch(/see every user's data, approve accounts, strategies and account deletions, and grant or revoke roles/);
    });

    it("confirming sends exactly one request", async () => {
      const fetchMock = mount(held);
      const confirm = within(screen.getByRole("dialog")).getByRole("button", { name: confirmLabel });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      await waitFor(() => expect(routerRefreshMock).toHaveBeenCalledTimes(1));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ action, role: "admin" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it.each([
      ["Cancel", (d: HTMLElement) => fireEvent.click(within(d).getByRole("button", { name: "Cancel" }))],
      ["the X", (d: HTMLElement) => fireEvent.click(within(d).getByRole("button", { name: "Close" }))],
      ["Escape", (d: HTMLElement) => (d as HTMLDialogElement).close()],
    ])("leaving with %s sends nothing", async (_label, leave) => {
      const fetchMock = mount(held);
      leave(screen.getByRole("dialog"));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});

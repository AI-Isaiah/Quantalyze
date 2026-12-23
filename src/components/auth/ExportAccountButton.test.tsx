/** @vitest-environment jsdom */
/** The account export existed as a route with no way to reach it (Phase 315). */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportAccountButton } from "./ExportAccountButton";

const fetchMock = vi.fn<typeof fetch>();
const assign = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  assign.mockReset();
});

const answer = (status: number, body: unknown, headers?: Record<string, string>) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status, headers }));
const press = () => fireEvent.click(screen.getByRole("button", { name: "Export my data" }));

describe("ExportAccountButton", () => {
  it("calls the route and opens the link it gets", async () => {
    answer(200, { ok: true, signed_url: "https://files.example/export.json" });
    render(<ExportAccountButton />);
    press();
    expect(await screen.findByRole("status")).toHaveTextContent("Your export is ready");
    expect(fetchMock).toHaveBeenCalledWith("/api/account/export", { method: "POST" });
    expect(assign).toHaveBeenCalledWith("https://files.example/export.json");
  });

  it.each([
    [429, {}, { "Retry-After": "7300" }, "once a day. Try again in 3 hours."],
    [401, {}, undefined, "You are signed out"],
    [500, { code: "export_truncated" }, undefined, "too large for an automatic export"],
    [500, { code: "export_partial" }, undefined, "Nothing was sent"],
  ])("a %s (%o) says why and opens nothing", async (status, body, headers, words) => {
    answer(status, body, headers);
    render(<ExportAccountButton />);
    press();
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(assign).not.toHaveBeenCalled();
  });
});

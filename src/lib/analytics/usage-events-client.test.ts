/** @vitest-environment jsdom */
/**
 * Phase 314: the usage client runs with `capture_pageleave: true`, which posts
 * the current URL. A visit that began on a share link can come back to that
 * link with the Back button, and there the URL is the token. So in such a
 * document PostHog must never start.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const posthog = vi.hoisted(() => ({ init: vi.fn(), capture: vi.fn() }));
vi.mock("posthog-js", () => ({ default: posthog }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_key");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

async function trackAfterLandingOn(path: string) {
  vi.stubGlobal("performance", {
    now: () => 0,
    getEntriesByType: () => [{ name: `https://quantalyze.xyz${path}` }],
  });
  const { trackUsageEventClient } = await import("./usage-events-client");
  trackUsageEventClient("widget_viewed");
  // Fire-and-forget over a dynamic import: two turns drain it, so "not called"
  // means "never", not "not yet".
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

describe("usage client and share links", () => {
  it.each(["/factsheet-share/abc", "/scenario-share/abc"])(
    "landed on %s: PostHog never starts and nothing is captured",
    async (path) => {
      await trackAfterLandingOn(path);
      expect(posthog.init).not.toHaveBeenCalled();
      expect(posthog.capture).not.toHaveBeenCalled();
    },
  );

  it("landed on /allocations: the event is captured", async () => {
    await trackAfterLandingOn("/allocations");
    expect(posthog.init).toHaveBeenCalledTimes(1);
    expect(posthog.capture).toHaveBeenCalledTimes(1);
  });
});

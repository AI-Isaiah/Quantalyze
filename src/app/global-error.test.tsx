/** @vitest-environment jsdom */
/**
 * Phase 16 / OBSERV-04 — global root error boundary Sentry capture.
 *
 * Mirrors error.test.tsx for the GlobalError component. GlobalError renders
 * its own <html>+<body> because the root layout is replaced when this runs;
 * we don't inspect the rendered DOM, only the captureException side-effect.
 */
import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import GlobalError from "./global-error";

// next/font/google only works inside the Next build.
vi.mock("./fonts", () => ({ fontVariables: "" }));

const captureExceptionMock = vi.fn();

vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => captureExceptionMock(...args),
}));

function clearHead() {
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
}

describe("[OBSERV-04] src/app/global-error.tsx Sentry capture with correlation_id tag", () => {
  beforeEach(() => {
    captureExceptionMock.mockClear();
    clearHead();
    // Suppress React warning about <html> inside <body> from GlobalError —
    // we don't inspect DOM, only the captureException call shape.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("captures with correlation_id tag from meta element", async () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "x-correlation-id");
    meta.setAttribute("content", "cid-global");
    document.head.appendChild(meta);
    const err = Object.assign(new globalThis.Error("boom"), { digest: "g-1" });
    await act(async () => {
      render(<GlobalError error={err} retry={vi.fn()} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(captureExceptionMock).toHaveBeenCalledWith(
        expect.objectContaining({ message: "boom" }),
        expect.objectContaining({ tags: { area: "global-error-boundary", digest: "g-1", correlation_id: "cid-global" } }),
      ),
    );
  });

  it("captures with an empty correlation_id when meta absent", async () => {
    const err = Object.assign(new globalThis.Error("boom"), { digest: "g-2" });
    await act(async () => {
      render(<GlobalError error={err} retry={vi.fn()} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(captureExceptionMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ tags: { area: "global-error-boundary", digest: "g-2", correlation_id: "" } }),
      ),
    );
  });
});

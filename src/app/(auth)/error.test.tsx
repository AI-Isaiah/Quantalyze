/** @vitest-environment jsdom */
/**
 * (auth) error boundary. M-0021 pinned "the root boundary is the only Sentry sink,
 * segment errors bubble to it". They do not: a React boundary stops the error, so the
 * sign-in pages crashed without a report (Phase 312, Q S11). It now reports itself.
 */
import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import AuthError from "./error";

const captureExceptionMock = vi.fn();

vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => captureExceptionMock(...args),
}));

describe("src/app/(auth)/error.tsx", () => {
  beforeEach(() => {
    captureExceptionMock.mockClear();
  });

  it("logs the error to console.error with the [auth-error] prefix", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new globalThis.Error("auth boom"), {
      digest: "auth-d-1",
    });
    await act(async () => {
      render(<AuthError error={err} retry={vi.fn()} />);
      await Promise.resolve();
    });
    expect(errSpy).toHaveBeenCalledWith("[auth-error]", err);
    errSpy.mockRestore();
  });

  it("reports the error to Sentry, naming its own boundary", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new globalThis.Error("auth boom"), {
      digest: "auth-d-2",
    });
    await act(async () => {
      render(<AuthError error={err} retry={vi.fn()} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(captureExceptionMock).toHaveBeenCalledWith(
        expect.objectContaining({ message: "auth boom" }),
        expect.objectContaining({
          tags: { area: "auth-error-boundary", digest: "auth-d-2", correlation_id: "" },
        }),
      ),
    );
    errSpy.mockRestore();
  });

  it("does not throw while running the effect", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new globalThis.Error("auth boom"), {
      digest: "auth-d-3",
    });
    expect(() => {
      render(<AuthError error={err} retry={vi.fn()} />);
    }).not.toThrow();
    errSpy.mockRestore();
  });
});

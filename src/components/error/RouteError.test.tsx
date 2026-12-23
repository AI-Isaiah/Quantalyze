import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { RouteError } from "./RouteError";
import { StatusPage } from "./StatusPage";

const capture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sentry-capture", () => ({ captureToSentry: capture }));

const error = Object.assign(new Error('relation "secret_table" does not exist'), { digest: "d-7" });

beforeEach(() => {
  capture.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("<RouteError>", () => {
  it("reports the error once, naming the boundary, and shows only the digest", () => {
    const { container, rerender } = render(
      <RouteError error={error} retry={() => {}} area="compare" eyebrow="Compare · Error" title="Not loaded">
        <p>Your data is unchanged.</p>
      </RouteError>,
    );
    rerender(
      <RouteError error={error} retry={() => {}} area="compare" eyebrow="Compare · Error" title="Not loaded">
        <p>Your data is unchanged.</p>
      </RouteError>,
    );
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(error, {
      tags: { area: "compare-error-boundary", digest: "d-7", correlation_id: "" },
    });
    expect(container).toHaveTextContent("Reference: d-7");
    expect(container).not.toHaveTextContent("secret_table");
  });
});

describe("<StatusPage>", () => {
  it("brings its own header and main only where no shell gives it one", () => {
    const { rerender } = render(<StatusPage eyebrow="E" title="Gone">x</StatusPage>);
    expect(screen.queryByRole("main")).toBeNull();
    rerender(<StatusPage eyebrow="E" title="Gone" wordmark>x</StatusPage>);
    expect(screen.getByRole("main")).toContainElement(screen.getByRole("heading", { name: "Gone" }));
    expect(screen.getByRole("link", { name: "Quantalyze" })).toHaveAttribute("href", "/");
  });

  it("does not colour the failure in accent, which means verified or action", () => {
    const { container } = render(<StatusPage eyebrow="E" title="Gone">x</StatusPage>);
    expect(container.innerHTML).not.toContain("accent");
  });
});

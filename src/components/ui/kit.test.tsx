/** Phase 312 UIKIT: the behaviour the small shared parts promise their pages. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Badge } from "./Badge";
import { ButtonLink } from "./Button";
import { FormError } from "./FormError";
import { Input } from "./Input";
import { ScopedBanner } from "./ScopedBanner";
import { Select } from "./Select";
import { TableHeaderCell } from "./Table";
import { Textarea } from "./Textarea";
import { WarningBanner } from "./WarningBanner";

describe("ButtonLink", () => {
  it("is one control: a link with no button inside it", () => {
    render(<ButtonLink href="/browse">Browse</ButtonLink>);
    expect(screen.getByRole("link", { name: "Browse" })).toHaveAttribute("href", "/browse");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("field errors are tied to their control (WCAG 3.3.1)", () => {
  it.each([
    ["Input", <Input key="i" label="Name" error="Required" aria-describedby="hint" />],
    ["Textarea", <Textarea key="t" label="Name" error="Required" aria-describedby="hint" />],
    ["Select", <Select key="s" label="Name" error="Required" aria-describedby="hint" options={[]} />],
  ])("%s", (_name, field) => {
    render(
      <>
        <p id="hint">As on your statement.</p>
        {field}
      </>,
    );
    const control = screen.getByLabelText("Name");
    expect(control).toBeInvalid();
    expect(control).toHaveAccessibleDescription("As on your statement. Required");
  });

  it("without an error the control is not marked", () => {
    render(<Input label="Name" />);
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-describedby");
  });
});

describe("FormError", () => {
  it("is announced, and is absent without a message", () => {
    const { rerender } = render(<FormError>{null}</FormError>);
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(<FormError>Wrong password.</FormError>);
    expect(screen.getByRole("alert")).toHaveTextContent("Wrong password.");
  });
});

describe("Badge tone", () => {
  it("prints the caller's own word, never the unknown-status text", () => {
    render(<Badge type="status" tone="warning" label="Retrying" />);
    expect(screen.getByText("Retrying").className).toContain("text-warning");
  });
});

describe("warning is amber, never red: red means permanent (DESIGN.md)", () => {
  it.each([
    ["ScopedBanner", <ScopedBanner key="s" tone="warning" title="x" />],
    ["WarningBanner", <WarningBanner key="w">x</WarningBanner>],
  ])("%s", (_name, banner) => {
    const { container } = render(banner);
    expect(container.innerHTML).toContain("bg-warning-bg");
    expect(container.innerHTML).not.toContain("negative");
  });
});

describe("TableHeaderCell sorting", () => {
  const header = (sort: "asc" | "desc" | "none", onSort?: () => void) => (
    <table>
      <thead>
        <tr>
          <TableHeaderCell sort={sort} onSort={onSort} numeric>
            Sharpe
          </TableHeaderCell>
        </tr>
      </thead>
    </table>
  );

  it("states the order to a screen reader and sorts from a real button", () => {
    const onSort = vi.fn();
    render(header("desc", onSort));
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(screen.getByRole("button", { name: "Sharpe" }));
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it("a column that cannot be sorted claims no order", () => {
    render(header("none"));
    expect(screen.getByRole("columnheader")).not.toHaveAttribute("aria-sort");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Explanation } from "./Explanation";

/** Founder on the phone page: "Explanation too overcrowded". One line there; nothing is lost, it opens. */
describe("Explanation", () => {
  it("a phone gets the short line, and a tap opens the whole sentence", () => {
    render(<Explanation short="Worst day: -2.93%">All 447 daily returns. 2 lost more than 2%.</Explanation>);
    const whole = screen.getByText(/All 447 daily returns/);
    expect(whole).toHaveClass("max-sm:hidden");
    const line = screen.getByRole("button", { name: /Worst day: -2.93%/ });
    expect(line).toHaveAttribute("aria-expanded", "false");
    // A data gap can stand at the end of this line: it wraps, it is never cut.
    expect(line.querySelector(".truncate")).toBeNull();
    fireEvent.click(line);
    expect(whole).not.toHaveClass("max-sm:hidden");
    expect(screen.getByRole("button", { name: /Less/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("nothing to add on a phone: no line and no control, the whole sentence stays on a wide screen", () => {
    const { container } = render(<Explanation short={null}>At its high.</Explanation>);
    expect(container.firstElementChild).toHaveClass("max-sm:hidden");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("At its high.")).toBeInTheDocument();
  });
});

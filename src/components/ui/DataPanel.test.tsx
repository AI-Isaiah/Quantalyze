import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { DataPanel } from "./DataPanel";

describe("<DataPanel>", () => {
  it("is a region named by its title, at the level the page needs", () => {
    render(
      <DataPanel title="Tail risk" eyebrow="Risk" stamp="As of 22 Dec 2026" headingLevel={2}>
        body
      </DataPanel>,
    );
    expect(screen.getByRole("region", { name: "Tail risk" })).toHaveTextContent("As of 22 Dec 2026");
    expect(screen.getByRole("heading", { level: 2, name: "Tail risk" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Risk" })).toBeNull();
  });

  it("falls back to the eyebrow as its heading, so a panel always has a name", () => {
    render(<DataPanel eyebrow="At a glance">body</DataPanel>);
    expect(screen.getByRole("region", { name: "At a glance" })).toBeInTheDocument();
  });

  it("is square and flat: radius and shadow mean a thing you click (DESIGN.md)", () => {
    const { container } = render(<DataPanel title="T">body</DataPanel>);
    expect(container.innerHTML).not.toMatch(/\brounded|\bshadow/);
  });

  it("a title and its sentence share one line, and the sentence is not part of the panel's name", () => {
    render(<DataPanel title="AUM by strategy" sentence="One account carries most of the risk.">body</DataPanel>);
    const heading = screen.getByRole("heading", { name: "AUM by strategy" });
    expect(heading.parentElement).toContainElement(screen.getByText("One account carries most of the risk."));
    expect(screen.getByRole("region", { name: "AUM by strategy" })).toBeInTheDocument();
  });

  it("without a header it renders only its body", () => {
    const { container } = render(<DataPanel>body</DataPanel>);
    expect(container.querySelector("section")!.children).toHaveLength(1);
    expect(container.querySelector("section")).not.toHaveAttribute("aria-labelledby");
  });
});

import { fireEvent, render, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

/** Renders and opens the closed "Full factsheet of your allocation" line, when the page has one. */
export function renderWithFactsheet(ui: ReactElement): RenderResult {
  const result = render(ui);
  const row = [...result.container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Full factsheet of your allocation"),
  );
  if (row) fireEvent.click(row);
  return result;
}

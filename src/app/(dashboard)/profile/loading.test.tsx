import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import ProfileLoading from "./loading";

it("the profile says it is loading while the server answers", () => {
  render(<ProfileLoading />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading profile");
});

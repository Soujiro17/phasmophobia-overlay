import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../../apps/desktop/src/App";

describe("desktop foundation shell", () => {
  it("renders the application identity", () => {
    render(<App />);

    expect(screen.getByRole("heading", { name: "Phasmo Overlay" })).toBeVisible();
    expect(screen.getByText("Foundation shell ready.")).toBeVisible();
  });
});

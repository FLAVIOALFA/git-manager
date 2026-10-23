import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => "git version 2.37.1"),
}));

import App from "./App";

describe("App", () => {
  it("shows the git version returned by the git_version command", async () => {
    render(<App />);
    expect(await screen.findByText(/git version 2\.37\.1/)).toBeInTheDocument();
  });
});

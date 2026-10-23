import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import DiffView, { DIFF_LINE_CAP } from "./DiffView";

const text = [
  "diff --git a/f.txt b/f.txt",
  "index 111..222 100644",
  "--- a/f.txt",
  "+++ b/f.txt",
  "@@ -1,2 +1,2 @@",
  " ctx",
  "-old",
  "+new",
].join("\n");

describe("DiffView", () => {
  it("classifies lines", () => {
    render(<DiffView diff={{ binary: false, text }} />);
    expect(screen.getByText("+new")).toHaveClass("diff-add");
    expect(screen.getByText("-old")).toHaveClass("diff-del");
    expect(screen.getByText("@@ -1,2 +1,2 @@")).toHaveClass("diff-hunk");
    expect(screen.getByText("diff --git a/f.txt b/f.txt")).toHaveClass("diff-meta");
    expect(screen.getByText("index 111..222 100644")).toHaveClass("diff-meta");
  });

  it("treats ---/+++ headers as muted meta, not add/remove", () => {
    render(<DiffView diff={{ binary: false, text }} />);
    for (const l of ["--- a/f.txt", "+++ b/f.txt"]) {
      const el = screen.getByText(l);
      expect(el).toHaveClass("diff-meta");
      expect(el).not.toHaveClass("diff-add");
      expect(el).not.toHaveClass("diff-del");
    }
  });

  it("still treats a removed line starting with -- inside a hunk as removed", () => {
    render(<DiffView diff={{ binary: false, text: "@@ -1 +1 @@\n--- sql comment\n+++ x" }} />);
    expect(screen.getByText("--- sql comment")).toHaveClass("diff-del");
    expect(screen.getByText("+++ x")).toHaveClass("diff-add");
  });

  it("shows binary notice and not the text", () => {
    render(<DiffView diff={{ binary: true, text: "SECRET" }} />);
    expect(screen.getByText("Archivo binario")).toBeInTheDocument();
    expect(screen.queryByText("SECRET")).not.toBeInTheDocument();
  });

  it("shows a message for empty text", () => {
    render(<DiffView diff={{ binary: false, text: "" }} />);
    expect(screen.getByText("Sin cambios que mostrar")).toBeInTheDocument();
  });

  it("strips trailing CR for display", () => {
    render(<DiffView diff={{ binary: false, text: "@@ -1 +1 @@\r\n+hola\r\n" }} />);
    expect(screen.getByText("+hola").textContent).toBe("+hola");
  });

  it("caps rendered lines and reveals more on demand", async () => {
    const lines = ["@@ -0,0 +1,3000 @@"];
    for (let i = 0; i < 3000; i++) lines.push(`+l${i}`);
    const { container } = render(<DiffView diff={{ binary: false, text: lines.join("\n") }} />);
    expect(container.querySelectorAll(".diff-line")).toHaveLength(DIFF_LINE_CAP);
    await userEvent.click(screen.getByRole("button", { name: /Mostrar más/ }));
    expect(container.querySelectorAll(".diff-line")).toHaveLength(3001);
    expect(screen.queryByRole("button", { name: /Mostrar más/ })).not.toBeInTheDocument();
  });
});

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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

const tsDiff = [
  "diff --git a/App.tsx b/App.tsx",
  "index 111..222 100644",
  "--- a/App.tsx",
  "+++ b/App.tsx",
  "@@ -1,3 +1,3 @@",
  ' import React from "react";',
  '-const label = "old";',
  '+const label = "new";',
].join("\n");

describe("DiffView", () => {
  it("renders hunk view by default, hiding raw git metadata and separating sign gutter", () => {
    const { container } = render(<DiffView diff={{ binary: false, text }} />);
    expect(container.querySelector(".diff-hunk-block")).not.toBeNull();
    expect(screen.getByText("@@ -1,2 +1,2 @@")).toBeInTheDocument();
    expect(screen.queryByText("diff --git a/f.txt b/f.txt")).not.toBeInTheDocument();
    expect(container.querySelector(".diff-add .diff-sign")?.textContent).toBe("+");
    expect(container.querySelector(".diff-add .diff-code")?.textContent).toBe("new");
    expect(container.querySelector(".diff-del .diff-sign")?.textContent).toBe("-");
    expect(container.querySelector(".diff-del .diff-code")?.textContent).toBe("old");
  });

  it("classifies meta headers in unified mode when showMeta is enabled", () => {
    const { container } = render(
      <DiffView diff={{ binary: false, text }} mode="unified" showMeta />,
    );
    expect(screen.getByText("diff --git a/f.txt b/f.txt").closest(".diff-line")).toHaveClass(
      "diff-meta",
    );
    expect(screen.getByText("index 111..222 100644").closest(".diff-line")).toHaveClass(
      "diff-meta",
    );
    for (const l of ["--- a/f.txt", "+++ b/f.txt"]) {
      const el = screen.getByText(l).closest(".diff-line")!;
      expect(el).toHaveClass("diff-meta");
      expect(el).not.toHaveClass("diff-add");
      expect(el).not.toHaveClass("diff-del");
    }
    expect(container.querySelector(".diff-add")?.textContent).toContain("+new");
    expect(container.querySelector(".diff-del")?.textContent).toContain("-old");
  });

  it("still treats a removed line starting with -- inside a hunk as removed", () => {
    const { container } = render(
      <DiffView diff={{ binary: false, text: "@@ -1 +1 @@\n--- sql comment\n+++ x" }} />,
    );
    expect(container.querySelector(".diff-del .diff-sign")?.textContent).toBe("-");
    expect(container.querySelector(".diff-del .diff-code")?.textContent).toBe("-- sql comment");
    expect(container.querySelector(".diff-add .diff-sign")?.textContent).toBe("+");
    expect(container.querySelector(".diff-add .diff-code")?.textContent).toBe("++ x");
  });

  it("applies syntax highlighting tokens on context, deleted, and added lines", () => {
    const { container } = render(
      <DiffView diff={{ binary: false, text: tsDiff }} filePath="src/App.tsx" mode="hunk" />,
    );
    expect(container.querySelector(".diff-view")?.getAttribute("data-language")).toBe("typescript");
    expect(container.querySelector(".diff-ctx .hljs-keyword")?.textContent).toBe("import");
    expect(container.querySelector(".diff-del .hljs-keyword")?.textContent).toBe("const");
    expect(container.querySelector(".diff-add .hljs-keyword")?.textContent).toBe("const");
    // Word diff mark coexists with syntax highlighting
    expect(container.querySelector(".diff-add .diff-word-add")?.textContent).toContain("new");
    expect(container.querySelector(".diff-del .diff-word-del")?.textContent).toContain("old");
  });

  it("collapses old line number column for pure-addition new files", () => {
    const newFile = [
      "diff --git a/New.tsx b/New.tsx",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/New.tsx",
      "@@ -0,0 +1,2 @@",
      '+import React from "react";',
      "+export const x = 1;",
    ].join("\n");
    const { container } = render(
      <DiffView diff={{ binary: false, text: newFile }} filePath="New.tsx" mode="hunk" />,
    );
    expect(container.querySelector(".diff-pure-add")).not.toBeNull();
    expect(container.querySelector(".diff-ln-old")).toBeNull();
    expect(container.querySelectorAll(".diff-ln-new")).toHaveLength(2);
    expect(container.querySelector(".diff-add .hljs-keyword")?.textContent).toBe("import");
  });

  it("wires Stage Hunk and Discard Hunk buttons in hunk view", async () => {
    const onStage = vi.fn();
    const onDiscard = vi.fn();
    render(
      <DiffView
        diff={{ binary: false, text: tsDiff }}
        filePath="src/App.tsx"
        mode="hunk"
        hunkActionLabel="Stage Hunk"
        onHunkAction={onStage}
        discardHunkLabel="Discard Hunk"
        onDiscardHunk={onDiscard}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Stage Hunk" }));
    await userEvent.click(screen.getByRole("button", { name: "Discard Hunk" }));
    expect(onStage).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onDiscard.mock.calls[0][0]).toContain("@@ -1,3 +1,3 @@");
  });

  it("shows binary notice and not the text", () => {
    render(<DiffView diff={{ binary: true, text: "SECRET" }} />);
    expect(screen.getByText("Binary file")).toBeInTheDocument();
    expect(screen.queryByText("SECRET")).not.toBeInTheDocument();
  });

  it("shows a message for empty text", () => {
    render(<DiffView diff={{ binary: false, text: "" }} />);
    expect(screen.getByText("No changes to display")).toBeInTheDocument();
  });

  it("strips trailing CR for display", () => {
    const { container } = render(<DiffView diff={{ binary: false, text: "@@ -1 +1 @@\r\n+hola\r\n" }} />);
    expect(container.querySelector(".diff-add .diff-code")?.textContent).toBe("hola");
  });

  it("caps rendered lines and reveals more on demand", async () => {
    const lines = ["@@ -0,0 +1,3000 @@"];
    for (let i = 0; i < 3000; i++) lines.push(`+l${i}`);
    const { container } = render(<DiffView diff={{ binary: false, text: lines.join("\n") }} />);
    expect(container.querySelectorAll(".diff-line")).toHaveLength(DIFF_LINE_CAP);
    await userEvent.click(screen.getByRole("button", { name: /Show more/ }));
    expect(container.querySelectorAll(".diff-line")).toHaveLength(3000);
    expect(screen.queryByRole("button", { name: /Show more/ })).not.toBeInTheDocument();
  });

  it("renders side-by-side split mode with syntax and word-level highlights", () => {
    const { container } = render(
      <DiffView diff={{ binary: false, text: tsDiff }} filePath="src/App.tsx" mode="split" />,
    );
    expect(container.querySelector(".diff-split")).not.toBeNull();
    expect(container.querySelector(".diff-word-del")).not.toBeNull();
    expect(container.querySelector(".diff-word-add")).not.toBeNull();
    expect(container.querySelector(".hljs-keyword")).not.toBeNull();
  });
});

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GraphRowDto } from "../../api/types";
import GraphRow from "./GraphRow";

const dto = (over: Partial<GraphRowDto> = {}): GraphRowDto => ({
  commit: {
    sha: "abc1234", parents: [], author_name: "Ana López", author_email: "ana@x.com",
    date: "2026-10-22T11:00:00Z", subject: "Arreglar el bug",
  },
  row: { sha: "abc1234", lane: 0, color: 1, incoming: [], outgoing: [], through: [], is_merge: false },
  refs: [],
  ...over,
});

describe("GraphRow", () => {
  it("renders subject, initials, author and relative date", () => {
    render(<GraphRow item={dto()} maxLane={0} selected={false} onSelect={() => {}} now={new Date("2026-10-22T12:00:00Z")} />);
    expect(screen.getByText("Arreglar el bug")).toBeInTheDocument();
    expect(screen.getByText("AL")).toBeInTheDocument();
    expect(screen.getAllByText("Ana López").length).toBeGreaterThan(0);
    expect(screen.getByText("hace 1 h")).toBeInTheDocument();
  });

  it("renders ref labels and marks HEAD / kinds distinctly", () => {
    render(
      <GraphRow
        item={dto({
          refs: [
            { name: "main", kind: "local", sha: "abc1234", is_head: true },
            { name: "origin/main", kind: "remote", sha: "abc1234", is_head: false },
            { name: "v1.0", kind: "tag", sha: "abc1234", is_head: false },
          ],
        })}
        maxLane={0} selected={false} onSelect={() => {}}
      />,
    );
    expect(screen.getByText("main")).toHaveAttribute("data-head", "true");
    expect(screen.getByText("main")).toHaveClass("ref-label", "ref-local");
    expect(screen.getByText("origin/main")).toHaveClass("ref-remote");
    expect(screen.getByText("origin/main")).not.toHaveAttribute("data-head", "true");
    expect(screen.getByText("v1.0")).toHaveClass("ref-tag");
  });

  it("renders without refs", () => {
    const { container } = render(<GraphRow item={dto()} maxLane={0} selected={false} onSelect={() => {}} />);
    expect(container.querySelector(".ref-label")).toBeNull();
    expect(container.querySelector(".graph-refs")).not.toBeNull();
  });

  it("marks merge nodes and selected rows, svg width follows maxLane", () => {
    const { container } = render(
      <GraphRow
        item={dto({ row: { sha: "abc1234", lane: 0, color: 1, incoming: [], outgoing: [], through: [], is_merge: true } })}
        maxLane={3} selected onSelect={() => {}}
      />,
    );
    expect(container.querySelector(".graph-row")).toHaveClass("selected");
    expect(container.querySelector("[data-merge='true']")).not.toBeNull();
    expect(container.querySelector("svg")).toHaveAttribute("width", String(4 * 18));
  });
});

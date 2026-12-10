import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GraphRowDto } from "../../api/types";
import GraphRow from "./GraphRow";

const dto = (over: Partial<GraphRowDto> = {}): GraphRowDto => ({
  commit: {
    sha: "abc1234",
    parents: [],
    author_name: "Ana López",
    author_email: "ana@x.com",
    date: "2026-10-22T11:00:00Z",
    subject: "Arreglar el bug",
  },
  row: {
    sha: "abc1234",
    lane: 0,
    color: 1,
    incoming: [],
    outgoing: [],
    through: [],
    is_merge: false,
  },
  refs: [],
  ...over,
});

describe("GraphRow", () => {
  it("renders subject, initials, author and relative date", () => {
    render(
      <GraphRow
        item={dto()}
        maxLane={0}
        selected={false}
        onSelect={() => {}}
        now={new Date("2026-10-22T12:00:00Z")}
      />,
    );
    expect(screen.getByText("Arreglar el bug")).toBeInTheDocument();
    expect(screen.getByText("AL")).toBeInTheDocument();
    expect(screen.getAllByText("Ana López").length).toBeGreaterThan(0);
    expect(screen.getByText("hace 1 h")).toBeInTheDocument();
  });

  it("merges matching local + origin into one synced pill, frees slot for tag, and shows +N overflow", () => {
    render(
      <GraphRow
        item={dto({
          refs: [
            { name: "main", kind: "local", sha: "abc1234", is_head: true },
            { name: "origin/main", kind: "remote", sha: "abc1234", is_head: false },
            { name: "origin/other-branch", kind: "remote", sha: "abc1234", is_head: false },
            { name: "v1.0", kind: "tag", sha: "abc1234", is_head: false },
          ],
        })}
        maxLane={0}
        selected={false}
        onSelect={() => {}}
      />,
    );
    const mainPill = screen.getByText("main").closest(".ref-label")!;
    const remotePill = screen.getByText("other-branch").closest(".ref-label")!;
    expect(mainPill).toHaveAttribute("data-head", "true");
    expect(mainPill).toHaveAttribute("data-synced", "true");
    expect(mainPill).toHaveClass("ref-label", "ref-local", "ref-synced");
    expect(mainPill.closest(".graph-row")).toHaveClass("is-head-row");
    expect(screen.queryByText("origin/main")).not.toBeInTheDocument();
    expect(remotePill).toHaveClass("ref-remote");
    expect(remotePill).not.toHaveAttribute("data-head", "true");
    expect(remotePill).not.toHaveAttribute("data-synced", "true");
    expect(screen.getByText("+1")).toBeInTheDocument();
  });

  it("strips origin/ on remote-only origin pills while keeping non-origin remote prefixes", () => {
    render(
      <GraphRow
        item={dto({
          refs: [
            { name: "origin/pack/alw-397", kind: "remote", sha: "abc1234", is_head: false },
            { name: "upstream/release", kind: "remote", sha: "abc1234", is_head: false },
          ],
        })}
        maxLane={0}
        selected={false}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByText("pack/alw-397").closest(".ref-label")).toHaveClass("ref-remote");
    expect(screen.getByText("upstream/release").closest(".ref-label")).toHaveClass("ref-remote");
  });

  it("renders without refs", () => {
    const { container } = render(
      <GraphRow item={dto()} maxLane={0} selected={false} onSelect={() => {}} />,
    );
    expect(container.querySelector(".ref-label")).toBeNull();
    expect(container.querySelector(".graph-refs")).not.toBeNull();
  });

  it("marks merge nodes and selected rows, svg width follows maxLane", () => {
    const { container } = render(
      <GraphRow
        item={dto({
          row: {
            sha: "abc1234",
            lane: 0,
            color: 1,
            incoming: [],
            outgoing: [],
            through: [],
            is_merge: true,
          },
        })}
        maxLane={3}
        selected
        onSelect={() => {}}
      />,
    );
    expect(container.querySelector(".graph-row")).toHaveClass("selected");
    expect(container.querySelector("[data-merge='true']")).not.toBeNull();
    expect(container.querySelector("svg.graph-svg")).toHaveAttribute("width", String(4 * 26));
  });

  it("shows ellipsis indicator when graph lanes exceed graphColWidth", () => {
    const deepRow = dto({
      row: {
        sha: "abc1234",
        lane: 4,
        color: 1,
        incoming: [],
        outgoing: [],
        through: [],
        is_merge: false,
      },
    });

    const { rerender } = render(
      <GraphRow
        item={deepRow}
        maxLane={4}
        graphColWidth={80}
        selected={false}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByTestId("graph-overflow-ellipsis")).toHaveTextContent("…");

    rerender(
      <GraphRow
        item={deepRow}
        maxLane={4}
        graphColWidth={220}
        selected={false}
        onSelect={() => {}}
      />,
    );
    expect(screen.queryByTestId("graph-overflow-ellipsis")).not.toBeInTheDocument();
  });
});

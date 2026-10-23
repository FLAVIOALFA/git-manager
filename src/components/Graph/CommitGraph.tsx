import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef } from "react";
import { useRepoStore } from "../../store/useRepoStore";
import GraphRow from "./GraphRow";
import { ROW_HEIGHT } from "./laneGeometry";

const LOAD_AHEAD = 20;

export default function CommitGraph() {
  const rows = useRepoStore((s) => s.rows);
  const done = useRepoStore((s) => s.done);
  const loading = useRepoStore((s) => s.loading);
  const selectedSha = useRepoStore((s) => s.selectedSha);
  const scrollToSha = useRepoStore((s) => s.scrollToSha);
  const scrollNonce = useRepoStore((s) => s.scrollNonce);
  const select = useRepoStore((s) => s.select);
  const loadMore = useRepoStore((s) => s.loadMore);

  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    getItemKey: (i) => rows[i]?.commit.sha ?? i,
  });
  const items = virtualizer.getVirtualItems();
  const lastIndex = items.length ? items[items.length - 1].index : -1;

  // Graph column width: max lane seen so far, never decreasing while paging.
  const maxLaneRef = useRef(0);
  const maxLane = useMemo(() => {
    let m = 0;
    for (const r of rows) {
      const g = r.row;
      m = Math.max(m, g.lane);
      for (const l of g.incoming) m = Math.max(m, l.lane);
      for (const l of g.outgoing) m = Math.max(m, l.lane);
      for (const l of g.through) m = Math.max(m, l.lane);
    }
    maxLaneRef.current = Math.max(maxLaneRef.current, m);
    return maxLaneRef.current;
  }, [rows]);

  // Near the end -> ask for more (the store guards single-flight).
  useEffect(() => {
    if (!done && rows.length > 0 && lastIndex >= rows.length - LOAD_AHEAD) void loadMore();
  }, [lastIndex, rows.length, done, loadMore]);

  // Scroll only when the nonce changes (not on mount).
  const seenNonce = useRef(scrollNonce);
  useEffect(() => {
    if (seenNonce.current === scrollNonce) return;
    seenNonce.current = scrollNonce;
    const idx = rows.findIndex((r) => r.commit.sha === scrollToSha);
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "center" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollNonce]);

  if (done && rows.length === 0) {
    return <div className="graph-empty">Este repositorio aún no tiene commits</div>;
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const cur = rows.findIndex((r) => r.commit.sha === selectedSha);
    const next = Math.min(rows.length - 1, Math.max(0, cur + (e.key === "ArrowDown" ? 1 : -1)));
    if (rows[next]) {
      select(rows[next].commit.sha);
      virtualizer.scrollToIndex(next);
    }
  };

  const now = new Date();

  return (
    <div className="commit-graph" ref={parentRef} tabIndex={0} role="grid" onKeyDown={onKeyDown}>
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {items.map((v) => {
          const item = rows[v.index];
          if (!item) return null;
          return (
            <div
              key={item.commit.sha}
              style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${v.start}px)` }}
            >
              <GraphRow
                item={item}
                maxLane={maxLane}
                selected={item.commit.sha === selectedSha}
                onSelect={select}
                now={now}
              />
            </div>
          );
        })}
      </div>
      {loading && <div className="graph-loading">Cargando…</div>}
    </div>
  );
}

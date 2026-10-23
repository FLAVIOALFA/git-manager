import { useMemo, useState } from "react";
import type { FileDiff } from "../../api/types";

export const DIFF_LINE_CAP = 2000;

type Kind = "add" | "del" | "hunk" | "meta" | "ctx";

const META_PREFIXES = [
  "diff --git",
  "index ",
  "--- ",
  "+++ ",
  "rename from",
  "rename to",
  "similarity index",
  "dissimilarity index",
  "new file mode",
  "deleted file mode",
  "old mode",
  "new mode",
  "Binary files",
];

/** Classify lines; `---`/`+++` are only meta in the header (before the first hunk of a file). */
export function classifyLines(text: string): { text: string; kind: Kind }[] {
  const lines = text.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  let inHunk = false;
  return lines.map((raw) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith("diff --git")) {
      inHunk = false;
      return { text: line, kind: "meta" };
    }
    if (line.startsWith("@@")) {
      inHunk = true;
      return { text: line, kind: "hunk" };
    }
    if (!inHunk && META_PREFIXES.some((p) => line.startsWith(p))) {
      return { text: line, kind: "meta" };
    }
    if (line.startsWith("+")) return { text: line, kind: "add" };
    if (line.startsWith("-")) return { text: line, kind: "del" };
    return { text: line, kind: "ctx" };
  });
}

export default function DiffView({ diff }: { diff: FileDiff }) {
  const [limit, setLimit] = useState(DIFF_LINE_CAP);
  const lines = useMemo(
    () => (diff.binary ? [] : classifyLines(diff.text)),
    [diff.binary, diff.text],
  );

  if (diff.binary) return <div className="diff-empty">Archivo binario</div>;
  if (lines.length === 0) return <div className="diff-empty">Sin cambios que mostrar</div>;

  const shown = lines.slice(0, limit);
  const remaining = lines.length - shown.length;
  return (
    <div className="diff-view">
      <div className="diff-lines">
        {shown.map((l, i) => (
          <div key={i} className={`diff-line diff-${l.kind}`}>
            {l.text || " "}
          </div>
        ))}
      </div>
      {remaining > 0 && (
        <button className="diff-more" onClick={() => setLimit((n) => n + DIFF_LINE_CAP)}>
          Mostrar más ({remaining} líneas restantes)
        </button>
      )}
    </div>
  );
}

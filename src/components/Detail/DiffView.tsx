import { Fragment, useMemo, useState } from "react";
import type { FileDiff } from "../../api/types";
import {
  buildHunkPatch,
  buildSplitRows,
  parseUnifiedDiff,
  type DiffLineKind,
  type ParsedDiff,
  type ParsedDiffLine,
} from "./diffParser";
import {
  detectLanguage,
  highlightCodeLines,
  mergeSyntaxAndWordSpans,
  type SyntaxToken,
} from "./syntaxHighlight";

export const DIFF_LINE_CAP = 2000;

export type DiffViewMode = "hunk" | "unified" | "split";

export function classifyLines(text: string): { text: string; kind: DiffLineKind }[] {
  return parseUnifiedDiff(text).flatLines.map((l) => ({ text: l.text, kind: l.kind }));
}

function splitLinePrefix(line: ParsedDiffLine): { sign: string; code: string } {
  if (line.kind === "add") return { sign: "+", code: line.text.slice(1) };
  if (line.kind === "del") return { sign: "-", code: line.text.slice(1) };
  if (line.kind === "ctx") {
    if (line.text.startsWith("\\ No newline")) return { sign: "", code: line.text };
    return { sign: " ", code: line.text.startsWith(" ") ? line.text.slice(1) : line.text };
  }
  return { sign: "", code: line.text };
}

/**
 * Computes syntax tokens per diff line by highlighting the old-side and new-side
 * lines of each hunk as contiguous code blocks so multi-line constructs stay valid.
 */
function buildSyntaxMap(
  parsed: ParsedDiff | null,
  language: string | null,
): Map<ParsedDiffLine, SyntaxToken[]> {
  const map = new Map<ParsedDiffLine, SyntaxToken[]>();
  if (!parsed) return map;

  for (const hunk of parsed.hunks) {
    const oldLines: ParsedDiffLine[] = [];
    const oldCodes: string[] = [];
    const newLines: ParsedDiffLine[] = [];
    const newCodes: string[] = [];

    for (const line of hunk.lines) {
      const { code } = splitLinePrefix(line);
      if (line.kind === "del") {
        oldLines.push(line);
        oldCodes.push(code);
      } else if (line.kind === "add") {
        newLines.push(line);
        newCodes.push(code);
      } else if (line.kind === "ctx" && !line.text.startsWith("\\ No newline")) {
        oldLines.push(line);
        oldCodes.push(code);
        newLines.push(line);
        newCodes.push(code);
      }
    }

    const oldHighlighted = highlightCodeLines(oldCodes, language);
    for (let i = 0; i < oldLines.length; i++) {
      if (oldLines[i].kind === "del") {
        map.set(oldLines[i], oldHighlighted[i] ?? []);
      }
    }

    const newHighlighted = highlightCodeLines(newCodes, language);
    for (let i = 0; i < newLines.length; i++) {
      map.set(newLines[i], newHighlighted[i] ?? []);
    }
  }

  return map;
}

function LineContent({
  line,
  syntaxTokens,
}: {
  line: ParsedDiffLine;
  syntaxTokens?: SyntaxToken[];
}) {
  const { code } = splitLinePrefix(line);
  if (!code) return <>{" "}</>;

  const tokens = syntaxTokens ?? [{ text: code }];
  const spans = mergeSyntaxAndWordSpans(
    tokens,
    line.kind === "add" || line.kind === "del" ? line.wordSpans : undefined,
  );

  if (spans.length === 0) return <>{" "}</>;

  return (
    <>
      {spans.map((sp, i) => {
        if (sp.changed) {
          const markClass =
            (line.kind === "add" ? "diff-word-add" : "diff-word-del") +
            (sp.className ? ` ${sp.className}` : "");
          return (
            <mark key={i} className={markClass}>
              {sp.text}
            </mark>
          );
        }
        if (sp.className) {
          return (
            <span key={i} className={sp.className}>
              {sp.text}
            </span>
          );
        }
        return <Fragment key={i}>{sp.text}</Fragment>;
      })}
    </>
  );
}

interface DiffViewProps {
  diff: FileDiff;
  filePath?: string;
  mode?: DiffViewMode;
  showMeta?: boolean;
  hunkActionLabel?: string;
  hunkActionVariant?: "stage" | "unstage";
  onHunkAction?: (patch: string) => void;
  discardHunkLabel?: string;
  onDiscardHunk?: (patch: string) => void;
}

export default function DiffView({
  diff,
  filePath,
  mode = "hunk",
  showMeta = false,
  hunkActionLabel,
  hunkActionVariant = "stage",
  onHunkAction,
  discardHunkLabel,
  onDiscardHunk,
}: DiffViewProps) {
  const [limit, setLimit] = useState(DIFF_LINE_CAP);

  const parsed = useMemo(
    () => (diff.binary ? null : parseUnifiedDiff(diff.text)),
    [diff.binary, diff.text],
  );
  const language = useMemo(() => detectLanguage(filePath), [filePath]);
  const syntaxMap = useMemo(() => buildSyntaxMap(parsed, language), [parsed, language]);
  const splitRows = useMemo(
    () => (parsed && mode === "split" ? buildSplitRows(parsed) : []),
    [parsed, mode],
  );

  const isPureAddition = useMemo(() => {
    if (!parsed || parsed.hunks.length === 0) return false;
    return parsed.hunks.every(
      (h) => h.lines.length > 0 && h.lines.every((l) => l.kind === "add"),
    );
  }, [parsed]);

  if (diff.binary) return <div className="diff-empty">Binary file</div>;
  if (!parsed || parsed.flatLines.length === 0) {
    return <div className="diff-empty">No changes to display</div>;
  }

  const triggerHunk = (hunkIndex: number) => {
    if (!onHunkAction) return;
    const patch = buildHunkPatch(parsed, hunkIndex);
    if (patch) onHunkAction(patch);
  };

  const triggerDiscard = (hunkIndex: number) => {
    if (!onDiscardHunk) return;
    const patch = buildHunkPatch(parsed, hunkIndex);
    if (patch) onDiscardHunk(patch);
  };

  const renderHunkActions = (hunkIndex: number) => {
    const hasDiscard = Boolean(discardHunkLabel && onDiscardHunk);
    const hasPrimary = Boolean(hunkActionLabel && onHunkAction);
    if (!hasDiscard && !hasPrimary) return null;
    return (
      <div className="diff-hunk-actions">
        {hasDiscard && (
          <button
            type="button"
            className="hunk-action-btn hunk-action-discard"
            onClick={() => triggerDiscard(hunkIndex)}
          >
            {discardHunkLabel}
          </button>
        )}
        {hasPrimary && (
          <button
            type="button"
            className={`hunk-action-btn hunk-action-${hunkActionVariant}`}
            onClick={() => triggerHunk(hunkIndex)}
          >
            {hunkActionLabel}
          </button>
        )}
      </div>
    );
  };

  if (mode === "split") {
    const shown = splitRows.slice(0, limit);
    const remaining = splitRows.length - shown.length;
    return (
      <div className="diff-view diff-split" data-language={language ?? "plain"}>
        <div className="diff-split-table">
          {shown.map((row, i) => {
            if (row.kind === "hunk") {
              return (
                <div
                  key={i}
                  className="diff-split-hunk diff-hunk"
                  data-hunk-index={row.hunkIndex}
                >
                  <span className="diff-hunk-range">{row.hunkHeader}</span>
                  {row.hunkIndex !== undefined && renderHunkActions(row.hunkIndex)}
                </div>
              );
            }
            const l = row.left;
            const r = row.right;
            const lSign = l ? splitLinePrefix(l).sign : "";
            const rSign = r ? splitLinePrefix(r).sign : "";
            return (
              <div key={i} className="diff-split-row">
                <div className={`diff-split-cell ${l ? `diff-${l.kind}` : "diff-pad"}`}>
                  <span className="diff-ln">{l?.oldNum ?? ""}</span>
                  <span className={`diff-sign ${l ? `diff-sign-${l.kind}` : ""}`}>{lSign}</span>
                  <span className="diff-code">
                    {l ? <LineContent line={l} syntaxTokens={syntaxMap.get(l)} /> : " "}
                  </span>
                </div>
                <div className={`diff-split-cell ${r ? `diff-${r.kind}` : "diff-pad"}`}>
                  <span className="diff-ln">{r?.newNum ?? ""}</span>
                  <span className={`diff-sign ${r ? `diff-sign-${r.kind}` : ""}`}>{rSign}</span>
                  <span className="diff-code">
                    {r ? <LineContent line={r} syntaxTokens={syntaxMap.get(r)} /> : " "}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        {remaining > 0 && (
          <button className="diff-more" onClick={() => setLimit((n) => n + DIFF_LINE_CAP)}>
            Show more ({remaining} lines remaining)
          </button>
        )}
      </div>
    );
  }

  if (mode === "hunk" && parsed.hunks.length > 0) {
    let renderedCount = 0;
    const totalHunkLines = parsed.hunks.reduce((acc, h) => acc + h.lines.length, 0);
    const hideHeaderForSingleNewFile = isPureAddition && parsed.hunks.length === 1 && !onHunkAction && !onDiscardHunk;

    return (
      <div
        className={`diff-view diff-hunk-view${isPureAddition ? " diff-pure-add" : ""}`}
        data-language={language ?? "plain"}
      >
        <div className="diff-hunks-container">
          {parsed.hunks.map((hunk) => {
            if (renderedCount >= limit) return null;
            const budget = limit - renderedCount;
            const visibleLines = hunk.lines.slice(0, budget);
            renderedCount += visibleLines.length;
            return (
              <section
                key={hunk.index}
                className="diff-hunk-block"
                data-hunk-index={hunk.index}
              >
                {!hideHeaderForSingleNewFile && (
                  <div className="diff-hunk-bar diff-hunk">
                    <span className="diff-hunk-range">{hunk.header}</span>
                    {renderHunkActions(hunk.index)}
                  </div>
                )}
                <div className="diff-lines">
                  {visibleLines.map((l, idx) => {
                    const { sign } = splitLinePrefix(l);
                    return (
                      <div key={idx} className={`diff-line diff-${l.kind}`}>
                        {!isPureAddition && (
                          <span className="diff-ln diff-ln-old">{l.oldNum ?? ""}</span>
                        )}
                        <span className="diff-ln diff-ln-new">{l.newNum ?? ""}</span>
                        <span className={`diff-sign diff-sign-${l.kind}`}>{sign}</span>
                        <span className="diff-code">
                          <LineContent line={l} syntaxTokens={syntaxMap.get(l)} />
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        {totalHunkLines > renderedCount && (
          <button className="diff-more" onClick={() => setLimit((n) => n + DIFF_LINE_CAP)}>
            Show more ({totalHunkLines - renderedCount} lines remaining)
          </button>
        )}
      </div>
    );
  }

  const visibleFlat = showMeta
    ? parsed.flatLines
    : parsed.flatLines.filter((l) => l.kind !== "meta");
  const shown = visibleFlat.slice(0, limit);
  const remaining = visibleFlat.length - shown.length;

  return (
    <div
      className={`diff-view${isPureAddition ? " diff-pure-add" : ""}`}
      data-language={language ?? "plain"}
    >
      <div className="diff-lines">
        {shown.map((l, i) => {
          if (l.kind === "hunk") {
            return (
              <div
                key={i}
                className="diff-line diff-hunk"
                data-hunk-index={l.hunkIndex >= 0 ? l.hunkIndex : undefined}
              >
                <span className="diff-hunk-range">{l.text}</span>
                {l.hunkIndex >= 0 && renderHunkActions(l.hunkIndex)}
              </div>
            );
          }
          if (l.kind === "meta") {
            return (
              <div key={i} className="diff-line diff-meta">
                <span className="diff-code">{l.text || " "}</span>
              </div>
            );
          }
          const { sign } = splitLinePrefix(l);
          return (
            <div key={i} className={`diff-line diff-${l.kind}`}>
              {!isPureAddition && <span className="diff-ln diff-ln-old">{l.oldNum ?? ""}</span>}
              <span className="diff-ln diff-ln-new">{l.newNum ?? ""}</span>
              <span className={`diff-sign diff-sign-${l.kind}`}>{sign}</span>
              <span className="diff-code">
                <LineContent line={l} syntaxTokens={syntaxMap.get(l)} />
              </span>
            </div>
          );
        })}
      </div>
      {remaining > 0 && (
        <button className="diff-more" onClick={() => setLimit((n) => n + DIFF_LINE_CAP)}>
          Show more ({remaining} lines remaining)
        </button>
      )}
    </div>
  );
}

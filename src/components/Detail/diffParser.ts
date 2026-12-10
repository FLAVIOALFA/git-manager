export type DiffLineKind = "add" | "del" | "hunk" | "meta" | "ctx";

export interface WordSpan {
  text: string;
  changed: boolean;
}

export interface ParsedDiffLine {
  kind: DiffLineKind;
  text: string;
  oldNum: number | null;
  newNum: number | null;
  hunkIndex: number;
  wordSpans?: WordSpan[];
}

export interface DiffHunk {
  index: number;
  header: string;
  oldStart: number;
  newStart: number;
  lines: ParsedDiffLine[];
  rawLines: string[];
}

export interface SplitRow {
  kind: "hunk" | "pair";
  hunkHeader?: string;
  hunkIndex?: number;
  left: ParsedDiffLine | null;
  right: ParsedDiffLine | null;
}

export interface ParsedDiff {
  headerLines: string[];
  hunks: DiffHunk[];
  flatLines: ParsedDiffLine[];
}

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

/** Tokenizes a line into words/whitespace/punctuation for fast intra-line word diff. */
function tokenize(s: string): string[] {
  return s.match(/\w+|\s+|[^\w\s]/g) ?? [];
}

/** Computes word-level diff spans for a paired deleted + added line. */
export function computeWordDiff(
  oldLine: string,
  newLine: string,
): { oldSpans: WordSpan[]; newSpans: WordSpan[] } {
  const a = tokenize(oldLine);
  const b = tokenize(newLine);
  // Skip expensive DP on huge minified lines
  if (a.length * b.length > 40000) {
    return {
      oldSpans: [{ text: oldLine, changed: false }],
      newSpans: [{ text: newLine, changed: false }],
    };
  }

  // Trim common prefix and suffix first for speed
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const m = aMid.length;
  const n = bMid.length;

  // LCS table on the middle slice
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        aMid[i] === bMid[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const oldSpans: WordSpan[] = [];
  const newSpans: WordSpan[] = [];
  const pushSpan = (arr: WordSpan[], text: string, changed: boolean) => {
    if (!text) return;
    const last = arr[arr.length - 1];
    if (last && last.changed === changed) last.text += text;
    else arr.push({ text, changed });
  };

  if (prefix > 0) {
    const pText = a.slice(0, prefix).join("");
    pushSpan(oldSpans, pText, false);
    pushSpan(newSpans, pText, false);
  }

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aMid[i] === bMid[j]) {
      pushSpan(oldSpans, aMid[i], false);
      pushSpan(newSpans, bMid[j], false);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushSpan(oldSpans, aMid[i], true);
      i++;
    } else {
      pushSpan(newSpans, bMid[j], true);
      j++;
    }
  }
  while (i < m) {
    pushSpan(oldSpans, aMid[i++], true);
  }
  while (j < n) {
    pushSpan(newSpans, bMid[j++], true);
  }

  if (suffix > 0) {
    const sText = a.slice(a.length - suffix).join("");
    pushSpan(oldSpans, sText, false);
    pushSpan(newSpans, sText, false);
  }

  return { oldSpans, newSpans };
}

export function parseUnifiedDiff(text: string): ParsedDiff {
  const raw = text.split("\n");
  if (raw.length && raw[raw.length - 1] === "") raw.pop();

  const headerLines: string[] = [];
  const hunks: DiffHunk[] = [];
  const flatLines: ParsedDiffLine[] = [];

  let currentHunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const r of raw) {
    const line = r.endsWith("\r") ? r.slice(0, -1) : r;
    if (line.startsWith("diff --git")) {
      currentHunk = null;
      headerLines.push(line);
      flatLines.push({ kind: "meta", text: line, oldNum: null, newNum: null, hunkIndex: -1 });
      continue;
    }
    if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      oldLine = m ? parseInt(m[1], 10) : 1;
      newLine = m ? parseInt(m[2], 10) : 1;
      const idx = hunks.length;
      currentHunk = {
        index: idx,
        header: line,
        oldStart: oldLine,
        newStart: newLine,
        lines: [],
        rawLines: [line],
      };
      hunks.push(currentHunk);
      flatLines.push({ kind: "hunk", text: line, oldNum: null, newNum: null, hunkIndex: idx });
      continue;
    }
    if (!currentHunk && META_PREFIXES.some((p) => line.startsWith(p))) {
      headerLines.push(line);
      flatLines.push({ kind: "meta", text: line, oldNum: null, newNum: null, hunkIndex: -1 });
      continue;
    }

    if (line.startsWith("+")) {
      const entry: ParsedDiffLine = {
        kind: "add",
        text: line,
        oldNum: null,
        newNum: newLine++,
        hunkIndex: currentHunk ? currentHunk.index : -1,
      };
      currentHunk?.lines.push(entry);
      currentHunk?.rawLines.push(line);
      flatLines.push(entry);
    } else if (line.startsWith("-")) {
      const entry: ParsedDiffLine = {
        kind: "del",
        text: line,
        oldNum: oldLine++,
        newNum: null,
        hunkIndex: currentHunk ? currentHunk.index : -1,
      };
      currentHunk?.lines.push(entry);
      currentHunk?.rawLines.push(line);
      flatLines.push(entry);
    } else {
      const isNoNewline = line.startsWith("\\ No newline");
      const entry: ParsedDiffLine = {
        kind: "ctx",
        text: line,
        oldNum: isNoNewline ? null : oldLine++,
        newNum: isNoNewline ? null : newLine++,
        hunkIndex: currentHunk ? currentHunk.index : -1,
      };
      currentHunk?.lines.push(entry);
      currentHunk?.rawLines.push(line);
      flatLines.push(entry);
    }
  }

  // Attach word-level diff spans to adjacent del/add blocks in each hunk
  for (const hunk of hunks) {
    let i = 0;
    while (i < hunk.lines.length) {
      if (hunk.lines[i].kind === "del") {
        const dels: ParsedDiffLine[] = [];
        while (i < hunk.lines.length && hunk.lines[i].kind === "del") dels.push(hunk.lines[i++]);
        const adds: ParsedDiffLine[] = [];
        while (i < hunk.lines.length && hunk.lines[i].kind === "add") adds.push(hunk.lines[i++]);
        const pairCount = Math.min(dels.length, adds.length);
        for (let k = 0; k < pairCount; k++) {
          const { oldSpans, newSpans } = computeWordDiff(
            dels[k].text.slice(1),
            adds[k].text.slice(1),
          );
          dels[k].wordSpans = oldSpans;
          adds[k].wordSpans = newSpans;
        }
      } else {
        i++;
      }
    }
  }

  return { headerLines, hunks, flatLines };
}

/** Converts parsed hunks into Side-by-Side split rows. */
export function buildSplitRows(parsed: ParsedDiff): SplitRow[] {
  const rows: SplitRow[] = [];
  for (const hunk of parsed.hunks) {
    rows.push({ kind: "hunk", hunkHeader: hunk.header, hunkIndex: hunk.index, left: null, right: null });
    let i = 0;
    while (i < hunk.lines.length) {
      const cur = hunk.lines[i];
      if (cur.kind === "ctx") {
        rows.push({ kind: "pair", left: cur, right: cur });
        i++;
      } else if (cur.kind === "del") {
        const dels: ParsedDiffLine[] = [];
        while (i < hunk.lines.length && hunk.lines[i].kind === "del") dels.push(hunk.lines[i++]);
        const adds: ParsedDiffLine[] = [];
        while (i < hunk.lines.length && hunk.lines[i].kind === "add") adds.push(hunk.lines[i++]);
        const count = Math.max(dels.length, adds.length);
        for (let k = 0; k < count; k++) {
          rows.push({ kind: "pair", left: dels[k] ?? null, right: adds[k] ?? null });
        }
      } else if (cur.kind === "add") {
        rows.push({ kind: "pair", left: null, right: cur });
        i++;
      } else {
        i++;
      }
    }
  }
  return rows;
}

/** Builds a valid unified patch for a single hunk so `git apply --cached` can stage/unstage it. */
export function buildHunkPatch(parsed: ParsedDiff, hunkIndex: number): string | null {
  const hunk = parsed.hunks[hunkIndex];
  if (!hunk) return null;
  const headers = parsed.headerLines.filter(
    (l) => l.startsWith("diff --git") || l.startsWith("--- ") || l.startsWith("+++ "),
  );
  if (headers.length < 2) return null;
  return [...headers, ...hunk.rawLines, ""].join("\n");
}

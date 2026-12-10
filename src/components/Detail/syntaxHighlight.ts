import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { WordSpan } from "./diffParser";

hljs.registerLanguage("xml", xml);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("python", python);
hljs.registerLanguage("css", css);
hljs.registerLanguage("scss", scss);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("go", go);
hljs.registerLanguage("java", java);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("php", php);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("swift", swift);
hljs.registerLanguage("makefile", makefile);

export interface SyntaxToken {
  text: string;
  className?: string;
}

export interface StyledSpan {
  text: string;
  className?: string;
  changed: boolean;
}

const EXT_TO_LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  rs: "rust",
  py: "python",
  pyi: "python",
  css: "css",
  scss: "scss",
  less: "css",
  html: "xml",
  htm: "xml",
  xml: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  json: "json",
  jsonc: "json",
  md: "markdown",
  mdx: "markdown",
  yml: "yaml",
  yaml: "yaml",
  toml: "ini",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  env: "ini",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  ps1: "powershell",
  psm1: "powershell",
  sql: "sql",
  go: "go",
  java: "java",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  cs: "csharp",
  rb: "ruby",
  php: "php",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  diff: "diff",
  patch: "diff",
};

const BASENAME_TO_LANG: Record<string, string> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
  ".bashrc": "bash",
  ".zshrc": "bash",
  ".gitignore": "ini",
  ".env": "ini",
  "cargo.lock": "ini",
};

/** Detects a highlight.js language identifier from a repository-relative file path. */
export function detectLanguage(filePath?: string | null): string | null {
  if (!filePath) return null;
  const normalized = filePath.replace(/\\/g, "/");
  const base = (normalized.split("/").pop() ?? "").toLowerCase();
  if (!base) return null;
  if (BASENAME_TO_LANG[base]) return BASENAME_TO_LANG[base];
  if (base.startsWith("dockerfile.")) return "dockerfile";
  if (base.startsWith(".env.")) return "ini";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1);
  return EXT_TO_LANG[ext] ?? null;
}

const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#x27;": "'",
  "&#39;": "'",
  "&#x2F;": "/",
  "&#47;": "/",
};

function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(?:amp|lt|gt|quot|#x27|#39|#x2F|#47);/g, (m) => ENTITY_MAP[m] ?? m);
}

/**
 * Parses highlight.js HTML output into per-line flat token arrays without using DOM/innerHTML.
 * Multi-line spans (such as block comments or template literals) carry their active classes
 * across newline boundaries.
 */
export function parseHighlightedHtmlToLines(html: string): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]];
  const classStack: string[] = [];

  const pushText = (raw: string) => {
    if (!raw) return;
    const text = decodeEntities(raw);
    // Use the innermost active span class so nested tokens (e.g. hljs-attr / hljs-string
    // inside hljs-tag) preserve DOM inheritance instead of colliding on the same element.
    const activeClass = classStack.length > 0 ? classStack[classStack.length - 1] : undefined;
    const parts = text.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) lines.push([]);
      const seg = parts[i];
      if (!seg) continue;
      const curLine = lines[lines.length - 1];
      const prev = curLine[curLine.length - 1];
      if (prev && prev.className === activeClass) {
        prev.text += seg;
      } else {
        curLine.push(activeClass ? { text: seg, className: activeClass } : { text: seg });
      }
    }
  };

  const tagRe = /<span class="([^"]*)">|<\/span>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    if (match.index > lastIndex) {
      pushText(html.slice(lastIndex, match.index));
    }
    if (match[1] !== undefined) {
      classStack.push(match[1]);
    } else if (classStack.length > 0) {
      classStack.pop();
    }
    lastIndex = tagRe.lastIndex;
  }
  if (lastIndex < html.length) {
    pushText(html.slice(lastIndex));
  }

  return lines;
}

const MAX_HIGHLIGHT_CHARS = 120_000;

/** Highlights an array of code lines together so multi-line constructs stay in sync. */
export function highlightCodeLines(lines: string[], language: string | null): SyntaxToken[][] {
  if (lines.length === 0) return [];
  if (!language || !hljs.getLanguage(language)) {
    return lines.map((line) => (line ? [{ text: line }] : []));
  }
  const joined = lines.join("\n");
  if (joined.length > MAX_HIGHLIGHT_CHARS) {
    return lines.map((line) => (line ? [{ text: line }] : []));
  }
  try {
    const html = hljs.highlight(joined, { language, ignoreIllegals: true }).value;
    const parsed = parseHighlightedHtmlToLines(html);
    // Ensure exact 1-to-1 line count even on trailing empty lines
    while (parsed.length < lines.length) parsed.push([]);
    return parsed.slice(0, lines.length);
  } catch {
    return lines.map((line) => (line ? [{ text: line }] : []));
  }
}

/**
 * Intersects syntax tokens with word-diff spans so intra-line change highlights
 * preserve syntax coloring underneath.
 */
export function mergeSyntaxAndWordSpans(
  syntax: SyntaxToken[],
  wordSpans?: WordSpan[],
): StyledSpan[] {
  if (!wordSpans || wordSpans.length === 0) {
    return syntax.map((t) => ({ text: t.text, className: t.className, changed: false }));
  }
  if (syntax.length === 0) {
    return wordSpans.map((w) => ({ text: w.text, changed: w.changed }));
  }

  const result: StyledSpan[] = [];
  let si = 0;
  let so = 0;
  let wi = 0;
  let wo = 0;

  while (si < syntax.length && wi < wordSpans.length) {
    const st = syntax[si];
    const ws = wordSpans[wi];
    const sRem = st.text.length - so;
    const wRem = ws.text.length - wo;
    const take = Math.min(sRem, wRem);

    if (take > 0) {
      const text = st.text.slice(so, so + take);
      const prev = result[result.length - 1];
      if (prev && prev.className === st.className && prev.changed === ws.changed) {
        prev.text += text;
      } else {
        result.push({ text, className: st.className, changed: ws.changed });
      }
      so += take;
      wo += take;
    }

    if (so >= st.text.length) {
      si++;
      so = 0;
    }
    if (wo >= ws.text.length) {
      wi++;
      wo = 0;
    }
  }

  while (si < syntax.length) {
    const rest = syntax[si].text.slice(so);
    if (rest) result.push({ text: rest, className: syntax[si].className, changed: false });
    si++;
    so = 0;
  }
  while (wi < wordSpans.length) {
    const rest = wordSpans[wi].text.slice(wo);
    if (rest) result.push({ text: rest, changed: wordSpans[wi].changed });
    wi++;
    wo = 0;
  }

  return result;
}

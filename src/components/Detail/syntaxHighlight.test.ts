import { describe, expect, it } from "vitest";
import {
  detectLanguage,
  highlightCodeLines,
  mergeSyntaxAndWordSpans,
} from "./syntaxHighlight";

describe("syntaxHighlight", () => {
  it("detects languages from file extensions and special basenames", () => {
    expect(detectLanguage("src/App.tsx")).toBe("typescript");
    expect(detectLanguage("src-tauri/src/git/stage.rs")).toBe("rust");
    expect(detectLanguage("scripts/deploy.py")).toBe("python");
    expect(detectLanguage("Dockerfile")).toBe("dockerfile");
    expect(detectLanguage("docker/Dockerfile.prod")).toBe("dockerfile");
    expect(detectLanguage("package.json")).toBe("json");
    expect(detectLanguage("Cargo.toml")).toBe("ini");
    expect(detectLanguage("notes.unknownext")).toBeNull();
    expect(detectLanguage(undefined)).toBeNull();
  });

  it("highlights TypeScript/JSX lines and preserves multi-line block comments", () => {
    const lines = [
      'import React from "react";',
      "/* multi-line",
      "   comment */",
      "export const count = 42;",
    ];
    const tokens = highlightCodeLines(lines, "typescript");
    expect(tokens).toHaveLength(4);
    expect(tokens[0].some((t) => t.className?.includes("hljs-keyword") && t.text === "import")).toBe(
      true,
    );
    expect(tokens[0].some((t) => t.className?.includes("hljs-string") && t.text.includes("react"))).toBe(
      true,
    );
    // Both lines of the block comment carry the hljs-comment class
    expect(tokens[1].some((t) => t.className?.includes("hljs-comment"))).toBe(true);
    expect(tokens[2].some((t) => t.className?.includes("hljs-comment"))).toBe(true);
    // Reconstructed text matches original lines verbatim
    expect(tokens.map((line) => line.map((t) => t.text).join(""))).toEqual(lines);
  });

  it("decodes HTML entities like < and > safely without innerHTML", () => {
    const lines = ["return <Card size=\"3\" />;", "if (a < b && c > d) {}"];
    const tokens = highlightCodeLines(lines, "typescript");
    expect(tokens.map((line) => line.map((t) => t.text).join(""))).toEqual(lines);
  });

  it("keeps innermost token classes for JSX tags, props (attr), and strings", () => {
    const lines = [
      "return (",
      '  <Button variant="solid" color="brand">New</Button>',
      ");",
    ];
    const tokens = highlightCodeLines(lines, "typescript");
    const jsxLine = tokens[1];
    const nameTok = jsxLine.find((t) => t.text === "Button");
    const attrTok = jsxLine.find((t) => t.text === "variant");
    const strTok = jsxLine.find((t) => t.text === '"solid"');
    expect(nameTok?.className).toBe("hljs-name");
    expect(attrTok?.className).toBe("hljs-attr");
    expect(strTok?.className).toBe("hljs-string");
  });

  it("merges syntax tokens with word-diff spans accurately", () => {
    const syntax = [
      { text: "const", className: "hljs-keyword" },
      { text: " x = " },
      { text: '"hello"', className: "hljs-string" },
    ];
    const wordSpans = [
      { text: "const x = ", changed: false },
      { text: '"hello"', changed: true },
    ];
    const merged = mergeSyntaxAndWordSpans(syntax, wordSpans);
    expect(merged).toEqual([
      { text: "const", className: "hljs-keyword", changed: false },
      { text: " x = ", className: undefined, changed: false },
      { text: '"hello"', className: "hljs-string", changed: true },
    ]);
  });
});

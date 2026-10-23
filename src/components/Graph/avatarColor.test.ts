import { describe, expect, it } from "vitest";
import { avatarColor, initials } from "./avatarColor";

describe("avatarColor", () => {
  it("is deterministic and returns an hsl string", () => {
    expect(avatarColor("a@x.com")).toBe(avatarColor("a@x.com"));
    expect(avatarColor("a@x.com")).toMatch(/^hsl\(\d+, \d+%, \d+%\)$/);
  });
  it("normalizes case and surrounding spaces", () => {
    expect(avatarColor(" A@x.com ")).toBe(avatarColor("a@x.com"));
  });
  it("differs between different emails", () => {
    expect(avatarColor("a@x.com")).not.toBe(avatarColor("zzz@y.org"));
  });
});

describe("initials", () => {
  it("takes up to two letters", () => {
    expect(initials("Ana López")).toBe("AL");
    expect(initials("single")).toBe("S");
    expect(initials("a b c")).toBe("AB");
  });
  it("falls back to ?", () => {
    expect(initials("")).toBe("?");
    expect(initials("   ")).toBe("?");
  });
});

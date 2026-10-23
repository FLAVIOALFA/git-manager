import { describe, expect, it } from "vitest";
import { formatRelativeDate } from "./formatRelativeDate";

const now = new Date("2026-10-22T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const MIN = 60_000, H = 60 * MIN, D = 24 * H;

describe("formatRelativeDate", () => {
  it("seconds → ahora", () => expect(formatRelativeDate(ago(20_000), now)).toBe("ahora"));
  it("minutes", () => expect(formatRelativeDate(ago(5 * MIN), now)).toBe("hace 5 min"));
  it("hours", () => expect(formatRelativeDate(ago(3 * H), now)).toBe("hace 3 h"));
  it("days", () => expect(formatRelativeDate(ago(2 * D), now)).toBe("hace 2 d"));
  it("months", () => expect(formatRelativeDate(ago(65 * D), now)).toBe("hace 2 meses"));
  it("one month", () => expect(formatRelativeDate(ago(31 * D), now)).toBe("hace 1 mes"));
  it("years", () => expect(formatRelativeDate(ago(800 * D), now)).toBe("hace 2 años"));
  it("one year", () => expect(formatRelativeDate(ago(400 * D), now)).toBe("hace 1 año"));
  it("future dates → ahora", () =>
    expect(formatRelativeDate(new Date(now.getTime() + 5 * D).toISOString(), now)).toBe("ahora"));
  it("invalid → raw string", () => expect(formatRelativeDate("nope", now)).toBe("nope"));
});

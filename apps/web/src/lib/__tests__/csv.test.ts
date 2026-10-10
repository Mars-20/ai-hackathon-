import { describe, test, expect } from "vitest";
import { csvEscape, toCsvLine } from "@/lib/csv";

describe("csvEscape", () => {
  test("plain values untouched", () => {
    expect(csvEscape("abc")).toBe("abc");
    expect(csvEscape(42)).toBe("42");
    expect(csvEscape("")).toBe("");
  });

  test("comma triggers quoting", () => {
    expect(csvEscape("a,b")).toBe('"a,b"');
  });

  test("double quotes are doubled and quoted", () => {
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
  });

  test("embedded newline quoted", () => {
    expect(csvEscape("a\nb")).toBe('"a\nb"');
  });

  test("embedded CR quoted", () => {
    expect(csvEscape("a\rb")).toBe('"a\rb"');
  });

  test("number without specials untouched", () => {
    expect(csvEscape(0)).toBe("0");
  });
});

describe("toCsvLine", () => {
  test("joins escaped cells with commas", () => {
    expect(toCsvLine(["a", "b,c", 3])).toBe('a,"b,c",3');
  });

  test("empty row", () => {
    expect(toCsvLine([])).toBe("");
  });
});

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

  test("a formula is neutralised", () => {
    // Excel, LibreOffice and Google Sheets execute a cell that starts with one
    // of these characters.
    expect(csvEscape("=1+1")).toBe("'=1+1");
    expect(csvEscape("+1")).toBe("'+1");
    expect(csvEscape("-1")).toBe("'-1");
    expect(csvEscape("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvEscape(" =cmd|'/c calc'!A1")).toBe("' =cmd|'/c calc'!A1");
    expect(csvEscape("\t=1+1")).toBe("'\t=1+1");
    // A carriage return is also a CSV special, so the cell is quoted on top.
    expect(csvEscape("\r=1+1")).toBe('"\'\r=1+1"');
  });

  test("a formula inside a quoted cell keeps the quotes", () => {
    expect(csvEscape("=1,2")).toBe('"\'=1,2"');
  });

  test("a negative number stays a number", () => {
    expect(csvEscape(-42)).toBe("-42");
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

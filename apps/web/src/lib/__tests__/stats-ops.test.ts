import { describe, test, expect } from "vitest";
import { multiply, subtract, divide, growth_pct, cagr } from "../../../../../packages/tools/stats";

describe("stats deterministic ops (spec §5.3)", () => {
  test("multiply exact", () => {
    expect(multiply(3, 4)).toBe(12);
    expect(multiply(0.5, 200)).toBe(100);
  });
  test("multiply non-finite refuses", () => {
    expect(multiply(NaN, 3)).toEqual({ insufficient: true });
    expect(multiply(3, Infinity)).toEqual({ insufficient: true });
  });
  test("subtract exact", () => {
    expect(subtract(10, 4)).toBe(6);
  });
  test("divide exact + divide-by-zero guard", () => {
    expect(divide(10, 4)).toBe(2.5);
    expect(divide(10, 0)).toEqual({ insufficient: true });
    expect(divide(NaN, 2)).toEqual({ insufficient: true });
  });
  test("growth_pct exact + from-zero guard", () => {
    expect(growth_pct(80, 120)).toBe(50);
    expect(growth_pct(0, 100)).toEqual({ insufficient: true });
  });
  test("cagr exact + zero-base/zero-years guards", () => {
    expect(cagr(100, 121, 2)).toBeCloseTo(10, 6);
    expect(cagr(0, 121, 2)).toEqual({ insufficient: true });
    expect(cagr(100, 121, 0)).toEqual({ insufficient: true });
    expect(cagr(100, 121, -1)).toEqual({ insufficient: true });
  });
  test("non-finite results refuse (NaN/overflow → insufficient)", () => {
    // Negative-base fractional power is NaN; finite inputs can still overflow.
    expect(cagr(-100, 50, 2)).toEqual({ insufficient: true });
    expect(multiply(1e308, 10)).toEqual({ insufficient: true });
    expect(subtract(1e308, -1e308)).toEqual({ insufficient: true });
    expect(divide(1e308, 1e-308)).toEqual({ insufficient: true });
    expect(growth_pct(1e-308, 1e308)).toEqual({ insufficient: true });
  });
});

import { describe, it, expect } from "vitest";
import { mergeSkips } from "../validate-skips";

describe("mergeSkips", () => {
  it("appends a new skip", () => {
    expect(mergeSkips([], "leads")).toEqual(["leads"]);
  });
  it("deduplicates replayed frames", () => {
    expect(mergeSkips(["leads"], "leads")).toEqual(["leads"]);
  });
  it("ignores undefined frame payload", () => {
    expect(mergeSkips(["research"], undefined)).toEqual(["research"]);
  });
  it("replayed frame keeps single entry (review focus 1)", () => {
    expect(mergeSkips(mergeSkips([], "leads"), "leads")).toEqual(["leads"]);
  });
  it("resume rebuild order is stable (review focus 2)", () => {
    const trace = [{ phase: "research" }, { phase: "leads" }, { phase: "research" }];
    const restored = trace.reduce<import("../types").SessionPhase[]>(
      (acc, t) => mergeSkips(acc, t.phase as import("../types").SessionPhase), []);
    expect(restored).toEqual(["research", "leads"]);
  });
});

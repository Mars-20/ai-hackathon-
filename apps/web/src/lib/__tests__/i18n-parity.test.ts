import { describe, it, expect } from "vitest";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";

const enP = (en as { validate: { phases: Record<string, string> } }).validate.phases;
const arP = (ar as { validate: { phases: Record<string, string> } }).validate.phases;

describe("validate.phases parity", () => {
  it("has identical key sets", () => {
    expect(Object.keys(arP).sort()).toEqual(Object.keys(enP).sort());
  });
  it("has the skipped label", () => {
    expect(enP.skipped).toBe("Skipped for this run");
    expect(arP.skipped).toBe("متخطّى في هذه الجولة");
  });
});

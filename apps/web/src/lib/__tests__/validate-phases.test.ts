import { describe, it, expect } from "vitest";
import { computePhaseStatuses, PIPELINE_PHASES } from "../validate-phases";

describe("PIPELINE_PHASES", () => {
  it("lists all 11 displayed phases in workflow order", () => {
    expect(PIPELINE_PHASES).toHaveLength(11);
    expect(PIPELINE_PHASES[0]).toBe("clarification_needed");
    expect(PIPELINE_PHASES[1]).toBe("intake");
    expect(PIPELINE_PHASES[10]).toBe("investor_readiness");
  });
});

describe("computePhaseStatuses", () => {
  it("shows clarification as the active pre-intake phase when requested", () => {
    const s = computePhaseStatuses("clarification_needed", []);
    expect(s.clarification_needed).toBe("active");
    expect(s.intake).toBe("pending");
  });

  it("marks phases before active as done, active as active, rest pending", () => {
    const s = computePhaseStatuses("evidence", []);
    expect(s.intake).toBe("done");
    expect(s.evidence).toBe("active");
    expect(s.investor_readiness).toBe("pending");
  });

  it("reports skipped phases regardless of position", () => {
    const s = computePhaseStatuses("evidence", ["leads", "research"]);
    expect(s.leads).toBe("skipped");
    expect(s.research).toBe("skipped");
    expect(s.mapping).toBe("done");
  });

  it("skipped wins over done for earlier phases", () => {
    const s = computePhaseStatuses("memo", ["research"]);
    expect(s.research).toBe("skipped");
  });

  it("active beats skipped if a phase is both (stale skip frame)", () => {
    const s = computePhaseStatuses("research", ["research"]);
    expect(s.research).toBe("active");
  });

  it("terminal done marks every phase done", () => {
    const s = computePhaseStatuses("done", []);
    expect(s.intake).toBe("done");
    expect(s.investor_readiness).toBe("done");
  });

  it("idle leaves every phase pending", () => {
    const s = computePhaseStatuses("idle", []);
    expect(s.intake).toBe("pending");
    expect(s.evidence).toBe("pending");
  });
});

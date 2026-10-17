import { describe, it, expect } from "vitest";
import { computePhaseStatuses, PIPELINE_PHASES } from "../validate-phases";

describe("PIPELINE_PHASES", () => {
  it("lists all 10 phases in workflow order", () => {
    expect(PIPELINE_PHASES).toHaveLength(10);
    expect(PIPELINE_PHASES[0]).toBe("intake");
    expect(PIPELINE_PHASES[9]).toBe("investor_readiness");
  });
});

describe("computePhaseStatuses", () => {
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

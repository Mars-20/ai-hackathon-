import type { SessionPhase } from "./types";

export const PIPELINE_PHASES = [
  "clarification_needed", "intake", "mapping", "icp_sizing", "research", "experiment",
  "leads", "evidence", "verifying", "memo", "investor_readiness",
] as const satisfies readonly SessionPhase[];

export type PipelinePhase = (typeof PIPELINE_PHASES)[number];
export type PhaseStatus = "done" | "active" | "skipped" | "pending";

export function computePhaseStatuses(
  active: SessionPhase,
  skipped: readonly SessionPhase[],
): Record<PipelinePhase, PhaseStatus> {
  const skipSet = new Set(skipped);
  const activeIdx = PIPELINE_PHASES.indexOf(active as PipelinePhase);
  const out = {} as Record<PipelinePhase, PhaseStatus>;
  PIPELINE_PHASES.forEach((phase, i) => {
    if (phase === active) out[phase] = "active";
    else if (skipSet.has(phase)) out[phase] = "skipped";
    else if (activeIdx === -1 && (active === "done" || active === "error"))
      out[phase] = "done";
    else if (activeIdx >= 0 && i < activeIdx) out[phase] = "done";
    else out[phase] = "pending";
  });
  return out;
}

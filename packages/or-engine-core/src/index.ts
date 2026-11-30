export { VerificationError, verifySolveResult } from "./verifier.ts";
export {
  buildLpReport,
  renderLpReportSummary,
  verifyReportFacts,
  type LpAnalysisInput,
  type LpDecisionReport,
  type LpDualSummary,
  type LpReportFact,
  type LpSensitivitySweep,
} from "./lp-report.ts";
export {
  evaluateAc5RelaxationGate,
  evaluateAc6SensitivityGate,
  resolveScenarioSpec,
  type Ac5RelaxationResult,
  type Ac6SensitivityGateResult,
  type InputSensitivityClassification,
  type ResolvedScenarioResult,
  type ScenarioDiffEntry,
} from "./scenarios-sensitivity.ts";
export type {
  ModelVerificationPolicy,
  OptimalityEvidence,
  SolveRequestLike,
  VerificationIssue,
  VerificationResult,
  VerifiedSolution,
  VerifiableProblemSpec,
} from "./types.ts";


import type {
  AllocationLpProblemSpec,
  McdaWsmProblemSpec,
  PortfolioMipProblemSpec,
  SolverStatus,
} from "@ai-os/or-contracts";

export type VerifiableProblemSpec =
  | AllocationLpProblemSpec
  | PortfolioMipProblemSpec
  | McdaWsmProblemSpec;

export interface ModelVerificationPolicy {
  family: VerifiableProblemSpec["family"];
  modelKey: string;
  modelVersion: string;
  solverProfileDigest: string;
  /** Per-model tolerances. These are supplied from the trusted server registry. */
  absoluteTolerance: number;
  relativeTolerance: number;
  integralityTolerance: number;
  tieTolerance: number;
  maxMagnitude: number;
  displayDecimals: number;
  /** How the model registry wants a nonzero absolute gap when the incumbent is zero. */
  zeroObjectiveGapPolicy: "absolute" | "reject_nonzero_gap";
  /** Required for WSM; this must be bound to the trusted model/version, never client input. */
  wsmNormalizationVersion?: "wsm-normalization.v1";
}

export interface SolveRequestLike {
  schema_version: "or.solve-request.v1";
  request_id: string;
  spec_digest: string;
  confirmation: {
    digest: string;
    spec_version: number;
    assumption_ids: string[];
    scenario_ids: string[];
  };
  model: { key: string; version: string; solver_profile_digest: string };
  limits: {
    deadline_ms: number;
    max_magnitude: number;
    max_variables: number;
    max_constraints: number;
    seed: number;
  };
  problem_spec: VerifiableProblemSpec;
}

export interface VerificationIssue {
  code: string;
  path: string;
}

export interface OptimalityEvidence {
  solverStatus: SolverStatus;
  incumbentObjective?: number;
  bestBound?: number;
  relativeGap?: number;
  statement: "solver_claim_only" | "not_applicable";
}

export interface VerifiedSolution {
  requestId: string;
  problemId: string;
  family: VerifiableProblemSpec["family"];
  specDigest: string;
  confirmationDigest: string;
  solverProfileDigest: string;
  solverModel: { key: string; version: string };
  solverStatus: SolverStatus;
  feasibility: "verified";
  optimality: OptimalityEvidence;
  /** Full precision values independently recomputed from the confirmed spec. */
  verifiedValues: unknown;
  /** Deterministically rounded presentation values, rechecked for feasibility/order. */
  display: unknown;
  runScope: { kind: "base" };
}

export type VerificationResult =
  | { kind: "verified"; solution: VerifiedSolution }
  | {
      kind: "no_solution";
      requestId: string;
      problemId: string;
      family: VerifiableProblemSpec["family"];
      solverStatus: SolverStatus;
      optimality: OptimalityEvidence;
    };

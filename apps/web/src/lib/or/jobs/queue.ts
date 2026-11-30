import {
  confirmationDigest,
  type ProblemSpec,
} from "@ai-os/or-contracts";
import type {
  ModelVerificationPolicy,
  SolveRequestLike,
} from "@ai-os/or-engine-core";

export interface AsyncAdmissionThresholds {
  syncMaxVariables: number;
  syncMaxConstraints: number;
}

export const DEFAULT_ASYNC_THRESHOLDS: AsyncAdmissionThresholds = {
  syncMaxVariables: 100,
  syncMaxConstraints: 250,
};

export function shouldEnqueueAsync(
  counts: { variables: number; constraints: number },
  thresholds: AsyncAdmissionThresholds = DEFAULT_ASYNC_THRESHOLDS,
): boolean {
  return (
    counts.variables > thresholds.syncMaxVariables ||
    counts.constraints > thresholds.syncMaxConstraints
  );
}

export interface AsyncJobContext {
  workspace_id: string;
  attempt_id: string;
  input_digest: string;
  fence_generation: number;
  request_id: string;
  spec_digest: string;
  spec_version: number;
  canonical_spec: ProblemSpec;
  model: {
    key: string;
    version: string;
    solver_profile_digest: string;
  };
  policy: ModelVerificationPolicy & {
    maxVariables: number;
    maxConstraints: number;
    deadlineMs: number;
  };
}

export function buildSolveRequestFromAsyncContext(
  ctx: AsyncJobContext,
): SolveRequestLike {
  const assumption_ids = ctx.canonical_spec.assumptions.map((a) => a.id).sort();
  const scenario_ids: string[] = [];
  const digest = confirmationDigest({
    spec_digest: ctx.spec_digest,
    spec_version: ctx.spec_version,
    model_key: ctx.model.key,
    model_version: ctx.model.version,
    assumption_ids,
    scenario_ids,
  });
  return {
    schema_version: "or.solve-request.v1",
    request_id: ctx.request_id,
    spec_digest: ctx.spec_digest,
    confirmation: {
      digest,
      spec_version: ctx.spec_version,
      assumption_ids,
      scenario_ids,
    },
    model: ctx.model,
    limits: {
      deadline_ms: ctx.policy.deadlineMs,
      max_variables: ctx.policy.maxVariables,
      max_constraints: ctx.policy.maxConstraints,
      max_magnitude: ctx.policy.maxMagnitude,
      seed: 23,
    },
    problem_spec: ctx.canonical_spec,
  };
}

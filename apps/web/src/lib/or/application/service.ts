import { randomUUID } from "node:crypto";
import { getOrFeatureFlags, isOrFamilyEnabled } from "../feature-flags";
import {
  canonicalDigest,
  confirmationDigest,
  problemSpecDigest,
  validateProblemSpec,
  validateSolveRequest,
  type ProblemSpec,
} from "@ai-os/or-contracts";
import {
  verifySolveResult,
  type SolveRequestLike,
  type VerificationResult,
} from "@ai-os/or-engine-core";
import { z } from "zod";
import { allowed, commands, modelSchema, OrError, unwrap } from "./protocol";

export interface Scope {
  workspace: string;
  actor: string;
  role: string;
}
export interface Store {
  call(
    scope: Scope,
    operation: string,
    data: Record<string, unknown>,
  ): Promise<unknown>;
}
export interface Solver {
  solve(request: SolveRequestLike): Promise<unknown>;
}
type Model = z.infer<typeof modelSchema>;

function countSpecDimensions(spec: ProblemSpec): {
  variables: number;
  constraints: number;
} {
  if (spec.family === "allocation_lp") {
    return {
      variables: spec.model.variables.length,
      constraints: spec.model.constraints.length,
    };
  }
  if (spec.family === "portfolio_mip") {
    return {
      variables: spec.model.alternatives.length,
      constraints: spec.model.resource_constraints.length,
    };
  }
  return {
    variables: spec.model.alternatives.length,
    constraints: spec.model.criteria.length,
  };
}

function prepare(specInput: unknown, version: number, policy: Model) {
  const validated = validateProblemSpec(specInput);
  if (!validated.success) throw new OrError(400, "INVALID_SPEC");
  const spec = validated.data;
  if (spec.family !== policy.family)
    throw new OrError(400, "UNSUPPORTED_MODEL");
  // Scenario resolution is a separate contract. Do not send a base solve for a requested scenario.
  if (spec.scenarios.length)
    throw new OrError(400, "SCENARIO_RESOLUTION_REQUIRED");
  const dims = countSpecDimensions(spec);
  if (
    dims.variables > policy.maxVariables ||
    dims.constraints > policy.maxConstraints
  )
    throw new OrError(400, "UNSUPPORTED_SIZE");
  const spec_digest = problemSpecDigest(spec);
  const model = {
    key: policy.modelKey,
    version: policy.modelVersion,
    solver_profile_digest: policy.solverProfileDigest,
  };
  const assumption_ids = spec.assumptions.map((a) => a.id).sort();
  const scenario_ids: string[] = [];
  const digest = confirmationDigest({
    spec_digest,
    spec_version: version,
    model_key: model.key,
    model_version: model.version,
    assumption_ids,
    scenario_ids,
  });
  const request: SolveRequestLike = {
    schema_version: "or.solve-request.v1",
    request_id: randomUUID(),
    spec_digest,
    confirmation: {
      digest,
      spec_version: version,
      assumption_ids,
      scenario_ids,
    },
    model,
    limits: {
      deadline_ms: policy.deadlineMs,
      max_magnitude: policy.maxMagnitude,
      max_variables: policy.maxVariables,
      max_constraints: policy.maxConstraints,
      seed: 23,
    },
    problem_spec: spec,
  };
  if (!validateSolveRequest(request).success)
    throw new OrError(400, "INVALID_INPUT");
  return request;
}

export async function execute(
  scope: Scope,
  input: unknown,
  store: Store,
  solver: Solver,
) {
  const parsed = commands.safeParse(input);
  if (!parsed.success) throw new OrError(400, "INVALID_COMMAND");
  const cmd = parsed.data;
  if (!allowed(scope.role, cmd.action))
    throw new OrError(403, "NOT_AUTHORIZED");
  const call = async (op: string, data: Record<string, unknown>) =>
    unwrap(await store.call(scope, op, data));
  switch (cmd.action) {
    case "draft": {
      if (!Object.values(getOrFeatureFlags()).some(Boolean))
        throw new OrError(403, "FEATURE_DISABLED");
      return call("draft", cmd);
    }
    case "revise":
    case "run":
    case "read":
    case "cancel":
      return call(cmd.action, cmd);
    case "decision":
      return call("decision", {
        ...cmd,
        decision_digest: canonicalDigest({
          run_id: cmd.run_id,
          report_digest: cmd.report_digest,
          decision: cmd.decision,
          actor: scope.actor,
        }),
      });
    case "complete": {
      const spec = validateProblemSpec(cmd.spec);
      if (!spec.success) throw new OrError(400, "INVALID_SPEC");
      if (!isOrFamilyEnabled(spec.data.family))
        throw new OrError(403, "FEATURE_DISABLED");
      return call("complete", {
        ...cmd,
        spec_digest: problemSpecDigest(spec.data),
      });
    }
  }
  const ref = { draft_id: cmd.draft_id, version: cmd.version };
  const draft = await call("load", ref);
  if (draft.version !== cmd.version || draft.id !== cmd.draft_id)
    throw new OrError(409, "STALE_VERSION");
  const expectedState =
    cmd.action === "select"
      ? "complete"
      : cmd.action === "confirm"
        ? "selected"
        : "confirmed";
  if (draft.state !== expectedState) throw new OrError(409, "STALE_VERSION");
  if (cmd.action === "solve" && draft.confirmed_by !== scope.actor)
    throw new OrError(403, "NOT_AUTHORIZED");
  const lookup = modelSchema.safeParse(
    await call("model", {
      for_replay: cmd.action === "solve",
      model_key:
        cmd.action === "select"
          ? cmd.model_key
          : typeof draft.model === "object" &&
              draft.model !== null &&
              "key" in draft.model
            ? (draft.model as { key?: unknown }).key
            : undefined,
      family:
        typeof draft.spec === "object" &&
        draft.spec !== null &&
        "family" in draft.spec
          ? (draft.spec as { family?: unknown }).family
          : undefined,
    }),
  );
  if (!lookup.success) throw new OrError(403, "MODEL_NOT_APPROVED");
  const policy = lookup.data;
  if (!isOrFamilyEnabled(policy.family))
    throw new OrError(403, "FEATURE_DISABLED");
  const request = prepare(draft.spec, cmd.version, policy);
  if (draft.spec_digest !== request.spec_digest)
    throw new OrError(409, "STALE_VERSION");
  const binding = {
    ...ref,
    spec_digest: request.spec_digest,
    model: request.model,
    confirmation: request.confirmation,
  };
  if (cmd.action === "select") return call("select", binding);
  if (
    cmd.digest !== request.confirmation.digest ||
    canonicalDigest(draft.model) !== canonicalDigest(request.model)
  )
    throw new OrError(409, "STALE_VERSION");
  if (cmd.action === "confirm") return call("confirm", binding);
  if (
    canonicalDigest(draft.confirmation) !==
    canonicalDigest(request.confirmation)
  )
    throw new OrError(409, "STALE_VERSION");
  const key = canonicalDigest({
    workspace_id: scope.workspace,
    spec_digest: request.spec_digest,
    model: request.model,
    seed: request.limits.seed,
    run_generation: cmd.version,
    confirmation_digest: cmd.digest,
  });
  const attempt = randomUUID();
  const admission = await call("admit", {
    ...binding,
    attempt_id: attempt,
    key,
    idempotency_key: cmd.idempotency_key,
    payload_digest: canonicalDigest({
      ...ref,
      confirmation_digest: cmd.digest,
      canonical_key: key,
    }),
  });
  if (
    admission.status === "duplicate" &&
    z.uuid().safeParse(admission.run_id).success
  )
    return call("run", { run_id: admission.run_id });
  if (
    admission.status !== "accepted" ||
    !z.uuid().safeParse(admission.run_id).success ||
    !z.number().int().nonnegative().safeParse(admission.generation).success
  )
    throw new OrError(503, "INVALID_ADMISSION");
  const fence = {
    run_id: admission.run_id,
    attempt_id: attempt,
    key,
    generation: admission.generation,
  };
  let report: VerificationResult | null = null;
  let response: unknown;
  let status: string;
  let failure: OrError | undefined;
  try {
    response = await solver.solve(request);
    try {
      report = verifySolveResult(request, response, policy);
    } catch {
      throw new OrError(502, "VERIFICATION_FAILED");
    }
    status =
      report.kind === "verified"
        ? report.solution.solverStatus
        : report.solverStatus;
  } catch (error) {
    failure =
      error instanceof OrError ? error : new OrError(503, "SOLVER_UNAVAILABLE");
    status =
      failure.code === "VERIFICATION_FAILED"
        ? "VERIFICATION_FAILED"
        : "SERVICE_ERROR";
    response = { error: failure.code };
  }
  const stored = await call("finish", {
    ...fence,
    status,
    response,
    response_digest: canonicalDigest(response),
    report,
    report_digest: report ? canonicalDigest(report) : null,
  });
  if (failure) throw failure;
  return stored;
}

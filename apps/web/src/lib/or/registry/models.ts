import type { ProblemFamily } from "@ai-os/or-contracts";
import type { OrFeatureFlags } from "../feature-flags";
import { OrError } from "../application/protocol";

export const WHITELISTED_MODEL_CODES = new Set([
  "allocation_lp_default",
  "portfolio_mip_default",
  "mcda_wsm_default",
]);

export type ModelLifecycleState =
  | "draft"
  | "approved"
  | "canary"
  | "active"
  | "disabled"
  | "rolled_back";

export interface ModelRegistryEntry {
  model_key: string;
  model_version: string;
  family: ProblemFamily;
  state: ModelLifecycleState;
  selector_rule_version: string;
  golden_set_version: string | null;
  golden_passed: boolean;
  reviewer_id: string | null;
  approved_by: string | null;
  known_restrictions: string[];
}

const ALLOWED_TRANSITIONS: Record<ModelLifecycleState, ModelLifecycleState[]> = {
  draft: ["approved"],
  approved: ["canary", "active", "disabled"],
  canary: ["active", "rolled_back", "disabled"],
  active: ["disabled", "rolled_back"],
  disabled: ["approved"],
  rolled_back: [],
};

export function transitionModelState(params: {
  entry: ModelRegistryEntry;
  target: ModelLifecycleState;
  actorId: string;
  isAdmin: boolean;
}): ModelRegistryEntry {
  if (!params.isAdmin) {
    throw new OrError(403, "ADMIN_REQUIRED");
  }
  if (!WHITELISTED_MODEL_CODES.has(params.entry.model_key)) {
    throw new OrError(400, "UNWHITELISTED_MODEL");
  }
  const allowed = ALLOWED_TRANSITIONS[params.entry.state];
  if (!allowed.includes(params.target)) {
    throw new OrError(409, "INVALID_MODEL_TRANSITION");
  }
  if (
    (params.target === "approved" || params.target === "canary" || params.target === "active") &&
    (!params.entry.golden_passed || !params.entry.golden_set_version)
  ) {
    throw new OrError(409, "GOLDEN_EVIDENCE_REQUIRED");
  }
  if (params.target === "approved" && params.entry.reviewer_id === params.actorId) {
    throw new OrError(403, "SEPARATE_REVIEWER_REQUIRED");
  }
  return {
    ...params.entry,
    state: params.target,
    approved_by: params.target === "approved" ? params.actorId : params.entry.approved_by,
  };
}

export function selectModelForFamily(params: {
  family: ProblemFamily;
  entries: ModelRegistryEntry[];
  flags: OrFeatureFlags;
}): ModelRegistryEntry {
  if (!params.flags[params.family]) {
    throw new OrError(403, "FEATURE_DISABLED");
  }
  const candidates = params.entries.filter(
    (e) =>
      e.family === params.family &&
      WHITELISTED_MODEL_CODES.has(e.model_key) &&
      (e.state === "active" || e.state === "approved") &&
      e.golden_passed,
  );
  const active = candidates.find((e) => e.state === "active") ?? candidates[0];
  if (!active) {
    throw new OrError(403, "MODEL_NOT_APPROVED");
  }
  return active;
}

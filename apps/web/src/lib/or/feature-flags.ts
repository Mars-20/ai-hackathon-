import type { ProblemFamily } from "@ai-os/or-contracts";

export interface OrFeatureFlags {
  allocation_lp: boolean;
  portfolio_mip: boolean;
  mcda_wsm: boolean;
}

export function getOrFeatureFlags(
  env: Record<string, string | undefined> = process.env,
): OrFeatureFlags {
  return {
    allocation_lp: env.OR_LP_ENABLED === "true",
    portfolio_mip: env.OR_MIP_ENABLED === "true",
    mcda_wsm: env.OR_WSM_ENABLED === "true",
  };
}

export function isOrFamilyEnabled(
  family: ProblemFamily,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const flags = getOrFeatureFlags(env);
  return flags[family];
}

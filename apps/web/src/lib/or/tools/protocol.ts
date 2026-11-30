import { z } from "zod";
import type { ProblemFamily } from "@ai-os/or-contracts";
import { getOrFeatureFlags, isOrFamilyEnabled } from "../feature-flags";
import {
  allowed,
  commands,
  FAMILY_DEFAULT_MODEL_KEY,
  OrError,
} from "../application/protocol";
import { execute, type Scope, type Solver, type Store } from "../application/service";

export const OrToolCommandSchema = z.discriminatedUnion("tool", [
  z.strictObject({
    tool: z.literal("list_capabilities"),
  }),
  z.strictObject({
    tool: z.literal("next_question"),
    family: z.enum(["allocation_lp", "portfolio_mip", "mcda_wsm"]),
    draft: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    tool: z.literal("execute_command"),
    family: z.enum(["allocation_lp", "portfolio_mip", "mcda_wsm"]),
    command: z.record(z.string(), z.unknown()),
  }),
]);

export type OrToolCommand = z.infer<typeof OrToolCommandSchema>;

export interface OrClarificationQuestion {
  field: string;
  prompt_key: string;
}

const VALID_ROLES = new Set(["viewer", "member", "manager", "admin", "owner"]);

export function parseAndAuthorizeToolCommand(
  role: string | null,
  rawBody: unknown,
): OrToolCommand {
  if (!role || !VALID_ROLES.has(role)) {
    throw new OrError(403, "NOT_AUTHORIZED");
  }
  const parsed = OrToolCommandSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new OrError(400, "INVALID_TOOL_COMMAND");
  }
  const cmd = parsed.data;
  if (cmd.tool === "list_capabilities") {
    return cmd;
  }
  if (cmd.tool === "next_question") {
    if (role === "viewer") {
      throw new OrError(403, "NOT_AUTHORIZED");
    }
    return cmd;
  }
  const syncParsed = commands.safeParse(cmd.command);
  if (!syncParsed.success) {
    throw new OrError(400, "INVALID_COMMAND");
  }
  const syncCmd = syncParsed.data;
  if (!allowed(role, syncCmd.action)) {
    throw new OrError(403, "NOT_AUTHORIZED");
  }
  if (
    syncCmd.action === "select" &&
    syncCmd.model_key !== FAMILY_DEFAULT_MODEL_KEY[cmd.family]
  ) {
    throw new OrError(400, "UNSUPPORTED_MODEL");
  }
  if (
    syncCmd.action === "complete" &&
    typeof syncCmd.spec === "object" &&
    syncCmd.spec !== null &&
    "family" in syncCmd.spec &&
    (syncCmd.spec as { family?: unknown }).family !== cmd.family
  ) {
    throw new OrError(400, "UNSUPPORTED_MODEL");
  }
  return cmd;
}

export function pickNextClarificationQuestion(
  family: ProblemFamily,
  draft: Record<string, unknown>,
): OrClarificationQuestion | null {
  if (!draft.problem_id) {
    return { field: "problem_id", prompt_key: "or.questions.problemId" };
  }
  const model = draft.model as Record<string, unknown> | undefined;
  if (!model || typeof model !== "object") {
    return { field: "model", prompt_key: "or.questions.model" };
  }
  if (family === "allocation_lp") {
    const vars = model.variables as unknown[] | undefined;
    if (!Array.isArray(vars) || vars.length === 0) {
      return { field: "model.variables", prompt_key: "or.questions.variables" };
    }
    const obj = model.objective as Record<string, unknown> | undefined;
    if (!obj || !Array.isArray(obj.terms) || obj.terms.length === 0) {
      return { field: "model.objective", prompt_key: "or.questions.objective" };
    }
  } else if (family === "portfolio_mip") {
    const alts = model.alternatives as unknown[] | undefined;
    if (!Array.isArray(alts) || alts.length === 0) {
      return { field: "model.alternatives", prompt_key: "or.questions.model" };
    }
  } else {
    const criteria = model.criteria as unknown[] | undefined;
    const alts = model.alternatives as unknown[] | undefined;
    if (
      !Array.isArray(criteria) ||
      criteria.length === 0 ||
      !Array.isArray(alts) ||
      alts.length < 2
    ) {
      return { field: "model.criteria", prompt_key: "or.questions.model" };
    }
  }
  if (!Array.isArray(draft.assumptions) || draft.assumptions.length === 0) {
    return { field: "assumptions", prompt_key: "or.questions.assumptions" };
  }
  return null;
}

export async function handleOrToolRequest(
  scope: Scope,
  rawBody: unknown,
  store: Store,
  solver: Solver,
  env: Record<string, string | undefined> = process.env,
): Promise<unknown> {
  const cmd = parseAndAuthorizeToolCommand(scope.role, rawBody);
  if (cmd.tool === "list_capabilities") {
    return {
      schema_version: "or.tools.capabilities.v1",
      workspace_id: scope.workspace,
      role: scope.role,
      flags: getOrFeatureFlags(env),
      hermas_dependency: false,
    };
  }
  if (!isOrFamilyEnabled(cmd.family, env)) {
    throw new OrError(403, "FEATURE_DISABLED");
  }
  if (cmd.tool === "next_question") {
    const next = pickNextClarificationQuestion(cmd.family, cmd.draft);
    return {
      schema_version: "or.tools.question.v1",
      family: cmd.family,
      question: next,
      complete: next === null,
    };
  }
  return execute(scope, cmd.command, store, solver);
}

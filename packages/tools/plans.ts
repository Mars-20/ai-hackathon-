// Unified Tools Gateway — plans executors (spec v3 §5).
// Pure logic fns (db: GuardDb, userId: string, args) — NO @/ imports, NO
// call sites here (http.ts branches that CALL these land in Task 6a/6b).
//
// Thin ownership-checked writes mirroring @/lib/experiments DAL semantics
// (never imported — repo layering is app→package only). update_experiment
// is NOT wrapped here: it never executes from chat (persists PROPOSED_ACTION
// + needs_confirm; only confirmToolRow executes — Task 6b owns that path).
import type { GuardDb } from "./tool-guard.ts";

export type PlansToolCode = "NOT_FOUND" | "NO_WORKSPACE";

/** Deterministic tool failure: caller renders a deterministic error card. */
export class PlansToolError extends Error {
  readonly code: PlansToolCode;
  constructor(code: PlansToolCode, message: string) {
    super(message);
    this.name = "PlansToolError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Workspace membership for writes (startups.workspace_id is NOT NULL for
 * new rows — 0008 enforces it; legacy NULL rows are never written to here).
 * Returns the first joined workspace; throws NO_WORKSPACE when none.
 */
async function workspaceIdFor(db: GuardDb, userId: string): Promise<string> {
  const { data, error } = await db
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", userId)
    .all();
  if (error) throw error;
  if (Array.isArray(data)) {
    for (const m of data) {
      if (isRecord(m) && typeof m.workspace_id === "string") return m.workspace_id;
    }
  }
  throw new PlansToolError("NO_WORKSPACE", "no workspace membership for user");
}

/** Ownership check mirroring experiments.ts assertOwnsStartup (owner match
 * on the startup row; workspace fallback matches the export-route gate). */
async function assertWritableStartup(
  db: GuardDb,
  userId: string,
  startupId: string
): Promise<{ id: string; workspace_id: string }> {
  const { data, error } = await db
    .from("startups")
    .select("id,owner_id,workspace_id")
    .eq("id", startupId)
    .maybeSingle();
  if (error) throw error;
  if (isRecord(data) && typeof data.id === "string" && data.owner_id === userId) {
    return {
      id: data.id,
      workspace_id: typeof data.workspace_id === "string" ? data.workspace_id : "",
    };
  }
  throw new PlansToolError("NOT_FOUND", `startup not found: ${startupId}`);
}

export interface CreateExperimentArgs {
  startup_id: string;
  assumption_id?: string | null;
  type: string;
  design: unknown;
  /** Model-proposed value is IGNORED — server forces draft (spec §5). */
  status?: string;
}

/**
 * create_experiment (L1 additive, auto-executes): MUST overwrite status to
 * "draft" before insert (approved-at-birth rows can never be undone per
 * deleteExperiment NOT_DRAFT) + trace verification {status_forced_draft,
 * requested} via the service-role client. Executes immediately →
 * {id} (+ Undo draft-only, owned by the Task 6b http path).
 */
export async function createExperiment(
  db: GuardDb,
  userId: string,
  args: CreateExperimentArgs
): Promise<{ id: string }> {
  const startup = await assertWritableStartup(db, userId, args.startup_id);
  const workspace_id =
    startup.workspace_id.length > 0 ? startup.workspace_id : await workspaceIdFor(db, userId);
  const requested: string | null = typeof args.status === "string" ? args.status : null;

  const { data, error } = await db
    .from("experiments")
    .insert({
      startup_id: startup.id,
      workspace_id,
      assumption_id: args.assumption_id ?? null,
      type: args.type,
      design: args.design,
      status: "draft",
    })
    .single();
  if (error) throw error;
  if (!isRecord(data) || typeof data.id !== "string") {
    throw new Error("experiments insert returned an unexpected shape");
  }

  const { error: traceError } = await db
    .from("trace_events")
    .insert({
      startup_id: startup.id,
      workspace_id,
      actor: "tool",
      event_type: "verification",
      payload: { status_forced_draft: true, requested },
    })
    .single();
  if (traceError) throw traceError;
  return { id: data.id };
}

export interface RunValidationArgs {
  idea: string;
  uploaded_data?: unknown;
}

/**
 * run_validation (L1 additive, auto-executes — a WRITE: INSERTs startups,
 * classified plans_write, never reports/L0). Seeds the startup row the agent
 * intake / chat validation pipeline then reads.
 *
 * v1 limitation (documented): uploaded_data is accepted by the contract but
 * NOT persisted (startups has no carrier column) — dropping it silently
 * would lie, so the limitation is stated here for the Task 6a/8 wirer to
 * surface or store. name takes the idea head (NOT NULL column); the full
 * idea becomes one_liner.
 */
export async function runValidation(
  db: GuardDb,
  userId: string,
  args: RunValidationArgs
): Promise<{ startup_id: string }> {
  const workspace_id = await workspaceIdFor(db, userId);
  const idea = args.idea;
  const { data, error } = await db
    .from("startups")
    .insert({
      owner_id: userId,
      workspace_id,
      name: idea.slice(0, 80),
      one_liner: idea,
      domain: "",
      stage: "idea",
    })
    .single();
  if (error) throw error;
  if (!isRecord(data) || typeof data.id !== "string") {
    throw new Error("startups insert returned an unexpected shape");
  }
  return { startup_id: data.id };
}

const PRODUCTION_PROJECT_REF = "qgolznxdfokbggsdmxlu";

/**
 * Destructive Supabase E2E suites create disposable Auth users and seed rows.
 * Require an explicit project allowlist and two deliberate opt-ins for the
 * production project so a developer's .env.local cannot make a normal E2E run
 * write to a real database by accident.
 */
export function getSupabaseE2ESkipReason(
  supabaseUrl: string,
  serviceKey: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!supabaseUrl || !serviceKey) {
    return "Requires Supabase service credentials; CI runs the unauthenticated smoke suite.";
  }

  let projectRef: string;
  try {
    projectRef = new URL(supabaseUrl).hostname.split(".")[0] ?? "";
  } catch {
    return "Supabase URL is invalid; refusing a database-writing E2E run.";
  }

  if (!projectRef || env.E2E_SUPABASE_PROJECT_REF !== projectRef) {
    return "Set E2E_SUPABASE_PROJECT_REF to the exact Supabase project ref before database-writing E2E tests.";
  }
  if (env.E2E_ALLOW_SUPABASE_WRITES !== "true") {
    return "Database-writing E2E tests are opt-in; set E2E_ALLOW_SUPABASE_WRITES=true after reviewing the target project.";
  }
  if (
    projectRef === PRODUCTION_PROJECT_REF &&
    env.E2E_ALLOW_PRODUCTION_WRITES !== "true"
  ) {
    return "Production Supabase E2E writes require E2E_ALLOW_PRODUCTION_WRITES=true as a separate opt-in.";
  }

  return null;
}

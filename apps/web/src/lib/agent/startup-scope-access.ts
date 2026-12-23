import "server-only";

import { createServiceRoleClient } from "@/lib/supabase/server";
import type { createServerSupabaseClient } from "@/lib/supabase/server";
import { FALLBACK_STARTUP_ID, FALLBACK_WORKSPACE_ID } from "./ui-adapter";

type UserSupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/**
 * Authorize a workspace/startup pair before using the service-role-backed
 * CompanyContextService. The two UI sentinel IDs have no persisted tenant
 * scope and are kept available for standalone generation requests.
 */
export async function authorizeStartupScope(
  userClient: UserSupabaseClient,
  userId: string,
  workspaceId: string,
  startupId: string,
): Promise<boolean> {
  const isFallbackWorkspace = workspaceId === FALLBACK_WORKSPACE_ID;
  const isFallbackStartup = startupId === FALLBACK_STARTUP_ID;
  if (isFallbackWorkspace || isFallbackStartup) {
    return isFallbackWorkspace && isFallbackStartup;
  }

  try {
    const admin = createServiceRoleClient();
    const { data: startup, error: startupError } = await admin
      .from("startups")
      .select("id, workspace_id, owner_id")
      .eq("id", startupId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (startupError || !startup) return false;
    if (startup.owner_id === userId) return true;

    const { data: membership, error: membershipError } = await userClient
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .maybeSingle();

    return (
      !membershipError &&
      !!membership &&
      ["owner", "admin", "manager", "member"].includes(membership.role)
    );
  } catch {
    // Deny access when authorization cannot be established.
    return false;
  }
}

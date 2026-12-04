/**
 * Skill Registry — Workspace-level skill pack enablement checks
 * 
 * Guards skill routes to ensure they're enabled for the requesting workspace.
 * Called by skill-specific API routes (decision-compass, media-360, real-estate, tax-relief).
 */

import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export interface SkillCheckResult {
  enabled: boolean;
  reason?: string; // if disabled, why?
}

/**
 * Check if a skill pack is enabled for a workspace
 * 
 * @param workspaceId - Workspace UUID
 * @param skillName - Skill pack identifier (e.g., 'decision-compass', 'media-360')
 * @returns { enabled, reason? } - enabled=false includes a user-facing reason
 */
export async function checkSkillEnabled(
  workspaceId: string,
  skillName: string
): Promise<SkillCheckResult> {
  if (!supabaseUrl || !supabaseKey) {
    console.warn("[skill-registry] Supabase not configured — allowing skill");
    return { enabled: true }; // fail-open during dev setup
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const { data, error } = await supabase
      .from("workspace_enabled_skills")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("skill_name", skillName)
      .maybeSingle();

    if (error) {
      console.error(`[skill-registry] DB error checking ${skillName} for ${workspaceId}:`, error);
      return { enabled: true }; // fail-open on DB error — don't block legitimate requests
    }

    if (!data) {
      return {
        enabled: false,
        reason: `The ${skillName} skill pack is not enabled for your workspace. Visit Settings → Skills to enable it.`,
      };
    }

    return { enabled: true };
  } catch (err) {
    console.error(`[skill-registry] Exception checking ${skillName}:`, err);
    return { enabled: true }; // fail-open
  }
}

/**
 * Enable a skill pack for a workspace
 * 
 * @param workspaceId - Workspace UUID
 * @param skillName - Skill pack identifier
 * @param userId - User who enabled it (for audit trail)
 * @param autoSuggested - Was this auto-suggested vs manually enabled?
 * @param suggestedReason - Why was it suggested (domain match, etc.)
 */
export async function enableSkill(
  workspaceId: string,
  skillName: string,
  userId?: string,
  autoSuggested: boolean = false,
  suggestedReason?: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabaseUrl || !supabaseKey) {
    return { success: false, error: "Supabase not configured" };
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const { error } = await supabase.from("workspace_enabled_skills").insert({
      workspace_id: workspaceId,
      skill_name: skillName,
      enabled_by: userId,
      auto_suggested: autoSuggested,
      suggested_reason: suggestedReason,
    });

    if (error) {
      // Handle unique constraint violation (already enabled)
      if (error.code === "23505") {
        return { success: true }; // already enabled = success
      }
      console.error(`[skill-registry] Error enabling ${skillName}:`, error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err) {
    console.error(`[skill-registry] Exception enabling ${skillName}:`, err);
    return { success: false, error: String(err) };
  }
}

/**
 * Disable a skill pack for a workspace
 */
export async function disableSkill(
  workspaceId: string,
  skillName: string
): Promise<{ success: boolean; error?: string }> {
  if (!supabaseUrl || !supabaseKey) {
    return { success: false, error: "Supabase not configured" };
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const { error } = await supabase
      .from("workspace_enabled_skills")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("skill_name", skillName);

    if (error) {
      console.error(`[skill-registry] Error disabling ${skillName}:`, error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err) {
    console.error(`[skill-registry] Exception disabling ${skillName}:`, err);
    return { success: false, error: String(err) };
  }
}

/**
 * Get all enabled skills for a workspace
 */
export async function getWorkspaceSkills(
  workspaceId: string
): Promise<{ skillName: string; enabledAt: string; autoSuggested: boolean }[]> {
  if (!supabaseUrl || !supabaseKey) {
    console.warn("[skill-registry] Supabase not configured");
    return [];
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const { data, error } = await supabase
      .from("workspace_enabled_skills")
      .select("skill_name, enabled_at, auto_suggested")
      .eq("workspace_id", workspaceId)
      .order("enabled_at", { ascending: false });

    if (error) {
      console.error(`[skill-registry] Error fetching skills for ${workspaceId}:`, error);
      return [];
    }

    return (data || []).map((row) => ({
      skillName: row.skill_name,
      enabledAt: row.enabled_at,
      autoSuggested: row.auto_suggested ?? false,
    }));
  } catch (err) {
    console.error(`[skill-registry] Exception fetching skills:`, err);
    return [];
  }
}

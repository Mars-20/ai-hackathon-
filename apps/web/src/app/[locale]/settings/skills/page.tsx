/**
 * Skills Management Page
 * 
 * Admin-only page for enabling/disabling skill packs per workspace.
 * Shows all available skills with toggle controls.
 */

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { SkillsManagementClient } from "./skills-client";
import { getWorkspaceSkills } from "@/lib/skill-registry";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";

export const metadata = {
  title: "Skills Management | AI-OS",
  description: "Enable or disable skill packs for your workspace",
};

export default async function SkillsManagementPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/${locale}/login`);
  }

  // Resolve workspace
  const workspaceId = await resolveEffectiveWorkspaceId(supabase, user.id, "");
  if (!workspaceId) {
    return (
      <div className="p-8">
        <h1 className="text-2xl font-bold mb-4">No Workspace Found</h1>
        <p className="text-gray-600">
          You need to be part of a workspace to manage skills.
        </p>
      </div>
    );
  }

  // Check if user is admin/owner
  const { data: membership } = await supabase
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", user.id)
    .single();

  if (!membership || !["owner", "admin"].includes(membership.role)) {
    return (
      <div className="p-8">
        <h1 className="text-2xl font-bold mb-4">Access Denied</h1>
        <p className="text-gray-600">
          Only workspace owners and admins can manage skills.
        </p>
      </div>
    );
  }

  // Get currently enabled skills
  const enabledSkills = await getWorkspaceSkills(workspaceId);

  return (
    <div className="max-w-6xl mx-auto p-8">
      <SkillsManagementClient
        locale={locale}
        workspaceId={workspaceId}
        userId={user.id}
        initialEnabledSkills={enabledSkills.map((s) => s.skillName)}
      />
    </div>
  );
}

/**
 * Skills Toggle API — POST /api/skills/toggle
 * 
 * Enable or disable a skill pack for a workspace.
 * Admin/owner only.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { enableSkill, disableSkill } from "@/lib/skill-registry";

const requestSchema = z.object({
  workspaceId: z.string().uuid(),
  skillName: z.string(),
  enabled: z.boolean(),
  userId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  // Auth gate
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Parse body
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation error", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { workspaceId, skillName, enabled, userId } = parsed.data;

  // Check if user is admin/owner of this workspace
  const { data: membership } = await supabase
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", user.id)
    .single();

  if (!membership || !["owner", "admin"].includes(membership.role)) {
    return NextResponse.json(
      { error: "Access denied — only workspace admins can manage skills" },
      { status: 403 }
    );
  }

  // Enable or disable
  const result = enabled
    ? await enableSkill(workspaceId, skillName, userId || user.id)
    : await disableSkill(workspaceId, skillName);

  if (!result.success) {
    return NextResponse.json(
      { success: false, error: result.error },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}

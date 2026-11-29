import { NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const workspaceId = await resolveEffectiveWorkspaceId(supabase, user.id, "");
    const admin = createServiceRoleClient();

    // Check workspace admin/owner role to mirror RLS audit_log_workspace_read policy
    let isWorkspaceAdmin = false;
    let workspaceRole: string | null = null;
    if (workspaceId) {
      const { data: member } = await admin
        .from("workspace_members")
        .select("role")
        .eq("workspace_id", workspaceId)
        .eq("user_id", user.id)
        .maybeSingle();
      workspaceRole = typeof member?.role === "string" ? member.role : null;
      if (member && (member.role === "admin" || member.role === "owner")) {
        isWorkspaceAdmin = true;
      }
    }

    // 1. Fetch Audit Logs: workspace-wide only if admin/owner, otherwise restrict to own logs
    let auditQuery = admin
      .from("assistant_audit_log")
      .select("id, user_id, action_type, tool_name, summary, success, error_code, duration_ms, created_at")
      .order("created_at", { ascending: false })
      .limit(50);

    if (workspaceId && isWorkspaceAdmin) {
      auditQuery = auditQuery.eq("workspace_id", workspaceId);
    } else {
      auditQuery = auditQuery.eq("user_id", user.id);
    }

    const { data: auditLogs } = await auditQuery;

    // 2. Fetch Active Multi-step Tasks
    let tasksQuery = admin
      .from("assistant_tasks")
      .select("id, user_id, title, description, steps, status, progress, created_at, updated_at")
      .order("updated_at", { ascending: false })
      .limit(20);

    if (workspaceId) {
      tasksQuery = tasksQuery.or(`workspace_id.eq.${workspaceId},user_id.eq.${user.id}`);
    } else {
      tasksQuery = tasksQuery.eq("user_id", user.id);
    }

    const { data: tasks } = await tasksQuery;

    // 3. Aggregate Metrics
    const logs = auditLogs ?? [];
    const totalOps = logs.length;
    const successfulOps = logs.filter((l) => l.success).length;
    const reliabilityRate = totalOps > 0 ? Math.round((successfulOps / totalOps) * 100) : 100;
    const taskList = tasks ?? [];
    const activeTasks = taskList.filter((t) => t.status === "active").length;

    // 4. Fetch Team Activity (if workspace exists)
    let teamMembers: Array<{
      user_id: string;
      email?: string | null;
      full_name?: string | null;
      tool_calls_total: number;
      errors_total: number;
      last_active_at?: string | null;
    }> = [];

    if (workspaceId && isWorkspaceAdmin) {
      const { data: activityRows } = await admin
        .from("assistant_team_activity")
        .select("*")
        .eq("workspace_id", workspaceId);

      if (activityRows && activityRows.length > 0) {
        teamMembers = activityRows.map((r: Record<string, unknown>) => ({
          user_id: String(r.user_id),
          email: typeof r.email === "string" ? r.email : null,
          full_name: typeof r.full_name === "string" ? r.full_name : null,
          tool_calls_total: Number(r.tool_calls_total ?? 0),
          errors_total: Number(r.errors_total ?? 0),
          last_active_at: typeof r.last_active_at === "string" ? r.last_active_at : null,
        }));
      }
    }

    // Fallback if no activity view rows yet
    if (teamMembers.length === 0) {
      teamMembers = [
        {
          user_id: user.id,
          email: user.email,
          full_name: user.user_metadata?.full_name ?? "Account Owner",
          tool_calls_total: logs.filter((l) => l.action_type === "tool_call").length,
          errors_total: logs.filter((l) => !l.success).length,
          last_active_at: logs[0]?.created_at ?? new Date().toISOString(),
        },
      ];
    }

    return NextResponse.json({
      workspace_id: workspaceId,
      workspace_role: workspaceRole,
      metrics: {
        total_operations: totalOps,
        reliability_rate: reliabilityRate,
        active_tasks: activeTasks,
        members_count: teamMembers.length,
      },
      audit_logs: logs,
      tasks: taskList,
      team_members: teamMembers,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg, code: "SERVER_ERROR" }, { status: 500 });
  }
}

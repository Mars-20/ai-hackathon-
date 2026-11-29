/**
 * Right to Erasure endpoint (Req 11.3).
 *
 * POST requests the erasure of every tenant row. The data is soft deleted
 * immediately and the hard delete is queued with a 30 day deadline. A written
 * confirmation record is written to the audit trail once deletion completes.
 *
 * GET returns the state of the erasure requests of the workspace.
 */

import { NextResponse } from "next/server";
import { createErasureStore } from "@/lib/compliance/compliance-server";
import { computeErasureDeadlines } from "@/lib/compliance/erasure";
import { erasureManagedTables } from "@/lib/compliance/tenant-tables";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import type { MemberRole } from "@/lib/types";
import { AUDIT_ACTION_TYPES } from "@/lib/workspace/audit-writer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The roles that may erase a workspace.
 *
 * The check is an allow list, not a ranking: a role the platform does not know
 * (the database also carries `manager`) can never win a comparison against an
 * undefined rank and delete the tenant.
 */
const ERASURE_ROLES = new Set<string>(["owner"]);

async function callerRole(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  workspaceId: string,
  userId: string,
): Promise<MemberRole | null> {
  const { data } = await supabase
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data?.role as MemberRole | undefined) ?? null;
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: workspaceId } = await params;

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = await callerRole(supabase, workspaceId, user.id);
  if (!role || !ERASURE_ROLES.has(role)) {
    return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
  }

  const now = new Date();
  const deadlines = computeErasureDeadlines(now);
  const requestId = crypto.randomUUID();

  try {
    const client = createServiceRoleClient();
    const store = createErasureStore(client, erasureManagedTables());

    const findOpenRequest = async () => {
      const { data, error } = await client
        .from("erasure_requests")
        .select("id, requested_at, soft_deleted_at, hard_delete_due_at, status, deleted_tables")
        .eq("workspace_id", workspaceId)
        .in("status", ["requested", "soft_deleted"])
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    };
    const respondWithOpenRequest = (activeRequest: Record<string, unknown>) =>
      NextResponse.json(
        {
          ok: true,
          duplicate: true,
          request_id: activeRequest.id,
          status: activeRequest.status,
          requested_at: activeRequest.requested_at,
          soft_deleted_at: activeRequest.soft_deleted_at,
          hard_delete_due_at: activeRequest.hard_delete_due_at,
          deleted_tables: activeRequest.deleted_tables,
        },
        { status: 202 },
      );
    const activeRequest = await findOpenRequest();
    if (activeRequest) return respondWithOpenRequest(activeRequest as Record<string, unknown>);

    try {
      await store.insert({
        id: requestId,
        workspaceId,
        requestedBy: user.id,
        requestedAt: deadlines.requestedAt,
        softDeletedAt: null,
        hardDeleteDueAt: deadlines.hardDeleteDueAt,
        status: "requested",
        confirmationEmail: user.email ?? null,
        confirmationRecordedAt: null,
        completedAt: null,
        deletedTables: [],
      });
    } catch (insertError) {
      // The partial unique index closes the concurrent request race. If the
      // other request committed first, return its status as an idempotent 202.
      const racedRequest = await findOpenRequest();
      if (racedRequest) return respondWithOpenRequest(racedRequest as Record<string, unknown>);
      throw insertError;
    }

    const deletedTables = await store.softDeleteWorkspace(workspaceId, deadlines.softDeletedAt);
    await store.markSoftDeleted(requestId, deadlines.softDeletedAt);
    await store.enqueue(requestId, workspaceId, deadlines.hardDeleteDueAt);

    const { error: auditError } = await client.from("audit_trail").insert({
      workspace_id: workspaceId,
      actor_id: user.id,
      action_type: AUDIT_ACTION_TYPES.DATA_ERASURE_REQUESTED,
      entity_type: "workspace",
      entity_id: workspaceId,
      payload: {
        request_id: requestId,
        soft_deleted_at: deadlines.softDeletedAt,
        operational_deadline_at: deadlines.operationalDeadlineAt,
        hard_delete_due_at: deadlines.hardDeleteDueAt,
        deleted_tables: deletedTables,
      },
    });
    if (auditError) {
      throw new Error(`erasure audit write failed: ${auditError.message}`);
    }

    return NextResponse.json(
      {
        ok: true,
        request_id: requestId,
        status: "soft_deleted",
        soft_deleted_at: deadlines.softDeletedAt,
        operational_deadline_at: deadlines.operationalDeadlineAt,
        hard_delete_due_at: deadlines.hardDeleteDueAt,
        deleted_tables: deletedTables,
      },
      { status: 202 },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[workspace/erasure] erasure request failed", {
      workspace_id: workspaceId,
      error: message,
    });
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: workspaceId } = await params;

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = await callerRole(supabase, workspaceId, user.id);
  if (role !== "owner") {
    return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
  }

  try {
    const client = createServiceRoleClient();
    const { data, error } = await client
      .from("erasure_requests")
      .select(
        "id, requested_at, soft_deleted_at, hard_delete_due_at, status, confirmation_recorded_at, completed_at, deleted_tables",
      )
      .eq("workspace_id", workspaceId)
      .order("requested_at", { ascending: false });
    if (error) throw new Error(`erasure request lookup failed: ${error.message}`);
    return NextResponse.json({ ok: true, requests: data ?? [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[workspace/erasure] erasure request lookup failed", {
      workspace_id: workspaceId,
      error: message,
    });
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

import "server-only";

import { createServiceRoleClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  AUDIT_ACTION_TYPES,
  AuditWriter,
  type AuditFilters,
  type AuditRecord,
  type AuditTrailStore,
  type AuditWriterOptions,
} from "./audit-writer";
import {
  TeamsManager,
  type TeamsAuditSink,
  type TeamsManagerOptions,
  type TeamsStore,
  type UsageLimits,
  type UsageLimitsStore,
  type UsageSnapshotSource,
  type WorkspaceTeam,
  type WorkspaceTeamMember,
} from "./teams-manager";
import {
  InMemoryPermissionCache,
  WorkspaceManager,
  type DateRange,
  type PermissionCache,
  type SessionCanceller,
  type SessionRevoker,
  type UsageDataSource,
  type UsageSample,
  type WorkspaceAuditSink,
  type WorkspaceManagerOptions,
  type WorkspaceRoleResolver,
} from "./workspace-manager";

// ── Role resolution ───────────────────────────────────────────────────────────

/**
 * Reads the role of a member from `workspace_members`.
 *
 * This is the third and slowest layer of the permission check: the in-memory
 * matrix and the cache answer first, this only runs on a cache miss.
 */
export function createSupabaseRoleResolver(
  client: SupabaseClient,
): WorkspaceRoleResolver {
  return {
    async resolveRole(userId: string, workspaceId: string) {
      const { data, error } = await client
        .from("workspace_members")
        .select("role")
        .eq("workspace_id", workspaceId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      const role = (data as { role?: string } | null)?.role;
      return role ?? null;
    },
  };
}

// ── Permission cache ──────────────────────────────────────────────────────────

/**
 * The subset of the Redis client the permission cache needs.
 *
 * The repository has no Redis dependency, so the cache is a port: production
 * wires a real client, tests use the in-process implementation.
 */
export interface RedisLikeClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

/** The Redis-backed permission cache with a five minute TTL. */
export function createRedisPermissionCache(client: RedisLikeClient): PermissionCache {
  return {
    async get(key: string) {
      return client.get(key);
    },
    async set(key: string, value: string, ttlSeconds: number) {
      await client.set(key, value, { EX: ttlSeconds });
    },
    async del(key: string) {
      await client.del(key);
    },
  };
}

// ── Audit trail ───────────────────────────────────────────────────────────────

interface AuditTrailRow {
  id: string;
  workspace_id: string;
  actor_id: string;
  action_type: string;
  entity_type: string | null;
  entity_id: string | null;
  pack_id: string | null;
  payload: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
}

function rowToRecord(row: AuditTrailRow): AuditRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    actorId: row.actor_id,
    actionType: row.action_type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    packId: row.pack_id,
    payload: row.payload ?? {},
    ipAddress: row.ip_address,
    createdAt: new Date(row.created_at),
  };
}

/**
 * The append-only audit store.
 *
 * There is no update and no delete: the trail can only grow (Req 3.3, task
 * 4.3). The table is `timestamptz(3)`, so the timestamp keeps millisecond
 * precision.
 */
export function createSupabaseAuditTrailStore(
  client: SupabaseClient,
): AuditTrailStore {
  return {
    async insert(record: AuditRecord) {
      const { data, error } = await client
        .from("audit_trail")
        .insert({
          id: record.id,
          workspace_id: record.workspaceId,
          actor_id: record.actorId,
          action_type: record.actionType,
          entity_type: record.entityType,
          entity_id: record.entityId,
          pack_id: record.packId,
          payload: record.payload,
          ip_address: record.ipAddress,
          created_at: record.createdAt.toISOString(),
        })
        .select("id")
        .single();
      if (error) throw error;
      return { id: (data as { id: string }).id };
    },
    async list(query) {
      let builder = client
        .from("audit_trail")
        .select(
          "id, workspace_id, actor_id, action_type, entity_type, entity_id, pack_id, payload, ip_address, created_at",
        )
        .eq("workspace_id", query.workspaceId)
        .order("created_at", { ascending: false });
      if (query.actorId) builder = builder.eq("actor_id", query.actorId);
      if (query.actionType) builder = builder.eq("action_type", query.actionType);
      if (query.from) builder = builder.gte("created_at", query.from.toISOString());
      if (query.to) builder = builder.lte("created_at", query.to.toISOString());
      const { data, error } = await builder;
      if (error) throw error;
      return ((data ?? []) as unknown as AuditTrailRow[]).map(rowToRecord);
    },
  };
}

/** The audit writer bound to Supabase. */
export function createServerAuditWriter(
  client: SupabaseClient,
  options: Partial<AuditWriterOptions> = {},
): AuditWriter {
  return new AuditWriter({
    store: createSupabaseAuditTrailStore(client),
    ...options,
  });
}

// ── Teams and usage limits ────────────────────────────────────────────────────

interface TeamRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  parent_team_id: string | null;
  created_by: string | null;
  created_at: string;
}

interface TeamMemberRow {
  team_id: string;
  user_id: string;
  role: string;
  added_at: string;
}

function rowToTeam(row: TeamRow): WorkspaceTeam {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    parentTeamId: row.parent_team_id,
    createdBy: row.created_by,
    createdAt: new Date(row.created_at),
  };
}

function rowToTeamMember(row: TeamMemberRow): WorkspaceTeamMember {
  return {
    teamId: row.team_id,
    userId: row.user_id,
    role: row.role === "lead" ? "lead" : "member",
    addedAt: new Date(row.added_at),
  };
}

/** The Supabase-backed teams store. */
export function createSupabaseTeamsStore(client: SupabaseClient): TeamsStore {
  /**
   * Fails when the team does not belong to the workspace.
   *
   * The member tables carry no workspace column, so the team is the only
   * anchor that can prove the tenant.
   */
  async function assertTeamInWorkspace(
    teamId: string,
    workspaceId: string,
  ): Promise<void> {
    const { data, error } = await client
      .from("workspace_teams")
      .select("id")
      .eq("id", teamId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new Error("team not found in this workspace");
    }
  }

  return {
    async insertTeam(team: WorkspaceTeam) {
      const { data, error } = await client
        .from("workspace_teams")
        .insert({
          id: team.id,
          workspace_id: team.workspaceId,
          name: team.name,
          description: team.description,
          parent_team_id: team.parentTeamId,
          created_by: team.createdBy,
          created_at: team.createdAt.toISOString(),
        })
        .select("id")
        .single();
      if (error) throw error;
      return { id: (data as { id: string }).id };
    },
    async updateTeam(workspaceId, teamId, patch) {
      const { error } = await client
        .from("workspace_teams")
        .update({
          name: patch.name,
          description: patch.description,
          parent_team_id: patch.parentTeamId,
        })
        .eq("id", teamId)
        .eq("workspace_id", workspaceId);
      if (error) throw error;
    },
    async deleteTeam(workspaceId: string, teamId: string) {
      const { error } = await client
        .from("workspace_teams")
        .delete()
        .eq("id", teamId)
        .eq("workspace_id", workspaceId);
      if (error) throw error;
    },
    async listTeams(workspaceId: string) {
      const { data, error } = await client
        .from("workspace_teams")
        .select(
          "id, workspace_id, name, description, parent_team_id, created_by, created_at",
        )
        .eq("workspace_id", workspaceId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return ((data ?? []) as unknown as TeamRow[]).map(rowToTeam);
    },
    async insertTeamMember(workspaceId: string, member: WorkspaceTeamMember) {
      await assertTeamInWorkspace(member.teamId, workspaceId);
      const { error } = await client.from("workspace_team_members").insert({
        team_id: member.teamId,
        user_id: member.userId,
        role: member.role,
        added_at: member.addedAt.toISOString(),
      });
      if (error) throw error;
    },
    async deleteTeamMember(
      workspaceId: string,
      teamId: string,
      userId: string,
    ) {
      await assertTeamInWorkspace(teamId, workspaceId);
      const { error } = await client
        .from("workspace_team_members")
        .delete()
        .eq("team_id", teamId)
        .eq("user_id", userId);
      if (error) throw error;
    },
    async listTeamMembers(workspaceId: string, teamId: string) {
      await assertTeamInWorkspace(teamId, workspaceId);
      const { data, error } = await client
        .from("workspace_team_members")
        .select("team_id, user_id, role, added_at")
        .eq("team_id", teamId)
        .order("added_at", { ascending: true });
      if (error) throw error;
      return ((data ?? []) as unknown as TeamMemberRow[]).map(rowToTeamMember);
    },
    async listTeamIdsForUser(workspaceId: string, userId: string) {
      const { data, error } = await client
        .from("workspace_team_members")
        .select("team_id")
        .eq("user_id", userId);
      if (error) throw error;
      const teamIds = ((data ?? []) as { team_id: string }[]).map(
        (row) => row.team_id,
      );
      if (teamIds.length === 0) return [];
      const { data: teams, error: teamsError } = await client
        .from("workspace_teams")
        .select("id")
        .eq("workspace_id", workspaceId)
        .in("id", teamIds);
      if (teamsError) throw teamsError;
      return ((teams ?? []) as { id: string }[]).map((row) => row.id);
    },
  };
}

interface UsageLimitsRow {
  id: string;
  workspace_id: string;
  scope_type: string;
  scope_id: string;
  daily_cost_limit_usd: number | null;
  daily_sessions_limit: number | null;
  allowed_pack_ids: string[] | null;
  created_at: string;
  updated_at: string;
}

function rowToLimits(row: UsageLimitsRow): UsageLimits {
  return {
    workspaceId: row.workspace_id,
    scopeType: row.scope_type === "team" ? "team" : "member",
    scopeId: row.scope_id,
    dailyCostLimitUsd: row.daily_cost_limit_usd,
    dailySessionsLimit: row.daily_sessions_limit,
    allowedPackIds: row.allowed_pack_ids,
  };
}

/** The Supabase-backed usage limits store. */
export function createSupabaseUsageLimitsStore(
  client: SupabaseClient,
): UsageLimitsStore {
  return {
    async upsertLimits(limits: UsageLimits) {
      const { error } = await client.from("workspace_usage_limits").upsert(
        {
          workspace_id: limits.workspaceId,
          scope_type: limits.scopeType,
          scope_id: limits.scopeId,
          daily_cost_limit_usd: limits.dailyCostLimitUsd,
          daily_sessions_limit: limits.dailySessionsLimit,
          allowed_pack_ids: limits.allowedPackIds,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "workspace_id,scope_type,scope_id" },
      );
      if (error) throw error;
    },
    async getLimits(workspaceId, scopeType, scopeId) {
      const { data, error } = await client
        .from("workspace_usage_limits")
        .select(
          "id, workspace_id, scope_type, scope_id, daily_cost_limit_usd, daily_sessions_limit, allowed_pack_ids, created_at, updated_at",
        )
        .eq("workspace_id", workspaceId)
        .eq("scope_type", scopeType)
        .eq("scope_id", scopeId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return rowToLimits(data as unknown as UsageLimitsRow);
    },
    async listLimits(workspaceId: string) {
      const { data, error } = await client
        .from("workspace_usage_limits")
        .select(
          "id, workspace_id, scope_type, scope_id, daily_cost_limit_usd, daily_sessions_limit, allowed_pack_ids, created_at, updated_at",
        )
        .eq("workspace_id", workspaceId);
      if (error) throw error;
      return ((data ?? []) as unknown as UsageLimitsRow[]).map(rowToLimits);
    },
  };
}

// ── Usage data ────────────────────────────────────────────────────────────────

interface TraceEventRow {
  id: string;
  actor: string;
  event_type: string;
  payload: Record<string, unknown> | null;
  cost_usd: number | null;
  latency_ms: number | null;
  created_at: string;
}

/**
 * The usage source reads `trace_events`, the table that already stores the
 * cost, the latency and the actor of every tool call, skill run and
 * verification of a workspace.
 */
export function createSupabaseUsageDataSource(
  client: SupabaseClient,
): UsageDataSource {
  return {
    async listUsage(workspaceId: string, period: DateRange) {
      const { data, error } = await client
        .from("trace_events")
        .select("id, actor, event_type, payload, cost_usd, latency_ms, created_at")
        .eq("workspace_id", workspaceId)
        .gte("created_at", period.from.toISOString())
        .lte("created_at", period.to.toISOString())
        .order("created_at", { ascending: true });
      if (error) throw error;
      return ((data ?? []) as unknown as TraceEventRow[]).map(
        (row): UsageSample => {
          const payload = row.payload ?? {};
          const packId = payload.pack_id;
          const toolName = payload.tool;
          return {
            sessionId:
              typeof payload.session_id === "string" ? payload.session_id : row.id,
            userId: row.actor,
            packId: typeof packId === "string" ? packId : null,
            toolName: typeof toolName === "string" ? toolName : null,
            costUsd: row.cost_usd ?? 0,
            responseMs: row.latency_ms ?? 0,
            taskSucceeded: row.event_type === "tool_result",
            verifierRejected:
              row.event_type === "verification" && payload.rejected === true,
            startedAt: new Date(row.created_at),
          };
        },
      );
    },
  };
}

// ── Session revocation ────────────────────────────────────────────────────────

/**
 * Lists the access tokens of the sessions a user currently holds.
 *
 * GoTrue keeps the sessions in `auth.sessions`, which is not exposed by
 * PostgREST, so the production wiring reads them through a Postgres helper.
 */
export type SessionTokenLister = (
  userId: string,
) => Promise<string[]>;

/** The default lister: a Postgres helper that returns the session tokens. */
export function createAuthSessionTokenLister(
  client: SupabaseClient,
): SessionTokenLister {
  return async (userId: string) => {
    const { data, error } = await client.rpc("list_user_session_jwts", {
      p_user_id: userId,
    });
    if (error) throw error;
    return ((data ?? []) as { token?: string }[])
      .map((row) => row.token)
      .filter((token): token is string => typeof token === "string");
  };
}

/**
 * Revokes every session of a user through the Supabase Auth Admin API.
 *
 * The `global` scope invalidates the sessions everywhere, which is what
 * Req 3.10 asks for when an account is deleted or a role is revoked.
 */
export function createSupabaseSessionRevoker(
  client: SupabaseClient,
  listSessionTokens: SessionTokenLister,
): SessionRevoker {
  return {
    async revokeSessions(userId: string) {
      const tokens = await listSessionTokens(userId);
      let revoked = 0;
      for (const token of tokens) {
        const { error } = await client.auth.admin.signOut(token, "global");
        if (error) throw error;
        revoked += 1;
      }
      return revoked;
    },
  };
}

// ── Factories ─────────────────────────────────────────────────────────────────

/** The audit sink used by the manager and the teams manager. */
export function createServerAuditSink(client: SupabaseClient): WorkspaceAuditSink &
  TeamsAuditSink {
  const writer = createServerAuditWriter(client);
  return {
    async writeAuditEvent(event) {
      await writer.writeAuditEvent(event);
    },
  };
}

/** The teams manager bound to Supabase. */
export function createServerTeamsManager(
  client: SupabaseClient,
  options: Partial<TeamsManagerOptions> = {},
): TeamsManager {
  return new TeamsManager({
    teams: createSupabaseTeamsStore(client),
    limits: createSupabaseUsageLimitsStore(client),
    ...options,
  });
}

/** The workspace manager bound to Supabase. */
export function createServerWorkspaceManager(
  client: SupabaseClient,
  options: Partial<WorkspaceManagerOptions> = {},
): WorkspaceManager {
  return new WorkspaceManager({
    roleResolver: createSupabaseRoleResolver(client),
    cache: new InMemoryPermissionCache(),
    usage: createSupabaseUsageDataSource(client),
    audit: createServerAuditSink(client),
    ...options,
  });
}

/** The workspace manager bound to the service role client. */
export function createServiceWorkspaceManager(
  options: Partial<WorkspaceManagerOptions> = {},
): WorkspaceManager {
  return createServerWorkspaceManager(createServiceRoleClient(), options);
}

export { AUDIT_ACTION_TYPES, type AuditFilters, type SessionCanceller, type UsageSnapshotSource };

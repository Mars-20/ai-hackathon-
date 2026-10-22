/**
 * Workspace permission matrix and the workspace manager.
 *
 * This module is pure: it never imports `server-only` nor the Supabase client,
 * so it can be unit tested and reused from any runtime. Every side effect
 * (role lookup, cache, session revocation, usage aggregation) is injected
 * through a port, so the caller decides how it talks to Redis and Postgres.
 */

import { AUDIT_ACTION_TYPES } from "./audit-writer";
import type { AuditEvent } from "./audit-writer";

/** The five workspace roles of the permission model (Req 3.1). */
export type WorkspaceRole =
  | "owner"
  | "admin"
  | "manager"
  | "member"
  | "viewer";

/** Every action the platform can gate (Req 3.11). */
export type WorkspaceAction =
  | "workspace:delete"
  | "workspace:billing"
  | "workspace:settings"
  | "members:manage"
  | "members:invite"
  | "teams:manage"
  | "teams:view"
  | "usage:limits:set"
  | "usage:view"
  | "packs:enable"
  | "packs:disable"
  | "packs:custom:add"
  | "sessions:create"
  | "sessions:view"
  | "audit:view"
  | "audit:export"
  | "reports:view"
  | "reports:export";

export const ALL_WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  "owner",
  "admin",
  "manager",
  "member",
  "viewer",
];

export const ALL_WORKSPACE_ACTIONS: readonly WorkspaceAction[] = [
  "workspace:delete",
  "workspace:billing",
  "workspace:settings",
  "members:manage",
  "members:invite",
  "teams:manage",
  "teams:view",
  "usage:limits:set",
  "usage:view",
  "packs:enable",
  "packs:disable",
  "packs:custom:add",
  "sessions:create",
  "sessions:view",
  "audit:view",
  "audit:export",
  "reports:view",
  "reports:export",
];

/**
 * The complete permission matrix (Req 3.11).
 *
 * Any (role, action) pair that is not listed here is denied by default.
 */
export const PERMISSION_MATRIX: Record<WorkspaceRole, WorkspaceAction[]> = {
  owner: [
    "workspace:delete",
    "workspace:billing",
    "workspace:settings",
    "members:manage",
    "members:invite",
    "teams:manage",
    "teams:view",
    "usage:limits:set",
    "usage:view",
    "packs:enable",
    "packs:disable",
    "packs:custom:add",
    "sessions:create",
    "sessions:view",
    "audit:view",
    "audit:export",
    "reports:view",
    "reports:export",
  ],
  admin: [
    "workspace:billing",
    "workspace:settings",
    "members:manage",
    "members:invite",
    "teams:manage",
    "teams:view",
    "usage:limits:set",
    "usage:view",
    "packs:enable",
    "packs:disable",
    "sessions:create",
    "sessions:view",
    "audit:view",
    "audit:export",
    "reports:view",
    "reports:export",
  ],
  manager: [
    "teams:manage",
    "teams:view",
    "usage:limits:set",
    "usage:view",
    "sessions:create",
    "sessions:view",
    "reports:view",
  ],
  member: ["sessions:create", "sessions:view"],
  viewer: ["sessions:view", "reports:view"],
};

/** True when the value is one of the five known roles. */
export function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return (
    typeof value === "string" &&
    (ALL_WORKSPACE_ROLES as readonly string[]).includes(value)
  );
}

/**
 * The in-memory matrix lookup: 0 ms, deny by default.
 *
 * Unknown roles and unknown actions are always denied, which is the core
 * guarantee of Req 3.11 and of Property 5.
 */
export function checkPermissionSync(role: string, action: string): boolean {
  if (!isWorkspaceRole(role)) return false;
  const allowed = PERMISSION_MATRIX[role];
  if (!allowed) return false;
  return allowed.includes(action as WorkspaceAction);
}

// ── Ports ─────────────────────────────────────────────────────────────────────

export interface DateRange {
  from: Date;
  to: Date;
}

export interface PackUsageSummary {
  packId: string;
  sessions: number;
  costUsd: number;
}

export interface UsageStats {
  workspaceId: string;
  period: DateRange;
  dailySessionCounts: { date: string; count: number }[];
  weeklySessionCounts: { week: string; count: number }[];
  packUsage: PackUsageSummary[];
  averageCostPerSessionUsd: number;
  mostUsedTools: { tool: string; count: number }[];
}

export interface SLAReport {
  workspaceId: string;
  period: DateRange;
  avgAgentResponseMs: number;
  taskSuccessRate: number;
  verifierRejectionRate: number;
  totalCostUsd: number;
  packBreakdown: PackUsageSummary[];
}

/** Resolves the role a user holds inside a workspace (Supabase fallback). */
export interface WorkspaceRoleResolver {
  resolveRole(userId: string, workspaceId: string): Promise<string | null>;
}

/** The Redis-shaped cache used to memoise roles for five minutes. */
export interface PermissionCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

/** Revokes every active auth session of a user (Supabase Auth Admin API). */
export interface SessionRevoker {
  revokeSessions(userId: string, workspaceId: string): Promise<number>;
}

/** Cancels the HERMAS messages that are still running for those sessions. */
export interface SessionCanceller {
  cancelRunningSessions(userId: string, workspaceId: string): Promise<number>;
}

/** One usage row used to build the dashboard and the SLA report. */
export interface UsageSample {
  sessionId: string;
  userId: string;
  packId: string | null;
  toolName: string | null;
  costUsd: number;
  responseMs: number;
  taskSucceeded: boolean;
  verifierRejected: boolean;
  startedAt: Date;
}

export interface UsageDataSource {
  listUsage(workspaceId: string, period: DateRange): Promise<UsageSample[]>;
}

/** The audit sink used to record session revocations (Req 3.10). */
export interface WorkspaceAuditSink {
  writeAuditEvent(event: AuditEvent): Promise<unknown>;
}

// ── Cache ─────────────────────────────────────────────────────────────────────

/** Roles are cached for five minutes (Req 3.1, task 4.1). */
export const PERMISSION_CACHE_TTL_SECONDS = 5 * 60;

/** The cache key of a (workspace, user) pair. */
export function permissionCacheKey(workspaceId: string, userId: string): string {
  return `perm:${workspaceId}:${userId}`;
}

/** An in-process TTL cache, used as the zero-latency first layer. */
export class InMemoryPermissionCache implements PermissionCache {
  private readonly _entries = new Map<
    string,
    { value: string; expiresAt: number }
  >();

  constructor(private readonly _now: () => number = () => Date.now()) {}

  async get(key: string): Promise<string | null> {
    const entry = this._entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this._now()) {
      this._entries.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this._entries.set(key, {
      value,
      expiresAt: this._now() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this._entries.delete(key);
  }
}

// ── Manager ───────────────────────────────────────────────────────────────────

export interface WorkspaceManagerOptions {
  roleResolver: WorkspaceRoleResolver;
  cache?: PermissionCache;
  sessionRevoker?: SessionRevoker;
  sessionCanceller?: SessionCanceller;
  usage?: UsageDataSource;
  audit?: WorkspaceAuditSink;
  now?: () => Date;
  cacheTtlSeconds?: number;
}

export class WorkspaceManager {
  private readonly _roleResolver: WorkspaceRoleResolver;
  private readonly _cache: PermissionCache | undefined;
  private readonly _sessionRevoker: SessionRevoker | undefined;
  private readonly _sessionCanceller: SessionCanceller | undefined;
  private readonly _usage: UsageDataSource | undefined;
  private readonly _audit: WorkspaceAuditSink | undefined;
  private readonly _now: () => Date;
  private readonly _cacheTtlSeconds: number;

  constructor(options: WorkspaceManagerOptions) {
    this._roleResolver = options.roleResolver;
    this._cache = options.cache;
    this._sessionRevoker = options.sessionRevoker;
    this._sessionCanceller = options.sessionCanceller;
    this._usage = options.usage;
    this._audit = options.audit;
    this._now = options.now ?? (() => new Date());
    this._cacheTtlSeconds = options.cacheTtlSeconds ?? PERMISSION_CACHE_TTL_SECONDS;
  }

  /**
   * Layer 1: the in-memory matrix. Layer 2: the role cache. Layer 3: the
   * role resolver. The whole chain must stay below 100 ms (Req 3.2).
   */
  async checkPermission(
    userId: string,
    workspaceId: string,
    action: WorkspaceAction,
  ): Promise<boolean> {
    const role = await this._resolveRole(userId, workspaceId);
    if (role === null) return false;
    return checkPermissionSync(role, action);
  }

  /** Drops the cached role of a member after a role change. */
  async invalidateRoleCache(userId: string, workspaceId: string): Promise<void> {
    if (!this._cache) return;
    await this._cache.del(permissionCacheKey(workspaceId, userId));
  }

  /**
   * Revokes every active session of a user and logs the revocation in the
   * audit trail (Req 3.10). Must complete within 60 seconds.
   */
  async revokeUserSessions(userId: string, workspaceId: string): Promise<void> {
    if (!this._sessionRevoker) {
      throw new Error("workspace manager has no session revoker configured");
    }
    const revoked = await this._sessionRevoker.revokeSessions(userId, workspaceId);
    const cancelled = this._sessionCanceller
      ? await this._sessionCanceller.cancelRunningSessions(userId, workspaceId)
      : 0;
    if (this._audit) {
      await this._audit.writeAuditEvent({
        workspaceId,
        actorId: userId,
        actionType: AUDIT_ACTION_TYPES.SESSION_REVOKED,
        entityType: "auth_session",
        entityId: userId,
        payload: { revokedSessions: revoked, cancelledSessions: cancelled },
      });
    }
  }

  /** The usage dashboard numbers (Req 3.5). */
  async getUsageStats(workspaceId: string, period: DateRange): Promise<UsageStats> {
    const samples = await this._listUsage(workspaceId, period);
    return buildUsageStats(workspaceId, period, samples);
  }

  /** The weekly SLA report (Req 3.8). */
  async generateSLAReport(
    workspaceId: string,
    period: DateRange,
  ): Promise<SLAReport> {
    const samples = await this._listUsage(workspaceId, period);
    return buildSlaReport(workspaceId, period, samples);
  }

  private async _resolveRole(
    userId: string,
    workspaceId: string,
  ): Promise<string | null> {
    const key = permissionCacheKey(workspaceId, userId);
    if (this._cache) {
      const cached = await this._cache.get(key);
      if (cached !== null) return cached;
    }
    const role = await this._roleResolver.resolveRole(userId, workspaceId);
    if (role !== null && this._cache) {
      await this._cache.set(key, role, this._cacheTtlSeconds);
    }
    return role;
  }

  private async _listUsage(
    workspaceId: string,
    period: DateRange,
  ): Promise<UsageSample[]> {
    if (!this._usage) return [];
    return this._usage.listUsage(workspaceId, period);
  }
}

// ── Aggregation helpers ──────────────────────────────────────────────────────

/** The UTC day of a timestamp, as `YYYY-MM-DD`. */
export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The Monday of the ISO week of a timestamp, as `YYYY-MM-DD`. */
export function weekKey(date: Date): string {
  const day = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const weekday = (day.getUTCDay() + 6) % 7;
  day.setUTCDate(day.getUTCDate() - weekday);
  return day.toISOString().slice(0, 10);
}

/** Every UTC day between two dates, inclusive. */
export function eachDay(from: Date, to: Date): string[] {
  const days: string[] = [];
  const cursor = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const last = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  while (cursor.getTime() <= last) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** Every ISO week that touches the period, as Monday dates. */
export function eachWeek(from: Date, to: Date): string[] {
  const weeks: string[] = [];
  const seen = new Set<string>();
  for (const day of eachDay(from, to)) {
    const monday = weekKey(new Date(`${day}T00:00:00.000Z`));
    if (!seen.has(monday)) {
      seen.add(monday);
      weeks.push(monday);
    }
  }
  return weeks;
}

/** Builds the dashboard statistics from raw usage rows. */
export function buildUsageStats(
  workspaceId: string,
  period: DateRange,
  samples: UsageSample[],
): UsageStats {
  const dailyCounts = new Map<string, number>();
  for (const day of eachDay(period.from, period.to)) dailyCounts.set(day, 0);
  const weeklyCounts = new Map<string, number>();
  for (const week of eachWeek(period.from, period.to)) weeklyCounts.set(week, 0);

  const packCounts = new Map<string, { sessions: number; costUsd: number }>();
  const toolCounts = new Map<string, number>();
  let totalCost = 0;

  for (const sample of samples) {
    const day = dayKey(sample.startedAt);
    if (dailyCounts.has(day)) dailyCounts.set(day, (dailyCounts.get(day) ?? 0) + 1);
    const week = weekKey(sample.startedAt);
    if (weeklyCounts.has(week)) {
      weeklyCounts.set(week, (weeklyCounts.get(week) ?? 0) + 1);
    }
    const packId = sample.packId ?? "unassigned";
    const pack = packCounts.get(packId) ?? { sessions: 0, costUsd: 0 };
    pack.sessions += 1;
    pack.costUsd += sample.costUsd;
    packCounts.set(packId, pack);
    if (sample.toolName) {
      toolCounts.set(sample.toolName, (toolCounts.get(sample.toolName) ?? 0) + 1);
    }
    totalCost += sample.costUsd;
  }

  const packUsage: PackUsageSummary[] = [...packCounts.entries()]
    .map(([packId, value]) => ({
      packId,
      sessions: value.sessions,
      costUsd: value.costUsd,
    }))
    .sort((a, b) => b.sessions - a.sessions);

  const mostUsedTools = [...toolCounts.entries()]
    .map(([tool, count]) => ({ tool, count }))
    .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));

  return {
    workspaceId,
    period,
    dailySessionCounts: [...dailyCounts.entries()].map(([date, count]) => ({
      date,
      count,
    })),
    weeklySessionCounts: [...weeklyCounts.entries()].map(([week, count]) => ({
      week,
      count,
    })),
    packUsage,
    averageCostPerSessionUsd:
      samples.length === 0 ? 0 : totalCost / samples.length,
    mostUsedTools,
  };
}

/** Builds the weekly SLA report from raw usage rows (Req 3.8). */
export function buildSlaReport(
  workspaceId: string,
  period: DateRange,
  samples: UsageSample[],
): SLAReport {
  const total = samples.length;
  let responseTotal = 0;
  let succeeded = 0;
  let rejected = 0;
  let totalCost = 0;
  const packs = new Map<string, { sessions: number; costUsd: number }>();

  for (const sample of samples) {
    responseTotal += sample.responseMs;
    if (sample.taskSucceeded) succeeded += 1;
    if (sample.verifierRejected) rejected += 1;
    totalCost += sample.costUsd;
    const packId = sample.packId ?? "unassigned";
    const pack = packs.get(packId) ?? { sessions: 0, costUsd: 0 };
    pack.sessions += 1;
    pack.costUsd += sample.costUsd;
    packs.set(packId, pack);
  }

  return {
    workspaceId,
    period,
    avgAgentResponseMs: total === 0 ? 0 : responseTotal / total,
    taskSuccessRate: total === 0 ? 0 : succeeded / total,
    verifierRejectionRate: total === 0 ? 0 : rejected / total,
    totalCostUsd: totalCost,
    packBreakdown: [...packs.entries()]
      .map(([packId, value]) => ({
        packId,
        sessions: value.sessions,
        costUsd: value.costUsd,
      }))
      .sort((a, b) => b.sessions - a.sessions),
  };
}

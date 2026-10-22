/**
 * The workspace teams manager and the usage limits.
 *
 * Teams are hierarchical (a team can have a parent team) and every team or
 * member can carry its own usage limits: a daily cost limit, a daily session
 * count limit and the set of Skill Packs the scope may use (Req 3.6, 3.9).
 *
 * Pure module: every store is injected.
 */

import { AUDIT_ACTION_TYPES } from "./audit-writer";
import type { AuditEvent } from "./audit-writer";

export type UsageLimitScopeType = "member" | "team";
export type TeamMemberRole = "lead" | "member";

export interface WorkspaceTeam {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  parentTeamId: string | null;
  createdBy: string | null;
  createdAt: Date;
}

export interface WorkspaceTeamMember {
  teamId: string;
  userId: string;
  role: TeamMemberRole;
  addedAt: Date;
}

export interface UsageLimits {
  workspaceId: string;
  scopeType: UsageLimitScopeType;
  scopeId: string;
  dailyCostLimitUsd: number | null;
  dailySessionsLimit: number | null;
  /** `null` means every Skill Pack is allowed. */
  allowedPackIds: string[] | null;
}

export interface UsageSnapshot {
  dailyCostUsd: number;
  dailySessions: number;
  packIds: string[];
}

// ── Ports ─────────────────────────────────────────────────────────────────────

export interface TeamsStore {
  insertTeam(team: WorkspaceTeam): Promise<{ id: string }>;
  updateTeam(
    workspaceId: string,
    teamId: string,
    patch: Partial<Pick<WorkspaceTeam, "name" | "description" | "parentTeamId">>,
  ): Promise<void>;
  deleteTeam(workspaceId: string, teamId: string): Promise<void>;
  listTeams(workspaceId: string): Promise<WorkspaceTeam[]>;
  insertTeamMember(
    workspaceId: string,
    member: WorkspaceTeamMember,
  ): Promise<void>;
  deleteTeamMember(
    workspaceId: string,
    teamId: string,
    userId: string,
  ): Promise<void>;
  listTeamMembers(
    workspaceId: string,
    teamId: string,
  ): Promise<WorkspaceTeamMember[]>;
  /** The ids of the teams a user belongs to inside a workspace. */
  listTeamIdsForUser(workspaceId: string, userId: string): Promise<string[]>;
}

export interface UsageLimitsStore {
  upsertLimits(limits: UsageLimits): Promise<void>;
  getLimits(
    workspaceId: string,
    scopeType: UsageLimitScopeType,
    scopeId: string,
  ): Promise<UsageLimits | null>;
  listLimits(workspaceId: string): Promise<UsageLimits[]>;
}

export interface UsageSnapshotSource {
  getDailyUsage(
    workspaceId: string,
    scopeType: UsageLimitScopeType,
    scopeId: string,
  ): Promise<UsageSnapshot>;
}

export interface TeamsAuditSink {
  writeAuditEvent(event: AuditEvent): Promise<unknown>;
}

// ── Limits evaluation ─────────────────────────────────────────────────────────

export type UsageLimitBreach = "cost" | "sessions" | "pack";

export interface UsageLimitDecision {
  allowed: boolean;
  breach: UsageLimitBreach | null;
  reason: string | null;
  /** True at 80 % of a limit: the owner and the admins must be warned. */
  warn: boolean;
  /** The highest used fraction of any limit, 0 when nothing is limited. */
  utilization: number;
  scopeType: UsageLimitScopeType | null;
  scopeId: string | null;
}

/** The warning threshold of Req 3.7. */
export const LIMIT_WARNING_THRESHOLD = 0.8;

/**
 * Decides whether a scope may keep using the platform.
 *
 * Pure function: the same limits and the same usage always produce the same
 * decision, which is what the property tests rely on.
 */
export function evaluateUsageLimits(
  limits: UsageLimits | null,
  usage: UsageSnapshot,
): UsageLimitDecision {
  if (!limits) {
    return {
      allowed: true,
      breach: null,
      reason: null,
      warn: false,
      utilization: 0,
      scopeType: null,
      scopeId: null,
    };
  }

  let utilization = 0;
  let breach: UsageLimitBreach | null = null;
  let reason: string | null = null;

  if (
    limits.dailyCostLimitUsd !== null &&
    limits.dailyCostLimitUsd > 0
  ) {
    const ratio = usage.dailyCostUsd / limits.dailyCostLimitUsd;
    if (ratio > utilization) utilization = ratio;
    if (usage.dailyCostUsd > limits.dailyCostLimitUsd) {
      breach = "cost";
      reason = `daily cost ${usage.dailyCostUsd} exceeds the limit ${limits.dailyCostLimitUsd}`;
    }
  }

  if (limits.dailySessionsLimit !== null && limits.dailySessionsLimit > 0) {
    const ratio = usage.dailySessions / limits.dailySessionsLimit;
    if (ratio > utilization) utilization = ratio;
    if (usage.dailySessions > limits.dailySessionsLimit && breach === null) {
      breach = "sessions";
      reason = `daily sessions ${usage.dailySessions} exceed the limit ${limits.dailySessionsLimit}`;
    }
  }

  if (limits.allowedPackIds !== null) {
    const forbidden = usage.packIds.filter(
      (packId) => !limits.allowedPackIds!.includes(packId),
    );
    if (forbidden.length > 0 && breach === null) {
      breach = "pack";
      reason = `skill packs not allowed for this scope: ${forbidden.join(", ")}`;
    }
  }

  return {
    allowed: breach === null,
    breach,
    reason,
    warn: breach === null && utilization >= LIMIT_WARNING_THRESHOLD,
    utilization,
    scopeType: limits.scopeType,
    scopeId: limits.scopeId,
  };
}

// ── Manager ───────────────────────────────────────────────────────────────────

export interface TeamsManagerOptions {
  teams: TeamsStore;
  limits: UsageLimitsStore;
  usage?: UsageSnapshotSource;
  audit?: TeamsAuditSink;
  now?: () => Date;
  idFactory?: () => string;
}

export class TeamsManager {
  private readonly _teams: TeamsStore;
  private readonly _limits: UsageLimitsStore;
  private readonly _usage: UsageSnapshotSource | undefined;
  private readonly _audit: TeamsAuditSink | undefined;
  private readonly _now: () => Date;
  private readonly _idFactory: () => string;

  constructor(options: TeamsManagerOptions) {
    this._teams = options.teams;
    this._limits = options.limits;
    this._usage = options.usage;
    this._audit = options.audit;
    this._now = options.now ?? (() => new Date());
    this._idFactory = options.idFactory ?? (() => `team-${Date.now()}`);
  }

  async createTeam(input: {
    workspaceId: string;
    name: string;
    description?: string;
    parentTeamId?: string;
    createdBy?: string;
  }): Promise<WorkspaceTeam> {
    const team: WorkspaceTeam = {
      id: this._idFactory(),
      workspaceId: input.workspaceId,
      name: input.name,
      description: input.description ?? null,
      parentTeamId: input.parentTeamId ?? null,
      createdBy: input.createdBy ?? null,
      createdAt: new Date(this._now().getTime()),
    };
    await this._teams.insertTeam(team);
    await this._audit?.writeAuditEvent({
      workspaceId: input.workspaceId,
      actorId: input.createdBy ?? "system",
      actionType: AUDIT_ACTION_TYPES.ENTITY_CREATED,
      entityType: "workspace_team",
      entityId: team.id,
      payload: { name: team.name, parentTeamId: team.parentTeamId },
    });
    return team;
  }

  async updateTeam(
    workspaceId: string,
    teamId: string,
    patch: Partial<Pick<WorkspaceTeam, "name" | "description" | "parentTeamId">>,
  ): Promise<void> {
    await this._teams.updateTeam(workspaceId, teamId, patch);
  }

  async deleteTeam(teamId: string, workspaceId: string, actorId: string): Promise<void> {
    await this._teams.deleteTeam(workspaceId, teamId);
    await this._audit?.writeAuditEvent({
      workspaceId,
      actorId,
      actionType: AUDIT_ACTION_TYPES.ENTITY_DELETED,
      entityType: "workspace_team",
      entityId: teamId,
      payload: {},
    });
  }

  async listTeams(workspaceId: string): Promise<WorkspaceTeam[]> {
    return this._teams.listTeams(workspaceId);
  }

  async addTeamMember(input: {
    workspaceId: string;
    teamId: string;
    userId: string;
    role?: TeamMemberRole;
  }): Promise<WorkspaceTeamMember> {
    const member: WorkspaceTeamMember = {
      teamId: input.teamId,
      userId: input.userId,
      role: input.role ?? "member",
      addedAt: new Date(this._now().getTime()),
    };
    await this._teams.insertTeamMember(input.workspaceId, member);
    return member;
  }

  async removeTeamMember(
    workspaceId: string,
    teamId: string,
    userId: string,
  ): Promise<void> {
    await this._teams.deleteTeamMember(workspaceId, teamId, userId);
  }

  async listTeamMembers(
    workspaceId: string,
    teamId: string,
  ): Promise<WorkspaceTeamMember[]> {
    return this._teams.listTeamMembers(workspaceId, teamId);
  }

  /** Sets the usage limits of a member or of a team (Req 3.6). */
  async setUsageLimits(
    workspaceId: string,
    scopeType: UsageLimitScopeType,
    scopeId: string,
    limits: {
      dailyCostLimitUsd?: number | null;
      dailySessionsLimit?: number | null;
      allowedPackIds?: string[] | null;
    },
    actorId = "system",
  ): Promise<UsageLimits> {
    const record: UsageLimits = {
      workspaceId,
      scopeType,
      scopeId,
      dailyCostLimitUsd: limits.dailyCostLimitUsd ?? null,
      dailySessionsLimit: limits.dailySessionsLimit ?? null,
      allowedPackIds: limits.allowedPackIds ?? null,
    };
    await this._limits.upsertLimits(record);
    await this._audit?.writeAuditEvent({
      workspaceId,
      actorId,
      actionType: AUDIT_ACTION_TYPES.USAGE_LIMITS_SET,
      entityType: scopeType,
      entityId: scopeId,
      payload: {
        dailyCostLimitUsd: record.dailyCostLimitUsd,
        dailySessionsLimit: record.dailySessionsLimit,
        allowedPackIds: record.allowedPackIds,
      },
    });
    return record;
  }

  async getUsageLimits(
    workspaceId: string,
    scopeType: UsageLimitScopeType,
    scopeId: string,
  ): Promise<UsageLimits | null> {
    return this._limits.getLimits(workspaceId, scopeType, scopeId);
  }

  /**
   * The gate that runs before every session: the member limits and the limits
   * of every team the member belongs to must all allow the session.
   */
  async checkUsageLimits(
    workspaceId: string,
    userId: string,
  ): Promise<UsageLimitDecision> {
    const scopes: { scopeType: UsageLimitScopeType; scopeId: string }[] = [
      { scopeType: "member", scopeId: userId },
    ];
    const teamIds = await this._teams.listTeamIdsForUser(workspaceId, userId);
    for (const teamId of teamIds) {
      scopes.push({ scopeType: "team", scopeId: teamId });
    }

    let decision: UsageLimitDecision = {
      allowed: true,
      breach: null,
      reason: null,
      warn: false,
      utilization: 0,
      scopeType: null,
      scopeId: null,
    };

    for (const scope of scopes) {
      const limits = await this._limits.getLimits(
        workspaceId,
        scope.scopeType,
        scope.scopeId,
      );
      if (!limits) continue;
      const usage = this._usage
        ? await this._usage.getDailyUsage(
            workspaceId,
            scope.scopeType,
            scope.scopeId,
          )
        : { dailyCostUsd: 0, dailySessions: 0, packIds: [] };
      const scoped = evaluateUsageLimits(limits, usage);
      if (!scoped.allowed) {
        if (decision.allowed) {
          decision = scoped;
        }
        continue;
      }
      if (scoped.utilization > decision.utilization) {
        decision = {
          ...scoped,
          warn: decision.warn || scoped.warn,
        };
      }
    }

    return decision;
  }
}

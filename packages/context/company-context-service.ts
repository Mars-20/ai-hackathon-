/**
 * CompanyContextService
 *
 * The single write-path for all agents. Agents call merge() to publish their
 * findings; they call getForAgent() to receive a typed slice of context.
 *
 * Design decisions:
 *  - DIP: depends on the SupabaseLike abstraction, not Supabase directly.
 *  - SRP: owns context persistence only — no business logic lives here.
 *  - OCP: adding a new agent context slice requires only a new type key in
 *    AgentContextMap; no edits to this service.
 *  - Concurrency: merge() uses optimistic last-write-wins on
 *    lastModifiedAt. The agent runtime ensures sequential per-workspace
 *    writes through the agent-loop serializer.
 *  - Error handling: every Supabase error propagates as a typed
 *    CompanyContextError; callers decide whether to retry or surface.
 */

import type {
  AgentContextMap,
  AgentName,
  CompanyContext,
  DecisionCompassContext,
  HrAgentContext,
  ISODateString,
  LandingPageAgentContext,
  Media360Context,
  RealEstateContext,
  SocialMediaAgentContext,
  TaxReliefContext,
  UUID,
  ValidationCopilotContext,
} from "./types";

// ── Persistence abstraction (DIP) ─────────────────────────────────────────────

export interface ContextRow {
  workspace_id: string;
  startup_id: string;
  context_json: CompanyContext;
  updated_at: string;
}

export interface ContextStore {
  upsertContext(row: ContextRow): Promise<{ error: { message: string } | null }>;
  fetchContext(
    workspaceId: UUID,
    startupId: UUID
  ): Promise<{ data: ContextRow | null; error: { message: string } | null }>;
}

// ── Error type ────────────────────────────────────────────────────────────────

export class CompanyContextError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = "CompanyContextError";
  }
}

// ── Service ───────────────────────────────────────────────────────────────────

export class CompanyContextService {
  constructor(private readonly store: ContextStore) {}

  /**
   * Fetches the current context for a workspace+startup pair.
   * Returns a fresh empty context when none exists yet.
   */
  async get(workspaceId: UUID, startupId: UUID): Promise<CompanyContext> {
    const { data, error } = await this.store.fetchContext(workspaceId, startupId);

    if (error) {
      throw new CompanyContextError(
        `Failed to fetch company context for workspace ${workspaceId}`,
        error
      );
    }

    if (!data) {
      return this.emptyContext(workspaceId, startupId);
    }

    return data.context_json;
  }

  /**
   * Applies a partial update to the stored context.
   * Uses deep merge (spread at the top level, then per-slice).
   * Callers supply only the fields they own — never the full object.
   */
  async merge(
    workspaceId: UUID,
    startupId: UUID,
    patch: Partial<CompanyContext>
  ): Promise<void> {
    const current = await this.get(workspaceId, startupId);
    const updated: CompanyContext = {
      ...current,
      ...patch,
      workspaceId,
      startupId,
      lastModifiedAt: new Date().toISOString() as ISODateString,
    };

    const { error } = await this.store.upsertContext({
      workspace_id: workspaceId,
      startup_id: startupId,
      context_json: updated,
      updated_at: updated.lastModifiedAt,
    });

    if (error) {
      throw new CompanyContextError(
        `Failed to persist company context for workspace ${workspaceId}`,
        error
      );
    }
  }

  /**
   * Returns a typed, agent-scoped slice of the context.
   * Agents receive only the fields they declared a dependency on (ISP).
   */
  async getForAgent<T extends AgentName>(
    workspaceId: UUID,
    startupId: UUID,
    agentName: T
  ): Promise<AgentContextMap[T]> {
    const full = await this.get(workspaceId, startupId);
    return this.projectSlice(full, agentName) as AgentContextMap[T];
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  private emptyContext(workspaceId: UUID, startupId: UUID): CompanyContext {
    return {
      workspaceId,
      startupId,
      lastModifiedAt: new Date().toISOString() as ISODateString,
    };
  }

  private projectSlice(
    full: CompanyContext,
    agentName: AgentName
  ):
    | ValidationCopilotContext
    | SocialMediaAgentContext
    | LandingPageAgentContext
    | HrAgentContext
    | DecisionCompassContext
    | Media360Context
    | RealEstateContext
    | TaxReliefContext {
    switch (agentName) {
      case "validation-copilot":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          rankedAssumptions: full.rankedAssumptions,
          riskyAssumption: full.riskyAssumption,
          decisionMemo: full.decisionMemo,
        };

      case "social-media-agent":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          decisionMemo: full.decisionMemo,
          brandVoice: full.brandVoice,
          platformMetrics: full.platformMetrics,
          audienceInsight: full.audienceInsight,
          conversionMetrics: full.conversionMetrics,
        };

      case "landing-page-agent":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          riskyAssumption: full.riskyAssumption,
          decisionMemo: full.decisionMemo,
          brandVoice: full.brandVoice,
          audienceInsight: full.audienceInsight,
          publishedLandingPage: full.publishedLandingPage,
          leadPipeline: full.leadPipeline,
          conversionMetrics: full.conversionMetrics,
        };

      case "hr-interview-agent":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          decisionMemo: full.decisionMemo,
          teamMembers: full.teamMembers,
          openRoles: full.openRoles,
          hiringRubrics: full.hiringRubrics,
          candidates: full.candidates,
        };

      case "decision-compass":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          decisionMemo: full.decisionMemo,
          decisionSessions: full.decisionSessions,
          strategicObjectives: full.strategicObjectives,
          riskTolerance: full.riskTolerance,
          decisionMakers: full.decisionMakers,
        };

      case "media-360":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          brandVoice: full.brandVoice,
          platformMetrics: full.platformMetrics,
          audienceInsight: full.audienceInsight,
          mediaMentions: full.mediaMentions,
          shareOfVoice: full.shareOfVoice,
          activeCampaigns: full.activeCampaigns,
          conversionMetrics: full.conversionMetrics,
        };

      case "real-estate-valuation":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          propertyPortfolio: full.propertyPortfolio,
          latestValuation: full.latestValuation,
        };

      case "tax-relief":
        return {
          workspaceId: full.workspaceId,
          startupId: full.startupId,
          startupProfile: full.startupProfile,
          taxProfile: full.taxProfile,
          taxReliefs: full.taxReliefs,
        };
    }
  }
}

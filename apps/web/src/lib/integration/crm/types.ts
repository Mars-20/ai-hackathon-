import type { HarnessEvent } from "../webhook-engine";

/**
 * CRM connector contract (Phase 6, task 6.7).
 *
 * Every connector is a pure module with an injected HTTP client, so the
 * mapping from platform decisions to CRM records can be unit tested.
 * Req 4.4.
 */

export interface CrmDecision {
  id: string;
  workspaceId: string;
  title: string;
  body: string;
  decidedAt: Date;
  tags?: string[];
}

export interface CrmContact {
  email: string;
  firstName?: string;
  lastName?: string;
  company?: string;
  phone?: string;
}

export interface CrmOpportunity {
  id: string;
  name: string;
  amount: number;
  stage: string;
  closeDate?: string;
}

export interface CrmRequest {
  method: "GET" | "POST" | "PATCH" | "PUT";
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface CrmResponse {
  status: number;
  body: string;
}

export interface CrmHttpClient {
  send(request: CrmRequest): Promise<CrmResponse>;
}

export interface CrmResult {
  connector: string;
  action: "saveDecision" | "syncContact" | "updateOpportunity";
  status: number;
  externalId: string | null;
  body: string;
}

export interface CRMConnector {
  readonly name: string;
  saveDecision(decision: CrmDecision): Promise<CrmResult>;
  syncContact(contact: CrmContact): Promise<CrmResult>;
  updateOpportunity(opportunity: CrmOpportunity): Promise<CrmResult>;
  /** The webhook event that triggers this connector (Req 4.4). */
  buildDecisionEvent(decision: CrmDecision): HarnessEvent;
}

/** The event type a CRM subscribes to (Req 4.4). */
export const CRM_DECISION_EVENT_TYPE = "decision:created" as const;

/** Builds the `decision:created` event that is delivered to a CRM. */
export function buildDecisionEvent(
  decision: CrmDecision,
  eventId: string,
): HarnessEvent {
  return {
    id: eventId,
    workspaceId: decision.workspaceId,
    eventType: CRM_DECISION_EVENT_TYPE,
    payload: {
      decisionId: decision.id,
      title: decision.title,
      body: decision.body,
      decidedAt: decision.decidedAt.toISOString(),
      tags: decision.tags ?? [],
    },
    createdAt: decision.decidedAt,
  };
}

/** Extracts a CRM object id from a response body when the payload carries one. */
export function extractExternalId(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const id = parsed["id"] ?? parsed["Id"] ?? parsed["data"] ?? parsed["result"];
    if (typeof id === "string") return id;
    if (typeof id === "number") return String(id);
    if (id && typeof id === "object") {
      const nested = id as Record<string, unknown>;
      const nestedId = nested["id"] ?? nested["Id"];
      if (typeof nestedId === "string") return nestedId;
      if (typeof nestedId === "number") return String(nestedId);
    }
  } catch {
    return null;
  }
  return null;
}

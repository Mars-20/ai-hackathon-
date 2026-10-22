import type { HarnessEvent } from "../webhook-engine";
import {
  buildDecisionEvent,
  extractExternalId,
  type CrmContact,
  type CrmDecision,
  type CrmHttpClient,
  type CrmOpportunity,
  type CrmResult,
  type CRMConnector,
} from "./types";

/**
 * HubSpot connector (Req 4.4). Decisions become CRM notes, contacts become
 * CRM contact objects and opportunities become CRM deals.
 */

export interface HubSpotConnectorOptions {
  http: CrmHttpClient;
  accessToken: string;
  baseUrl?: string;
  eventIdFactory?: () => string;
}

const DEFAULT_BASE_URL = "https://api.hubapi.com";

export class HubSpotConnector implements CRMConnector {
  readonly name = "hubspot";

  private readonly _http: CrmHttpClient;
  private readonly _accessToken: string;
  private readonly _baseUrl: string;
  private readonly _eventIdFactory: () => string;

  constructor(options: HubSpotConnectorOptions) {
    this._http = options.http;
    this._accessToken = options.accessToken;
    this._baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this._eventIdFactory = options.eventIdFactory ?? (() => `crm-${Date.now()}`);
  }

  buildDecisionEvent(decision: CrmDecision): HarnessEvent {
    return buildDecisionEvent(decision, this._eventIdFactory());
  }

  async saveDecision(decision: CrmDecision): Promise<CrmResult> {
    const body = JSON.stringify({
      properties: {
        hs_timestamp: decision.decidedAt.toISOString(),
        hs_note_body: `${decision.title}\n\n${decision.body}`,
      },
    });
    const response = await this._http.send({
      method: "POST",
      url: `${this._baseUrl}/crm/v3/objects/notes`,
      headers: this._headers(),
      body,
    });
    return this._result("saveDecision", response.status, response.body);
  }

  async syncContact(contact: CrmContact): Promise<CrmResult> {
    const body = JSON.stringify({
      properties: {
        email: contact.email,
        firstname: contact.firstName ?? "",
        lastname: contact.lastName ?? "",
        company: contact.company ?? "",
        phone: contact.phone ?? "",
      },
    });
    const response = await this._http.send({
      method: "POST",
      url: `${this._baseUrl}/crm/v3/objects/contacts`,
      headers: this._headers(),
      body,
    });
    return this._result("syncContact", response.status, response.body);
  }

  async updateOpportunity(opportunity: CrmOpportunity): Promise<CrmResult> {
    const body = JSON.stringify({
      properties: {
        dealname: opportunity.name,
        amount: String(opportunity.amount),
        dealstage: opportunity.stage,
        closedate: opportunity.closeDate ?? "",
      },
    });
    const response = await this._http.send({
      method: "PATCH",
      url: `${this._baseUrl}/crm/v3/objects/deals/${opportunity.id}`,
      headers: this._headers(),
      body,
    });
    return this._result("updateOpportunity", response.status, response.body);
  }

  private _headers(): Record<string, string> {
    return {
      "content-type": "application/json",
      authorization: `Bearer ${this._accessToken}`,
    };
  }

  private _result(
    action: CrmResult["action"],
    status: number,
    body: string,
  ): CrmResult {
    return {
      connector: this.name,
      action,
      status,
      externalId: extractExternalId(body),
      body,
    };
  }
}

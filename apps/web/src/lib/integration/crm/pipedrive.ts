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
 * Pipedrive connector (Req 4.4). Decisions become Pipedrive notes, contacts
 * become Pipedrive persons and opportunities become Pipedrive deals.
 */

export interface PipedriveConnectorOptions {
  http: CrmHttpClient;
  apiToken: string;
  baseUrl?: string;
  eventIdFactory?: () => string;
}

const DEFAULT_BASE_URL = "https://api.pipedrive.com/v1";

export class PipedriveConnector implements CRMConnector {
  readonly name = "pipedrive";

  private readonly _http: CrmHttpClient;
  private readonly _apiToken: string;
  private readonly _baseUrl: string;
  private readonly _eventIdFactory: () => string;

  constructor(options: PipedriveConnectorOptions) {
    this._http = options.http;
    this._apiToken = options.apiToken;
    this._baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this._eventIdFactory = options.eventIdFactory ?? (() => `crm-${Date.now()}`);
  }

  buildDecisionEvent(decision: CrmDecision): HarnessEvent {
    return buildDecisionEvent(decision, this._eventIdFactory());
  }

  async saveDecision(decision: CrmDecision): Promise<CrmResult> {
    const body = JSON.stringify({
      content: `${decision.title}\n\n${decision.body}`,
      "user_id": decision.id,
    });
    const response = await this._http.send({
      method: "POST",
      url: `${this._baseUrl}/notes`,
      headers: this._headers(),
      body,
    });
    return this._result("saveDecision", response.status, response.body);
  }

  async syncContact(contact: CrmContact): Promise<CrmResult> {
    const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ");
    const body = JSON.stringify({
      email: contact.email,
      name: name || contact.email,
      phone: contact.phone ?? "",
    });
    const response = await this._http.send({
      method: "POST",
      url: `${this._baseUrl}/persons`,
      headers: this._headers(),
      body,
    });
    return this._result("syncContact", response.status, response.body);
  }

  async updateOpportunity(opportunity: CrmOpportunity): Promise<CrmResult> {
    const body = JSON.stringify({
      name: opportunity.name,
      amount: opportunity.amount,
      stage: opportunity.stage,
    });
    const response = await this._http.send({
      method: "PATCH",
      url: `${this._baseUrl}/deals/${opportunity.id}`,
      headers: this._headers(),
      body,
    });
    return this._result("updateOpportunity", response.status, response.body);
  }

  private _headers(): Record<string, string> {
    return {
      "content-type": "application/json",
      authorization: `Bearer ${this._apiToken}`,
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

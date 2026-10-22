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
 * Salesforce connector (Req 4.4). Decisions become Salesforce tasks,
 * contacts become Salesforce contacts and opportunities become Salesforce
 * opportunities.
 */

export interface SalesforceConnectorOptions {
  http: CrmHttpClient;
  accessToken: string;
  instanceUrl: string;
  apiVersion?: string;
  eventIdFactory?: () => string;
}

const DEFAULT_API_VERSION = "v59.0";

export class SalesforceConnector implements CRMConnector {
  readonly name = "salesforce";

  private readonly _http: CrmHttpClient;
  private readonly _accessToken: string;
  private readonly _instanceUrl: string;
  private readonly _apiVersion: string;
  private readonly _eventIdFactory: () => string;

  constructor(options: SalesforceConnectorOptions) {
    this._http = options.http;
    this._accessToken = options.accessToken;
    this._instanceUrl = options.instanceUrl.replace(/\/+$/, "");
    this._apiVersion = options.apiVersion ?? DEFAULT_API_VERSION;
    this._eventIdFactory = options.eventIdFactory ?? (() => `crm-${Date.now()}`);
  }

  buildDecisionEvent(decision: CrmDecision): HarnessEvent {
    return buildDecisionEvent(decision, this._eventIdFactory());
  }

  async saveDecision(decision: CrmDecision): Promise<CrmResult> {
    const body = JSON.stringify({
      Subject: decision.title,
      Description: decision.body,
      Status: "Completed",
    });
    const response = await this._http.send({
      method: "POST",
      url: this._sobjectUrl("Task"),
      headers: this._headers(),
      body,
    });
    return this._result("saveDecision", response.status, response.body);
  }

  async syncContact(contact: CrmContact): Promise<CrmResult> {
    const body = JSON.stringify({
      Email: contact.email,
      FirstName: contact.firstName ?? "",
      LastName: contact.lastName ?? "",
      Company: contact.company ?? "",
      Phone: contact.phone ?? "",
    });
    const response = await this._http.send({
      method: "POST",
      url: this._sobjectUrl("Contact"),
      headers: this._headers(),
      body,
    });
    return this._result("syncContact", response.status, response.body);
  }

  async updateOpportunity(opportunity: CrmOpportunity): Promise<CrmResult> {
    const body = JSON.stringify({
      Name: opportunity.name,
      Amount: opportunity.amount,
      StageName: opportunity.stage,
      CloseDate: opportunity.closeDate ?? "",
    });
    const response = await this._http.send({
      method: "PATCH",
      url: this._sobjectUrl(`Opportunity/${opportunity.id}`),
      headers: this._headers(),
      body,
    });
    return this._result("updateOpportunity", response.status, response.body);
  }

  private _sobjectUrl(object: string): string {
    return `${this._instanceUrl}/services/data/${this._apiVersion}/sobjects/${object}`;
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

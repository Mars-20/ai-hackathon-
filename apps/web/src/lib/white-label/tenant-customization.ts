import {
  MAX_RETENTION_MONTHS,
  MIN_RETENTION_MONTHS,
  validateRetentionMonths,
  type RetentionValidationResult,
} from "./retention";

export { MAX_RETENTION_MONTHS, MIN_RETENTION_MONTHS, validateRetentionMonths };
export type { RetentionValidationResult };

/**
 * Tenant customization core (task 8.1).
 *
 * The module is pure: every database access goes through an injected port, so
 * the rules (retention range, pack isolation, the 48 hour pack update notice)
 * are unit-testable without a running Supabase. The Supabase implementations
 * live in `tenant-customization-server.ts`.
 */

export type LocalePreference = "ar" | "en" | "both";

export const LOCALE_PREFERENCES: readonly LocalePreference[] = ["ar", "en", "both"];

/** The notice period before a base pack update reaches the tenants. */
export const PACK_UPDATE_NOTICE_HOURS = 48;

export const PACK_UPDATE_NOTICE_MS = PACK_UPDATE_NOTICE_HOURS * 60 * 60 * 1000;

/** The apex domain the tenants are served from: {subdomain}.platform.app. */
export const DEFAULT_BASE_DOMAIN = "platform.app";

/**
 * Extracts the tenant subdomain of a request host.
 *
 * `{subdomain}.platform.app` yields the subdomain; every other host (the
 * apex, a preview deployment, localhost) yields null so the default theme is
 * used. The helper is pure so the routing rule stays unit-testable.
 */
export function resolveTenantSubdomain(
  host: string | null | undefined,
  baseDomain: string = DEFAULT_BASE_DOMAIN
): string | null {
  if (!host) {
    return null;
  }
  const withoutPort = host.split(":")[0]?.trim().toLowerCase() ?? "";
  if (!withoutPort) {
    return null;
  }
  const suffix = `.${baseDomain.toLowerCase()}`;
  if (!withoutPort.endsWith(suffix)) {
    return null;
  }
  const label = withoutPort.slice(0, withoutPort.length - suffix.length);
  if (!label || label.includes(".")) {
    return null;
  }
  return label;
}

/** Fallback contact link used when a tenant did not configure one. */
export const DEFAULT_SUPPORT_CONTACT_URL =
  "mailto:support@platform.app?subject=Enable%20Skill%20Pack";

export interface TenantCustomization {
  workspaceId: string;
  platformName: string;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  subdomain: string | null;
  localePreference: LocalePreference;
  dataRetentionMonths: number;
  stagingWorkspaceId: string | null;
  supportContactUrl: string | null;
}

export interface CustomizationUpdate {
  platformName?: string;
  logoUrl?: string | null;
  primaryColor?: string;
  secondaryColor?: string;
  subdomain?: string | null;
  localePreference?: LocalePreference;
  dataRetentionMonths?: number;
  supportContactUrl?: string | null;
}

export interface CustomPack {
  packId: string;
  name: string;
  description: string;
  manifest: Record<string, unknown>;
  playbooks: Record<string, unknown>;
  knowledge: Record<string, unknown>;
  createdAt: Date;
}

export interface WorkspacePackSetting {
  workspaceId: string;
  packId: string;
  enabled: boolean;
  config: Record<string, unknown>;
}

export interface PackUpdateNotice {
  id: string;
  packId: string;
  version: string;
  note: string;
  effectiveAt: Date;
  notifiedAt: Date;
}

export interface StagingWorkspace {
  workspaceId: string;
  name: string;
  copiedPackIds: string[];
}

/**
 * The answer to "can this tenant use that pack right now" (Req 7.5).
 * A disabled pack returns a clear message and a contact link.
 */
export type PackAccess =
  | { status: "enabled"; packId: string; workspaceId: string }
  | {
      status: "disabled";
      packId: string;
      workspaceId: string;
      message: string;
      contactUrl: string;
    };

export type TenantErrorCode =
  | "TENANT_NOT_FOUND"
  | "INVALID_RETENTION_MONTHS"
  | "INVALID_COLOR"
  | "INVALID_LOCALE"
  | "INVALID_PACK_ID"
  | "PACK_NOT_ENABLED"
  | "INVALID_EFFECTIVE_AT";

export class TenantCustomizationError extends Error {
  readonly code: TenantErrorCode;

  constructor(code: TenantErrorCode, message: string) {
    super(message);
    this.name = "TenantCustomizationError";
    this.code = code;
  }
}

export interface TenantCustomizationStore {
  get(workspaceId: string): Promise<TenantCustomization | null>;
  save(customization: TenantCustomization): Promise<TenantCustomization>;
}

export interface WorkspacePackSettingsStore {
  list(workspaceId: string): Promise<WorkspacePackSetting[]>;
  setEnabled(
    workspaceId: string,
    packId: string,
    enabled: boolean
  ): Promise<WorkspacePackSetting>;
  listWorkspacesUsingPack(packId: string): Promise<string[]>;
  copySettings(
    sourceWorkspaceId: string,
    targetWorkspaceId: string
  ): Promise<WorkspacePackSetting[]>;
}

export interface CustomPackStore {
  insert(workspaceId: string, pack: CustomPack): Promise<CustomPack>;
  list(workspaceId: string): Promise<CustomPack[]>;
}

export interface WorkspaceProvisioningStore {
  createStagingWorkspace(
    sourceWorkspaceId: string,
    name: string
  ): Promise<string>;
}

export interface PackUpdateNoticeStore {
  insert(notice: PackUpdateNotice): Promise<PackUpdateNotice>;
}

export interface TenantNotificationSink {
  notifyPackUpdate(workspaceId: string, notice: PackUpdateNotice): Promise<void>;
}

export interface TenantManagerPorts {
  customizations: TenantCustomizationStore;
  packSettings: WorkspacePackSettingsStore;
  customPacks: CustomPackStore;
  workspaces: WorkspaceProvisioningStore;
  notices: PackUpdateNoticeStore;
  notifications: TenantNotificationSink;
}

export interface TenantManagerOptions {
  clock?: () => Date;
  idFactory?: () => string;
}

const PACK_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function isValidPackId(packId: string): boolean {
  return PACK_ID_PATTERN.test(packId);
}

export function isValidColor(color: string): boolean {
  return COLOR_PATTERN.test(color);
}

/** The effective date of a pack update when the notice starts now. */
export function packUpdateEffectiveAt(now: Date): Date {
  return new Date(now.getTime() + PACK_UPDATE_NOTICE_MS);
}

/**
 * The TenantManager owns every white-label rule. It never talks to a database
 * directly, it only uses the injected ports.
 */
export class TenantManager {
  private readonly _ports: TenantManagerPorts;
  private readonly _clock: () => Date;
  private readonly _idFactory: () => string;

  constructor(ports: TenantManagerPorts, options: TenantManagerOptions = {}) {
    this._ports = ports;
    this._clock = options.clock ?? (() => new Date());
    this._idFactory = options.idFactory ?? (() => `notice-${Date.now()}`);
  }

  async getCustomization(
    tenantId: string
  ): Promise<TenantCustomization | null> {
    return this._ports.customizations.get(tenantId);
  }

  /**
   * Updates the tenant branding and policy. The retention range is validated
   * by the shared rule so the API and the database agree (Req 11.2).
   */
  async updateCustomization(
    tenantId: string,
    update: CustomizationUpdate
  ): Promise<TenantCustomization> {
    const current = await this._ports.customizations.get(tenantId);
    if (!current) {
      throw new TenantCustomizationError(
        "TENANT_NOT_FOUND",
        `Tenant "${tenantId}" has no customization record.`
      );
    }

    if (update.dataRetentionMonths !== undefined) {
      const validation = validateRetentionMonths(update.dataRetentionMonths);
      if (!validation.valid) {
        throw new TenantCustomizationError(
          "INVALID_RETENTION_MONTHS",
          validation.error ?? "Invalid data retention period."
        );
      }
    }
    if (update.primaryColor !== undefined && !isValidColor(update.primaryColor)) {
      throw new TenantCustomizationError(
        "INVALID_COLOR",
        `primaryColor must be a hex color, got "${update.primaryColor}".`
      );
    }
    if (
      update.secondaryColor !== undefined &&
      !isValidColor(update.secondaryColor)
    ) {
      throw new TenantCustomizationError(
        "INVALID_COLOR",
        `secondaryColor must be a hex color, got "${update.secondaryColor}".`
      );
    }
    if (
      update.localePreference !== undefined &&
      !LOCALE_PREFERENCES.includes(update.localePreference)
    ) {
      throw new TenantCustomizationError(
        "INVALID_LOCALE",
        `localePreference must be one of ${LOCALE_PREFERENCES.join(", ")}.`
      );
    }

    const next: TenantCustomization = {
      ...current,
      ...stripUndefined(update),
    };

    return this._ports.customizations.save(next);
  }

  async enablePack(tenantId: string, packId: string): Promise<WorkspacePackSetting> {
    this._assertPackId(packId);
    return this._ports.packSettings.setEnabled(tenantId, packId, true);
  }

  async disablePack(
    tenantId: string,
    packId: string
  ): Promise<WorkspacePackSetting> {
    this._assertPackId(packId);
    return this._ports.packSettings.setEnabled(tenantId, packId, false);
  }

  /** Registers a tenant private Skill Pack (Req 7.4). */
  async addCustomPack(tenantId: string, pack: CustomPack): Promise<CustomPack> {
    this._assertPackId(pack.packId);
    if (!pack.name || pack.name.trim().length === 0) {
      throw new TenantCustomizationError(
        "INVALID_PACK_ID",
        "A custom pack needs a name."
      );
    }
    return this._ports.customPacks.insert(tenantId, pack);
  }

  async listCustomPacks(tenantId: string): Promise<CustomPack[]> {
    return this._ports.customPacks.list(tenantId);
  }

  /** The packs enabled for this workspace only (Req 7.3). */
  async listEnabledPacks(tenantId: string): Promise<WorkspacePackSetting[]> {
    const settings = await this._ports.packSettings.list(tenantId);
    return settings.filter((setting) => setting.enabled);
  }

  /**
   * Decides whether a tenant may use a pack. A disabled pack answers with a
   * clear message and a contact link (Req 7.5).
   */
  async resolvePackAccess(
    tenantId: string,
    packId: string
  ): Promise<PackAccess> {
    this._assertPackId(packId);
    const settings = await this._ports.packSettings.list(tenantId);
    const setting = settings.find((entry) => entry.packId === packId);
    if (setting && setting.enabled) {
      return { status: "enabled", packId, workspaceId: tenantId };
    }
    const customization = await this._ports.customizations.get(tenantId);
    const contactUrl =
      customization?.supportContactUrl ?? DEFAULT_SUPPORT_CONTACT_URL;
    return {
      status: "disabled",
      packId,
      workspaceId: tenantId,
      message:
        `The Skill Pack "${packId}" is not enabled in your environment. ` +
        `Ask your workspace administrator to enable it.`,
      contactUrl,
    };
  }

  /**
   * Creates a staging workspace that mirrors the full tenant settings
   * (Req 7.9).
   */
  async createStagingWorkspace(tenantId: string): Promise<StagingWorkspace> {
    const customization = await this._ports.customizations.get(tenantId);
    if (!customization) {
      throw new TenantCustomizationError(
        "TENANT_NOT_FOUND",
        `Tenant "${tenantId}" has no customization record.`
      );
    }

    const name = `${customization.platformName} (staging)`;
    const stagingWorkspaceId = await this._ports.workspaces.createStagingWorkspace(
      tenantId,
      name
    );

    await this._ports.customizations.save({
      ...customization,
      workspaceId: stagingWorkspaceId,
      platformName: customization.platformName,
      logoUrl: customization.logoUrl,
      primaryColor: customization.primaryColor,
      secondaryColor: customization.secondaryColor,
      subdomain: null,
      localePreference: customization.localePreference,
      dataRetentionMonths: customization.dataRetentionMonths,
      stagingWorkspaceId: null,
      supportContactUrl: customization.supportContactUrl,
    });

    const copied = await this._ports.packSettings.copySettings(
      tenantId,
      stagingWorkspaceId
    );

    await this._ports.customizations.save({
      ...customization,
      stagingWorkspaceId,
    });

    return {
      workspaceId: stagingWorkspaceId,
      name,
      copiedPackIds: copied.map((setting) => setting.packId),
    };
  }

  /**
   * Notifies every tenant that uses a pack about an incoming base pack update.
   * The notice period is 48 hours (Req 7.8).
   */
  async notifyPackUpdate(
    packId: string,
    updateNote: string,
    effectiveAt: Date
  ): Promise<{ notice: PackUpdateNotice; notifiedWorkspaceIds: string[] }> {
    this._assertPackId(packId);
    const now = this._clock();
    if (effectiveAt.getTime() <= now.getTime()) {
      throw new TenantCustomizationError(
        "INVALID_EFFECTIVE_AT",
        "effectiveAt must be in the future so the 48 hour notice can be sent."
      );
    }

    const notice: PackUpdateNotice = {
      id: this._idFactory(),
      packId,
      version: updateNote,
      note: updateNote,
      effectiveAt,
      notifiedAt: now,
    };
    const stored = await this._ports.notices.insert(notice);

    const workspaceIds = await this._ports.packSettings.listWorkspacesUsingPack(
      packId
    );
    for (const workspaceId of workspaceIds) {
      await this._ports.notifications.notifyPackUpdate(workspaceId, stored);
    }

    return { notice: stored, notifiedWorkspaceIds: workspaceIds };
  }

  private _assertPackId(packId: string): void {
    if (!isValidPackId(packId)) {
      throw new TenantCustomizationError(
        "INVALID_PACK_ID",
        `"${packId}" is not a valid Skill Pack id.`
      );
    }
  }
}

function stripUndefined(update: CustomizationUpdate): CustomizationUpdate {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(update)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as CustomizationUpdate;
}

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceRoleClient } from "@/lib/supabase/server";

import {
  TenantManager,
  resolveTenantSubdomain,
  type CustomPack,
  type CustomPackStore,
  type CustomizationUpdate,
  type PackUpdateNotice,
  type PackUpdateNoticeStore,
  type TenantCustomization,
  type TenantCustomizationStore,
  type TenantManagerOptions,
  type TenantManagerPorts,
  type TenantNotificationSink,
  type WorkspacePackSetting,
  type WorkspacePackSettingsStore,
  type WorkspaceProvisioningStore,
} from "./tenant-customization";

/**
 * Supabase implementations of the tenant customization ports. The rules stay
 * in the pure module, this file only knows the table layout.
 */

interface TenantCustomizationRow {
  workspace_id: string;
  platform_name: string;
  logo_url: string | null;
  primary_color: string;
  secondary_color: string;
  subdomain: string | null;
  locale_preference: string;
  data_retention_months: number;
  staging_workspace_id: string | null;
  support_contact_url: string | null;
}

interface PackSettingRow {
  workspace_id: string;
  pack_id: string;
  enabled: boolean;
  config: Record<string, unknown> | null;
}

interface CustomPackRow {
  pack_id: string;
  name: string;
  description: string;
  manifest: Record<string, unknown> | null;
  playbooks: Record<string, unknown> | null;
  knowledge: Record<string, unknown> | null;
  created_at: string;
}

function mapCustomization(row: TenantCustomizationRow): TenantCustomization {
  return {
    workspaceId: row.workspace_id,
    platformName: row.platform_name,
    logoUrl: row.logo_url,
    primaryColor: row.primary_color,
    secondaryColor: row.secondary_color,
    subdomain: row.subdomain,
    localePreference: row.locale_preference as TenantCustomization["localePreference"],
    dataRetentionMonths: row.data_retention_months,
    stagingWorkspaceId: row.staging_workspace_id,
    supportContactUrl: row.support_contact_url,
  };
}

function mapPackSetting(row: PackSettingRow): WorkspacePackSetting {
  return {
    workspaceId: row.workspace_id,
    packId: row.pack_id,
    enabled: row.enabled,
    config: row.config ?? {},
  };
}

function mapCustomPack(row: CustomPackRow): CustomPack {
  return {
    packId: row.pack_id,
    name: row.name,
    description: row.description,
    manifest: row.manifest ?? {},
    playbooks: row.playbooks ?? {},
    knowledge: row.knowledge ?? {},
    createdAt: new Date(row.created_at),
  };
}

export function createSupabaseTenantCustomizationStore(
  client: SupabaseClient
): TenantCustomizationStore {
  return {
    async get(workspaceId: string): Promise<TenantCustomization | null> {
      const { data, error } = await client
        .from("tenant_customizations")
        .select("*")
        .eq("workspace_id", workspaceId)
        .maybeSingle();
      if (error) {
        throw new Error(
          `Failed to load the customization of "${workspaceId}": ${error.message}`
        );
      }
      if (!data) {
        return null;
      }
      return mapCustomization(data as unknown as TenantCustomizationRow);
    },

    async save(customization: TenantCustomization): Promise<TenantCustomization> {
      const { data, error } = await client
        .from("tenant_customizations")
        .upsert(
          {
            workspace_id: customization.workspaceId,
            platform_name: customization.platformName,
            logo_url: customization.logoUrl,
            primary_color: customization.primaryColor,
            secondary_color: customization.secondaryColor,
            subdomain: customization.subdomain,
            locale_preference: customization.localePreference,
            data_retention_months: customization.dataRetentionMonths,
            staging_workspace_id: customization.stagingWorkspaceId,
            support_contact_url: customization.supportContactUrl,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "workspace_id" }
        )
        .select("*")
        .maybeSingle();
      if (error) {
        throw new Error(
          `Failed to save the customization of "${customization.workspaceId}": ${error.message}`
        );
      }
      return mapCustomization(data as unknown as TenantCustomizationRow);
    },
  };
}

export function createSupabaseWorkspacePackSettingsStore(
  client: SupabaseClient
): WorkspacePackSettingsStore {
  return {
    async list(workspaceId: string): Promise<WorkspacePackSetting[]> {
      const { data, error } = await client
        .from("workspace_pack_settings")
        .select("*")
        .eq("workspace_id", workspaceId);
      if (error) {
        throw new Error(
          `Failed to list the pack settings of "${workspaceId}": ${error.message}`
        );
      }
      return ((data ?? []) as unknown as PackSettingRow[]).map(mapPackSetting);
    },

    async setEnabled(
      workspaceId: string,
      packId: string,
      enabled: boolean
    ): Promise<WorkspacePackSetting> {
      const { data, error } = await client
        .from("workspace_pack_settings")
        .upsert(
          { workspace_id: workspaceId, pack_id: packId, enabled },
          { onConflict: "workspace_id,pack_id" }
        )
        .select("*")
        .maybeSingle();
      if (error) {
        throw new Error(
          `Failed to ${enabled ? "enable" : "disable"} the pack "${packId}": ${error.message}`
        );
      }
      return mapPackSetting(data as unknown as PackSettingRow);
    },

    async listWorkspacesUsingPack(packId: string): Promise<string[]> {
      const { data, error } = await client
        .from("workspace_pack_settings")
        .select("workspace_id")
        .eq("pack_id", packId)
        .eq("enabled", true);
      if (error) {
        throw new Error(
          `Failed to list the workspaces using the pack "${packId}": ${error.message}`
        );
      }
      const rows = (data ?? []) as unknown as { workspace_id: string }[];
      return Array.from(new Set(rows.map((row) => row.workspace_id)));
    },

    async copySettings(
      sourceWorkspaceId: string,
      targetWorkspaceId: string
    ): Promise<WorkspacePackSetting[]> {
      const source = await this.list(sourceWorkspaceId);
      const copied: WorkspacePackSetting[] = [];
      for (const setting of source) {
        copied.push(
          await this.setEnabled(
            targetWorkspaceId,
            setting.packId,
            setting.enabled
          )
        );
      }
      return copied;
    },
  };
}

export function createSupabaseCustomPackStore(
  client: SupabaseClient
): CustomPackStore {
  return {
    async insert(workspaceId: string, pack: CustomPack): Promise<CustomPack> {
      const { data, error } = await client
        .from("tenant_custom_packs")
        .upsert(
          {
            workspace_id: workspaceId,
            pack_id: pack.packId,
            name: pack.name,
            description: pack.description,
            manifest: pack.manifest,
            playbooks: pack.playbooks,
            knowledge: pack.knowledge,
          },
          { onConflict: "workspace_id,pack_id" }
        )
        .select("*")
        .maybeSingle();
      if (error) {
        throw new Error(
          `Failed to store the custom pack "${pack.packId}": ${error.message}`
        );
      }
      return mapCustomPack(data as unknown as CustomPackRow);
    },

    async list(workspaceId: string): Promise<CustomPack[]> {
      const { data, error } = await client
        .from("tenant_custom_packs")
        .select("*")
        .eq("workspace_id", workspaceId);
      if (error) {
        throw new Error(
          `Failed to list the custom packs of "${workspaceId}": ${error.message}`
        );
      }
      return ((data ?? []) as unknown as CustomPackRow[]).map(mapCustomPack);
    },
  };
}

export function createSupabaseWorkspaceProvisioningStore(
  client: SupabaseClient
): WorkspaceProvisioningStore {
  return {
    async createStagingWorkspace(
      sourceWorkspaceId: string,
      name: string
    ): Promise<string> {
      const { data: source, error: sourceError } = await client
        .from("workspaces")
        .select("id, slug, owner_id, plan")
        .eq("id", sourceWorkspaceId)
        .maybeSingle();
      if (sourceError) {
        throw new Error(
          `Failed to load the workspace "${sourceWorkspaceId}": ${sourceError.message}`
        );
      }
      if (!source) {
        throw new Error(`The workspace "${sourceWorkspaceId}" does not exist.`);
      }
      const owner = source as unknown as {
        slug: string;
        owner_id: string;
        plan: string;
      };
      const { data, error } = await client
        .from("workspaces")
        .insert({
          name,
          slug: `${owner.slug}-staging-${Date.now()}`,
          owner_id: owner.owner_id,
          plan: owner.plan,
        })
        .select("id")
        .maybeSingle();
      if (error) {
        throw new Error(`Failed to create the staging workspace: ${error.message}`);
      }
      const created = data as unknown as { id: string };
      return created.id;
    },
  };
}

export function createSupabasePackUpdateNoticeStore(
  client: SupabaseClient
): PackUpdateNoticeStore {
  return {
    async insert(notice: PackUpdateNotice): Promise<PackUpdateNotice> {
      const { data, error } = await client
        .from("pack_update_notices")
        .insert({
          id: notice.id,
          pack_id: notice.packId,
          version: notice.version,
          note: notice.note,
          effective_at: notice.effectiveAt.toISOString(),
          notified_at: notice.notifiedAt.toISOString(),
        })
        .select("*")
        .maybeSingle();
      if (error) {
        throw new Error(
          `Failed to store the pack update notice for "${notice.packId}": ${error.message}`
        );
      }
      const row = data as unknown as {
        id: string;
        pack_id: string;
        version: string;
        note: string;
        effective_at: string;
        notified_at: string;
      };
      return {
        id: row.id,
        packId: row.pack_id,
        version: row.version,
        note: row.note,
        effectiveAt: new Date(row.effective_at),
        notifiedAt: new Date(row.notified_at),
      };
    },
  };
}

/** The tenant notification sink writes an owner alert per notified tenant. */
export function createOwnerAlertNotificationSink(
  client: SupabaseClient
): TenantNotificationSink {
  return {
    async notifyPackUpdate(
      workspaceId: string,
      notice: PackUpdateNotice
    ): Promise<void> {
      const { error } = await client.from("owner_alerts").insert({
        kind: "pack_update",
        ref_key: notice.packId,
        payload: {
          workspaceId,
          noticeId: notice.id,
          version: notice.version,
          note: notice.note,
          effectiveAt: notice.effectiveAt.toISOString(),
        },
      });
      if (error) {
        throw new Error(
          `Failed to notify the tenant "${workspaceId}": ${error.message}`
        );
      }
    },
  };
}

export function createServerTenantManagerPorts(
  client: SupabaseClient
): TenantManagerPorts {
  return {
    customizations: createSupabaseTenantCustomizationStore(client),
    packSettings: createSupabaseWorkspacePackSettingsStore(client),
    customPacks: createSupabaseCustomPackStore(client),
    workspaces: createSupabaseWorkspaceProvisioningStore(client),
    notices: createSupabasePackUpdateNoticeStore(client),
    notifications: createOwnerAlertNotificationSink(client),
  };
}

export function createServerTenantManager(
  client?: SupabaseClient,
  options: TenantManagerOptions = {}
): TenantManager {
  const db = client ?? createServiceRoleClient();
  return new TenantManager(createServerTenantManagerPorts(db), options);
}

export type { CustomizationUpdate };

/**
 * Resolves the tenant customization of a request host (Req 7.1, 7.6).
 *
 * `{subdomain}.platform.app` selects the tenant; the apex, a preview
 * deployment or a missing row fall back to the default theme (null).
 */
export async function resolveTenantThemeByHost(
  host: string | null | undefined,
  options: { client?: SupabaseClient; baseDomain?: string } = {}
): Promise<TenantCustomization | null> {
  const subdomain = resolveTenantSubdomain(host, options.baseDomain);
  if (!subdomain) {
    return null;
  }
  const db = options.client ?? createServiceRoleClient();
  const { data, error } = await db
    .from("tenant_customizations")
    .select("*")
    .eq("subdomain", subdomain)
    .maybeSingle();
  if (error || !data) {
    return null;
  }
  return mapCustomization(data as unknown as TenantCustomizationRow);
}

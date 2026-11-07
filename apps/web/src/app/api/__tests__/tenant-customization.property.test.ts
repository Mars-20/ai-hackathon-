import * as fc from "fast-check";
import path from "node:path";
import { describe, expect, test } from "vitest";

import {
  DEFAULT_SUPPORT_CONTACT_URL,
  PACK_UPDATE_NOTICE_HOURS,
  TenantCustomizationError,
  TenantManager,
  resolveTenantSubdomain,
  type CustomPack,
  type CustomizationUpdate,
  type PackUpdateNotice,
  type TenantCustomization,
  type TenantManagerPorts,
  type WorkspacePackSetting,
} from "@/lib/white-label/tenant-customization";

const REPO_ROOT = path.resolve(process.cwd(), "..", "..");
const WHITE_LABEL_MIGRATION = "supabase/migrations/20261016000000_white_label.sql";

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_TENANT_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-10-21T00:00:00.000Z");

function customization(
  overrides: Partial<TenantCustomization> = {}
): TenantCustomization {
  return {
    workspaceId: TENANT_ID,
    platformName: "Validation Copilot",
    logoUrl: null,
    primaryColor: "#0F172A",
    secondaryColor: "#3B82F6",
    subdomain: "acme",
    localePreference: "both",
    dataRetentionMonths: 24,
    stagingWorkspaceId: null,
    supportContactUrl: null,
    ...overrides,
  };
}

class FakeCustomizationStore {
  readonly records = new Map<string, TenantCustomization>();

  async get(workspaceId: string): Promise<TenantCustomization | null> {
    return this.records.get(workspaceId) ?? null;
  }

  async save(value: TenantCustomization): Promise<TenantCustomization> {
    this.records.set(value.workspaceId, value);
    return value;
  }
}

class FakePackSettingsStore {
  readonly rows = new Map<string, WorkspacePackSetting>();
  readonly copied: Array<[string, string]> = [];

  private key(workspaceId: string, packId: string): string {
    return `${workspaceId}::${packId}`;
  }

  async list(workspaceId: string): Promise<WorkspacePackSetting[]> {
    return [...this.rows.values()].filter((row) => row.workspaceId === workspaceId);
  }

  async setEnabled(
    workspaceId: string,
    packId: string,
    enabled: boolean
  ): Promise<WorkspacePackSetting> {
    const row: WorkspacePackSetting = {
      workspaceId,
      packId,
      enabled,
      config: {},
    };
    this.rows.set(this.key(workspaceId, packId), row);
    return row;
  }

  async listWorkspacesUsingPack(packId: string): Promise<string[]> {
    const ids = new Set<string>();
    for (const row of this.rows.values()) {
      if (row.packId === packId && row.enabled) {
        ids.add(row.workspaceId);
      }
    }
    return [...ids];
  }

  async copySettings(
    sourceWorkspaceId: string,
    targetWorkspaceId: string
  ): Promise<WorkspacePackSetting[]> {
    this.copied.push([sourceWorkspaceId, targetWorkspaceId]);
    const source = await this.list(sourceWorkspaceId);
    for (const row of source) {
      const copy: WorkspacePackSetting = {
        ...row,
        workspaceId: targetWorkspaceId,
      };
      this.rows.set(this.key(targetWorkspaceId, row.packId), copy);
    }
    return source;
  }
}

class FakeCustomPackStore {
  readonly packs = new Map<string, CustomPack[]>();

  async insert(workspaceId: string, pack: CustomPack): Promise<CustomPack> {
    const list = this.packs.get(workspaceId) ?? [];
    list.push(pack);
    this.packs.set(workspaceId, list);
    return pack;
  }

  async list(workspaceId: string): Promise<CustomPack[]> {
    return this.packs.get(workspaceId) ?? [];
  }
}

class FakeWorkspaceStore {
  readonly created: Array<{ source: string; name: string }> = [];
  private counter = 0;

  async createStagingWorkspace(
    sourceWorkspaceId: string,
    name: string
  ): Promise<string> {
    this.created.push({ source: sourceWorkspaceId, name });
    this.counter += 1;
    return `staging-${this.counter}`;
  }
}

class FakeNoticeStore {
  readonly notices: PackUpdateNotice[] = [];

  async insert(notice: PackUpdateNotice): Promise<PackUpdateNotice> {
    this.notices.push(notice);
    return notice;
  }
}

class FakeNotificationSink {
  readonly sent: Array<{ workspaceId: string; notice: PackUpdateNotice }> = [];

  async notifyPackUpdate(
    workspaceId: string,
    notice: PackUpdateNotice
  ): Promise<void> {
    this.sent.push({ workspaceId, notice });
  }
}

function buildManager(overrides: Partial<TenantManagerPorts> = {}) {
  const customizations = new FakeCustomizationStore();
  const packSettings = new FakePackSettingsStore();
  const customPacks = new FakeCustomPackStore();
  const workspaces = new FakeWorkspaceStore();
  const notices = new FakeNoticeStore();
  const notifications = new FakeNotificationSink();

  const ports: TenantManagerPorts = {
    customizations,
    packSettings,
    customPacks,
    workspaces,
    notices,
    notifications,
    ...overrides,
  };

  let counter = 0;
  const manager = new TenantManager(ports, {
    clock: () => NOW,
    idFactory: () => {
      counter += 1;
      return `notice-${counter}`;
    },
  });

  return { manager, customizations, packSettings, customPacks, workspaces, notices, notifications };
}

describe("tenant customization - data retention range (Property 17)", () => {
  test("the range [6, 84] is enforced at the application level", async () => {
    const { manager, customizations } = buildManager();
    await customizations.save(customization());

    await fc.assert(
      fc.asyncProperty(fc.integer({ min: -100, max: 200 }), async (months) => {
        const inRange = months >= 6 && months <= 84;
        if (!inRange) {
          await expect(
            manager.updateCustomization(TENANT_ID, {
              dataRetentionMonths: months,
            })
          ).rejects.toBeInstanceOf(TenantCustomizationError);
          await expect(
            manager.updateCustomization(TENANT_ID, {
              dataRetentionMonths: months,
            })
          ).rejects.toMatchObject({ code: "INVALID_RETENTION_MONTHS" });
          // The stored record keeps the last valid value.
          const stored = await customizations.get(TENANT_ID);
          expect(stored?.dataRetentionMonths).not.toBe(months);
          expect(stored?.dataRetentionMonths).toBeGreaterThanOrEqual(6);
          expect(stored?.dataRetentionMonths).toBeLessThanOrEqual(84);
          return true;
        }
        const updated = await manager.updateCustomization(TENANT_ID, {
          dataRetentionMonths: months,
        });
        expect(updated.dataRetentionMonths).toBe(months);
        const stored = await customizations.get(TENANT_ID);
        expect(stored?.dataRetentionMonths).toBe(months);
        return true;
      }),
      { numRuns: 120 }
    );
  });

  test("the range [6, 84] is enforced at the database level", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const sql = readFileSync(
      join(REPO_ROOT, WHITE_LABEL_MIGRATION),
      "utf8"
    );
    expect(sql).toMatch(
      /check\s*\(\s*data_retention_months\s+between\s+6\s+and\s+84\s*\)/
    );
  });

  test("the boundaries 6 and 84 are accepted and 5 and 85 are rejected", async () => {
    const { manager, customizations } = buildManager();
    await customizations.save(customization());

    for (const months of [6, 84]) {
      const updated = await manager.updateCustomization(TENANT_ID, {
        dataRetentionMonths: months,
      });
      expect(updated.dataRetentionMonths).toBe(months);
    }
    for (const months of [5, 85]) {
      await expect(
        manager.updateCustomization(TENANT_ID, { dataRetentionMonths: months })
      ).rejects.toMatchObject({ code: "INVALID_RETENTION_MONTHS" });
    }
  });
});

describe("tenant pack isolation (Req 7.3, 7.5)", () => {
  test("only the packs enabled for the workspace are listed", async () => {
    const { manager, packSettings } = buildManager();
    await packSettings.setEnabled(TENANT_ID, "validation-copilot", true);
    await packSettings.setEnabled(TENANT_ID, "brand-identity", false);
    await packSettings.setEnabled(OTHER_TENANT_ID, "brand-identity", true);

    const enabled = await manager.listEnabledPacks(TENANT_ID);
    expect(enabled.map((row) => row.packId)).toEqual(["validation-copilot"]);
    expect(enabled.every((row) => row.enabled)).toBe(true);
  });

  test("a disabled pack returns a clear message and a contact link", async () => {
    const { manager, customizations } = buildManager();
    await customizations.save(customization());

    const access = await manager.resolvePackAccess(TENANT_ID, "brand-identity");
    expect(access.status).toBe("disabled");
    if (access.status !== "disabled") {
      throw new Error("expected a disabled access result");
    }
    expect(access.message).toContain("brand-identity");
    expect(access.message).toContain("not enabled in your environment");
    expect(access.contactUrl).toBe(DEFAULT_SUPPORT_CONTACT_URL);
  });

  test("the tenant contact link wins over the default one", async () => {
    const { manager, customizations } = buildManager();
    await customizations.save(
      customization({ supportContactUrl: "mailto:owner@acme.test" })
    );

    const access = await manager.resolvePackAccess(TENANT_ID, "brand-identity");
    expect(access.status).toBe("disabled");
    if (access.status !== "disabled") {
      throw new Error("expected a disabled access result");
    }
    expect(access.contactUrl).toBe("mailto:owner@acme.test");
  });

  test("an enabled pack is accessible", async () => {
    const { manager, packSettings } = buildManager();
    await packSettings.setEnabled(TENANT_ID, "validation-copilot", true);

    const access = await manager.resolvePackAccess(
      TENANT_ID,
      "validation-copilot"
    );
    expect(access.status).toBe("enabled");
  });

  test("enabling and disabling a pack is isolated per tenant", async () => {
    const { manager, packSettings } = buildManager();
    await manager.enablePack(TENANT_ID, "brand-identity");
    await manager.disablePack(OTHER_TENANT_ID, "brand-identity");

    const mine = await manager.listEnabledPacks(TENANT_ID);
    const theirs = await manager.listEnabledPacks(OTHER_TENANT_ID);
    expect(mine.map((row) => row.packId)).toEqual(["brand-identity"]);
    expect(theirs).toEqual([]);
  });
});

describe("tenant customization update", () => {
  test("the platform identity, the locale and the subdomain are updated", async () => {
    const { manager, customizations } = buildManager();
    await customizations.save(customization());

    const update: CustomizationUpdate = {
      platformName: "Acme Copilot",
      primaryColor: "#123456",
      secondaryColor: "#abcdef",
      localePreference: "ar",
      subdomain: "acme-eu",
    };
    const updated = await manager.updateCustomization(TENANT_ID, update);
    expect(updated.platformName).toBe("Acme Copilot");
    expect(updated.primaryColor).toBe("#123456");
    expect(updated.secondaryColor).toBe("#abcdef");
    expect(updated.localePreference).toBe("ar");
    expect(updated.subdomain).toBe("acme-eu");
  });

  test("an invalid color or locale is rejected", async () => {
    const { manager, customizations } = buildManager();
    await customizations.save(customization());

    await expect(
      manager.updateCustomization(TENANT_ID, { primaryColor: "blue" })
    ).rejects.toMatchObject({ code: "INVALID_COLOR" });
    await expect(
      manager.updateCustomization(TENANT_ID, {
        localePreference: "fr" as never,
      })
    ).rejects.toMatchObject({ code: "INVALID_LOCALE" });
  });

  test("an unknown tenant is rejected", async () => {
    const { manager } = buildManager();
    await expect(manager.getCustomization("missing")).resolves.toBeNull();
    await expect(
      manager.updateCustomization("missing", { platformName: "X" })
    ).rejects.toMatchObject({ code: "TENANT_NOT_FOUND" });
  });
});

describe("custom packs (Req 7.4)", () => {
  test("a custom pack stays private to its tenant", async () => {
    const { manager, customPacks } = buildManager();
    const pack: CustomPack = {
      packId: "acme-private",
      name: "Acme Private",
      description: "Private playbooks",
      manifest: { version: "1.0.0" },
      playbooks: { main: "steps" },
      knowledge: { notes: "acme" },
      createdAt: NOW,
    };

    await manager.addCustomPack(TENANT_ID, pack);
    expect((await manager.listCustomPacks(TENANT_ID)).map((p) => p.packId)).toEqual([
      "acme-private",
    ]);
    expect(await manager.listCustomPacks(OTHER_TENANT_ID)).toEqual([]);
    expect(customPacks.packs.get(OTHER_TENANT_ID)).toBeUndefined();
  });
});

describe("staging workspace (Req 7.9)", () => {
  test("the staging workspace copies the full tenant settings", async () => {
    const { manager, customizations, packSettings, workspaces } = buildManager();
    await customizations.save(customization({ platformName: "Acme Copilot" }));
    await packSettings.setEnabled(TENANT_ID, "validation-copilot", true);

    const staging = await manager.createStagingWorkspace(TENANT_ID);
    expect(staging.workspaceId).toBe("staging-1");
    expect(workspaces.created).toHaveLength(1);
    expect(workspaces.created[0]?.source).toBe(TENANT_ID);

    const copy = await customizations.get("staging-1");
    expect(copy?.platformName).toBe("Acme Copilot");
    expect(copy?.primaryColor).toBe("#0F172A");
    expect(copy?.dataRetentionMonths).toBe(24);
    expect(copy?.subdomain).toBeNull();

    const source = await customizations.get(TENANT_ID);
    expect(source?.stagingWorkspaceId).toBe("staging-1");

    const stagedPacks = await packSettings.list("staging-1");
    expect(stagedPacks.map((row) => row.packId)).toEqual(["validation-copilot"]);
  });
});

describe("pack update notice (Req 7.8)", () => {
  test("every tenant using the pack is notified", async () => {
    const { manager, packSettings, notices, notifications } = buildManager();
    await packSettings.setEnabled(TENANT_ID, "validation-copilot", true);
    await packSettings.setEnabled(OTHER_TENANT_ID, "validation-copilot", true);
    await packSettings.setEnabled(OTHER_TENANT_ID, "brand-identity", true);

    const effectiveAt = new Date(
      NOW.getTime() + PACK_UPDATE_NOTICE_HOURS * 60 * 60 * 1000
    );
    const result = await manager.notifyPackUpdate(
      "validation-copilot",
      "2.0.0 adds the new verifier",
      effectiveAt
    );

    expect(result.notifiedWorkspaceIds.sort()).toEqual(
      [TENANT_ID, OTHER_TENANT_ID].sort()
    );
    expect(notifications.sent).toHaveLength(2);
    expect(notices.notices).toHaveLength(1);
    expect(notices.notices[0]?.packId).toBe("validation-copilot");
    expect(notices.notices[0]?.effectiveAt).toEqual(effectiveAt);
  });

  test("a notice in the past is rejected", async () => {
    const { manager, packSettings } = buildManager();
    await packSettings.setEnabled(TENANT_ID, "validation-copilot", true);
    await expect(
      manager.notifyPackUpdate(
        "validation-copilot",
        "past",
        new Date(NOW.getTime() - 1000)
      )
    ).rejects.toMatchObject({ code: "INVALID_EFFECTIVE_AT" });
  });
});

describe("subdomain routing (Req 7.1)", () => {
  test("the tenant subdomain is extracted from the host", () => {
    expect(resolveTenantSubdomain("acme.platform.app")).toBe("acme");
    expect(resolveTenantSubdomain("acme.platform.app:3000")).toBe("acme");
    expect(resolveTenantSubdomain("ACME.platform.app")).toBe("acme");
    expect(resolveTenantSubdomain("platform.app")).toBeNull();
    expect(resolveTenantSubdomain("acme.example.com")).toBeNull();
    expect(resolveTenantSubdomain("a.b.platform.app")).toBeNull();
    expect(resolveTenantSubdomain(null)).toBeNull();
    expect(resolveTenantSubdomain("")).toBeNull();
  });
});

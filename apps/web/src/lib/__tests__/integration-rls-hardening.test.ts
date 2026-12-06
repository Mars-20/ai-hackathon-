// The hardening of the integration tables.
//
// The original policies were "for all" policies scoped by workspace
// membership: every member of a workspace could read the credential material
// of the tenant, and "for all" also granted the write operations. The
// hardening migration splits the policies per operation and reduces the column
// privileges of the authenticated role.
//
// The migration is the guarantee, so it is asserted against its own text.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(process.cwd(), "..", "..");

const hardening = readFileSync(
  join(
    REPO_ROOT,
    "supabase",
    "migrations",
    "20261021000003_integration_rls_hardening.sql",
  ),
  "utf8",
).replace(/\r\n/g, "\n");

/** The column list of a `grant select (...)` statement. */
function grantedColumns(table: string): string[] {
  const match = hardening.match(
    new RegExp(`grant select \\(([^)]*)\\) on public\\.${table} to authenticated`),
  );
  if (!match) return [];
  return match[1]
    .split(",")
    .map((column) => column.trim())
    .filter(Boolean);
}

describe("the credential material is out of reach of the members", () => {
  it("never grants the api key hash", () => {
    expect(grantedColumns("api_keys")).not.toContain("key_hash");
    expect(hardening).toContain("revoke select on public.api_keys from authenticated");
  });

  it("never grants the webhook signing secret hash", () => {
    expect(grantedColumns("webhook_subscriptions")).not.toContain("secret_hash");
    expect(hardening).toContain(
      "revoke select on public.webhook_subscriptions from authenticated",
    );
  });

  it("never grants the OAuth secret hashes", () => {
    const columns = grantedColumns("oauth_clients");
    expect(columns).not.toContain("client_secret_hash");
    expect(columns).not.toContain("access_token_hash");
    expect(hardening).toContain(
      "revoke select on public.oauth_clients from authenticated",
    );
  });

  it("still lets a member read the non secret columns", () => {
    expect(grantedColumns("api_keys")).toContain("key_prefix");
    expect(grantedColumns("api_keys")).toContain("scopes");
    expect(grantedColumns("oauth_clients")).toContain("client_id");
    expect(grantedColumns("webhook_subscriptions")).toContain("endpoint_url");
  });
});

describe("every policy is scoped per operation", () => {
  it("lets a member read the api keys but only an owner or an admin write", () => {
    expect(hardening).toContain(
      `create policy "api_keys_read_members"
  on public.api_keys
  for select to authenticated
  using (private.is_workspace_member(workspace_id));`,
    );
    expect(hardening).toContain(
      `create policy "api_keys_write_admins"
  on public.api_keys
  for all to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'))
  with check (private.workspace_role(workspace_id) in ('owner', 'admin'));`,
    );
  });

  it("keeps the read policy of the webhook subscriptions to the members", () => {
    expect(hardening).toContain(
      `create policy "webhook_subscriptions_read_members"
  on public.webhook_subscriptions
  for select to authenticated
  using (private.is_workspace_member(workspace_id));`,
    );
  });

  it('drops the "for all" policies it replaces', () => {
    const flat = hardening.replace(/\s+/g, " ");
    for (const table of [
      "api_keys",
      "webhook_subscriptions",
      "webhook_deliveries",
      "api_access_log",
      "improvement_signals",
    ]) {
      expect(flat).toContain(
        `drop policy if exists "${table}_tenant_isolation" on public.${table};`,
      );
    }
  });
});

describe("the audit trail is read only for the members", () => {
  it("gives the access log a read policy and nothing else", () => {
    expect(hardening).toContain(
      `create policy "api_access_log_read_admins"
  on public.api_access_log
  for select to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'));`,
    );
    const writes = hardening.match(
      /create policy "api_access_log_\w+" on public\.api_access_log\s+for (insert|update|delete|all)/g,
    );
    expect(writes ?? []).toHaveLength(0);
  });

  it("gives the improvement signals a read policy and nothing else", () => {
    expect(hardening).toContain(
      `create policy "improvement_signals_read_admins"
  on public.improvement_signals
  for select to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'));`,
    );
    const writes = hardening.match(
      /create policy "improvement_signals_\w+" on public\.improvement_signals\s+for (insert|update|delete|all)/g,
    );
    expect(writes ?? []).toHaveLength(0);
  });
});

describe("a staged credential stays out of the lookup", () => {
  it("indexes the active api keys by their prefix", () => {
    expect(hardening).toContain("create index if not exists idx_api_keys_prefix_active");
    expect(hardening).toContain("on public.api_keys (key_prefix)");
    expect(hardening).toContain("where deleted_at is null");
  });
});

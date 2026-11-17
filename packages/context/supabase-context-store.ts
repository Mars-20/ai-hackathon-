/**
 * SupabaseContextStore
 *
 * Concrete implementation of ContextStore backed by the `company_context`
 * Supabase table. Injected into CompanyContextService via constructor (DIP).
 *
 * This file is the ONLY file that imports Supabase-specific types.
 * All other context code depends on the ContextStore interface.
 */

import type { ContextRow, ContextStore } from "./company-context-service";

export interface SupabaseClient {
  from(table: string): SupabaseQueryBuilder;
}

interface SupabaseQueryBuilder {
  upsert(
    row: Record<string, unknown>,
    opts?: { onConflict?: string }
  ): Promise<{ error: { message: string } | null }>;
  select(columns?: string): SupabaseFilterBuilder;
}

interface SupabaseFilterBuilder {
  eq(column: string, value: string): SupabaseFilterBuilder;
  maybeSingle(): Promise<{
    data: Record<string, unknown> | null;
    error: { message: string } | null;
  }>;
}

export class SupabaseContextStore implements ContextStore {
  private static readonly TABLE = "company_context";

  constructor(private readonly client: SupabaseClient) {}

  async upsertContext(
    row: ContextRow
  ): Promise<{ error: { message: string } | null }> {
    return this.client
      .from(SupabaseContextStore.TABLE)
      .upsert(
        {
          workspace_id: row.workspace_id,
          startup_id: row.startup_id,
          context_json: row.context_json,
          updated_at: row.updated_at,
        },
        { onConflict: "workspace_id,startup_id" }
      );
  }

  async fetchContext(
    workspaceId: string,
    startupId: string
  ): Promise<{ data: ContextRow | null; error: { message: string } | null }> {
    const result = await this.client
      .from(SupabaseContextStore.TABLE)
      .select("workspace_id,startup_id,context_json,updated_at")
      .eq("workspace_id", workspaceId)
      .eq("startup_id", startupId)
      .maybeSingle();

    if (result.error || !result.data) {
      return { data: null, error: result.error };
    }

    return {
      data: result.data as unknown as ContextRow,
      error: null,
    };
  }
}

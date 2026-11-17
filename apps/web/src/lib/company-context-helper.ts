import { createClient } from "@supabase/supabase-js";
import { CompanyContextService } from "../../../../packages/context/company-context-service";
import { SupabaseContextStore } from "../../../../packages/context/supabase-context-store";

class FallbackInMemoryContextStore {
  private data: Map<string, any> = new Map();
  async upsertContext(row: any) {
    this.data.set(`${row.workspace_id}:${row.startup_id}`, row);
    return { error: null };
  }
  async fetchContext(workspaceId: string, startupId: string) {
    const row = this.data.get(`${workspaceId}:${startupId}`) || null;
    return { data: row, error: null };
  }
}

const memoryStoreSingleton = new FallbackInMemoryContextStore();

export function getCompanyContextService(): CompanyContextService {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (supabaseUrl && supabaseKey) {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });
    return new CompanyContextService(new SupabaseContextStore(supabase as any));
  }

  return new CompanyContextService(memoryStoreSingleton);
}

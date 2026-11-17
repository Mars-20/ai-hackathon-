// Agent phase checkpoint service.
// Fire-and-forget saves never block the SSE stream;
// load is awaited only on explicit session resume.

export interface CheckpointRow {
  id: string;
  workspace_id: string;
  user_id: string;
  session_id: string;
  phase: string;
  phase_data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/** Minimal Supabase client surface required by CheckpointService. */
export interface SupabaseLike {
  from(table: string): {
    upsert(
      row: Record<string, unknown>,
      opts?: { onConflict?: string }
    ): Promise<{ error: { message: string } | null }>;
    select(cols?: string): {
      eq(col: string, val: string): {
        eq(col: string, val: string): {
          order(col: string, opts?: { ascending?: boolean }): {
            limit(n: number): Promise<{
              data: CheckpointRow[] | null;
              error: { message: string } | null;
            }>;
          };
        };
      };
    };
    delete(): {
      eq(col: string, val: string): {
        eq(col: string, val: string): Promise<{
          error: { message: string } | null;
        }>;
      };
    };
  };
}

export class CheckpointService {
  constructor(private readonly supabase: SupabaseLike) {}

  /**
   * Upsert a checkpoint row keyed on (workspace_id, session_id, phase).
   * Never throws — network errors are swallowed so they never block SSE.
   */
  async save(
    workspaceId: string,
    userId: string,
    sessionId: string,
    phase: string,
    data: Record<string, unknown>
  ): Promise<void> {
    try {
      const { error } = await this.supabase
        .from("agent_checkpoints")
        .upsert(
          {
            workspace_id: workspaceId,
            user_id: userId,
            session_id: sessionId,
            phase,
            phase_data: data,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "workspace_id,session_id,phase" }
        );
      if (error) {
        console.warn("[CheckpointService] save error:", error.message);
      }
    } catch (err) {
      console.warn("[CheckpointService] save threw:", err);
    }
  }

  /**
   * Load the most-recent checkpoint for a session.
   * Returns null if none found or on error.
   */
  async load(
    workspaceId: string,
    sessionId: string
  ): Promise<CheckpointRow | null> {
    try {
      const { data, error } = await this.supabase
        .from("agent_checkpoints")
        .select("*")
        .eq("workspace_id", workspaceId)
        .eq("session_id", sessionId)
        .order("updated_at", { ascending: false })
        .limit(1);
      if (error) {
        console.warn("[CheckpointService] load error:", error.message);
        return null;
      }
      return data?.[0] ?? null;
    } catch (err) {
      console.warn("[CheckpointService] load threw:", err);
      return null;
    }
  }

  /**
   * Delete all checkpoints for a session (called after `done`).
   */
  async clear(workspaceId: string, sessionId: string): Promise<void> {
    try {
      const { error } = await this.supabase
        .from("agent_checkpoints")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("session_id", sessionId);
      if (error) {
        console.warn("[CheckpointService] clear error:", error.message);
      }
    } catch (err) {
      console.warn("[CheckpointService] clear threw:", err);
    }
  }
}

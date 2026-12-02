import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";
import { createHandler } from "@/lib/or/application/http";
import { execute, type Store } from "@/lib/or/application/service";
import { PythonAdapter } from "@/lib/or/adapter/python";
import { OrError } from "@/lib/or/application/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let adapter: PythonAdapter | undefined;
const store: Store = {
  async call(scope, operation, data) {
    const { data: result, error } = await createServiceRoleClient().rpc(
      "or_sync_command",
      {
        p_workspace_id: scope.workspace,
        p_actor_id: scope.actor,
        p_action: operation,
        p_data: data,
      },
    );
    if (error) throw new OrError(503, "STORE_UNAVAILABLE");
    return result;
  },
};
const handle = createHandler(
  async (workspace) => {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) return null;
    const { data: member, error: membershipError } = await supabase
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", workspace)
      .eq("user_id", user.id)
      .maybeSingle();
    if (membershipError) throw new OrError(503, "MEMBERSHIP_UNAVAILABLE");
    return { actor: user.id, role: member?.role ?? null };
  },
  (scope, command) =>
    execute(scope, command, store, {
      solve(request) {
        const origin = process.env.OR_ENGINE_ORIGIN ?? "";
        if (!origin) throw new OrError(503, "SOLVER_CONFIGURATION");
        adapter ??= new PythonAdapter({
          origin,
          secret: process.env.OR_ENGINE_HMAC_SECRET ?? "",
          issuer: process.env.OR_ENGINE_JWT_ISSUER ?? "ai-os-platform",
          audience: process.env.OR_ENGINE_JWT_AUDIENCE ?? "or-engine",
        });
        return adapter.solve(request);
      },
    }),
);

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!process.env.OR_ENGINE_ORIGIN) {
    return new Response(
      JSON.stringify({ error: "SOLVER_CONFIGURATION", message: "OR_ENGINE_ORIGIN is not configured" }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }
  return handle(request, (await params).id);
}

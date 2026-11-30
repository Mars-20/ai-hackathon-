import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";
import { createWorkspaceHandler } from "@/lib/or/application/http";
import { type Store } from "@/lib/or/application/service";
import { PythonAdapter } from "@/lib/or/adapter/python";
import { OrError } from "@/lib/or/application/protocol";
import {
  handleOrToolRequest,
  parseAndAuthorizeToolCommand,
} from "@/lib/or/tools/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let adapter: PythonAdapter | undefined;

function getPythonAdapter(): PythonAdapter {
  const origin = process.env.OR_ENGINE_ORIGIN ?? "";
  if (!origin) {
    throw new OrError(503, "SOLVER_CONFIGURATION");
  }
  adapter ??= new PythonAdapter({
    origin,
    secret: process.env.OR_ENGINE_HMAC_SECRET ?? "",
    issuer: process.env.OR_ENGINE_JWT_ISSUER ?? "ai-os-platform",
    audience: process.env.OR_ENGINE_JWT_AUDIENCE ?? "or-engine",
  });
  return adapter;
}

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

const handle = createWorkspaceHandler(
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
  parseAndAuthorizeToolCommand,
  (scope, command) =>
    handleOrToolRequest(scope, command, store, {
      solve(request) {
        return getPythonAdapter().solve(request);
      },
    }),
);

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handle(request, id);
}

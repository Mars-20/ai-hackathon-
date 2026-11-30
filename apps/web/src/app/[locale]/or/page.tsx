import { z } from "zod";
import { getOrFeatureFlags } from "@/lib/or/feature-flags";
import { OrWorkspaceView } from "@/components/or/OrWorkspaceView";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export default async function OrPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ workspaceId?: string }>;
}) {
  const { locale } = await props.params;
  const { workspaceId } = await props.searchParams;
  const flags = getOrFeatureFlags();
  const anyEnabled = flags.allocation_lp || flags.portfolio_mip || flags.mcda_wsm;
  const normalizedLocale = locale === "ar" ? "ar" : "en";

  let authorizedWorkspaceId = "";
  let hasWorkspaceAccess = false;
  if (anyEnabled && workspaceId && z.uuid().safeParse(workspaceId).success) {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (!error && user) {
      const { data: member } = await supabase
        .from("workspace_members")
        .select("role")
        .eq("workspace_id", workspaceId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (member?.role) {
        authorizedWorkspaceId = workspaceId;
        hasWorkspaceAccess = true;
      }
    }
  }

  return (
    <main className="mx-auto max-w-4xl py-8">
      <OrWorkspaceView
        enabled={anyEnabled && hasWorkspaceAccess}
        workspaceId={authorizedWorkspaceId}
        locale={normalizedLocale}
      />
    </main>
  );
}

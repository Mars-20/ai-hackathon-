// Never prerendered: the child page creates a Supabase browser client at
// render time, which requires runtime env that does not exist during
// `next build`. Segment config is ignored in "use client" files, so it
// lives here in this Server Component layout.
export const dynamic = "force-dynamic";

import { headers } from "next/headers";

import { TenantThemeProvider } from "@/lib/white-label/theme-provider";
import { resolveTenantThemeByHost } from "@/lib/white-label/tenant-customization-server";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let customization = null;
  try {
    const headerList = await headers();
    customization = await resolveTenantThemeByHost(headerList.get("host"));
  } catch {
    customization = null;
  }

  return (
    <TenantThemeProvider customization={customization}>
      {children}
    </TenantThemeProvider>
  );
}

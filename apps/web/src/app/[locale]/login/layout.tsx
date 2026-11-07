// Authentication pages are useful to people, not search results.
export { noindexMetadata as metadata } from "@/lib/seo-metadata";

// The child page creates a Supabase browser client at render time.
export const dynamic = "force-dynamic";

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

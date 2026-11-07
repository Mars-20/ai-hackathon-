// Invite URLs contain credential-equivalent tokens and must stay out of search indexes.
export { noindexMetadata as metadata } from "@/lib/seo-metadata";

export default function InviteLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

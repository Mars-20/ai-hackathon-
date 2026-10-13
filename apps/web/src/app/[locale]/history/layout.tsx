// Authenticated segment: never indexed (robots.txt Disallow backup).
export { noindexMetadata as metadata } from "@/lib/seo-metadata";

export default function HistoryLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

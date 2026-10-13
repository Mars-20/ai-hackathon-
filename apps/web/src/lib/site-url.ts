// Canonical site origin for SEO/GEO artifacts (metadata, sitemap, robots).
// Never hardcoded: explicit NEXT_PUBLIC_SITE_URL wins, then Vercel's
// deployment URL, then localhost for development.
export function getSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const vercel = process.env.VERCEL_URL?.trim().replace(/\/+$/, "");
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3000";
}

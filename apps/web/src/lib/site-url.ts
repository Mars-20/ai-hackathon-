// Canonical site origin for SEO/GEO artifacts (metadata, sitemap, robots).
// Never hardcoded: explicit NEXT_PUBLIC_SITE_URL wins, then Vercel's
// deployment URL, then localhost for development.
export function getSiteUrl(): string {
  const configured = toHttpOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (configured) return configured;
  const vercelHost = process.env.VERCEL_URL?.trim().replace(/\/+$/, "");
  const vercel = vercelHost ? toHttpOrigin(`https://${vercelHost}`) : null;
  if (vercel) return vercel;
  return "http://localhost:3000";
}

function toHttpOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

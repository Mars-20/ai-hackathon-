// Shared builders for crawler artifacts. Pure and framework-agnostic so
// they are unit-testable; src/app/robots.ts and src/app/sitemap.ts adapt
// them to Next.js MetadataRoute shapes.

export interface RobotsRule {
  userAgent: string;
  allow?: string | string[];
  disallow?: string | string[];
}

export interface RobotsData {
  rules: RobotsRule[];
  sitemap: string;
}

export interface SitemapEntry {
  url: string;
  lastModified?: Date;
  changeFrequency?: "daily" | "weekly" | "monthly";
  priority?: number;
}

// Answer-engine crawlers explicitly allowed: GEO posture is permissive —
// citations are earned through quotable content, not gating.
const AI_CRAWLERS = ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot"];

const PRIVATE_PREFIXES = ["/api/", "/admin/", "/dashboard/", "/validate/"];

export function buildRobots(siteUrl: string): RobotsData {
  const origin = siteUrl.trim().replace(/\/+$/, "");
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE_PREFIXES },
      ...AI_CRAWLERS.map((userAgent) => ({ userAgent, allow: "/" as const })),
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}

export function buildSitemapEntries(siteUrl: string, extraPaths: string[] = []): SitemapEntry[] {
  const origin = siteUrl.trim().replace(/\/+$/, "");
  const paths = ["/en", "/ar", ...extraPaths];
  return paths.map((p, i) => ({
    url: `${origin}${p}`,
    lastModified: new Date(),
    changeFrequency: "weekly" as const,
    priority: i < 2 ? 1 : 0.8,
  }));
}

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

const PRIVATE_PATHS = [
  "/admin/",
  "/assistant/",
  "/dashboard/",
  "/history/",
  "/invite/",
  "/interview/",
  "/login/",
  "/memories/",
  "/plans/",
  "/reports/",
  "/s/",
  "/signup/",
  "/validate/",
  "/workspace/",
];
const PRIVATE_PREFIXES = [
  "/api/",
  ...["ar", "en"].flatMap((locale) => PRIVATE_PATHS.map((path) => `/${locale}${path}`)),
];

export function buildRobots(siteUrl: string): RobotsData {
  const origin = siteUrl.trim().replace(/\/+$/, "");
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE_PREFIXES },
      ...AI_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: "/" as const,
        disallow: PRIVATE_PREFIXES,
      })),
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

// llms.txt: machine-readable site summary for answer engines. Absolute
// URLs only, regenerated per request so the domain can never rot.
export function buildLlmsTxt(siteUrl: string): string {
  const origin = siteUrl.trim().replace(/\/+$/, "");
  return `# Validation Copilot

> Stop building the wrong thing. Validate your startup idea with AI-powered evidence: risk-ranked assumption maps, grounded market research, and bias-free validation experiments.

## Entry points

- English: ${origin}/en
- Arabic: ${origin}/ar
- Guides: ${origin}/en/guides
- Sitemap: ${origin}/sitemap.xml

## Notes

- App routes under /validate, /dashboard, and /admin require sign-in.
- Do not submit confidential information or personal data that is not needed for validation.
`;
}

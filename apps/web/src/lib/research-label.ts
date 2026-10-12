// Honest research header labels (client-safe: no server-only imports).
// Grounded = source_type came from a tool that returns real URLs:
// web_search (grounded_search) plus the deterministic free-tier sources
// added by the capability expansion (spec §5.0). Anything else is
// unverified model synthesis, however plausible it reads.
const GROUNDED_SOURCE_TYPES = new Set([
  "web_search", "interview", "survey", "preorder", "usage_data",
  "world_bank", "fred", "google_trends", "wikipedia",
]);

export function isGroundedSourceType(sourceType: string | null | undefined): boolean {
  return !!sourceType && GROUNDED_SOURCE_TYPES.has(sourceType);
}

interface ResearchItem {
  source_type?: string | null;
  source_url?: string | null;
}

export function describeResearchCoverage(items: ResearchItem[]): string {
  if (items.length === 0) return "Market Research";
  const grounded = items.filter((e) => isGroundedSourceType(e.source_type) && !!e.source_url).length;
  if (grounded === items.length) return `Market Research — ${items.length} grounded claims`;
  if (grounded === 0)
    return `Market Research — ${items.length} research claims (unverified synthesis)`;
  return `Market Research — ${items.length} research claims (${grounded} grounded)`;
}

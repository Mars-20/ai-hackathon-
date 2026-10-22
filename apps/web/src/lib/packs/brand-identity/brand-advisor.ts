/**
 * Brand & Identity pack core logic.
 *
 * Req 9.1 - 9.4, Properties 21 and 22.
 *
 * Pure domain core: the pack never returns a closed answer, only options, and
 * every competitive claim carries a source URL produced by a grounded search.
 */

export interface BrandRequest {
  industry: string;
  audience: string;
  tone?: string;
  keywords?: string[];
  excludeNames?: string[];
}

export interface BrandOption {
  id: string;
  name: string;
  positioning: string;
  explanation: string;
  differentiators: string[];
}

export interface GroundedResult {
  title: string;
  url: string;
  snippet: string;
}

export interface CompetitiveClaim {
  statement: string;
  source_title: string;
  source_url: string;
}

export type ConflictProbability = "low" | "medium" | "high";

export interface TrademarkConflict {
  mark: string;
  description: string;
  source_title: string;
  source_url: string;
}

export interface TrademarkCheck {
  name: string;
  conflict_probability: ConflictProbability;
  conflicts: TrademarkConflict[];
  legal_verification_out_of_scope: true;
  disclaimer: string;
  sources: { title: string; url: string }[];
}

export interface GroundedSearchPort {
  search(query: string): Promise<GroundedResult[]>;
}

export interface BrandOptionsOptions {
  count?: number;
}

const MIN_OPTIONS = 3;
const DEFAULT_OPTIONS = 3;
const MAX_STATEMENT = 240;
const LEGAL_DISCLAIMER = "Legal verification is outside the platform's scope.";

interface Angle {
  id: string;
  prefixes: string[];
  suffixes: string[];
  positioning: string;
  differentiator: string;
}

const ANGLES: Angle[] = [
  {
    id: "clarity",
    prefixes: ["Clear", "Lucid", "Prism"],
    suffixes: ["Desk", "Path", "Line"],
    positioning: "makes a complicated offer understandable in one sentence",
    differentiator: "Explains a complex offer without jargon",
  },
  {
    id: "momentum",
    prefixes: ["Rapid", "Vector", "Nova"],
    suffixes: ["Lane", "Loop", "Grid"],
    positioning: "signals a short distance between signup and first value",
    differentiator: "Sells speed to first value",
  },
  {
    id: "trust",
    prefixes: ["Steady", "Anchor", "Firm"],
    suffixes: ["Mark", "Works", "Hold"],
    positioning: "signals reliability for long running commitments",
    differentiator: "Speaks to buyers who need a dependable partner",
  },
  {
    id: "craft",
    prefixes: ["Atelier", "Form", "Hand"],
    suffixes: ["Line", "Form", "Made"],
    positioning: "signals craft and quality instead of volume",
    differentiator: "Leans into quality rather than discount",
  },
  {
    id: "scale",
    prefixes: ["Wide", "Union", "Stack"],
    suffixes: ["Scale", "Base", "Works"],
    positioning: "scales with the team that buys it",
    differentiator: "Grows from a single operator to a whole department",
  },
  {
    id: "community",
    prefixes: ["Common", "Kin", "Local"],
    suffixes: ["Table", "Room", "Hub"],
    positioning: "positions the product as the shared workspace of a group",
    differentiator: "Turns buyers into a community",
  },
];

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "your",
  "our",
  "you",
  "are",
  "was",
  "has",
  "have",
  "not",
  "but",
  "its",
  "his",
  "her",
  "their",
  "them",
  "they",
  "will",
  "can",
  "all",
  "any",
  "one",
  "two",
  "who",
  "what",
  "how",
  "why",
  "and",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "as",
  "is",
  "it",
  "be",
]);

function safeText(value: string | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[^A-Za-z0-9\s\-'&.]/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return fallback;
  return cleaned.length > 60 ? `${cleaned.slice(0, 57)}...` : cleaned;
}

function significantTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

export function isValidSourceUrl(url: string): boolean {
  if (typeof url !== "string" || url.trim().length === 0) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Produces distinct brand options for a request.
 *
 * Always returns at least three options, each with its own explanation, and
 * never a single closed answer.
 */
export function generateBrandOptions(
  request: BrandRequest,
  options: BrandOptionsOptions = {}
): BrandOption[] {
  const count = Math.max(MIN_OPTIONS, options.count ?? DEFAULT_OPTIONS);
  const industry = safeText(request.industry, "the target market");
  const audience = safeText(request.audience, "the buyer");
  const tone = safeText(request.tone, "direct and plain");
  const excluded = new Set(
    (request.excludeNames ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean)
  );
  const keywords = (request.keywords ?? [])
    .map((keyword) => safeText(keyword, ""))
    .filter((keyword) => keyword.length > 0)
    .slice(0, 3);

  const result: BrandOption[] = [];
  const used = new Set<string>();

  for (const angle of ANGLES) {
    if (result.length >= count) break;
    for (const prefix of angle.prefixes) {
      if (result.length >= count) break;
      for (const suffix of angle.suffixes) {
        const name = `${prefix}${suffix}`;
        const key = name.toLowerCase();
        if (used.has(key) || excluded.has(key)) continue;
        used.add(key);
        const differentiators = [
          angle.differentiator,
          `Reads ${tone} for a ${audience}`,
          keywords.length > 0
            ? `Carries the ${keywords.join(", ")} vocabulary`
            : "Ownable wording that is not a generic descriptor",
        ];
        result.push({
          id: `${angle.id}-${result.length + 1}`,
          name,
          positioning: `${name} positions ${industry} for the ${audience} by ${angle.positioning}.`,
          explanation: `Option ${result.length + 1}: ${name} takes the ${angle.id} angle, which ${angle.positioning}. It suits ${industry} because the ${audience} needs that promise, and it stays open so the founder can choose instead of being handed a final answer.`,
          differentiators,
        });
        break;
      }
    }
  }

  return result;
}

/**
 * Turns grounded search results into competitive claims.
 *
 * Results without a valid source URL are dropped, so every claim that leaves
 * this function is traceable.
 */
export function buildCompetitiveClaims(results: GroundedResult[]): CompetitiveClaim[] {
  const claims: CompetitiveClaim[] = [];
  for (const result of results) {
    if (!isValidSourceUrl(result.url)) continue;
    const title = safeText(result.title, "Untitled source");
    const snippet = safeText(result.snippet, "");
    const statement = snippet.length > 0 ? `${title} - ${snippet}` : title;
    claims.push({
      statement:
        statement.length > MAX_STATEMENT ? `${statement.slice(0, MAX_STATEMENT - 3)}...` : statement,
      source_title: title,
      source_url: result.url,
    });
  }
  return claims;
}

/**
 * Checks a candidate name against grounded search results.
 *
 * The result is a probability with an explanation, never a legal conclusion.
 */
export function checkTrademark(name: string, results: GroundedResult[]): TrademarkCheck {
  const candidate = safeText(name, "the candidate name");
  const lowered = candidate.toLowerCase();
  const tokens = significantTokens(candidate);
  const usable = results.filter((result) => isValidSourceUrl(result.url));

  const conflicts: TrademarkConflict[] = [];
  let exactMatch = false;

  for (const result of usable) {
    const haystack = `${result.title} ${result.snippet}`.toLowerCase();
    const isExact = haystack.includes(lowered);
    const isPartial = tokens.some((token) => haystack.includes(token));
    if (!isExact && !isPartial) continue;
    if (isExact) exactMatch = true;
    conflicts.push({
      mark: safeText(result.title, "Unnamed mark"),
      description: isExact
        ? `A grounded source mentions the exact name "${candidate}".`
        : `A grounded source mentions a similar name for "${candidate}".`,
      source_title: safeText(result.title, "Unnamed mark"),
      source_url: result.url,
    });
  }

  const conflict_probability: ConflictProbability = exactMatch
    ? "high"
    : conflicts.length > 0
      ? "medium"
      : "low";

  return {
    name: candidate,
    conflict_probability,
    conflicts,
    legal_verification_out_of_scope: true,
    disclaimer: LEGAL_DISCLAIMER,
    sources: usable.map((result) => ({
      title: safeText(result.title, "Untitled source"),
      url: result.url,
    })),
  };
}

/**
 * Runs a grounded search for competitive claims about a query.
 */
export async function findCompetitiveClaims(
  query: string,
  search: GroundedSearchPort
): Promise<CompetitiveClaim[]> {
  const results = await search.search(`${query} competitors market positioning`);
  return buildCompetitiveClaims(results);
}

/**
 * Runs a grounded search for trademark signals about a candidate name.
 */
export async function searchTrademark(
  name: string,
  search: GroundedSearchPort
): Promise<TrademarkCheck> {
  const results = await search.search(`${name} trademark registered brand`);
  return checkTrademark(name, results);
}

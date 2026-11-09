/**
 * fetch_page tool (Section 7)
 * Safely fetches and extracts text from competitor/pricing pages.
 * Respects robots.txt Disallow (cached per origin), 10s timeout, returns
 * explicit error rather than hallucinating content.
 */

export interface FetchPageResult {
  text: string;
  url: string;
  fetched_at: string;
  error?: string;
}

/** Per-origin robots cache: origin -> { at, disallows }. TTL 1h. */
const robotsCache = new Map<string, { at: number; disallows: string[] }>();
const ROBOTS_TTL_MS = 60 * 60 * 1000;

/** Minimal robots.txt parser: collects Disallow paths from `User-agent: *` groups. */
export function parseRobotsDisallows(robotsText: string): string[] {
  const disallows: string[] = [];
  let applies = false;
  for (const rawLine of robotsText.split("\n")) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const ua = line.match(/^user-agent\s*:\s*(.*)$/i);
    if (ua) {
      applies = ua[1].trim() === "*";
      continue;
    }
    if (!applies) continue;
    const d = line.match(/^disallow\s*:\s*(.*)$/i);
    if (d && d[1].trim()) disallows.push(d[1].trim());
  }
  return disallows;
}

export function isPathDisallowed(pathname: string, disallows: string[]): boolean {
  return disallows.some((rule) => pathname.startsWith(rule));
}

async function getRobotsDisallows(origin: string, timeoutMs: number): Promise<string[]> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - cached.at < ROBOTS_TTL_MS) return cached.disallows;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${origin}/robots.txt`, {
      signal: controller.signal,
      headers: { "User-Agent": "ValidationCopilot/2.0 (+https://github.com/validation-copilot)" },
    });
    clearTimeout(timeoutId);
    // Fail-open: missing/unreachable robots.txt means allow (standard behaviour).
    if (!res.ok) {
      robotsCache.set(origin, { at: Date.now(), disallows: [] });
      return [];
    }
    const disallows = parseRobotsDisallows(await res.text());
    robotsCache.set(origin, { at: Date.now(), disallows });
    return disallows;
  } catch {
    return [];
  }
}

/**
 * Robust SSRF check: evaluates hostname against private, loopback, link-local,
 * cloud metadata, and IPv4-mapped IPv6 address blocks.
 */
export function isPrivateOrInternalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  // Standard loopback and hostnames
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata" ||
    h === "instance-data"
  ) {
    return true;
  }

  // IPv4 checks (loopback, private, link-local/cloud metadata)
  if (
    h === "127.0.0.1" ||
    h.startsWith("127.") ||
    h === "0.0.0.0" ||
    h.startsWith("0.") ||
    h.startsWith("169.254.") ||
    h.startsWith("10.") ||
    h.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  ) {
    return true;
  }

  // IPv6 checks (loopback, unspecified, link-local fe80::/10, unique local fc00::/7)
  if (
    h === "::1" ||
    h === "::" ||
    h.startsWith("fe80:") ||
    h.startsWith("fc00:") ||
    h.startsWith("fd00:") ||
    h.startsWith("fd") ||
    h.startsWith("fc")
  ) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:x.x.x.x or hex ::ffff:xxxx:xxxx) and NAT64 (64:ff9b::/96)
  if (h.includes("::ffff:") || h.includes(":ffff:") || h.startsWith("64:ff9b:")) {
    return true;
  }

  // Decimal / Hex integer IP representations (e.g., 2130706433 or 0x7f000001)
  if (/^0x[0-9a-f]+$/i.test(h) || /^\d{7,10}$/.test(h)) {
    return true;
  }

  return false;
}

export async function fetchPage(url: string, timeoutMs = 10000): Promise<FetchPageResult> {
  const fetched_at = new Date().toISOString();
  // SSRF guard: http(s) only, block localhost/metadata/private ranges.
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, fetched_at, text: "", error: "Invalid URL" };
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    return { url, fetched_at, text: "", error: "Only http(s) URLs allowed" };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isPrivateOrInternalHost(host)) {
    return { url, fetched_at, text: "", error: "Blocked private/internal host (SSRF guard)" };
  }
  try {
    // robots.txt check (fail-open on fetch error; cached per origin).
    const disallows = await getRobotsDisallows(parsed.origin, timeoutMs);
    if (isPathDisallowed(parsed.pathname, disallows)) {
      return { url, fetched_at, text: "", error: "Blocked by robots.txt Disallow" };
    }

    // Safe fetch loop following redirects manually to prevent SSRF redirect bypass
    let currentUrl = url;
    let response: Response | null = null;
    const MAX_REDIRECTS = 5;

    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
      let currentParsed: URL;
      try {
        currentParsed = new URL(currentUrl);
      } catch {
        return { url, fetched_at, text: "", error: "Invalid URL" };
      }
      if (!["http:", "https:"].includes(currentParsed.protocol)) {
        return { url, fetched_at, text: "", error: "Only http(s) URLs allowed" };
      }
      const currentHost = currentParsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
      if (isPrivateOrInternalHost(currentHost)) {
        return { url, fetched_at, text: "", error: "Blocked private/internal host (SSRF guard)" };
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      try {
        response = await fetch(currentUrl, {
          signal: controller.signal,
          redirect: "manual",
          headers: {
            "User-Agent": "ValidationCopilot/2.0 (+https://github.com/validation-copilot)",
            Accept: "text/html,application/xhtml+xml,text/plain",
          },
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          return { url, fetched_at, text: "", error: `HTTP ${response.status} redirect without Location` };
        }
        currentUrl = new URL(location, currentUrl).href;
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      return {
        url,
        fetched_at,
        text: "",
        error: response ? `HTTP ${response.status} ${response.statusText}` : "No response",
      };
    }

    const html = await response.text();
    // Strip scripts, styles, and extract plain text
    const cleanText = html
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 15000); // Guard max payload

    return {
      url,
      fetched_at,
      text: cleanText,
    };
  } catch (err) {
    return {
      url,
      fetched_at,
      text: "",
      error: err instanceof Error ? err.message : "Fetch failed",
    };
  }
}

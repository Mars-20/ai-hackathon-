// ── Product URL preservation (Taalam polish Task 5, DELTA-4) ─────────────
// No migration: product URLs travel inside the existing `one_liner` field as
// a ` 🔗 <url>` suffix (cap 500 chars, URL never split mid-token).
// All prompts already carry `one_liner` via `sanitizeStartupField`, and that
// sanitizer preserves URLs (strips only code fences / role prefixes /
// injection phrases) — so the suffix propagates end-to-end with no prompt
// changes. Fail-soft: absent URL → helpers return [] / unchanged input, and
// the UI renders no chip (never an empty link).
export function extractProductUrls(idea: string): string[] {
  const text = idea ?? "";
  const urls = new Set<string>();
  for (const m of text.match(/https?:\/\/[^\s)"]+/gi) ?? []) urls.add(m.replace(/[.,;]+$/, ""));
  // Strip full URLs before bare-domain match so `https://teams.taalam.ai`
  // does not also yield a duplicate bare `teams.taalam.ai` token.
  const stripped = text.replace(/https?:\/\/[^\s)"]+/gi, " ");
  for (const m of stripped.match(/\b[a-z0-9-]+\.taalam\.ai\b/gi) ?? []) urls.add(m);
  return [...urls].slice(0, 3);
}
export function appendUrlsToOneLiner(oneLiner: string, urls: string[]): string {
  if (urls.length === 0) return oneLiner;
  const suffix = ` 🔗 ${urls.join(" ")}`;
  if (suffix.length >= 500) {
    // Suffix alone overflows: keep whole-URL prefix when possible, else hard-truncate.
    let acc = " 🔗";
    for (const u of urls) {
      const candidate = `${acc} ${u}`;
      if (candidate.length > 500) break;
      acc = candidate;
    }
    if (acc.length > " 🔗".length) return acc;
    return suffix.slice(0, 500);
  }
  const base = String(oneLiner ?? "").trim();
  if ((base + suffix).length <= 500) return base + suffix;
  return base.slice(0, 500 - suffix.length - 1) + "…" + suffix;
}
// Normalize an extracted token to a safe clickable href. Only http(s)
// targets are linkable (bare `*.taalam.ai` domains gain `https://`);
// anything else → null so the UI renders no chip (never an empty link).
export function toProductHref(url: string): string | null {
  const t = (url ?? "").trim();
  if (!t || /\s/.test(t)) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host === "metadata" ||
      host === "instance-data" ||
      host === "127.0.0.1" ||
      host.startsWith("127.") ||
      host === "0.0.0.0" ||
      host.startsWith("0.") ||
      host.startsWith("169.254.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === "::1" ||
      host === "::" ||
      host.startsWith("fe80:") ||
      host.startsWith("fc00:") ||
      host.startsWith("fd00:") ||
      host.startsWith("fd") ||
      host.startsWith("fc") ||
      host.includes("::ffff:") ||
      host.includes(":ffff:") ||
      host.startsWith("64:ff9b:") ||
      /^0x[0-9a-f]+$/i.test(host) ||
      /^\d{7,10}$/.test(host)
    ) {
      return null;
    }
    return withScheme;
  } catch {
    return null;
  }
}

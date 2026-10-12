// apps/web/src/lib/lead-gate.ts (hygiene half; match added in Task 5)
export const DOMAIN_BLOCKLIST = [
  "facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "x.com",
  "whatsapp.com", "amazon.ae", "amazon.sa", "noon.com",
  "bit.ly", "tinyurl.com", "goo.gl", "linktr.ee",
] as const;

const PARKED_HINTS = ["parked", "sedo", "godaddy", "buy this domain", "domain for sale"];

export function etld1(host: string): string | undefined {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  if (parts.length < 2) return undefined;
  return parts.slice(-2).join(".");
}

const E164 = /^\+[1-9]\d{7,14}$/;

export async function checkDomainHygiene(
  website: string,
  phone: string | undefined,
  dnsImpl: { mx: (d: string) => Promise<boolean> } = { mx: async () => true },
  httpImpl: { head: (url: string) => Promise<boolean> } = { head: async () => true },
): Promise<{ ok: boolean; domain?: string; reason?: string }> {
  let url: URL;
  try { url = new URL(website); } catch { return { ok: false, reason: "bad-url" }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "bad-scheme" };
  const domain = etld1(url.hostname);
  if (!domain) return { ok: false, reason: "bad-host" };
  if (DOMAIN_BLOCKLIST.some((b) => domain === b || domain.endsWith(`.${b}`))) return { ok: false, reason: "blocklisted" };
  if (PARKED_HINTS.some((h) => url.hostname.includes(h))) return { ok: false, reason: "parked" };
  if (!(await dnsImpl.mx(domain))) return { ok: false, reason: "no-mx" };
  if (!(await httpImpl.head(website))) return { ok: false, reason: "dead-site" };
  if (phone && phone.trim() !== "") {
    const digits = phone.replace(/[\s-]/g, "");
    if (!E164.test(digits)) return { ok: false, reason: "bad-phone" };
  }
  return { ok: true, domain };
}

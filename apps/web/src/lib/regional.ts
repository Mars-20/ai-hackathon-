// apps/web/src/lib/regional.ts
import type { ApolloLead } from "./apollo";

const MENA_TOKENS = ["egypt","saudi","uae","emirates","qatar","kuwait","bahrain","oman","jordan","mena","middle east","arabic","cairo","riyadh","dubai","مصر","السعودية","الإمارات","الامارات","عربي","mena/edtech"];

export function extractGeoHint(text: string): string {
  const t = (text ?? "").toLowerCase();
  const hits = MENA_TOKENS.filter((k) => t.includes(k.toLowerCase()));
  if (hits.length === 0) return "";
  const hasMena = hits.some((h) => /mena|egypt|saudi|uae|emirates|مصر|السعودية|الإمارات|الامارات/.test(h));
  return hasMena ? "MENA Egypt Saudi UAE" : hits.slice(0, 3).join(" ");
}

export function isRegionalLead(lead: ApolloLead, icpSummary: string): boolean {
  // Regionality is strictly a property of the LEAD's own fields: a MENA ICP
  // must never rescue an explicitly non-regional lead (else unrelated US
  // execs render whenever the ICP mentions MENA). icpSummary stays in the
  // signature per the lead-finder contract (caller context, reserved for
  // geo-unknown fallback) but does not contribute a positive signal.
  void icpSummary;
  const hay = [lead.country ?? "", lead.city ?? "", lead.headline ?? "", lead.company ?? "", lead.title ?? ""].join(" ").toLowerCase();
  return MENA_TOKENS.some((k) => hay.includes(k.toLowerCase()));
}

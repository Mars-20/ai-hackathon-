import { describe, expect, it } from "vitest";
import { checkDomainHygiene, rankCandidates } from "@/lib/lead-gate";
import type { RawDiscovery } from "@/lib/open-discovery";

describe("domain hygiene", () => {
  it("rejects facebook page URLs (never spend on mega-domains)", async () => {
    const r = await checkDomainHygiene("https://www.facebook.com/CairoCafe", undefined, { mx: async () => true });
    expect(r.ok).toBe(false);
  });
  it("rejects shorteners", async () => {
    const r = await checkDomainHygiene("https://bit.ly/3xyz", undefined, { mx: async () => true });
    expect(r.ok).toBe(false);
  });
  it("rejects bad phone formats", async () => {
    const r = await checkDomainHygiene("https://real-shop.sa", "+20 100 FAKE", { mx: async () => true });
    expect(r.ok).toBe(false);
  });
  it("accepts clean domains with MX", async () => {
    const r = await checkDomainHygiene("https://shop.example.sa", "+966501234567", { mx: async () => true });
    expect(r.ok).toBe(true);
    expect(r.domain).toBe("example.sa");
  });
  it("rejects dead sites (HEAD liveness fails)", async () => {
    const r = await checkDomainHygiene(
      "https://shop.example.sa",
      "+966501234567",
      { mx: async () => true },
      { head: async () => false },
    );
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("dead-site");
  });
});

describe("activity match", () => {
  it("requires non-category discriminator for generic ICPs", async () => {
    const rows = [
      { name: "Cairo Cafe", country: "Cairo", website: "https://cairocafe.example", source: "osm" },
    ] as RawDiscovery[];
    const r = await rankCandidates(rows, "restaurants in Cairo");
    expect(r.passed).toHaveLength(0);
    expect(r.rejected[0].reason).toBe("generic-category");
  });

  it("AI timeout fails closed with zero passes", async () => {
    const rows = [
      { name: "Nile Fintech LLC", country: "Egypt", website: "https://nilefintech.example", source: "wikidata" },
    ] as RawDiscovery[];
    const slow = async () => { await new Promise((res) => setTimeout(res, 50)); return ["pass"]; };
    const r = await rankCandidates(rows, "fintech startups Egypt", slow, 5);
    expect(r.passed).toHaveLength(0);
    expect(r.aiAssisted).toBe(false);
  });

  it("malformed AI verdicts fail closed with zero passes", async () => {
    const rows = [
      { name: "Nile Fintech LLC", country: "Egypt", website: "https://nilefintech.example", source: "wikidata" },
      { name: "Delta Fintech Group", country: "Egypt", website: "https://deltafintech.example", source: "osm" },
    ] as RawDiscovery[];
    const weird = async () => ["maybe", "maybe"];
    const r = await rankCandidates(rows, "fintech startups Egypt", weird);
    expect(r.passed).toHaveLength(0);
    expect(r.rejected).toHaveLength(2);
    expect(r.aiAssisted).toBe(false);
  });

  it("short AI verdict arrays fail closed with zero passes", async () => {
    const rows = [
      { name: "Nile Fintech LLC", country: "Egypt", website: "https://nilefintech.example", source: "wikidata" },
      { name: "Delta Fintech Group", country: "Egypt", website: "https://deltafintech.example", source: "osm" },
    ] as RawDiscovery[];
    const short = async () => ["pass"];
    const r = await rankCandidates(rows, "fintech startups Egypt", short);
    expect(r.passed).toHaveLength(0);
    expect(r.rejected).toHaveLength(2);
    expect(r.aiAssisted).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { buildStagePayload, mergeLeads } from "@/lib/lead-merge";

describe("merge", () => {
  it("unions channels, never clobbers verified phone with weak email", () => {
    const { leads } = mergeLeads(
      [{ name: "Shop", country: "Riyadh", website: "https://shop.example.sa", phone: "+966501234567", source: "osm" }],
      [{ domain: "example.sa", emails: [{ email: "info@example.sa" }] }]
    );
    expect(leads).toHaveLength(1);
    expect(leads[0].phone).toBe("+966501234567");
    expect(leads[0].email).toBe("info@example.sa");
    expect(leads[0].evidenceTier).toBe("unverified");
  });
  it("collapses subdomains to one eTLD+1 key", () => {
    const { leads, deduped } = mergeLeads([
      { name: "A", country: "SA", website: "https://a.example.sa", source: "osm" },
      { name: "B", country: "SA", website: "https://b.example.sa", source: "osm" },
    ], []);
    expect(leads).toHaveLength(1);
    expect(deduped).toBe(1);
  });
  it("stage payloads contain no raw PII", () => {
    const p = buildStagePayload("enrichment", { domains: ["example.sa"], channelsFound: 1, creditsUsed: 1, sampleEmail: "a@example.sa" });
    expect(JSON.stringify(p)).not.toContain("a@example.sa");
    expect(JSON.stringify(p)).toContain("example.sa");
  });
});

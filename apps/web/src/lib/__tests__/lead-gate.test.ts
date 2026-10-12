import { describe, expect, it } from "vitest";
import { checkDomainHygiene } from "@/lib/lead-gate";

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

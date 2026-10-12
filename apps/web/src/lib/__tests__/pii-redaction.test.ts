import { describe, expect, it } from "vitest";
import { redactTracePayload } from "@/lib/skills-helpers";

describe("pii redaction", () => {
  it("redacts phones and emails in trace payloads, keeps domains", () => {
    const p = redactTracePayload({ domains: ["example.sa"], phone: "+966501234567", email: "a@example.sa" });
    const s = JSON.stringify(p);
    expect(s).not.toContain("+966501234567");
    expect(s).not.toContain("a@example.sa");
    expect(s).toContain("example.sa");
  });
});

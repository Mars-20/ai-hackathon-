import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

import { GET } from "../health/route";

describe("GET /api/health", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns health status with 200 or 503 and valid schema", async () => {
    const res = await GET();
    expect([200, 503]).toContain(res.status);
    expect(res.headers.get("Cache-Control")).toContain("no-store");

    const body = await res.json();
    expect(["ok", "degraded", "down"]).toContain(body.status);
    expect(body.checks).toBeDefined();
    expect(body.checks.gemini).toBeDefined();
    expect(body.checks.groq).toBeDefined();
    expect(typeof body.durationMs).toBe("number");
    expect(body.timestamp).toBeDefined();
  });
});

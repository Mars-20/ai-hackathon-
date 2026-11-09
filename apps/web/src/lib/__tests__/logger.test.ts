import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { logger } from "../logger";

describe("structured logger", () => {
  it("logs info without throwing", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logger.info("Test message", { userId: "user-123" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("redacts sensitive fields in logged context", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logger.info("Auth attempt", {
      apiKey: "sk-secret-12345",
      password: "my-password",
      token: "jwt-token-val",
      normalField: "public-val",
    });

    expect(spy).toHaveBeenCalled();
    const loggedOutput = spy.mock.calls[0]?.[0];
    // In dev or prod, the sensitive values must NOT appear in raw form
    expect(loggedOutput).not.toContain("sk-secret-12345");
    expect(loggedOutput).not.toContain("my-password");
    expect(loggedOutput).not.toContain("jwt-token-val");
    spy.mockRestore();
  });

  it("logs warning without throwing", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    logger.warn("Low memory warning", { availableMb: 50 });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("logs errors with Error instance details", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const testErr = new Error("Connection timed out");
    logger.error("DB error", testErr, { query: "SELECT 1" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

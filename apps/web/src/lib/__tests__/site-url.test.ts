// apps/web/src/lib/__tests__/site-url.test.ts
import { describe, it, expect, afterEach } from "vitest";
import { getSiteUrl } from "@/lib/site-url";

const KEYS = ["NEXT_PUBLIC_SITE_URL", "VERCEL_URL"] as const;
const saved: Record<string, string | undefined> = {};

function setEnv(nextUrl?: string, vercelUrl?: string) {
  for (const k of KEYS) {
    if (!(k in saved)) saved[k] = process.env[k];
    delete process.env[k];
  }
  if (nextUrl !== undefined) process.env.NEXT_PUBLIC_SITE_URL = nextUrl;
  if (vercelUrl !== undefined) process.env.VERCEL_URL = vercelUrl;
}

afterEach(() => {
  for (const k of KEYS) {
    delete process.env[k];
    if (saved[k] !== undefined) process.env[k] = saved[k];
  }
});

describe("getSiteUrl", () => {
  it("prefers NEXT_PUBLIC_SITE_URL", () => {
    setEnv("https://example.com", "deploy.vercel.app");
    expect(getSiteUrl()).toBe("https://example.com");
  });
  it("strips trailing slashes from the configured URL", () => {
    setEnv("https://example.com///");
    expect(getSiteUrl()).toBe("https://example.com");
  });
  it("falls back to https + VERCEL_URL", () => {
    setEnv(undefined, "deploy.vercel.app");
    expect(getSiteUrl()).toBe("https://deploy.vercel.app");
  });
  it("ignores malformed or non-http configured URLs", () => {
    setEnv("javascript:alert(1)", "deploy.vercel.app");
    expect(getSiteUrl()).toBe("https://deploy.vercel.app");
  });
  it("falls back to localhost when nothing is configured", () => {
    setEnv();
    expect(getSiteUrl()).toBe("http://localhost:3000");
  });
});

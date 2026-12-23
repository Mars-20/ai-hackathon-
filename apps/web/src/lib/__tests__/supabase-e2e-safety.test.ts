import { afterEach, describe, expect, it, vi } from "vitest";
import { getSupabaseE2ESkipReason } from "../../../e2e/supabase-e2e-safety";

const URL = "https://test-project.supabase.co";

describe("Supabase E2E write safety", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("skips when service credentials are unavailable", () => {
    expect(getSupabaseE2ESkipReason(URL, "")).toContain("Requires Supabase service credentials");
  });

  it("requires the project ref to match the configured target", () => {
    vi.stubEnv("E2E_ALLOW_SUPABASE_WRITES", "true");
    expect(getSupabaseE2ESkipReason(URL, "service-key")).toContain("exact Supabase project ref");
  });

  it("requires an explicit opt-in even for an allowlisted non-production project", () => {
    vi.stubEnv("E2E_SUPABASE_PROJECT_REF", "test-project");
    expect(getSupabaseE2ESkipReason(URL, "service-key")).toContain("are opt-in");
  });

  it("requires a second explicit opt-in for the production project", () => {
    vi.stubEnv("E2E_SUPABASE_PROJECT_REF", "qgolznxdfokbggsdmxlu");
    vi.stubEnv("E2E_ALLOW_SUPABASE_WRITES", "true");
    expect(
      getSupabaseE2ESkipReason("https://qgolznxdfokbggsdmxlu.supabase.co", "service-key"),
    ).toContain("separate opt-in");
  });

  it("allows the exact project only after both opt-ins are set", () => {
    vi.stubEnv("E2E_SUPABASE_PROJECT_REF", "qgolznxdfokbggsdmxlu");
    vi.stubEnv("E2E_ALLOW_SUPABASE_WRITES", "true");
    vi.stubEnv("E2E_ALLOW_PRODUCTION_WRITES", "true");
    expect(
      getSupabaseE2ESkipReason("https://qgolznxdfokbggsdmxlu.supabase.co", "service-key"),
    ).toBeNull();
  });
});

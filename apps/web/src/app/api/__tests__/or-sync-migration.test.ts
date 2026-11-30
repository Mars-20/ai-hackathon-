import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const sql = () =>
  readFileSync(
    "../../supabase/migrations/20261129130000_or_sync_lifecycle.sql",
    "utf8",
  ).toLowerCase();
describe("local OR lifecycle SQL invariants", () => {
  it("serializes workspace, permissions, privacy and erasure before writes", () => {
    const source = sql();
    expect(source).toContain("for update");
    for (const token of [
      "or_privacy_controls",
      "or_workspace_admission_tombstones",
      "erasure_requests",
      "workspace_members",
      "or_workspace_fences",
    ]) {
      expect(source.indexOf(token)).toBeLessThan(
        source.indexOf("insert into public.or_sync_drafts"),
      );
    }
    expect(source).toContain("from public, anon, authenticated");
  });
  it("binds aliases and immutable versions, and checks canonical duplicates before quota", () => {
    const source = sql();
    expect(source).toContain("unique (workspace_id, idempotency_key)");
    expect(source).toContain("unique (workspace_id, draft_id, version)");
    expect(source.indexOf("canonical_solve_key =")).toBeLessThan(
      source.indexOf("public.or_admit_request("),
    );
    expect(source).toContain("payload_digest");
  });
  it("commits a verified report in the fenced finalizer transaction", () => {
    const source = sql();
    expect(source).toContain("public.or_finalize_run(");
    expect(source).toContain("cancel_requested");
    expect(source.indexOf("public.or_finalize_run(")).toBeLessThan(
      source.indexOf("insert into public.or_reports"),
    );
  });
});

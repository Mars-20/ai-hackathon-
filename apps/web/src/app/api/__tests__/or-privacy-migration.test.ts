import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { TENANT_DATA_TABLES } from "@/lib/compliance/tenant-tables";

const migrationPath = path.resolve(
  process.cwd(),
  "..",
  "..",
  "supabase",
  "migrations",
  "20261129120000_or_engine_schema_privacy.sql",
);
const sql = fs.readFileSync(migrationPath, "utf8").toLowerCase().replace(/\r\n/g, "\n");

describe("OR privacy migration static invariants", () => {
  test("creates the tenant records and global privacy tables", () => {
    for (const table of [
      "or_requests",
      "or_problem_specs",
      "or_runs",
      "or_jobs",
      "or_reports",
      "or_decisions",
      "or_outcomes",
      "or_workspace_fences",
      "or_model_library",
      "or_workspace_admission_tombstones",
      "or_privacy_controls",
    ]) {
      expect(sql).toContain(`create table if not exists public.${table}`);
    }
  });

  test("keeps privacy pending by default and tombstones global", () => {
    expect(sql).toMatch(/insert into public\.or_privacy_controls\s*\(singleton_key\)\s*values\s*\('global'\)/);
    const tombstones = sql.match(/create table if not exists public\.or_workspace_admission_tombstones\s*\(([\s\s\S]*?)\n\);/)?.[1] ?? "";
    expect(tombstones).toContain("workspace_digest text not null unique");
    expect(tombstones).not.toContain("references public.workspaces");
    expect(tombstones).not.toContain("workspace_id");
  });

  test("binds child records to the same parent request and run", () => {
    expect(sql).toContain("foreign key (workspace_id, request_id, problem_spec_id)");
    expect(sql).toContain("references public.or_problem_specs (workspace_id, request_id, id)");
    expect(sql).toContain("foreign key (workspace_id, request_id, run_id)");
    expect(sql).toContain("references public.or_runs (workspace_id, request_id, id)");
    expect(sql).toContain("foreign key (workspace_id, request_id)");
    expect(sql).toContain("references public.erasure_requests (workspace_id, id)");
    const problemSpecs = sql.match(/create table if not exists public\.or_problem_specs\s*\(([\s\S]*?)\n\);/)?.[1] ?? "";
    expect(problemSpecs.match(/unique \(workspace_id, request_id, id\)/g)).toHaveLength(1);
  });

  test("uses server-only tables and atomic erasure coordination", () => {
    expect(sql).toContain("revoke all on table public.or_model_library");
    expect(sql).toContain("from public, anon, authenticated");
    expect(sql).toContain("public.or_begin_erasure(");
    expect(sql).toContain("public.or_mark_erasure_soft_deleted(");
    expect(sql).toContain("public.or_complete_erasure(");
    expect(sql).toContain("public.or_finalize_run(");
    expect(sql).toContain("public.or_erasure_preflight(");
    expect(sql).toContain("select public.or_backfill_legacy_erasure_fences()");
  });

  test("fences legacy erasure before policy and duplicate admission returns", () => {
    const admission = sql.slice(sql.indexOf("create or replace function public.or_admit_request("), sql.indexOf("create or replace function public.or_begin_erasure("));
    expect(admission).toContain("v_model.family is distinct from p_problem_spec->>'family'");
    expect(admission.indexOf("insert into public.or_workspace_fences")).toBeGreaterThan(-1);
    expect(admission.indexOf("er.status in ('requested', 'soft_deleted')")).toBeLessThan(
      admission.indexOf("'privacy_policy_pending'"),
    );
    const erasureBegin = sql.slice(sql.indexOf("create or replace function public.or_begin_erasure("), sql.indexOf("create or replace function public.or_mark_erasure_soft_deleted("));
    expect(erasureBegin.indexOf("insert into public.or_workspace_fences")).toBeLessThan(
      erasureBegin.indexOf("'status', 'duplicate'"),
    );
    expect(erasureBegin.indexOf("insert into public.erasure_queue")).toBeLessThan(
      erasureBegin.indexOf("'status', 'duplicate'"),
    );
    const softDeleted = sql.slice(sql.indexOf("create or replace function public.or_mark_erasure_soft_deleted("), sql.indexOf("create or replace function public.or_complete_erasure("));
    expect(softDeleted).toContain("soft_deleted_at = coalesce(soft_deleted_at, p_soft_deleted_at)");
    expect(softDeleted).toContain("jsonb_array_elements_text");
  });

  test("rejects stale finalizers and premature erasure completion", () => {
    const finalizer = sql.slice(sql.indexOf("create or replace function public.or_finalize_run("), sql.indexOf("create or replace function public.or_set_workspace_quota("));
    expect(finalizer).toContain("for update");
    expect(finalizer).toContain("for key share");
    expect(finalizer).toContain("and j.attempt_id = p_attempt_id");
    expect(finalizer).toContain("if not found then return false");
    expect(finalizer).toContain("or job changed during finalization");
    const completion = sql.slice(sql.indexOf("create or replace function public.or_complete_erasure("), sql.indexOf("create or replace function public.or_record_erasure_confirmation("));
    expect(completion).toContain("v_request.status is distinct from 'soft_deleted'");
    expect(completion).toContain("p_completed_at < v_request.hard_delete_due_at");
    expect(completion.indexOf("if not found or v_fence.state is distinct from 'deleting'"))
      .toBeLessThan(completion.indexOf("select * into v_request"));
    expect(completion.indexOf("if not found or v_fence.state is distinct from 'deleting'"))
      .toBeGreaterThanOrEqual(0);
  });

  test("serializes membership revocation and excludes control fences from erasure", () => {
    const admission = sql.slice(sql.indexOf("create or replace function public.or_admit_request("), sql.indexOf("create or replace function public.or_begin_erasure("));
    const erasureBegin = sql.slice(sql.indexOf("create or replace function public.or_begin_erasure("), sql.indexOf("create or replace function public.or_mark_erasure_soft_deleted("));
    expect(admission).toContain("wm.role in ('owner', 'admin')\n     for key share");
    expect(erasureBegin).toContain("wm.role = 'owner'\n     for key share");
    expect(TENANT_DATA_TABLES.find((table) => table.tableName === "or_workspace_fences")?.softDeleteColumn)
      .toBeNull();
    const fence = sql.match(/create table if not exists public\.or_workspace_fences\s*\(([\s\S]*?)\n\);/)?.[1] ?? "";
    expect(fence).not.toMatch(/\bdeleted_at\b/);
  });

  test("keeps OR deletion fail-closed until each policy decision is approved", () => {
    expect(sql).toContain("report_erasure_mode text");
    expect(sql).toContain("decision_erasure_mode text");
    expect(sql).toContain("admissions_total bigint not null default 0");
    const preflight = sql.slice(sql.indexOf("create or replace function public.or_erasure_preflight("), sql.indexOf("create or replace function public.or_complete_erasure("));
    expect(preflight).toContain("v_fence.admissions_total = 0");
    expect(preflight).toContain("report_erasure_mode <> 'erase'");
    expect(preflight).toContain("decision_erasure_mode <> 'erase'");
    const cron = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/cron/erasure-completion/route.ts"), "utf8");
    expect(cron.indexOf("canHardDeleteWorkspace")).toBeLessThan(cron.indexOf("hardDeleteWorkspace"));
  });

  test("does not add a deleting workspace status or executable model fields", () => {
    expect(sql).not.toMatch(/alter\s+table\s+public\.workspaces[\s\S]*?status[^;]*deleting/i);
    const library = sql.match(/create table if not exists public\.or_model_library\s*\(([\s\s\S]*?)\n\);/)?.[1] ?? "";
    expect(library).not.toMatch(/^\s*(?:code|script|expression|module|url)\s+/im);
  });
});

import { describe, test, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  planTask,
  updateTaskStep,
  autoSaveDecisionMemory,
  buildStageValidationMilestones,
  TaskPlannerError,
} from "@/lib/assistant/task-planner";
import type { SupabaseClient } from "@supabase/supabase-js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveThenable(resolve: unknown, value: unknown): unknown {
  if (typeof resolve !== "function") return undefined;
  return (resolve as (resolved: unknown) => unknown)(value);
}

function createMockSupabase(overrides?: {
  taskCount?: number;
  taskRow?: Record<string, unknown>;
  memoryRows?: Array<Record<string, unknown>>;
  captureInsertedMemory?: (row: Record<string, unknown>) => void;
}): SupabaseClient {
  const taskCount = overrides?.taskCount ?? 0;
  const taskRow = overrides?.taskRow ?? {
    id: "task-123",
    user_id: "user-1",
    title: "Validate ICP",
    steps: [
      { id: "step_1", title: "Interview 5 prospects", status: "pending", created_at: "2026-03-01T00:00:00Z" },
      { id: "step_2", title: "Run price test", status: "pending", created_at: "2026-03-01T00:00:00Z" },
    ],
    status: "active",
    progress: 0,
    created_at: "2026-03-01T00:00:00Z",
    updated_at: "2026-03-01T00:00:00Z",
  };

  const client = {
    from: vi.fn((table: string) => {
      type MockQuery = Record<string, (...args: unknown[]) => unknown>;
      const chain: MockQuery = {
        select: vi.fn((...args: unknown[]) => {
          const opts = args[1];
          if (typeof opts === "object" && opts !== null &&
              "count" in opts && opts.count === "exact" &&
              "head" in opts && opts.head === true) {
            // Returns chain that resolves to { count, error }
            const countChain: MockQuery = {
              eq: vi.fn(() => countChain),
              then: vi.fn((resolve: unknown) =>
                resolveThenable(resolve, { count: taskCount, error: null })
              ),
            };
            return countChain;
          }
          return chain;
        }),
        eq: vi.fn(() => chain),
        gte: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => {
          if (table === "companion_memory") {
            return Promise.resolve({ data: overrides?.memoryRows ?? [], error: null });
          }
          return chain;
        }),
        maybeSingle: vi.fn(async () => {
          if (table === "assistant_tasks") {
            return { data: taskRow, error: null };
          }
          return { data: null, error: null };
        }),
        single: vi.fn(async () => {
          if (table === "assistant_tasks") {
            return { data: taskRow, error: null };
          }
          return { data: { id: "mem-1" }, error: null };
        }),
        insert: vi.fn((insertObj: unknown) => {
          if (table === "companion_memory" && overrides?.captureInsertedMemory && isRecord(insertObj)) {
            overrides.captureInsertedMemory(insertObj);
          }
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: "new-id",
                  ...(isRecord(insertObj) ? insertObj : {}),
                },
                error: null,
              })),
            })),
          };
        }),
        update: vi.fn((updateObj: unknown) => ({
          eq: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  ...taskRow,
                  ...(isRecord(updateObj) ? updateObj : {}),
                },
                error: null,
              })),
            })),
          })),
        })),
        then: vi.fn((resolve: unknown) => {
          if (table === "companion_memory") {
            return resolveThenable(resolve, { data: overrides?.memoryRows ?? [], error: null });
          }
          return resolveThenable(resolve, { data: [taskRow], error: null });
        }),
      };
      return chain;
    }),
  };

  return client as unknown as SupabaseClient;
}

describe("Task Planner & Decision Memory (Anti-Hallucination)", () => {
  describe("planTask", () => {
    test("validates step requirements and creates task", async () => {
      const client = createMockSupabase();
      await expect(
        planTask(client, "user-1", { title: "Empty Task", steps: [] })
      ).rejects.toThrow(TaskPlannerError);

      const task = await planTask(client, "user-1", {
        title: "Customer Discovery",
        steps: [{ title: "Conduct 5 interviews" }, { title: "Extract objections" }],
      });
      expect(task.title).toBe("Customer Discovery");
      expect(task.steps).toHaveLength(2);
      expect(task.steps[0].id).toBe("step_1");
    });
  });

  describe("updateTaskStep", () => {
    test("throws STEP_NOT_FOUND when non-existent step is targeted", async () => {
      const client = createMockSupabase();
      await expect(
        updateTaskStep(client, "user-1", {
          task_id: "task-123",
          step_id: "step_non_existent",
          status: "completed",
        })
      ).rejects.toThrow(/not found in task/);
    });

    test("updates step status, result, and recalculates progress", async () => {
      const client = createMockSupabase();
      const res = await updateTaskStep(client, "user-1", {
        task_id: "task-123",
        step_id: "step_1",
        status: "completed",
        result: "Interviewed 5 radiology directors in Riyadh",
      });

      expect(res.progress).toBe(50);
      expect(res.steps[0].status).toBe("completed");
      expect(res.steps[0].result).toContain("radiology directors");
    });
  });

  describe("autoSaveDecisionMemory", () => {
    test("saves memory using source_ref column to avoid schema mismatch", async () => {
      const savedRow: { value?: Record<string, unknown> } = {};
      const client = createMockSupabase({
        captureInsertedMemory: (r) => {
          savedRow.value = r;
        },
      });

      const result = await autoSaveDecisionMemory(
        client,
        "user-1",
        "We decided on targeting Riyadh clinics charging 1,500 SAR/mo",
        "startup-99"
      );

      expect(result.saved).toBe(true);
      expect(savedRow).toBeDefined();
      expect(savedRow.value?.source_ref).toBe("auto_conversation");
      expect(savedRow.value?.source).toBeUndefined();
    });
  });

  describe("buildStageValidationMilestones", () => {
    test("creates grounded milestone blueprint tailored to startup stage", () => {
      const milestones = buildStageValidationMilestones("ideation", "HealthTech AI", "Healthcare");
      expect(milestones.length).toBeGreaterThanOrEqual(4);
      expect(milestones[0].title).toContain("Kill-Zone");
      expect(milestones[1].gate_criterion).toContain("المجاملات");
    });
  });
});

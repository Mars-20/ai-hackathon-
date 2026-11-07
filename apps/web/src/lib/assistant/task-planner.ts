// ─────────────────────────────────────────────────────────────────────────────
// Assistant Task Planner — Multi-step task management engine
// Implements plan_task and update_task_step tools for complex, trackable
// tasks that persist across sessions.
// ─────────────────────────────────────────────────────────────────────────────
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface TaskStep {
  id: string;
  title: string;
  description?: string;
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
  result?: string;
  created_at: string;
  completed_at?: string;
}

export interface AssistantTask {
  id: string;
  user_id: string;
  workspace_id?: string | null;
  conversation_id?: string | null;
  title: string;
  description?: string;
  steps: TaskStep[];
  status: "active" | "completed" | "cancelled" | "failed";
  startup_id?: string | null;
  progress: number;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
}

export interface PlanTaskArgs {
  title: string;
  description?: string;
  steps: Array<{ title: string; description?: string }>;
  startup_id?: string;
}

export interface UpdateTaskStepArgs {
  task_id: string;
  step_id: string;
  status: TaskStep["status"];
  result?: string;
}

export class TaskPlannerError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "TaskPlannerError";
    this.code = code;
  }
}

const MAX_TASKS_PER_USER = 20;
const MAX_STEPS_PER_TASK = 10;

/**
 * Create a new tracked task with structured steps.
 * Returns the created task row for rendering in the UI.
 */
export async function planTask(
  admin: SupabaseClient,
  userId: string,
  args: PlanTaskArgs,
  opts?: { conversationId?: string; workspaceId?: string }
): Promise<AssistantTask> {
  // Validate step count
  if (!args.steps || args.steps.length === 0) {
    throw new TaskPlannerError("NO_STEPS", "Task must have at least one step");
  }
  if (args.steps.length > MAX_STEPS_PER_TASK) {
    throw new TaskPlannerError(
      "TOO_MANY_STEPS",
      `Tasks can have at most ${MAX_STEPS_PER_TASK} steps`
    );
  }

  // Check active task count
  const { count } = await admin
    .from("assistant_tasks")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "active");

  if ((count ?? 0) >= MAX_TASKS_PER_USER) {
    throw new TaskPlannerError(
      "TASK_LIMIT",
      `You have ${MAX_TASKS_PER_USER} active tasks. Complete some before creating new ones.`
    );
  }

  const now = new Date().toISOString();
  const steps: TaskStep[] = args.steps.map((s, i) => ({
    id: `step_${i + 1}`,
    title: s.title.slice(0, 200),
    description: s.description?.slice(0, 500),
    status: "pending" as const,
    created_at: now,
  }));

  const { data, error } = await admin
    .from("assistant_tasks")
    .insert({
      user_id: userId,
      workspace_id: opts?.workspaceId ?? null,
      conversation_id: opts?.conversationId ?? null,
      startup_id: args.startup_id ?? null,
      title: args.title.slice(0, 300),
      description: args.description?.slice(0, 1000) ?? null,
      steps,
      status: "active",
      progress: 0,
    })
    .select()
    .single();

  if (error || !data) {
    throw new TaskPlannerError("DB_ERROR", error?.message ?? "Failed to create task");
  }

  return data as unknown as AssistantTask;
}

/**
 * Update a specific step within a task.
 * Automatically recalculates overall progress and status.
 */
export async function updateTaskStep(
  admin: SupabaseClient,
  userId: string,
  args: UpdateTaskStepArgs
): Promise<AssistantTask> {
  // Fetch and verify ownership
  const { data: task, error: fetchErr } = await admin
    .from("assistant_tasks")
    .select("*")
    .eq("id", args.task_id)
    .eq("user_id", userId)
    .maybeSingle();

  if (fetchErr || !task) {
    throw new TaskPlannerError("NOT_FOUND", "Task not found or not owned by you");
  }

  const taskRow = task as unknown as AssistantTask;

  if (taskRow.status !== "active") {
    throw new TaskPlannerError(
      "TASK_CLOSED",
      `Task is ${taskRow.status} and cannot be updated`
    );
  }

  // Verify step exists
  const stepExists = taskRow.steps.some((s) => s.id === args.step_id);
  if (!stepExists) {
    throw new TaskPlannerError(
      "STEP_NOT_FOUND",
      `Step ${args.step_id} not found in task ${args.task_id}`
    );
  }

  // Update the specific step
  const now = new Date().toISOString();
  const updatedSteps = taskRow.steps.map((s) => {
    if (s.id !== args.step_id) return s;
    return {
      ...s,
      status: args.status,
      result: args.result?.slice(0, 500) ?? s.result,
      completed_at:
        args.status === "completed" || args.status === "failed"
          ? now
          : s.completed_at,
    };
  });

  // Recalculate progress
  const total = updatedSteps.length;
  const done = updatedSteps.filter(
    (s) => s.status === "completed" || s.status === "skipped"
  ).length;
  const failed = updatedSteps.filter((s) => s.status === "failed").length;
  const progress = total > 0 ? Math.round((done / total) * 100) : 0;

  // Determine overall task status
  let newStatus: AssistantTask["status"] = "active";
  if (done + failed === total) {
    newStatus = failed > 0 && done === 0 ? "failed" : "completed";
  }

  const { data: updated, error: updateErr } = await admin
    .from("assistant_tasks")
    .update({
      steps: updatedSteps,
      progress,
      status: newStatus,
    })
    .eq("id", args.task_id)
    .select()
    .single();

  if (updateErr || !updated) {
    throw new TaskPlannerError("DB_ERROR", updateErr?.message ?? "Failed to update task");
  }

  return updated as unknown as AssistantTask;
}

/**
 * Get active tasks for a user (most recent first, limited to 5).
 */
export async function getActiveTasks(
  db: SupabaseClient,
  userId: string
): Promise<AssistantTask[]> {
  const { data } = await db
    .from("assistant_tasks")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("updated_at", { ascending: false })
    .limit(5);

  return (data ?? []) as unknown as AssistantTask[];
}

/**
 * Build a compact task summary for inclusion in system prompt context.
 */
export function formatTasksForContext(tasks: AssistantTask[]): string {
  if (tasks.length === 0) return "";

  const lines = tasks.map((t) => {
    const pendingSteps = t.steps
      .filter((s) => s.status === "pending" || s.status === "in_progress")
      .map((s) => `  • ${s.title}`)
      .join("\n");
    return `📋 ${t.title} (${t.progress}% complete):\n${pendingSteps}`;
  });

  return `\n## المهام النشطة / Active Tasks\n${lines.join("\n\n")}`;
}

/**
 * Auto-save important conversation decisions to companion_memory.
 * Called when a conversation ends (SSE done event with key keywords).
 */
export async function autoSaveDecisionMemory(
  admin: SupabaseClient,
  userId: string,
  conversationSummary: string,
  startupId?: string
): Promise<{ saved: boolean; id?: string }> {
  if (!conversationSummary || conversationSummary.length < 50) {
    return { saved: false };
  }

  // Only save if summary contains decision-indicating keywords
  const decisionKeywords = [
    "قررنا", "قرار", "سنفعل", "خططنا", "decided", "decision",
    "will do", "action item", "next step", "اتفقنا", "الخطوة القادمة",
  ];
  const hasDecision = decisionKeywords.some((kw) =>
    conversationSummary.toLowerCase().includes(kw.toLowerCase())
  );

  if (!hasDecision) return { saved: false };

  // Check for near-duplicate (last 24h)
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recent } = await admin
    .from("companion_memory")
    .select("id, value")
    .eq("user_id", userId)
    .eq("kind", "decision")
    .gte("created_at", oneDayAgo)
    .limit(5);

  const isDuplicate = (recent ?? []).some(
    (r) =>
      typeof r.value === "string" &&
      r.value.slice(0, 80) === conversationSummary.slice(0, 80)
  );

  if (isDuplicate) return { saved: false };

  const { data, error } = await admin
    .from("companion_memory")
    .insert({
      user_id: userId,
      kind: "decision",
      value: conversationSummary.slice(0, 500),
      startup_id: startupId ?? null,
      status: "approved",
      source_ref: "auto_conversation",
    })
    .select("id")
    .single();

  if (error || !data) return { saved: false };

  return { saved: true, id: (data as { id: string }).id };
}

// ─────────────────────────────────────────────────────────────────────────────
// Milestone Blueprint Generator (Deterministic Anti-Hallucination Planning)
// ─────────────────────────────────────────────────────────────────────────────

export interface MilestoneBlueprint {
  title: string;
  description: string;
  gate_criterion: string;
}

/**
 * Generate a rigorous, 5-phase validation milestone blueprint anchored in
 * startup stage, domain, and strict anti-hallucination checkpoints.
 */
export function buildStageValidationMilestones(
  stage: string,
  startupName: string,
  domain?: string
): MilestoneBlueprint[] {
  const normStage = (stage || "ideation").toLowerCase();

  return [
    {
      title: `1. استخراج الفروض القاتلة وتحديد النطاق (Kill-Zone Assumptions)`,
      description: `تحديد أخطر 3 فروض وجودية لمشروع ${startupName} في مرحلة ${normStage} بقطاع ${domain || "المجال المستهدف"} التي قد تؤدي لانهيار النموذج إذا ثبت عدم صحتها.`,
      gate_criterion: "توثيق وتصنيف الفروض بحسب مستوى الخطورة (Critical / High).",
    },
    {
      title: `2. المناقشة السقراطية واستيضاح الثغرات (Socratic Alignment)`,
      description: `طرح أسئلة Mom Test التشخيصية على المؤسس للتحقق من ألم العميل الحقيقي وسلوكياته السابقة بدلاً من التخمينات.`,
      gate_criterion: "استبعاد المجاملات وتحديد الشريحة الأكثر ألماً واستعداداً للدفع.",
    },
    {
      title: `3. جمع الأدلة الميدانية وفحص البدائل (Primary Evidence & Teardown)`,
      description: `تحليل البدائل الحالية التي يدفع لها العميل (بما في ذلك الوضع القائم Excel/WhatsApp) وجمع إشارات تحقق من المقابلات أو الاستبيانات.`,
      gate_criterion: "تسجيل إشارات تحقق مربوطة بمصادر حقيقية ومصنفة على سلم الالتزام (Rung 1-5).",
    },
    {
      title: `4. تدقيق الحقائق ومنع الهلوسة (Anti-Drift Verifier Gate)`,
      description: `فحص كافة الأرقام وادعاءات حجم السوق للتأكد من وجود مصدر رسمي أو توثيق ميداني ورفض أي ادعاء غير موثق.`,
      gate_criterion: "تصفير الادعاءات غير المسندة لمصادر (0 Unsupported Claims).",
    },
    {
      title: `5. توليد مذكرة القرار الاستثماري ومؤشر RACS (Decision Synthesis)`,
      description: `احتساب مؤشر الثقة المعدل بالمخاطر (RACS) وإصدار قرار استثماري نزيه (Go / Iterate / Stop / Test More) مع خطة التجربة القادمة.`,
      gate_criterion: "صدور قرار موثق بالأدلة مدعوم ببطاقة الجاهزية الاستثمارية.",
    },
  ];
}


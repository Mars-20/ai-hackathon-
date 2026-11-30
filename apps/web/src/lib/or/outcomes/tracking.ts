import { z } from "zod";
import { OrError } from "../application/protocol";

export const OutcomeEntrySchema = z.strictObject({
  decision_id: z.string().uuid(),
  metric_name: z.string().min(1).max(80),
  predicted_value: z.number().finite(),
  observed_value: z.number().finite(),
  predicted_unit: z.string().min(1).max(32),
  observed_unit: z.string().min(1).max(32),
  source: z.string().min(1).max(160),
  observed_at: z.string().datetime(),
});

export type OutcomeEntry = z.infer<typeof OutcomeEntrySchema>;

export interface OutcomeDriftReport {
  decision_id: string;
  metric_name: string;
  unit: string;
  absolute_error: number;
  relative_error: number | null;
  auto_modified_model: false;
}

export function recordOutcomeAndComputeDrift(params: {
  role: string;
  input: unknown;
}): OutcomeDriftReport {
  if (params.role !== "owner" && params.role !== "admin") {
    throw new OrError(403, "OWNER_REQUIRED");
  }
  const parsed = OutcomeEntrySchema.safeParse(params.input);
  if (!parsed.success) {
    throw new OrError(400, "INVALID_OUTCOME");
  }
  const entry = parsed.data;
  if (entry.predicted_unit !== entry.observed_unit) {
    throw new OrError(400, "OUTCOME_UNIT_MISMATCH");
  }
  const absoluteError = entry.observed_value - entry.predicted_value;
  const relativeError =
    Math.abs(entry.predicted_value) > 1e-9
      ? Math.abs(absoluteError) / Math.abs(entry.predicted_value)
      : null;
  return {
    decision_id: entry.decision_id,
    metric_name: entry.metric_name,
    unit: entry.observed_unit,
    absolute_error: absoluteError,
    relative_error: relativeError,
    auto_modified_model: false,
  };
}

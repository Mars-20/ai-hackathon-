import { z } from "zod";

export class OrError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const id = z.uuid();
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const version = z.number().int().min(1).max(2147483647);
const ref = { draft_id: id, version };
export const SUPPORTED_OR_MODEL_KEYS = [
  "allocation_lp_default",
  "portfolio_mip_default",
  "mcda_wsm_default",
] as const;

export const FAMILY_DEFAULT_MODEL_KEY = {
  allocation_lp: "allocation_lp_default",
  portfolio_mip: "portfolio_mip_default",
  mcda_wsm: "mcda_wsm_default",
} as const;

export const commands = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("draft") }),
  z.strictObject({ action: z.literal("read"), draft_id: id }),
  z.strictObject({ action: z.literal("revise"), ...ref }),
  z.strictObject({ action: z.literal("complete"), ...ref, spec: z.unknown() }),
  z.strictObject({
    action: z.literal("select"),
    ...ref,
    model_key: z.enum(SUPPORTED_OR_MODEL_KEYS),
  }),
  z.strictObject({ action: z.literal("confirm"), ...ref, digest }),
  z.strictObject({
    action: z.literal("solve"),
    ...ref,
    digest,
    idempotency_key: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
  }),
  z.strictObject({ action: z.literal("run"), run_id: id }),
  z.strictObject({ action: z.literal("cancel"), run_id: id }),
  z.strictObject({
    action: z.literal("decision"),
    run_id: id,
    report_digest: digest,
    decision: z.enum(["accepted", "modified", "rejected"]),
  }),
]);
export type Command = z.infer<typeof commands>;

export function allowed(role: string | null, action: string) {
  if (!role) return false;
  if (["read", "run"].includes(action))
    return ["viewer", "member", "manager", "admin", "owner"].includes(role);
  if (["draft", "complete", "select", "revise"].includes(action))
    return ["member", "manager", "admin", "owner"].includes(role);
  return (
    ["confirm", "solve", "cancel", "decision"].includes(action) &&
    ["owner", "admin"].includes(role)
  );
}

export async function boundedJson(
  body: ReadableStream<Uint8Array> | null,
  max = 1048576,
): Promise<unknown> {
  if (!body) throw new OrError(400, "INVALID_JSON");
  const reader = body.getReader();
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) {
        void reader.cancel().catch(() => {});
        throw new OrError(413, "PAYLOAD_TOO_LARGE");
      }
      chunks.push(value);
    }
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } finally {
    reader.releaseLock();
  }
}

export function unwrap(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new OrError(503, "STORE_UNAVAILABLE");
  const row = value as Record<string, unknown>;
  if (row.status === "blocked" || row.status === "conflict") {
    const codes: Record<string, number> = {
      NOT_FOUND: 404,
      NOT_AUTHORIZED: 403,
      MODEL_NOT_APPROVED: 403,
      PRIVACY_POLICY_PENDING: 503,
      IDEMPOTENCY_KEY_REUSED: 409,
      STALE_VERSION: 409,
      STALE_RUN: 409,
      WORKSPACE_FENCED: 409,
      WORKSPACE_UNAVAILABLE: 403,
      ERASURE_IN_PROGRESS: 409,
      WORKSPACE_ERASED: 409,
      QUOTA_EXCEEDED: 429,
      QUOTA_NOT_CONFIGURED: 429,
      INVALID_ENVELOPE: 400,
    };
    const code = String(row.reason);
    if (!Object.hasOwn(codes, code))
      throw new OrError(503, "STORE_UNAVAILABLE");
    throw new OrError(codes[code], code);
  }
  return row;
}

export const modelSchema = z
  .object({
    family: z.enum(["allocation_lp", "portfolio_mip", "mcda_wsm"]),
    modelKey: z.enum(SUPPORTED_OR_MODEL_KEYS),
    modelVersion: z.literal("1.0.0"),
    solverProfileDigest: digest,
    maxVariables: z.number().int().min(1).max(500),
    maxConstraints: z.number().int().min(1).max(1000),
    deadlineMs: z.number().int().min(100).max(20000),
    maxMagnitude: z.number().positive().max(1e12),
    absoluteTolerance: z.number().positive(),
    relativeTolerance: z.number().nonnegative(),
    integralityTolerance: z.number().nonnegative().lt(0.5),
    tieTolerance: z.number().nonnegative(),
    displayDecimals: z.number().int().min(0).max(12),
    zeroObjectiveGapPolicy: z.enum(["absolute", "reject_nonzero_gap"]),
    wsmNormalizationVersion: z.literal("wsm-normalization.v1").optional(),
  })
  .superRefine((val, ctx) => {
    if (FAMILY_DEFAULT_MODEL_KEY[val.family] !== val.modelKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "modelKey does not match family",
        path: ["modelKey"],
      });
    }
    if (val.family === "mcda_wsm" && val.wsmNormalizationVersion !== "wsm-normalization.v1") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "wsmNormalizationVersion required for mcda_wsm",
        path: ["wsmNormalizationVersion"],
      });
    }
  });

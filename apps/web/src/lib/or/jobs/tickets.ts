import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { OrError } from "../application/protocol";

export function authenticateWorkerRequest(request: Request): void {
  const expected = process.env.OR_WORKER_SERVICE_TOKEN ?? "";
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!expected || expected.length < 16 || !token) {
    throw new OrError(401, "WORKER_UNAUTHENTICATED");
  }
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new OrError(401, "WORKER_UNAUTHENTICATED");
  }
}

export type WorkerTicketAudience = "or-worker-claim" | "or-worker-complete";

const TicketHeaderSchema = z.strictObject({
  alg: z.literal("HS256"),
  typ: z.literal("JWT"),
});

const TicketClaimsSchema = z.strictObject({
  iss: z.string().min(1),
  aud: z.enum(["or-worker-claim", "or-worker-complete"]),
  jti: z.string().min(1),
  job_id: z.uuid(),
  run_id: z.uuid(),
  attempt: z.number().int().min(1),
  fence_generation: z.number().int().min(0),
  spec_digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  iat: z.number().int(),
  exp: z.number().int(),
});

export type WorkerTicketClaims = z.infer<typeof TicketClaimsSchema>;

function base64urlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function base64urlDecode(input: string): Buffer {
  const padded =
    input.replaceAll("-", "+").replaceAll("_", "/") +
    "=".repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

export function signWorkerTicket(params: {
  secret: string;
  issuer: string;
  audience: WorkerTicketAudience;
  job_id: string;
  run_id: string;
  attempt: number;
  fence_generation: number;
  spec_digest: string;
  ttlSeconds?: number;
  nowSeconds?: number;
}): { token: string; claims: WorkerTicketClaims } {
  if (!params.secret || params.secret.length < 16) {
    throw new OrError(503, "WORKER_CONFIGURATION");
  }
  const iat = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(5, Math.min(params.ttlSeconds ?? 120, 300));
  const claims: WorkerTicketClaims = {
    iss: params.issuer,
    aud: params.audience,
    jti: randomUUID(),
    job_id: params.job_id,
    run_id: params.run_id,
    attempt: params.attempt,
    fence_generation: params.fence_generation,
    spec_digest: params.spec_digest,
    iat,
    exp: iat + ttl,
  };
  const header = base64urlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64urlEncode(JSON.stringify(claims));
  const sig = createHmac("sha256", params.secret)
    .update(`${header}.${body}`)
    .digest();
  return {
    token: `${header}.${body}.${base64urlEncode(sig)}`,
    claims,
  };
}

export function verifyWorkerTicket(
  token: string,
  expected: {
    secret: string;
    issuer: string;
    audience: WorkerTicketAudience;
    nowSeconds?: number;
  },
): WorkerTicketClaims {
  if (!expected.secret || expected.secret.length < 16) {
    throw new OrError(503, "WORKER_CONFIGURATION");
  }
  const parts = token.split(".");
  if (parts.length !== 3) throw new OrError(401, "INVALID_TICKET");
  const [header, body, sig] = parts;
  if (!header || !body || !sig) throw new OrError(401, "INVALID_TICKET");

  let headerValid = false;
  try {
    const parsedHeader = JSON.parse(base64urlDecode(header).toString("utf8"));
    headerValid = TicketHeaderSchema.safeParse(parsedHeader).success;
  } catch {
    headerValid = false;
  }
  if (!headerValid) {
    throw new OrError(401, "INVALID_TICKET");
  }

  const expectedSig = createHmac("sha256", expected.secret)
    .update(`${header}.${body}`)
    .digest();
  const actualSig = base64urlDecode(sig);
  if (
    actualSig.length !== expectedSig.length ||
    !timingSafeEqual(actualSig, expectedSig)
  ) {
    throw new OrError(401, "INVALID_TICKET");
  }

  let rawClaims: unknown;
  try {
    rawClaims = JSON.parse(base64urlDecode(body).toString("utf8"));
  } catch {
    throw new OrError(401, "INVALID_TICKET");
  }
  const parsedClaims = TicketClaimsSchema.safeParse(rawClaims);
  if (!parsedClaims.success) {
    throw new OrError(401, "INVALID_TICKET");
  }
  const claims = parsedClaims.data;
  const now = expected.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (claims.iss !== expected.issuer || claims.aud !== expected.audience) {
    throw new OrError(403, "TICKET_AUDIENCE_MISMATCH");
  }
  if (claims.exp <= now) {
    throw new OrError(401, "TICKET_EXPIRED");
  }
  return claims;
}

// ─────────────────────────────────────────────────────────────────────────────
// Health Check Endpoint — GET /api/health
// Production-grade monitoring for container orchestrators, UptimeRobot, etc.
// ─────────────────────────────────────────────────────────────────────────────

import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getGeminiKeys, getGroqKeys } from "@/lib/provider-keys";

export const dynamic = "force-dynamic";

interface CheckResult {
  status: "pass" | "warn" | "fail";
  message?: string;
  latencyMs?: number;
}

export async function GET() {
  const startedAt = Date.now();
  const checks: Record<string, CheckResult> = {};

  // 1. Supabase connectivity check
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!supabaseUrl || !supabaseKey) {
    checks.supabase = {
      status: "fail",
      message: "Missing SUPABASE_URL or service/anon keys",
    };
  } else {
    const t0 = Date.now();
    try {
      const client = createClient(supabaseUrl, supabaseKey, {
        auth: { persistSession: false },
      });
      // Lightweight probe with 2s abort signal
      const timeoutPromise = new Promise<{ error: Error }>((_, reject) =>
        setTimeout(() => reject(new Error("Supabase probe timeout (2000ms)")), 2000)
      );
      const queryPromise = client.from("workspaces").select("id").limit(1);

      const res = await Promise.race([queryPromise, timeoutPromise]) as { error?: { message?: string } };
      if (res && res.error) {
        checks.supabase = {
          status: "warn",
          message: `Query error: ${res.error.message}`,
          latencyMs: Date.now() - t0,
        };
      } else {
        checks.supabase = {
          status: "pass",
          latencyMs: Date.now() - t0,
        };
      }
    } catch (err: unknown) {
      checks.supabase = {
        status: "fail",
        message: err instanceof Error ? err.message : String(err),
        latencyMs: Date.now() - t0,
      };
    }
  }

  // 2. Redis Rate Limiter check
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (redisUrl && redisToken) {
    checks.redis = {
      status: "pass",
      message: "Configured (Upstash distributed sliding window)",
    };
  } else {
    checks.redis = {
      status: process.env.NODE_ENV === "production" ? "fail" : "warn",
      message: process.env.NODE_ENV === "production"
        ? "Missing Upstash Redis credentials (production rate limiting requires Redis)"
        : "In-memory rate limiting fallback active (dev/test only)",
    };
  }

  // 3. AI Providers checks (Gemini & Groq)
  const geminiKeys = getGeminiKeys();
  checks.gemini = {
    status: geminiKeys.length > 0 ? "pass" : "fail",
    message: geminiKeys.length > 0 ? `${geminiKeys.length} key(s) registered in pool` : "No GEMINI_API_KEY registered",
  };

  const groqKeys = getGroqKeys();
  checks.groq = {
    status: groqKeys.length > 0 ? "pass" : "fail",
    message: groqKeys.length > 0 ? `${groqKeys.length} key(s) registered in pool` : "No GROQ_API_KEY registered",
  };

  // Overall status evaluation
  const isDown = checks.supabase?.status === "fail" || checks.gemini?.status === "fail";
  const isDegraded = Object.values(checks).some((c) => c.status === "warn" || c.status === "fail");

  const overallStatus = isDown ? "down" : isDegraded ? "degraded" : "ok";
  const httpStatus = isDown ? 503 : 200;

  return NextResponse.json(
    {
      status: overallStatus,
      checks,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || "1.0.0",
      environment: process.env.NODE_ENV || "development",
    },
    {
      status: httpStatus,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "X-Health-Status": overallStatus,
      },
    }
  );
}

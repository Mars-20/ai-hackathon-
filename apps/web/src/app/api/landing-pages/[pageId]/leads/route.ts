import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp, resolveRateLimitKey } from "@/lib/rate-limit";

const leadSchema = z.object({
  email: z.string().trim().email().max(320),
  consent: z.literal(true),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ pageId: string }> },
) {
  const { pageId } = await params;
  if (!z.string().uuid().safeParse(pageId).success) {
    return NextResponse.json({ error: "Page not found" }, { status: 404 });
  }

  const ip = getClientIp(request.headers);
  const rateLimit = await checkRateLimit({
    key: resolveRateLimitKey({ ip, route: `/api/landing-pages/${pageId}/leads` }),
  });
  if (rateLimit.limited) {
    return NextResponse.json({ error: "Too many attempts. Please try again shortly." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = leadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid email and accept the consent statement." }, { status: 400 });
  }

  const admin = createServiceRoleClient();
  const { data: page } = await admin
    .from("landing_pages")
    .select("id, workspace_id, startup_id, language, cta_goal")
    .eq("id", pageId)
    .not("published_at", "is", null)
    .maybeSingle();
  if (!page) return NextResponse.json({ error: "Page not found" }, { status: 404 });

  const consentText = page.cta_goal === "demo_booking"
    ? page.language === "arabic" ? "أوافق على التواصل معي عبر البريد الإلكتروني لترتيب عرض تجريبي." : "I agree to be contacted by email to arrange a demo."
    : page.cta_goal === "presale"
      ? page.language === "arabic" ? "أوافق على استقبال تحديثات الطلب المسبق عبر البريد الإلكتروني." : "I agree to receive presale updates by email."
      : page.language === "arabic"
        ? "أوافق على استقبال تحديثات المنتج عبر البريد الإلكتروني."
        : "I agree to receive product updates by email.";
  const storedConsentText = page.language === "bilingual"
    ? `${consentText} / ${page.cta_goal === "demo_booking" ? "أوافق على التواصل معي عبر البريد الإلكتروني لترتيب عرض تجريبي." : page.cta_goal === "presale" ? "أوافق على استقبال تحديثات الطلب المسبق عبر البريد الإلكتروني." : "أوافق على استقبال تحديثات المنتج عبر البريد الإلكتروني."}`
    : consentText;
  const { error } = await admin.rpc("capture_landing_page_lead", {
    p_workspace_id: page.workspace_id,
    p_startup_id: page.startup_id,
    p_page_id: page.id,
    p_lead_id: crypto.randomUUID(),
    p_email: parsed.data.email,
    p_full_name: null,
    p_qualification_score: 0,
    p_consent_text: storedConsentText,
    p_consent_timestamp: new Date().toISOString(),
  });
  if (error) {
    return NextResponse.json({ error: "Your signup could not be saved. Please try again." }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}

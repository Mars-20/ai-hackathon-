// ─────────────────────────────────────────────────────────────────────────────
// Interactive Dialogue & Socratic Clarification Engine
// Enforces The Mom Test methodology, ambiguity detection, and structured
// interactive question generation to prevent hallucination and assumptions.
// ─────────────────────────────────────────────────────────────────────────────

export interface ClarificationQuestion {
  id: string;
  question: string;
  category:
    | "icp_clarification"
    | "pricing_model"
    | "geography_scope"
    | "problem_depth"
    | "evidence_check";
  options: string[];
  recommended_option: string;
  why_this_matters: string;
}

export interface AmbiguityReport {
  is_ambiguous: boolean;
  ambiguity_score: number; // 0.0 (completely clear) to 1.0 (highly vague)
  missing_parameters: string[];
  diagnostic_questions: ClarificationQuestion[];
  mom_test_probes: string[];
}

/**
 * Scan founder input to detect underspecified requirements, generic buzzwords,
 * or missing operational parameters before the agent takes action.
 */
export function detectInputAmbiguities(
  text: string,
  context?: { domain?: string; stage?: string }
): AmbiguityReport {
  const missing: string[] = [];
  const questions: ClarificationQuestion[] = [];
  const lower = text.toLowerCase();

  // 1. Check for vague ICP
  const vagueIcpWords = [
    "everyone", "anyone", "businesses", "companies", "people",
    "users", "الناس", "الشركات", "العملاء", "المستخدمين",
  ];
  const hasVagueIcp = vagueIcpWords.some((w) =>
    new RegExp(`\\b${w}\\b`, "i").test(text)
  );
  const mentionsSpecificIcp =
    lower.includes("restaurant") ||
    lower.includes("clinic") ||
    lower.includes("school") ||
    lower.includes("dentist") ||
    lower.includes("cfo") ||
    lower.includes("developer") ||
    lower.includes("عياد") ||
    lower.includes("مطعم") ||
    lower.includes("محاسب");

  if (!mentionsSpecificIcp) {
    missing.push("Target Customer (ICP) is unspecified or too broad");
    questions.push({
      id: "clarify_icp",
      question: "من هي الشريحة الأكثر تضرراً واستعداداً للدفع حالياً كأولوية أولى؟",
      category: "icp_clarification",
      options: [
        "(Recommended) شريحة محددة الحجم والنشاط (مثل: عيادات الأسنان الخاصة ذات 3-10 أطباء)",
        "الشركات المتوسطة والصغيرة بشكل عام في قطاع الخدمات",
        "المستهلك النهائي المباشر (B2C)",
      ],
      recommended_option: "(Recommended) شريحة محددة الحجم والنشاط",
      why_this_matters: "بدون تحديد ICP ضيق، تصبح نتائج أبحاث السوق وتكلفة الاكتساب (CAC) غير دقيقة ومبنية على تخمينات.",
    });
  }

  // 2. Check for missing Geography / Regulatory Scope
  const mentionsGeo =
    lower.includes("egypt") ||
    lower.includes("saudi") ||
    lower.includes("ksa") ||
    lower.includes("uae") ||
    lower.includes("mena") ||
    lower.includes("us") ||
    lower.includes("مصر") ||
    lower.includes("السعودية") ||
    lower.includes("الخليج");

  if (!mentionsGeo) {
    missing.push("Geographic & regulatory boundary unspecified");
    questions.push({
      id: "clarify_geo",
      question: "ما هو النطاق الجغرافي والتشريعي الذي تستهدفه في المرحلة الأولى؟",
      category: "geography_scope",
      options: [
        "(Recommended) السوق السعودي (مع متطلبات الامتثال لنظام حماية البيانات الشخصية PDPL)",
        "السوق المصري (مع مراعاة تسعير الجنيه المصري وسلوكيات الدفع المحلية)",
        "سوق الإمارات ودول مجلس التعاون الخليجي",
        "سوق عالمي مفتوح (Global B2B SaaS)",
      ],
      recommended_option: "(Recommended) السوق السعودي",
      why_this_matters: "القوانين والعملات تختلف جذرياً في حساب الـ TAM/SAM والتوافق مع قوانين حماية البيانات.",
    });
  }

  // 3. Check for vague pricing / monetization model
  const mentionsPricing =
    lower.includes("subscription") ||
    lower.includes("saas") ||
    lower.includes("per seat") ||
    lower.includes("transaction fee") ||
    lower.includes("freemium") ||
    lower.includes("$") ||
    lower.includes("egp") ||
    lower.includes("sar") ||
    lower.includes("اشتراك") ||
    lower.includes("عمولة");

  if (!mentionsPricing) {
    missing.push("Monetization mechanism not stated");
    questions.push({
      id: "clarify_pricing",
      question: "ما هو نموذج التسعير والتحصيل المالي المتوقع؟",
      category: "pricing_model",
      options: [
        "(Recommended) اشتراك شهري/سنوي متكرر ثابت للشركة أو للمقعد (B2B SaaS Subscription)",
        "نسبة مئوية من كل معاملة أو صفقة (Transaction Fee / Marketplace)",
        "تسعير حسب الاستهلاك الفعلي أو المكالمات البرمجية (Usage-based / Pay-as-you-go)",
      ],
      recommended_option: "(Recommended) اشتراك شهري/سنوي متكرر",
      why_this_matters: "يحدد نموذج الإيراد هيكل التكاليف واقتصاديات الوحدة (LTV/CAC).",
    });
  }

  // Calculate ambiguity score (0.0 to 1.0)
  const ambiguity_score = Math.min(1.0, missing.length * 0.33);

  // Generate Mom Test Probes for the given input
  const mom_test_probes = generateMomTestProbes(text);

  return {
    is_ambiguous: missing.length > 0,
    ambiguity_score: Number(ambiguity_score.toFixed(2)),
    missing_parameters: missing,
    diagnostic_questions: questions,
    mom_test_probes,
  };
}

/**
 * Generate Socratic Mom Test questions based on Rob Fitzpatrick's rules:
 * Rule 1: Talk about their life, not your idea.
 * Rule 2: Ask about specifics in the past instead of generics or opinions about the future.
 * Rule 3: Talk less and listen more.
 */
export function generateMomTestProbes(claimOrIdea: string): string[] {
  const probes: string[] = [
    "كيف يقوم العميل المستهدف بحل هذه المشكلة اليوم خطوة بخطوة، وكم ساعة أو مال يخسر أسبوعياً بسببها؟",
    "متى كانت آخر مرة واجه فيها العميل هذا العائق بالتحديد، وما الذي قام به لمعالجته في تلك اللحظة؟",
    "ما هي الأدوات أو البرمجيات (أو ملفات Excel) التي يدفع لها العميل حالياً لمعالجة أجزاء من هذه المشكلة؟",
    "هل وافق أي عميل مستهدف على تجربة نموذج أولي، أو مشاركة بيانات عمله معك، أو توقيع خطاب نوايا (LOI)؟",
  ];

  if (claimOrIdea.toLowerCase().includes("ai") || claimOrIdea.includes("ذكاء اصطناعي")) {
    probes.push(
      "ما هي القيمة الملموسة التي يحققها الذكاء الاصطناعي للمستخدم النهائي مقارنة بقالب جاهز أو جدول Excel منظم؟"
    );
  }

  return probes;
}

/**
 * Gate rule: Returns true if the agent MUST halt autonomous planning
 * and present questions to the user before running heavy tools.
 */
export function shouldHaltForClarification(report: AmbiguityReport): boolean {
  // If ambiguity is severe (missing 2 or more foundational parameters), halt immediately
  return report.ambiguity_score >= 0.6;
}

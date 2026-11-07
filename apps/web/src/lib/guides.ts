import type { AppLocale } from "@/lib/i18n-path";

export interface GuideSection {
  heading: string;
  body: string[];
}

export interface GuideContent {
  title: string;
  description: string;
  sections: GuideSection[];
}

export interface Guide {
  slug: string;
  datePublished: string;
  en: GuideContent;
  ar: GuideContent;
}

// Seed guide library. Content lives in code (not messages/*.json) because
// guide pages render it as article body, not UI chrome. Every guide must
// be fully bilingual: the parity test pins equal section counts and
// non-empty copy per locale.
export const GUIDES: Guide[] = [
  {
    slug: "validate-startup-idea",
    datePublished: "2026-10-13",
    en: {
      title: "How to validate a startup idea with evidence",
      description:
        "A practical guide to testing a startup idea before building: map your riskiest assumptions, gather grounded evidence, and run bias-free experiments.",
      sections: [
        {
          heading: "List your riskiest assumptions first",
          body: [
            "Every startup idea rests on a handful of beliefs that must be true for the business to work: customers have the problem, they will pay for your solution, and you can reach them at a viable cost. Write these down explicitly and rank them by a simple rule — which belief, if wrong, kills the idea fastest?",
            "That ranking is your validation plan. Most founders start with the easiest assumption to test instead of the riskiest, which produces comforting but useless evidence. Tackle the top risk first, even when the test is uncomfortable.",
          ],
        },
        {
          heading: "Gather evidence you did not pay to hear",
          body: [
            "Customer compliments are not evidence. Evidence is behavior: money changing hands, time spent, or a commitment that costs the customer something if they are wrong. Look for revealed preferences — competitor usage, workaround spending, and pre-orders — before trusting anything said in an interview.",
            "Triangulate every claim across at least two independent sources. One interview plus one market dataset beats ten interviews that all heard the same pitch. Discard evidence you cannot trace back to its source.",
          ],
        },
        {
          heading: "Run one experiment per assumption",
          body: [
            "Translate each risky assumption into a single cheap experiment with a falsifiable bar set in advance: a landing page with a 5% signup rate, ten concierge deliveries, or three paid pilots. If the bar is not met, the assumption fails — no reinterpretation after the fact.",
            "Cheap experiments beat big launches because they cap your downside. A week-long test that kills a bad idea is not a failure; it is the cheapest tuition in entrepreneurship. Document what you learned so the next idea starts smarter.",
          ],
        },
      ],
    },
    ar: {
      title: "إزاي تتحقق من فكرة مشروعك بالأدلة",
      description:
        "دليل عملي لاختبار فكرة مشروعك قبل ما تبني: حدد أخطر افتراضاتك، واجمع أدلة موثوقة، ونفذ تجارب محايدة.",
      sections: [
        {
          heading: "اكتب أخطر افتراضاتك الأول",
          body: [
            "كل فكرة مشروع مبنية على شوية معتقدات لازم تكون صح عشان البيزنس ينجح: إن العملاء عندهم المشكلة فعلاً، وإنهم هيدفعوا للحل بتاعك، وإنك تقدر توصلهم بتكلفة معقولة. اكتب المعتقدات دي بوضوح ورتبها بقاعدة بسيطة — أنهي معتقد لو طلع غلط يقتل الفكرة أسرع؟",
            "الترتيب ده هو خطة التحقق بتاعتك. معظم المؤسسين بيبدأوا بأسهل افتراض للاختبار بدل الأخطر، وده بينتج أدلة مريحة لكن عديمة الفائدة. واجه أعلى مخاطرة الأول حتى لو الاختبار مش مريح.",
          ],
        },
        {
          heading: "اجمع أدلة مدفوعة بالسلوك مش بالمجاملة",
          body: [
            "مدح العملاء مش دليل. الدليل هو السلوك: فلوس بتتدفع، أو وقت بيتصرف، أو التزام بيكلف العميل حاجة لو كان غلطان. دور على التفضيلات الظاهرة — استخدام المنافسين، والفلوس المصروفة على حلول بديلة، والطلبات المسبقة — قبل ما تصدق أي كلام اتقال في مقابلة.",
            "أكّد كل ادعاء من مصدرين مستقلين على الأقل. مقابلة واحدة مع مصدر بيانات سوق أحسن من عشر مقابلات سمعوا نفس العرض. ارمي أي دليل مش قادر تتبع مصدره.",
          ],
        },
        {
          heading: "نفذ تجربة واحدة لكل افتراض",
          body: [
            "حوّل كل افتراض خطر لتجربة رخيصة واحدة بمعيار قابل للتكذيب تحدده مقدماً: صفحة هبوط بمعدل تسجيل 5%، أو عشر عمليات توصيل يدوية، أو ثلاث تجارب مدفوعة. لو المعيار متحققش، الافتراض سقط — من غير إعادة تأويل بعد النتيجة.",
            "التجارب الرخيصة بتكسب إطلاق المنتجات الكبيرة لأنها بتحدد خسارتك. اختبار أسبوع واحد يقتل فكرة وحشة مش فشل؛ ده أرخص درس في ريادة الأعمال. وثّق اللي اتعلمته عشان الفكرة الجاية تبدأ أذكى.",
          ],
        },
      ],
    },
  },
  {
    slug: "mena-market-research",
    datePublished: "2026-10-13",
    en: {
      title: "Market research in MENA: finding real customers",
      description:
        "How to research a Middle East and North Africa market on a zero budget: public datasets, local business directories, and interviews that surface real buying behavior.",
      sections: [
        {
          heading: "Start with free public data",
          body: [
            "Before talking to anyone, ground yourself in numbers that already exist: World Bank indicators for population and spending power, national statistics offices for sector sizes, and app-store rankings for digital adoption in your target country. These datasets are coarse but they put hard bounds on fantasy market sizes.",
            "Compare at least two countries in the region side by side. MENA markets differ sharply in purchasing power, language mix, and payment habits, so a number that looks exciting regionally may be concentrated in one Gulf market you cannot easily serve.",
          ],
        },
        {
          heading: "Map the local competitive landscape",
          body: [
            "Search local business directories, maps listings, and Arabic-language social media for competitors solving the same problem — including informal ones like WhatsApp sellers and Instagram stores. In MENA, the fiercest competition is often invisible to English-language search.",
            "For each competitor, record what customers actually pay and how they pay: cash on delivery, bank transfer, and mobile wallets each signal different trust levels. Your pricing and checkout must match local trust norms, not Silicon Valley defaults.",
          ],
        },
        {
          heading: "Interview for behavior, in the customer's language",
          body: [
            "Run interviews in the dialect your customers think in — Modern Standard Arabic for written outreach, local dialect for conversation. Ask about the last time they faced the problem: what they did, what they paid, and what workaround they settled for. Past behavior predicts future buying far better than opinions about your idea.",
            "End every interview with a commitment test: a pre-order, a paid pilot, or an introduction to another buyer. Compliments without commitment are politeness; track your ratio of commitments to conversations as the one number that matters.",
          ],
        },
      ],
    },
    ar: {
      title: "أبحاث السوق في المنطقة العربية: إزاي تلاقي عملاء حقيقيين",
      description:
        "إزاي تدرس سوقاً في الشرق الأوسط وشمال أفريقيا بميزانية صفر: قواعد بيانات عامة، وأدلة أعمال محلية، ومقابلات تكشف سلوك الشراء الحقيقي.",
      sections: [
        {
          heading: "ابدأ بالبيانات العامة المجانية",
          body: [
            "قبل ما تكلم أي حد، ثبّت نفسك في أرقام موجودة أصلاً: مؤشرات البنك الدولي للسكان والقوة الشرائية، وأجهزة الإحصاء الوطنية لحجم القطاعات، وترتيبات متاجر التطبيقات لقياس الانتشار الرقمي في بلدك المستهدف. البيانات دي خشنة لكنها بتحط حدود صارمة لأحجام السوق الوهمية.",
            "قارن دولتين على الأقل في المنطقة جنب بعض. أسواق المنطقة بتختلف جذرياً في القوة الشرائية وتركيبة اللغة وعادات الدفع، فرقم شكله مغري إقليمياً ممكن يكون متركز في سوق خليجي واحد صعب تخدمه.",
          ],
        },
        {
          heading: "ارسم خريطة المنافسين المحليين",
          body: [
            "دوّر في أدلة الأعمال المحلية وقوائم الخرائط ومواقع التواصل بالعربي على المنافسين اللي بيحلوا نفس المشكلة — بما فيهم غير الرسميين زي بائعي واتساب ومتاجر إنستجرام. في المنطقة، أشرس منافسة غالباً مش ظاهرة للبحث بالإنجليزية.",
            "سجّل لكل منافس العملاء بيدفعوا كام وإزاي: الدفع عند الاستلام والتحويل البنكي والمحافظ الرقمية كل واحدة بتعكس مستوى ثقة مختلف. التسعير وطريقة الدفع بتاعتك لازم تناسب معايير الثقة المحلية مش الافتراضات المستوردة.",
          ],
        },
        {
          heading: "اعمل المقابلات بلغة العميل وركز على السلوك",
          body: [
            "نفذ المقابلات باللهجة اللي عملاؤك بيفكروا بيها — الفصحى للتواصل المكتوب والعامية للمحادثة. اسأل عن آخر مرة واجهوا فيها المشكلة: عملوا إيه ودفعوا كام وإيه الحل البديل اللي استقروا عليه. السلوك الماضي بيتنبأ بالشراء المستقبلي أحسن بكتير من الآراء في فكرتك.",
            "اختم كل مقابلة باختبار التزام: طلب مسبق أو تجربة مدفوعة أو تعريف بمشتري تاني. المدح من غير التزام مجاملة؛ تابع نسبة الالتزامات للمحادثات كأهم رقم عندك.",
          ],
        },
      ],
    },
  },
];

export function getGuide(slug: string, locale: AppLocale): GuideContent | undefined {
  return GUIDES.find((g) => g.slug === slug)?.[locale];
}

// Public URL paths for the sitemap: index plus one article URL per guide
// per locale. Order is stable so sitemap output is deterministic.
export function guidePaths(): string[] {
  const paths = ["/en/guides", "/ar/guides"];
  for (const guide of GUIDES) {
    paths.push(`/en/guides/${guide.slug}`, `/ar/guides/${guide.slug}`);
  }
  return paths;
}

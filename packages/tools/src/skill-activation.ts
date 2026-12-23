/**
 * Skill Activation & Suggestion Logic
 * 
 * Determines which skill packs should be suggested or enabled for a workspace
 * based on company domain, size, and needs.
 */

export interface SkillSuggestion {
  skillName: string;
  displayNameEn: string;
  displayNameAr: string;
  reason: string; // why this skill is suggested
  confidence: 'high' | 'medium' | 'low';
  autoEnable: boolean; // should we auto-enable without asking?
}

export interface SkillMetadata {
  skillName: string;
  displayNameEn: string;
  displayNameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  iconName?: string;
  domainKeywords: string[];
  minCompanySize?: number;
}

/**
 * All available skill packs with their metadata
 */
export const SKILL_PACKS: SkillMetadata[] = [
  {
    skillName: 'decision-compass',
    displayNameEn: 'Decision Compass',
    displayNameAr: 'بوصلة القرارات',
    descriptionEn: 'Strategic decision-making with MCDA, SWOT, OKRs, financial modeling, and Monte Carlo simulations',
    descriptionAr: 'اتخاذ القرارات الاستراتيجية مع MCDA وSWOT وOKRs والنمذجة المالية ومحاكاة مونت كارلو',
    iconName: 'compass',
    domainKeywords: ['strategy', 'consulting', 'finance', 'management', 'enterprise', 'استراتيجية', 'استشارات', 'إدارة'],
    minCompanySize: 10,
  },
  {
    skillName: 'media-360',
    displayNameEn: 'Media 360',
    displayNameAr: 'ميديا 360',
    descriptionEn: 'Brand monitoring, sentiment analysis, crisis detection, share-of-voice tracking, and advertising ROI',
    descriptionAr: 'مراقبة العلامة التجارية وتحليل المشاعر وكشف الأزمات وتتبع حصة الصوت وعائد الاستثمار الإعلاني',
    iconName: 'megaphone',
    domainKeywords: ['marketing', 'advertising', 'media', 'pr', 'communications', 'تسويق', 'إعلان', 'ميديا', 'علاقات عامة'],
  },
  {
    skillName: 'real-estate-valuation',
    displayNameEn: 'Real Estate Valuation',
    displayNameAr: 'تقييم العقارات',
    descriptionEn: 'Property valuation with CMA, Cap Rate, DCF, Cost Approach, and risk scoring',
    descriptionAr: 'تقييم العقارات مع CMA ومعدل الرسملة وDCF وطريقة التكلفة وتسجيل المخاطر',
    iconName: 'building',
    domainKeywords: ['real estate', 'proptech', 'property', 'construction', 'development', 'عقارات', 'تطوير عقاري', 'بناء'],
  },
  {
    skillName: 'tax-relief',
    displayNameEn: 'Tax Relief',
    displayNameAr: 'الإعفاءات الضريبية',
    descriptionEn: 'Tax incentive discovery, compliance tracking, and relief computation for MENA markets (EG/SA/AE/KW)',
    descriptionAr: 'اكتشاف الحوافز الضريبية وتتبع الامتثال وحساب الإعفاءات لأسواق الشرق الأوسط (مصر/السعودية/الإمارات/الكويت)',
    iconName: 'calculator',
    domainKeywords: ['fintech', 'accounting', 'tax', 'finance', 'consulting', 'محاسبة', 'ضرائب', 'مالية'],
  },
  {
    skillName: 'hr-social',
    displayNameEn: 'HR & Social',
    displayNameAr: 'الموارد البشرية والتواصل',
    descriptionEn: 'HR workflows, social media content generation, and employee engagement tools',
    descriptionAr: 'سير عمل الموارد البشرية وإنشاء محتوى السوشيال ميديا وأدوات تفاعل الموظفين',
    iconName: 'users',
    domainKeywords: ['hr', 'human resources', 'recruitment', 'social media', 'موارد بشرية', 'توظيف', 'سوشيال ميديا'],
  },
  {
    skillName: 'financial-planning',
    displayNameEn: 'Financial Planning',
    displayNameAr: 'التخطيط المالي',
    descriptionEn: 'Financial modeling, forecasting, budget tracking, and scenario planning',
    descriptionAr: 'النمذجة المالية والتنبؤ وتتبع الميزانية وتخطيط السيناريوهات',
    iconName: 'chart-line',
    domainKeywords: ['finance', 'fintech', 'accounting', 'cfo', 'مالية', 'محاسبة', 'تخطيط مالي'],
    minCompanySize: 5,
  },
  {
    skillName: 'market-research',
    displayNameEn: 'Market Research',
    displayNameAr: 'أبحاث السوق',
    descriptionEn: 'Market intelligence, competitor analysis, trend detection, and customer insights',
    descriptionAr: 'ذكاء السوق وتحليل المنافسين وكشف الاتجاهات ورؤى العملاء',
    iconName: 'search',
    domainKeywords: ['research', 'marketing', 'strategy', 'consulting', 'بحث', 'تسويق', 'استراتيجية'],
  },
  {
    skillName: 'validation-copilot',
    displayNameEn: 'Validation Copilot',
    displayNameAr: 'مساعد التحقق',
    descriptionEn: 'Startup validation, market testing, MVP feedback, and product-market fit analysis',
    descriptionAr: 'التحقق من الستارت أب واختبار السوق وملاحظات MVP وتحليل ملاءمة المنتج للسوق',
    iconName: 'check-circle',
    domainKeywords: ['startup', 'validation', 'mvp', 'product', 'ستارت أب', 'تحقق', 'منتج'],
  },
];

/**
 * Suggest skill packs for a workspace based on company domain and size
 */
export function suggestSkillsForDomain(
  domain: string,
  companySize?: number,
  industry?: string
): SkillSuggestion[] {
  const suggestions: SkillSuggestion[] = [];
  const normalizedDomain = domain.toLowerCase();
  const normalizedIndustry = industry?.toLowerCase() || '';

  for (const skill of SKILL_PACKS) {
    // Check if company size meets minimum requirement
    if (skill.minCompanySize && companySize && companySize < skill.minCompanySize) {
      continue; // skip this skill - company too small
    }

    // Check domain keyword matches
    const keywordMatches = skill.domainKeywords.filter(keyword => 
      normalizedDomain.includes(keyword.toLowerCase()) ||
      normalizedIndustry.includes(keyword.toLowerCase())
    );

    if (keywordMatches.length > 0) {
      let confidence: 'high' | 'medium' | 'low' = 'low';
      let reason = '';

      if (keywordMatches.length >= 2) {
        confidence = 'high';
        reason = `Strong match: ${keywordMatches.slice(0, 2).join(', ')}`;
      } else if (keywordMatches.length === 1) {
        confidence = 'medium';
        reason = `Domain match: ${keywordMatches[0]}`;
      }

      // Auto-enable certain skills for specific domains
      const autoEnable = 
        (skill.skillName === 'validation-copilot' && normalizedDomain.includes('startup')) ||
        (skill.skillName === 'hr-social' && companySize !== undefined && companySize >= 5);

      suggestions.push({
        skillName: skill.skillName,
        displayNameEn: skill.displayNameEn,
        displayNameAr: skill.displayNameAr,
        reason,
        confidence,
        autoEnable,
      });
    }
  }

  // Always suggest Decision Compass for companies >= 10 employees
  if (companySize && companySize >= 10) {
    const hasDecisionCompass = suggestions.some(s => s.skillName === 'decision-compass');
    if (!hasDecisionCompass) {
      const decisionCompass = SKILL_PACKS.find(s => s.skillName === 'decision-compass');
      if (decisionCompass) {
        suggestions.push({
          skillName: decisionCompass.skillName,
          displayNameEn: decisionCompass.displayNameEn,
          displayNameAr: decisionCompass.displayNameAr,
          reason: `Recommended for teams with ${companySize}+ employees`,
          confidence: 'medium',
          autoEnable: false,
        });
      }
    }
  }

  // Sort by confidence
  return suggestions.sort((a, b) => {
    const confidenceOrder = { high: 3, medium: 2, low: 1 };
    return confidenceOrder[b.confidence] - confidenceOrder[a.confidence];
  });
}

/**
 * Get skill metadata by name
 */
export function getSkillMetadata(skillName: string): SkillMetadata | undefined {
  return SKILL_PACKS.find(s => s.skillName === skillName);
}

/**
 * Check if a skill should be routed based on workspace enablement
 * This will be called by the Router before routing to skill-specific handlers
 */
export interface SkillCheckResult {
  enabled: boolean;
  reason?: string; // if disabled, why?
}

/**
 * Example usage in Router guard (to be implemented):
 * 
 * const skillCheck = await checkSkillEnabled(workspaceId, 'real-estate-valuation');
 * if (!skillCheck.enabled) {
 *   return Response.json({
 *     error: 'Skill not enabled',
 *     message: skillCheck.reason || 'This skill pack is not enabled for your workspace',
 *     suggestionUrl: '/settings/skills'
 *   }, { status: 403 });
 * }
 */

-- Workspace Enabled Skills Registry (Idempotent version)
-- Tracks which skill packs are enabled for each workspace

-- Create function first (needed by trigger)
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Main table
CREATE TABLE IF NOT EXISTS workspace_enabled_skills (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    skill_name TEXT NOT NULL CHECK (skill_name IN (
        'decision-compass',
        'media-360',
        'real-estate-valuation',
        'tax-relief',
        'hr-social',
        'financial-planning',
        'market-research',
        'validation-copilot'
    )),
    enabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    enabled_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    suggested_reason TEXT,
    auto_suggested BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    
    UNIQUE(workspace_id, skill_name)
);

-- Indexes (using IF NOT EXISTS equivalent - DROP IF EXISTS then CREATE)
DROP INDEX IF EXISTS idx_workspace_enabled_skills_workspace;
CREATE INDEX idx_workspace_enabled_skills_workspace 
    ON workspace_enabled_skills(workspace_id);

DROP INDEX IF EXISTS idx_workspace_enabled_skills_name;
CREATE INDEX idx_workspace_enabled_skills_name 
    ON workspace_enabled_skills(skill_name);

-- RLS
ALTER TABLE workspace_enabled_skills ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist
DROP POLICY IF EXISTS "Users see skills in their workspaces" ON workspace_enabled_skills;
DROP POLICY IF EXISTS "Admins can enable/disable skills" ON workspace_enabled_skills;

-- Recreate policies
CREATE POLICY "Users see skills in their workspaces"
    ON workspace_enabled_skills
    FOR SELECT
    USING (
        workspace_id IN (
            SELECT workspace_id 
            FROM workspace_members 
            WHERE user_id = auth.uid()
        )
    );

CREATE POLICY "Admins can enable/disable skills"
    ON workspace_enabled_skills
    FOR ALL
    USING (
        workspace_id IN (
            SELECT workspace_id 
            FROM workspace_members 
            WHERE user_id = auth.uid() 
            AND role IN ('owner', 'admin')
        )
    );

-- Trigger
DROP TRIGGER IF EXISTS update_workspace_enabled_skills_updated_at ON workspace_enabled_skills;
CREATE TRIGGER update_workspace_enabled_skills_updated_at
    BEFORE UPDATE ON workspace_enabled_skills
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- Skill pack metadata table
CREATE TABLE IF NOT EXISTS skill_pack_metadata (
    skill_name TEXT PRIMARY KEY,
    display_name_en TEXT NOT NULL,
    display_name_ar TEXT NOT NULL,
    description_en TEXT NOT NULL,
    description_ar TEXT NOT NULL,
    icon_name TEXT,
    domain_keywords TEXT[],
    min_company_size INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for domain keyword searches
DROP INDEX IF EXISTS idx_skill_pack_metadata_keywords;
CREATE INDEX idx_skill_pack_metadata_keywords 
    ON skill_pack_metadata USING GIN(domain_keywords);

-- Insert or update skill pack metadata (using ON CONFLICT)
INSERT INTO skill_pack_metadata (skill_name, display_name_en, display_name_ar, description_en, description_ar, icon_name, domain_keywords, min_company_size) VALUES
(
    'decision-compass',
    'Decision Compass',
    'بوصلة القرارات',
    'Strategic decision-making with MCDA, SWOT, OKRs, financial modeling, and Monte Carlo simulations',
    'اتخاذ القرارات الاستراتيجية مع MCDA وSWOT وOKRs والنمذجة المالية ومحاكاة مونت كارلو',
    'compass',
    ARRAY['strategy', 'consulting', 'finance', 'management', 'enterprise', 'استراتيجية', 'استشارات', 'إدارة'],
    10
),
(
    'media-360',
    'Media 360',
    'ميديا 360',
    'Brand monitoring, sentiment analysis, crisis detection, share-of-voice tracking, and advertising ROI',
    'مراقبة العلامة التجارية وتحليل المشاعر وكشف الأزمات وتتبع حصة الصوت وعائد الاستثمار الإعلاني',
    'megaphone',
    ARRAY['marketing', 'advertising', 'media', 'pr', 'communications', 'تسويق', 'إعلان', 'ميديا', 'علاقات عامة'],
    NULL
),
(
    'real-estate-valuation',
    'Real Estate Valuation',
    'تقييم العقارات',
    'Property valuation with CMA, Cap Rate, DCF, Cost Approach, and risk scoring',
    'تقييم العقارات مع CMA ومعدل الرسملة وDCF وطريقة التكلفة وتسجيل المخاطر',
    'building',
    ARRAY['real estate', 'proptech', 'property', 'construction', 'development', 'عقارات', 'تطوير عقاري', 'بناء'],
    NULL
),
(
    'tax-relief',
    'Tax Relief',
    'الإعفاءات الضريبية',
    'Tax incentive discovery, compliance tracking, and relief computation for MENA markets (EG/SA/AE/KW)',
    'اكتشاف الحوافز الضريبية وتتبع الامتثال وحساب الإعفاءات لأسواق الشرق الأوسط (مصر/السعودية/الإمارات/الكويت)',
    'calculator',
    ARRAY['fintech', 'accounting', 'tax', 'finance', 'consulting', 'محاسبة', 'ضرائب', 'مالية'],
    NULL
),
(
    'hr-social',
    'HR & Social',
    'الموارد البشرية والتواصل',
    'HR workflows, social media content generation, and employee engagement tools',
    'سير عمل الموارد البشرية وإنشاء محتوى السوشيال ميديا وأدوات تفاعل الموظفين',
    'users',
    ARRAY['hr', 'human resources', 'recruitment', 'social media', 'موارد بشرية', 'توظيف', 'سوشيال ميديا'],
    NULL
),
(
    'financial-planning',
    'Financial Planning',
    'التخطيط المالي',
    'Financial modeling, forecasting, budget tracking, and scenario planning',
    'النمذجة المالية والتنبؤ وتتبع الميزانية وتخطيط السيناريوهات',
    'chart-line',
    ARRAY['finance', 'fintech', 'accounting', 'cfo', 'مالية', 'محاسبة', 'تخطيط مالي'],
    5
),
(
    'market-research',
    'Market Research',
    'أبحاث السوق',
    'Market intelligence, competitor analysis, trend detection, and customer insights',
    'ذكاء السوق وتحليل المنافسين وكشف الاتجاهات ورؤى العملاء',
    'search',
    ARRAY['research', 'marketing', 'strategy', 'consulting', 'بحث', 'تسويق', 'استراتيجية'],
    NULL
),
(
    'validation-copilot',
    'Validation Copilot',
    'مساعد التحقق',
    'Startup validation, market testing, MVP feedback, and product-market fit analysis',
    'التحقق من الستارت أب واختبار السوق وملاحظات MVP وتحليل ملاءمة المنتج للسوق',
    'check-circle',
    ARRAY['startup', 'validation', 'mvp', 'product', 'ستارت أب', 'تحقق', 'منتج'],
    NULL
)
ON CONFLICT (skill_name) DO UPDATE SET
    display_name_en = EXCLUDED.display_name_en,
    display_name_ar = EXCLUDED.display_name_ar,
    description_en = EXCLUDED.description_en,
    description_ar = EXCLUDED.description_ar,
    icon_name = EXCLUDED.icon_name,
    domain_keywords = EXCLUDED.domain_keywords,
    min_company_size = EXCLUDED.min_company_size,
    updated_at = NOW();

-- Comments
COMMENT ON TABLE workspace_enabled_skills IS 'Tracks which skill packs are enabled for each workspace';
COMMENT ON TABLE skill_pack_metadata IS 'Metadata for skill packs (display names, descriptions, domain matching)';

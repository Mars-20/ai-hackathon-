# تقرير المهارات الميتة (Dead Skills Report)
**التاريخ:** 2026-12-03  
**الغرض:** تحديد المهارات الموجودة في الكود لكن **غير مُسجّلة ولا مُستخدمة**

---

## الملخص التنفيذي

**المشكلة:** يوجد **26 مجلد مهارات** في `packages/skills/`، لكن فقط **10 مهارات مُسجّلة** في `SKILL_CATALOG`.  
**النتيجة:** **16 مهارة ميتة** موجودة في الكود لكن لا تُحمَّل أبداً ولا تُستدعى.

---

## المهارات المُسجّلة والنشطة (10 مهارات)

هذه المهارات **الوحيدة** التي تُحمَّل فعلياً من `skill-loader.ts`:

| # | اسم المهارة | الملف | الحالة |
|---|-------------|-------|--------|
| 1 | `startup-intake` | ✅ موجود | 🟢 **نشط** |
| 2 | `assumption-mapping` | ✅ موجود | 🟢 **نشط** |
| 3 | `market-research` | ✅ موجود | 🟢 **نشط** |
| 4 | `survey-designer` | ✅ موجود | 🟢 **نشط** |
| 5 | `experiment-designer` | ✅ موجود | 🟢 **نشط** |
| 6 | `response-analyzer` | ✅ موجود | 🟢 **نشط** |
| 7 | `decision-memo` | ✅ موجود | 🟢 **نشط** |
| 8 | `social-media-agent` | ✅ موجود | 🟢 **نشط** |
| 9 | `landing-page-agent` | ✅ موجود | 🟢 **نشط** |
| 10 | `hr-interview-agent` | ✅ موجود | 🟢 **نشط** |

---

## المهارات الميتة (16 مهارة)

هذه المهارات موجودة في `packages/skills/` لكن **غير مُسجّلة في SKILL_CATALOG** = لا تُحمَّل أبداً:

### 🔴 المهارات المُكررة (يجب دمجها أو حذفها)

| # | اسم المهارة | السبب | التوصية | الأولوية |
|---|-------------|-------|---------|----------|
| 1 | `adversarial-stress-tester` | يتداخل مع `decision-memo` في تقييم المخاطر | **دمج:** أضف منطقه لـ `decision-memo` | 🔴 High |
| 2 | `competitor-teardown` | يتداخل مع `market-research` §3 (تحليل المنافسين) | **دمج:** جزء من `market-research` | 🔴 High |
| 3 | `evidence-quality-coach` | يتداخل مع `response-analyzer` (سلم الالتزام Rung 1-5) | **دمج:** نظريات في `startup-methodology`، تنفيذ في `response-analyzer` | 🔴 High |
| 4 | `experiment-design-coach` | يتداخل مع `survey-designer` و `experiment-designer` | **دمج:** ضم لـ `experiment-designer` كـ §4 | 🔴 High |
| 5 | `icp-market-sizing` | يتداخل مع `market-research` (TAM/SAM/SOM) | **دمج:** جزء من `market-research` | 🔴 High |
| 6 | `pricing-sensitivity-coach` | يتداخل جزئياً مع `experiment-designer` | **قرار:** إما دمج أو تفعيل كمهارة مستقلة | 🟡 Med |
| 7 | `investor-pitch-coach` | يتداخل مع `decision-memo` (RACS score) | **دمج:** منطق RACS في `decision-memo` فقط | 🟡 Med |
| 8 | `outreach-composer` | يتداخل مع `landing-page-agent` (Lead-capture copy) | **حد واضح:** `landing-page` يملك copy، `outreach` يقرأه | 🟡 Med |

---

### 🟡 المهارات المستقلة (قد تكون مفيدة لكن غير مُفعّلة)

| # | اسم المهارة | الوصف | التوصية | الأولوية |
|---|-------------|-------|---------|----------|
| 9 | `startup-methodology` | تعليم Lean Startup، Pivot Types، Mom Test | **تفعيل:** محتوى تعليمي مفيد، أضفه للـ CATALOG | 🟢 Low |
| 10 | `composio-integration` | تكامل مع 1000+ تطبيق خارجي | **مراجعة:** تحقق من الحاجة، ثم فعّل أو احذف | 🟡 Med |
| 11 | `decision-compass` | قرارات استراتيجية، Monte Carlo، Stakeholder voting | **تفعيل:** إن كان مطلوب لقرارات معقدة | 🟡 Med |
| 12 | `media-360` | مراقبة Brand Mentions، Sentiment Analysis | **تفعيل:** إن كان مطلوب للـ monitoring | 🟡 Med |
| 13 | `real-estate-valuation` | تقييم عقاري (Comps، DCF، Cap Rate) | **مراجعة:** نطاق ضيق، فعّل فقط إن كان مطلوب | 🟢 Low |
| 14 | `tax-relief` | استشارات ضريبية (مجال حساس) | **⚠️ تحذير:** مجال قانوني/مالي، يحتاج disclaimer أو حذف | 🔴 High Risk |
| 15 | `workflows` | إدارة Workflows (غير واضح) | **مراجعة:** افحص محتواه، قرر تفعيل أو حذف | 🟡 Med |

---

### 📂 الملف المرجعي

**ملف التسجيل:** `packages/skills/skill-loader.ts`  
**السطور:** 16-141 (SKILL_CATALOG)

**كود للتحقق:**
```bash
# المهارات الموجودة في المجلد
ls -1 packages/skills/ | grep -v "skill-loader.ts"

# المهارات المُسجّلة في الكود
grep -A 1 'name: "' packages/skills/skill-loader.ts
```

---

## التوصيات حسب الأولوية

### 🔴 **Priority 1: Critical (يجب حلها فوراً)**

1. **دمج المهارات المتداخلة (8 مهارات):**
   - `icp-market-sizing` → دمج في `market-research`
   - `competitor-teardown` → دمج في `market-research`
   - `experiment-design-coach` → دمج في `experiment-designer`
   - `evidence-quality-coach` → نقل النظريات لـ `startup-methodology`، التنفيذ لـ `response-analyzer`
   - `adversarial-stress-tester` → دمج في `decision-memo`
   - `investor-pitch-coach` → دمج RACS logic في `decision-memo`

2. **مراجعة `tax-relief` (خطر قانوني):**
   - إما أضف disclaimer قوي: "معلومات فقط، ليست استشارة قانونية"
   - أو احذفها تماماً إن لم تكن ضرورية

---

### 🟡 **Priority 2: Medium (مراجعة وقرار)**

3. **المهارات المستقلة المفيدة:**
   - `startup-methodology` → **تفعيل:** محتوى تعليمي جيد
   - `decision-compass` → **قرار:** تفعيل إن كان مطلوب لقرارات معقدة
   - `media-360` → **قرار:** تفعيل إن كان مطلوب للمراقبة
   - `composio-integration` → **مراجعة:** تحقق من استخدامه الفعلي
   - `pricing-sensitivity-coach` → **قرار:** دمج أو تفعيل كمهارة مستقلة

---

### 🟢 **Priority 3: Low (تنظيف وتوثيق)**

4. **الحذف النهائي:**
   - احذف المهارات المُدمجة بعد نقل منطقها
   - احذف `workflows` إن كان غير مستخدم
   - احذف `real-estate-valuation` إن كان خارج النطاق

5. **التوثيق:**
   - أضف تعليق في `skill-loader.ts` يشرح لماذا بعض المجلدات موجودة لكن غير مُسجّلة
   - أو احذف المجلدات بالكامل لتجنب الارتباك

---

## الأثر المتوقع بعد التنظيف

| المقياس | قبل | بعد | التحسين |
|---------|-----|-----|---------|
| **عدد المهارات في المجلد** | 26 | 10-13 | 🟢 50% تقليل |
| **المهارات الميتة** | 16 | 0 | ✅ تنظيف كامل |
| **Context Bloat** | مرتفع | منخفض | 🟢 توفير tokens |
| **Routing Accuracy** | متوسط | مرتفع | 🟢 أقل غموض |
| **Maintainability** | صعب | سهل | 🟢 كود أنظف |

---

## خطة التنفيذ المقترحة

### المرحلة 1: الدمج (يومان)
1. دمج `icp-market-sizing` + `competitor-teardown` في `market-research`
2. دمج `experiment-design-coach` في `experiment-designer`
3. دمج `adversarial-stress-tester` + `investor-pitch-coach` في `decision-memo`
4. نقل `evidence-quality-coach` (نظريات) لـ `startup-methodology`

### المرحلة 2: القرارات (يوم واحد)
5. مراجعة `tax-relief` → Disclaimer أو حذف
6. مراجعة `decision-compass`, `media-360`, `composio-integration` → تفعيل أو حذف
7. تفعيل `startup-methodology` (قيمة واضحة)

### المرحلة 3: التنظيف (نصف يوم)
8. حذف المجلدات المُدمجة
9. حذف `workflows` و `real-estate-valuation` إن لم تكن مطلوبة
10. تحديث التوثيق

---

## الملحق: قائمة المقارنة الكاملة

### في المجلد (`packages/skills/`):
1. ✅ adversarial-stress-tester
2. ✅ assumption-mapping ← **نشط**
3. ✅ competitor-teardown
4. ✅ composio-integration
5. ✅ decision-compass
6. ✅ decision-memo ← **نشط**
7. ✅ evidence-quality-coach
8. ✅ experiment-design-coach
9. ✅ experiment-designer ← **نشط**
10. ✅ hr-interview-agent ← **نشط**
11. ✅ icp-market-sizing
12. ✅ investor-pitch-coach
13. ✅ landing-page-agent ← **نشط**
14. ✅ market-research ← **نشط**
15. ✅ media-360
16. ✅ outreach-composer
17. ✅ pricing-sensitivity-coach
18. ✅ real-estate-valuation
19. ✅ response-analyzer ← **نشط**
20. ✅ social-media-agent ← **نشط**
21. ✅ startup-intake ← **نشط**
22. ✅ startup-methodology
23. ✅ survey-designer ← **نشط**
24. ✅ tax-relief
25. ✅ workflows

### في SKILL_CATALOG (النشطة فقط):
- ✅ startup-intake
- ✅ assumption-mapping
- ✅ market-research
- ✅ survey-designer
- ✅ experiment-designer
- ✅ response-analyzer
- ✅ decision-memo
- ✅ social-media-agent
- ✅ landing-page-agent
- ✅ hr-interview-agent

**الفرق = 15 مهارة ميتة + skill-loader.ts (ملف، ليس مهارة)**

---

## ملاحظة مهمة

**هل أنت من أضفت أياً من هذه المهارات؟**

إذا كانت مهارات مثل `decision-compass`, `media-360`, `real-estate-valuation`, `tax-relief` **من إضافتك**، فهي **ليست ميتة** بل **مؤجلة التفعيل**.

في هذه الحالة، الحل البسيط:
1. أضفها لـ `SKILL_CATALOG` في `skill-loader.ts`
2. أو ضع ملف `[DEFERRED].md` في مجلدها لتوثيق التأجيل

---

**نهاية التقرير**

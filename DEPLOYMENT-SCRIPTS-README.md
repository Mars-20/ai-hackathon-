# 🚀 Deployment Scripts - دليل التنفيذ

## 📋 الملفات المتوفرة / Available Scripts

### 1. **`quick-deploy.cmd`** ⚡ (موصى به / Recommended)
**الأسرع والأبسط / Fastest & Simplest**

```cmd
quick-deploy.cmd
```

**ماذا يفعل / What it does:**
- ✅ Push to GitHub
- ✅ Run Supabase migration
- ✅ Show next steps

**متى تستخدمه / When to use:**
- أول مرة نشر / First time deployment
- تريد حل سريع / Want quick solution
- لا تريد خيارات معقدة / Don't want complex options

---

### 2. **`deploy-with-supabase.cmd`** 🔧 (شامل / Complete)
**الأكثر تفصيلاً مع جميع الخيارات / Most detailed with all options**

```cmd
deploy-with-supabase.cmd
```

**ماذا يفعل / What it does:**
- ✅ Check git status
- ✅ Push to GitHub with error handling
- ✅ Check Supabase CLI installation
- ✅ Run migrations with multiple fallback methods
- ✅ Verify migration success
- ✅ Show detailed next steps

**متى تستخدمه / When to use:**
- تريد رؤية كل التفاصيل / Want to see all details
- عندك مشاكل في النشر / Having deployment issues
- تريد معرفة ما يحدث بالضبط / Want to know exactly what's happening

---

### 3. **`run-migrations.cmd`** 🗄️ (للقاعدة فقط / Database Only)
**لتشغيل migrations فقط / For running migrations only**

```cmd
run-migrations.cmd
```

**ماذا يفعل / What it does:**
- يعطيك 4 خيارات لتشغيل migrations
- يحاول كل طريقة حتى النجاح
- يفتح الملف للنسخ اليدوي إذا فشلت الطرق

**الخيارات / Options:**
1. `supabase db push` - تلقائي كامل
2. `supabase db execute` - تنفيذ مباشر
3. Manual copy - نسخ يدوي
4. Try all - تجربة كل الطرق

**متى تستخدمه / When to use:**
- Push تم بنجاح لكن migrations فشلت
- تريد تجربة طرق مختلفة للـ migrations
- تريد تشغيل migrations فقط

---

### 4. **`deploy-complete.cmd`** 📦 (أساسي / Basic)
**النسخة الأساسية / Basic version**

```cmd
deploy-complete.cmd
```

**ماذا يفعل / What it does:**
- Push to GitHub
- Check Supabase CLI
- Show manual instructions

**متى تستخدمه / When to use:**
- تريد التحكم اليدوي الكامل
- تفضل تنفيذ migrations يدوياً
- لديك إعداد مخصص

---

## 🎯 أيهم أستخدم؟ / Which One Should I Use?

### للمستخدم العادي / For Normal Users:
```cmd
quick-deploy.cmd
```
✅ الأسرع والأبسط / Fastest & simplest

### إذا واجهت مشاكل / If You Have Issues:
```cmd
deploy-with-supabase.cmd
```
✅ يعطيك تفاصيل أكثر / Gives more details

### فقط migrations / Only Migrations:
```cmd
run-migrations.cmd
```
✅ لا يمس Git / Doesn't touch Git

---

## 📝 المتطلبات / Requirements

### 1. Git
```cmd
git --version
```
✅ مثبت مسبقاً على Windows / Pre-installed on Windows

### 2. Supabase CLI (اختياري / Optional)
```cmd
supabase --version
```

**التثبيت / Installation:**
```cmd
# Option 1: npm
npm install -g supabase

# Option 2: scoop
scoop install supabase

# Option 3: Download
# https://github.com/supabase/cli/releases
```

**ملاحظة:** إذا لم يكن مثبت، الـ script سيعطيك تعليمات يدوية  
**Note:** If not installed, script will give manual instructions

---

## 🔧 الاستخدام التفصيلي / Detailed Usage

### الطريقة السريعة / Quick Way:

1. **افتح Command Prompt**
   ```cmd
   Win + R → cmd → Enter
   ```

2. **انتقل للمجلد**
   ```cmd
   cd d:\Downloads\Ai_OS
   ```

3. **شغّل السكريبت**
   ```cmd
   quick-deploy.cmd
   ```

4. **اتبع التعليمات**
   - اضغط أي زر للمتابعة
   - انتظر حتى ينتهي
   - اقرأ Next Steps

---

## 🐛 حل المشاكل / Troubleshooting

### المشكلة: Git push فشل
```
ERROR: Git push failed!
```

**الحل / Solution:**
```cmd
# تحقق من الاتصال
git remote -v

# جرب يدوياً
git push -u origin audit/aaw-20261203

# إذا طلب authentication
# استخدم GitHub Desktop أو Personal Access Token
```

---

### المشكلة: Supabase CLI غير موجود
```
WARNING: Supabase CLI not found!
```

**الحل / Solution:**

**الطريقة 1: تثبيت CLI**
```cmd
npm install -g supabase
```

**الطريقة 2: يدوياً (بدون CLI)**
1. اذهب إلى: https://app.supabase.com
2. افتح مشروعك
3. SQL Editor
4. انسخ محتوى: `apps\web\supabase\migrations\0012_telegram_user_links.sql`
5. الصق وشغّل

---

### المشكلة: Migration فشلت
```
ERROR: All migration methods failed!
```

**الحل / Solution:**

**الطريقة 1: Dashboard**
```
1. https://app.supabase.com/project/[your-project]/sql
2. افتح: apps\web\supabase\migrations\0012_telegram_user_links.sql
3. انسخ كل المحتوى
4. الصق في SQL Editor
5. اضغط Run
```

**الطريقة 2: psql**
```cmd
psql your-database-url -f apps\web\supabase\migrations\0012_telegram_user_links.sql
```

**الطريقة 3: Supabase CLI**
```cmd
supabase link --project-ref your-project-ref
supabase db execute -f apps\web\supabase\migrations\0012_telegram_user_links.sql
```

---

## ✅ التحقق من النجاح / Verify Success

### 1. تحقق من Git
```cmd
git log -1 --oneline
# Should show: feat(F-036): Complete Telegram bot integration

# Check remote
git branch -vv
# Should show: audit/aaw-20261203 tracking origin/audit/aaw-20261203
```

### 2. تحقق من Supabase Migration
```sql
-- في Supabase SQL Editor
SELECT table_name 
FROM information_schema.tables 
WHERE table_name = 'telegram_user_links';

-- Expected: One row with 'telegram_user_links'
```

### 3. تحقق من Structure
```sql
\d telegram_user_links

-- Expected columns:
-- - id (UUID)
-- - user_id (UUID)
-- - telegram_user_id (TEXT)
-- - telegram_username (TEXT)
-- - linked_at (TIMESTAMPTZ)
-- - last_activity_at (TIMESTAMPTZ)
```

---

## 📊 الخطوات التالية / Next Steps

بعد نجاح الـ deployment:

### 1. Environment Variables
```cmd
# في Vercel Dashboard أو CLI:
vercel env add TELEGRAM_BOT_TOKEN
# Enter: 9292297412:AAFS55yGdDCdA1LXnd-iMzbljHb5DhoJSjc

vercel env add TELEGRAM_WEBHOOK_URL
# Enter: https://ai-hackathon-gray.vercel.app/api/telegram/webhook
```

### 2. Deploy to Vercel
```cmd
# Auto (via GitHub push): Already triggered!

# Manual:
vercel --prod
```

### 3. Test Bot
```
# Send to your Telegram bot:
/start
/help
/trace
```

### 4. Verify Webhook
```
https://api.telegram.org/bot9292297412:AAFS55yGdDCdA1LXnd-iMzbljHb5DhoJSjc/getWebhookInfo
```

---

## 📚 الوثائق الكاملة / Full Documentation

للمزيد من المعلومات:

- **الأوامر:** `.agents/tasks/TELEGRAM-BOT-COMMANDS.md`
- **النشر:** `.agents/tasks/TELEGRAM-DEPLOYMENT-GUIDE.md`
- **التطوير:** `apps/web/src/lib/telegram/README.md`
- **التحقق:** `.agents/tasks/F-036-VERIFICATION-COMPLETE.md`
- **الملخص:** `.agents/tasks/F-036-FINAL-SUMMARY.md`

---

## 🆘 المساعدة / Help

إذا واجهت أي مشاكل:

1. **اقرأ Output بعناية** - عادة يخبرك ماذا حدث
2. **جرب السكريبت الشامل** - `deploy-with-supabase.cmd`
3. **تحقق من المتطلبات** - Git + Supabase CLI
4. **اتبع التعليمات اليدوية** - كلها موثقة أعلاه

---

**آخر تحديث / Last Updated:** December 3, 2026  
**الحالة / Status:** ✅ Production Ready  
**الإصدار / Version:** 1.0.0

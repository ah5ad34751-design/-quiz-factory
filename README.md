# 🧪 مصنع الاختبارات الذكي

منصة اختبارات إلكترونية عربية بالكامل (RTL): أنشئ الاختبارات من هاتفك، أرسل رابطاً مباشراً للطلاب، وشاهد النتائج بالتفصيل — مجاناً.

## البنية التقنية

| المكوّن | الخدمة |
|---|---|
| واجهة الطالب + لوحة المعلم | GitHub Pages (موقع ثابت) |
| قاعدة البيانات والمصادقة والتصحيح | Supabase (خطة مجانية) |
| توليد الأسئلة بالذكاء الاصطناعي | Supabase Edge Function + Mistral API (المفتاح مخزَّن في Supabase فقط) |
| إبقاء قاعدة البيانات نشطة | GitHub Actions يومي (`.github/workflows/keepalive.yml`) |

## الملفات

```
index.html, js/student.js   صفحة الطالب (رابط كل اختبار: index.html?e=رمز)
admin.html, js/admin.js     لوحة تحكم المعلم
js/parser.js                محلل نصي ذكي للأسئلة (بدون مفتاح AI)
js/config.js                مكان لصق رابط ومفتاح Supabase (anon عام فقط)
css/style.css               التنسيق العربي RTL
supabase/schema.sql         الجداول + سياسات RLS + دوال التصحيح
supabase/functions/generate دالة توليد الأسئلة بالذكاء الاصطناعي
```

## خطوات التشغيل

### 1) إنشاء مشروع Supabase
1. افتح supabase.com من الهاتف وسجّل حساباً مجانياً.
2. `New project` → اختر اسماً وكلمة مرور لقاعدة البيانات → `Create`.
3. من `Project Settings > API` انسخ: `Project URL` و `anon public` key.

### 2) إنشاء الجداول
1. في Supabase افتح `SQL Editor` → `New query`.
2. الصق محتوى `supabase/schema.sql` كاملاً → `Run`.
3. يجب أن تظهر رسالة نجاح بلا أخطاء.

### 3) نشر دالة الذكاء الاصطناعي (اختياري)
1. في Supabase: `Edge Functions` → `Create a new function` → اختر `generate` والصق محتوى `supabase/functions/generate/index.ts`.
2. في `Edge Functions > generate > Secrets` أضف: `MISTRAL_API_KEY` (مجاني من console.mistral.ai).
3. فعّل `Verify JWT` (مفعّل افتراضياً).

### 4) ربط الموقع بقاعدة البيانات
1. افتح `js/config.js` في المستودع (يمكن التعديل من موقع GitHub مباشرة عبر أيقونة القلم ✏️).
2. استبدل `PASTE_SUPABASE_URL_HERE` و `PASTE_SUPABASE_ANON_KEY_HERE` بالقيمتين المنسوختين، ثم `Commit changes`.

### 5) تفعيل GitHub Pages
1. في المستودع: `Settings` → `Pages`.
2. `Source`: اختر `Deploy from a branch` → Branch: `main` / `/(root)` → `Save`.
3. بعد دقيقة سيظهر الرابط: `https://USERNAME.github.io/quiz-factory/`

### 6) الاستخدام
- لوحة المعلم: افتح `.../admin.html` → أنشئ حساباً (أول مرة) → أنشئ الاختبار → انسخ رابط الاختبار وأرسله للطلاب.
- بعد إنشاء حسابك يُفضَّل إغلاق التسجيل المفتوح: Supabase → `Authentication > Providers > Email` → أوقف `Enable Sign Ups` (أو اتركه إن أردت حسابات إضافية).

### 7) منع توقف مشروع Supabase (إعداد لمرة واحدة)
1. في المستودع: `Settings` → `Secrets and variables` → `Actions`.
2. أضف Variable باسم `SUPABASE_URL` و Secret باسم `SUPABASE_ANON_KEY`.
3. مهمة `Keep Supabase Active` ستعمل يومياً وتمنع التوقف. (وإن توقف المشروع يوماً: `Restore` من لوحة Supabase لا يفقد البيانات.)

## الأمان
- الإجابات الصحيحة لا تُرسل للمتصفح إطلاقاً — التصحيح يتم داخل الخادم عبر دوال `security definer`.
- لوحة المعلم محمية بحساب Supabase Auth، والوصول للبيانات محصور بمالكها عبر سياسات RLS.
- لا توجد أي مفاتيح سرية في المستودع؛ المفتاح العام (anon) هو الوحيد الموجود وهو مصمَّم لذلك.

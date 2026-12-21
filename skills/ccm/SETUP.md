# Claude Code Max 10.1.0 — دليل التثبيت والإعداد

كل الخطوات تعمل من الهاتف ومن Claude Code السحابي (claude.ai/code أو تبويب Code في التطبيق). ما يُفعل مرة واحدة معلَّم بـ(مرة واحدة).

## 1. التثبيت لـClaude Code السحابي (مرة واحدة) — الطريقة الموصى بها
1. افتح claude.ai/customize/plugins ثم Add ← Upload plugin، وارفع `ccm-plugin-v10.1.0.zip` كما هو.
2. احذف سكيل ultron-max القديم (أو نسخة cx أو ccm أقدم) من Customize ← Skills. الـplugin يحمل السكيل نفسه، وبقاء الاثنين يعني نسختين تتعارضان.
3. ابدأ جلسة سحابية جديدة. الـplugin يُحمَّل تلقائياً في كل جلسة، ويعمل السكيل أيضاً في الشات العادي على claude.ai (الـhooks والـagents تعمل في Claude Code فقط).
4. الأوامر المتاحة: `/ccm:ccm`، `/ccm:status`، `/ccm:doctor`، `/ccm:verify`، `/ccm:pr`، `/ccm:route` (يختار وحدات المجال المناسبة للمهمة).

ملاحظات السحابة:
- أوامر `/plugin install` داخل جلسة سحابية لا تبقى بعد انتهاء الجلسة، والـmarketplaces المذكورة في `.claude/settings.json` للمستودع لا تُضاف في البيئة السحابية. الرفع إلى claude.ai هو الطريق الثابت.
- بديل الرفع اليدوي: مستودع GitHub يحتوي الـplugin، يضاف من Add ← Add marketplace، ويتحدث تلقائياً مع كل push.
- للطرفية على جهاز: `/plugin marketplace add <اسم-حسابك>/ccm-plugin` ثم `/plugin install ccm@ccm`.

## 2. تفعيله في كل مشروع (مرة لكل مستودع)
- اطلب في الجلسة: «شغّل init لـClaude Code Max مع --ci» ثم اطلب commit وpush.
- هذا يضع الأدوات في `.claude/ultron/` والـhooks في `.claude/settings.json` داخل المستودع نفسه، فتعمل في كل جلسة سحابية حتى لو تغيّر شيء في الـplugin. عندها يتنحى الـplugin تلقائياً لهذا المشروع (لا تشغيل مزدوج).
- الجلسة السحابية تقرأ hooks المستودع عندما تحتوي الجلسة مستودعاً واحداً، وليس في threads الـProjects.

## 3. الأدلة المشتركة بين الجلسات (موصى به، مرة واحدة)
بدون هذا الإعداد، كل جلسة سحابية جديدة تعيد التحقق من كل الميزات.

1. ولّد مفتاحاً عشوائياً طوله 64 حرفاً بمولّد كلمات السر في هاتفك. لا تطلبه من Claude، حتى لا يظهر في أي محادثة.
2. ضعه بالاسم نفسه `ULTRON_LEDGER_KEY` في مكانين:
   - claude.ai/code ← إعدادات البيئة (Edit cloud environment) ← Environment variables، بصيغة `ULTRON_LEDGER_KEY=...` ثم Save changes. لا تستعمل Network secrets هنا: تلك للمفاتيح التي تُرسل إلى API خارجي، وهذا المفتاح يُستعمل داخل الجلسة. متغيرات البيئة يقرؤها كل من يستعمل البيئة، فاجعلها بيئتك الخاصة لا بيئة مشتركة.
   - مستودع المشروع على GitHub ← Settings ← Secrets and variables ← Actions ← New repository secret (يعمل من متصفح الهاتف).
3. لا تكتبه في أي ملف ولا في المحادثة. الـhooks تمنع Claude من قراءته أو طباعته.

## 3.1 توفير التوكنز (مرة واحدة، دقيقة)
- في نفس شاشة Environment variables أضف سطراً ثانياً: `CLAUDE_CODE_AUTO_COMPACT_WINDOW=150000`. الأفضل أن تضعه حتى لو لم تشغّل `init`. بدونه تضغط نماذج الـ1M السياق قرب 400k، فتصبح كل رسالة في آخر الجلسة أغلى بأكثر من الضعف. `init` يكتب القيمة نفسها في المستودع (`autoCompactWindow`).
- عندما يظهر لك تنبيه `[ultron] السياق الآن ~…k توكن`، أنهِ المهمة الحالية ثم اكتب `/clear` ثم «كمّل». حالة العمل محفوظة في المشروع، فالجلسة تكمل من حيث توقفت بسياق صغير.
- للمهام الروتينية استعمل `/model sonnet` و`/effort medium`، واترك Opus بـeffort عالٍ للمشاكل الصعبة. هذا قرارك، والسكيل لا يغيّره.
- لترى ما وفّرته الـhooks في الجلسة: «شغّل tokens --savings».

## 4. CI لكل مشروع (اختياري)
- اطلب: «شغّل init مع --ci». هذا يضيف `.github/workflows/ultron.yml`، فتعمل نفس الفحوص على كل Pull Request.
- الفحوص هي: gate، الميزات، smoke، visual، migrations، API، حجم JS، RTL، preflight.

## 5. التقييمات (تحتاج جهازاً مسجّل الدخول في Claude Code، وتستهلك من حصتك)
من مجلد الـplugin شغّل:

```
claude plugin eval . --scaffold --trust-plugin --allow-tools Bash Write Edit --runs 3 -j 2
```

النتيجة: دقة التفعيل، والفرق بين العمل مع الـplugin وبدونه، في 16 حالة. التقرير يُكتب في `evals/results/`.

منح `Bash` يحتاج sandbox الخاص بـClaude Code على الجهاز: Seatbelt في macOS، أو bubblewrap في Linux. بدونه يرفض المشغّل حالات Bash. في هذه الحالة احذف `Bash` من `--allow-tools`، فتعمل حالات التفعيل وحدها.

## 6. ما يعمل تلقائياً بلا إعداد
- Playwright وChromium في Claude Code السحابي يُكتشفان تلقائياً.
- Go وRust وPHP وJava و.NET تعمل إن وُجدت أدواتها. وإن لم توجد فالنتيجة NOT_RUN مع ذكر السبب.
- أدوات gitleaks وsemgrep وosv-scanner وMaestro تُستعمل إن كانت مثبتة، ولا تُثبَّت تلقائياً.
- للتأكد في أي جهاز اطلب: «شغّل doctor».

## 7. أوامر مفيدة (اطلبها من Claude بالكلام)

| تريد | قل |
|---|---|
| حالة المشروع | «الحالة» أو `/ccm:status` |
| التحقق من كل شيء الآن | `/ccm:verify` |
| فحص النشر التجريبي | «انشر preview وافحصه» (يُستعمل موصل Vercel أو Render إن كان متصلاً) |
| فحص الـmigrations | «افحص الـmigrations قبل التطبيق» |
| فحص الـAPI | «افحص الـAPI من مواصفة OpenAPI» |
| أين ذهبت التوكنز | «شغّل tokens» · ما وفّرته الـhooks: «شغّل tokens --savings» |
| وصف Pull Request | `/ccm:pr` |

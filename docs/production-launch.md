# دليل إطلاق Noetix للبرودكشن

الويب على **Cloudflare Pages**، الـ API على **Railway**، الملفات على **Cloudflare R2**، الدومين من **Namecheap**، والقاعدة والـ Auth على **Supabase**.

كل المتغيرات ومصدرها مشروحة في [environments.md](environments.md). الملف ده هو ترتيب التنفيذ وإيه اللي تتأكد منه.

> الأوامر والروابط بتفترض إن الدومين `noetixhub.com` (ده المكتوب في الكود). لو الدومين اللي اشتريته مختلف، لازم قبل أي حاجة تغيّر: `_PROD_ORIGINS` في `apps/backend/app/config/settings.py`، وملفات `.env.production` التلاتة، وإيميلات الدعم.

---

## حالة المشروع (فحص 30 نوفمبر 2026)

### سليم
- [x] قاعدة البرودكشن على آخر migration (`e7a3c5d1f208`).
- [x] فيها 4 خطط: Free و Starter $5 و Pro $15 و Ultimate $26. مفيهاش مستخدمين لسه.
- [x] فحص الأمان في Supabase مفيهوش غير ملاحظة INFO على `alembic_version`، ومش مشكلة.
- [x] لينكات `.env.production` للويب والإكستنشن بتشاور على البرودكشن.
- [x] الملفات اللي فيها أسرار متجاهلة في git.

### ناقص أو غلط

| # | المشكلة | تأثيرها |
|---|---|---|
| 1 | `WHOP_API_KEY` و `WHOP_WEBHOOK_SECRET` فاضيين في البرودكشن | الـ API **مش هيقوم** |
| 2 | متغيرات `R2_*` مش موجودة خالص | مزامنة الـ PDF مقفولة، مع إن الخطط المدفوعة بتعرض مساحة سحابية |
| 3 | `FREETRANSCRIPT_API_KEY` فاضي (dev و prod) | ترانسكريبت اليوتيوب ممكن يقف على حدود الاستخدام من غير مفتاح. الـ API **مش** بيفحصه وقت التشغيل |
| 4 | `VITE_CHROME_EXTENSION_ID` هو نفسه في dev و prod | تسجيل الدخول مش هيوصل لنسخة الستور لو الـ ID بتاعها مختلف |
| 5 | `VITE_CHROME_WEB_STORE_URL` فاضي | يتملى بعد ما الإكستنشن ياخد لينك |
| 6 | مفاتيح Paymob في البرودكشن مفاتيح **test** | مش مستخدمة دلوقتي (EGP رايح على Whop). امسحها أو حط live لما تفعّل Paymob |
| 7 | مفاتيح SovereignEG و Resend و Notion هي نفسها في dev و prod | اعمل مفاتيح منفصلة لـ SovereignEG و Resend. Notion ممكن تفضل واحدة لو فيها الـ redirect URI للاتنين |
| 8 | صفحة الخصوصية ناقصة (التفاصيل في المرحلة 9) | سبب شائع لرفض الإكستنشن |
| 9 | تعديلات إلغاء وضع الزائر، ومعاها تعديلاتك القديمة في `youtube.content/index.ts` و `VideoPanel.tsx`، لسه من غير commit | Cloudflare و Railway بيبنوا من GitHub |

---

## المرحلة 0: تجهيز الكود

- [ ] جرّب التعديلات المفتوحة في الإكستنشن وبعدين اعمل commit.
- [ ] متعملش commit لـ `promo/` (حجمه حوالي 139MB). ضيفه في `.gitignore`.
- [ ] شغّل كل الاختبارات، ولازم تعدّي كلها:

```powershell
cd D:\Mohamed\Projects\chrome-extention\Noetix\apps\backend; uv run pytest tests/unit -q
```
```powershell
cd D:\Mohamed\Projects\chrome-extention\Noetix\apps\backend; uv run python scripts/test_integration.py --down
```
```powershell
cd D:\Mohamed\Projects\chrome-extention\Noetix\apps\web; npm test; npm run build
```
```powershell
cd D:\Mohamed\Projects\chrome-extention\Noetix\apps\extension; npm test; npm run typecheck; npm run build
```

- [ ] ضيف ملف `apps/backend/.python-version` فيه نفس نسخة Python اللي بتختبر عليها (3.12 أو أحدث)، عشان Railway يستخدمها.
- [ ] اعمل push على `main`.
- [ ] تأكد إن الريبو على GitHub مفيهوش أي `.env` حقيقي. لو أي سر اترفع قبل كده، غيّره.

## المرحلة 1: الحسابات

- [ ] Cloudflare، Railway (خطة مدفوعة، عشان الخدمة تفضل شغالة)، Supabase، Google Cloud.
- [ ] Whop live (مع التحقق من الهوية وطريقة السحب).
- [ ] SovereignEG (برصيد كفاية)، FreeTranscriptAPI، Resend.
- [ ] Sentry و PostHog (اختياريين، ومنصوح بيهم).
- [ ] Chrome Web Store Developer.
- [ ] فعّل 2FA على كل الحسابات، وأولها Google و GitHub و Cloudflare و Namecheap.

## المرحلة 2: الدومين (Namecheap ← Cloudflare)

- [ ] في Cloudflare: **Add a domain** ← خطة Free.
- [ ] في Namecheap: اقفل **DNSSEC** لو مفعّل.
- [ ] في Namecheap: **Domain List ← Manage ← Nameservers ← Custom DNS**، وحط الاتنين اللي Cloudflare اداهملك.
- [ ] استنى لحد ما الدومين يبقى **Active** (من دقايق لحد 24 ساعة). بعد كده كل الـ DNS هيتعمل من Cloudflare بس.
- [ ] فعّل التجديد التلقائي للدومين.
- [ ] **Cloudflare Email Routing**: حوّل `support@` و `hello@` لإيميلك، وابعت رسالة تجربة. Resend بيبعت بس ومش بيستقبل.

## المرحلة 3: Supabase (مشروع البرودكشن) و Google

- [ ] يفضّل خطة **Pro**: المشروع المجاني بيتوقف لو مفيش نشاط، ومفيهوش نسخ احتياطي يومي.
- [ ] **Authentication ← URL Configuration**:
  - Site URL: `https://noetixhub.com`
  - Redirect URLs: `https://noetixhub.com/**` و `https://www.noetixhub.com/**` و `https://<STORE_ID>.chromiumapp.org/**` (الـ ID من المرحلة 8)
  - مفيش أي localhost.
- [ ] **Google Cloud**: OAuth Client جديد للبرودكشن.
  - JavaScript origin: `https://noetixhub.com`
  - Redirect URI: `https://snjojddjiobqnsxfkgoq.supabase.co/auth/v1/callback`
- [ ] حط الـ Client ID والـ Secret في Supabase ← Providers ← Google.
- [ ] **OAuth consent screen**: حط اللوجو والدومين ولينك الخصوصية والشروط، واعمل **Publish app**. لو فضل Testing، المستخدمين العاديين مش هيعرفوا يدخلوا.
- [ ] `SUPABASE_JWT_SECRET` فاضي، فلازم المشروع يكون على مفاتيح توقيع غير متماثلة. افتح `https://snjojddjiobqnsxfkgoq.supabase.co/auth/v1/.well-known/jwks.json` وتأكد إن `keys` مش فاضية.
- [ ] قبل الإطلاق مباشرة، تأكد من الـ migration وحدّث الكتالوج:

```powershell
cd D:\Mohamed\Projects\chrome-extention\Noetix\apps\backend; $env:NOETIX_ENV="production"; uv run alembic current; uv run python -m app.services.billing.seed; Remove-Item Env:NOETIX_ENV
```

## المرحلة 4: Cloudflare R2

- [ ] اعمل bucket اسمه `noetix-pdfs`، وسيبه **private** (من غير public access أو `r2.dev`).
- [ ] **Manage API Tokens**: توكن بصلاحية Object Read & Write على الـ bucket ده بس.
- [ ] احفظ `R2_ACCOUNT_ID` و `R2_ACCESS_KEY_ID` و `R2_SECRET_ACCESS_KEY`.
- [ ] **Settings ← CORS Policy**. دي مهمة جداً ومش مكتوبة في `environments.md`. المتصفح بيرفع وينزّل من R2 مباشرة، ومن غيرها هيطلع CORS error:

```json
[
  {
    "AllowedOrigins": ["https://noetixhub.com", "https://www.noetixhub.com"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

- [ ] للتطوير: bucket منفصل `noetix-pdfs-dev`، والـ origins بتاعته localhost.

## المرحلة 5: مفاتيح الخدمات

- [ ] **FreeTranscriptAPI**: هات مفتاح، وراجع حدود الخطة بالنسبة لعدد المستخدمين المتوقع.
- [ ] **SovereignEG**: مفتاح للبرودكشن بس، وتأكد من الرصيد ومن أي حد صرف أو تنبيه متاح. تأكد كمان إن الموديلات اللي في `catalog.json` شغالة فعلاً عندهم.
- [ ] **Resend**: ضيف `noetixhub.com` وحط سجلات DNS في Cloudflare (DNS only) لحد ما يبقى Verified. ضيف سجل DMARC. متمسحش سجلات Email Routing، ولو احتجت أكتر من SPF على نفس الاسم لازم يتدمجوا في سجل واحد.
- [ ] **Notion**: Public integration، وفيها الـ redirect URI ده:
  `https://api.noetixhub.com/api/v1/integrations/notion/callback`
- [ ] **Sentry**: مشروع للباك، ومشروع Browser للويب والإكستنشن.
- [ ] **PostHog**: مفتاح للبرودكشن.
- [ ] خزّن كل الأسرار في password manager. خصوصاً `NOTION_TOKEN_ENCRYPTION_KEY`، لأن لو اتغير كل المستخدمين لازم يربطوا Notion من الأول.

## المرحلة 6: Whop live

اعملها **قبل** الـ deploy، لأن الـ API مش هيقوم من غير المفتاح وسر الـ webhook. وتقدر تعمل الـ webhook قبل ما الـ API يشتغل.

- [ ] اعمل منتج فيه 3 خطط تجديد كل 30 يوم بالدولار: Starter $5 و Pro $15 و Ultimate $26. (`docs/architecture/payments.md` فيه أسعار قديمة، فمتعتمدش عليه في الأسعار.)
- [ ] خلّي الخطط **Hidden**. الشراء من برّه Noetix مش بيتربط بمستخدم.
- [ ] فعّل **Accept local currency payments**.
- [ ] API key بصلاحيات: إنشاء checkout configuration، وقراءة memberships، و **`membership:cancel`**.
- [ ] Webhook على `https://api.noetixhub.com/api/v1/billing/webhooks/whop` بالأحداث: `membership.activated` و `membership.updated` و `payment.succeeded` و `payment.failed`.
- [ ] انسخ سر `ws_...` فوراً، لأنه بيظهر مرة واحدة.
- [ ] تأكد إن `WHOP_ACCOUNT_ID` و `WHOP_PLAN_VARIANTS` قيمهم من حساب **live**. آخر فحص مسجل (28 نوفمبر) كان الحساب الـ live مفيهوش منتجات، فغالباً لازم تحدّث الـ IDs.
- [ ] اتأكد إنك تقدر تسحب أرباحك لحساب مصري. الوثائق العامة مش بتأكد ده، فاسأل دعم Whop.

**Paymob:** مش مطلوب للإطلاق، لأن `PAYMENTS_PROVIDER_EGP=whop`. لما تفعّله: مفاتيح live و HMAC و Integration IDs بتاعة live، والـ callbacks، وتجربة دفعة حقيقية.

## المرحلة 7: الباك على Railway

- [ ] **New Project ← Deploy from GitHub repo**.
- [ ] **Root Directory**: `apps/backend`.
- [ ] **Region**: EU West (Amsterdam)، لأنها الأقرب لقاعدة البيانات في لندن.
- [ ] **Start command**:

```
uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 2 --proxy-headers
```

- [ ] **Healthcheck path**: `/api/v1/health`
- [ ] **Variables**: انقل كل اللي في `.env.production` (تقدر تستخدم Raw Editor) مع التعديلات دي:

| المتغير | القيمة |
|---|---|
| `NOETIX_ENV` | `production` |
| `DATABASE_POOL_SIZE` | `3` |
| `DATABASE_MAX_OVERFLOW` | `3` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | من المرحلة 4 |
| `R2_BUCKET_NAME` | `noetix-pdfs` |
| `FREETRANSCRIPT_API_KEY`, `WHOP_API_KEY`, `WHOP_WEBHOOK_SECRET` | من المرحلتين 5 و 6 |
| `MIGRATION_DATABASE_URL`, `NOETIX_RUNTIME_DB_PASSWORD` | **متحطهمش**. دي صلاحيات admin للـ migrations من جهازك بس |
| `PAYMOB_*` | متحطهمش طالما Paymob مش مفعّل |

ليه الـ pool صغير: الافتراضي (5+5) مع 2 workers يوصل لـ 20 اتصال، وحد الـ session pooler في خطط Supabase الصغيرة غالباً 15. راجع الرقم الفعلي في **Database ← Connection pooling**.

- [ ] اعمل Deploy وراجع اللوج. لو ظهر `Production configuration is incomplete` هتلاقي قائمة بكل الناقص.
- [ ] **Settings ← Networking ← Custom Domain**: `api.noetixhub.com`.
- [ ] في Cloudflare ضيف **CNAME و TXT الاتنين** بالقيم اللي Railway عرضها. خلّي الـ CNAME **DNS only** (السحابة رمادي).
- [ ] تأكد من الاتنين دول (التاني لازم يرجّع `db: ok`):

```powershell
curl.exe https://api.noetixhub.com/api/v1/health
```
```powershell
curl.exe https://api.noetixhub.com/api/v1/health/ready
```

- [ ] `https://api.noetixhub.com/docs` لازم يرجّع 404.
- [ ] حط تنبيه أو حد صرف من **Usage** في Railway.

## المرحلة 8: الويب على Cloudflare Pages

### أولاً: هات الـ Extension ID
الـ ID محتاجينه في الويب وفي Supabase، فاعمل الخطوة دي بدري:

- [ ] سجّل في [Developer Dashboard](https://chrome.google.com/webstore/devconsole) (رسوم 5$ مرة واحدة، و 2-Step Verification إجباري).
- [ ] اعمل الزيب:

```powershell
cd D:\Mohamed\Projects\chrome-extention\Noetix\apps\extension; npm run zip
```

- [ ] **New item** ← ارفع الزيب من `.output` واحفظه **Draft من غير Submit**.
- [ ] انسخ الـ **Item ID**، وقارنه بالموجود في `VITE_CHROME_EXTENSION_ID`.
- [ ] حطه في `apps/web/.env.production` وفي Redirect URLs في Supabase.
- [ ] لو عايز تختبر محلياً بنفس الـ ID: خد الـ public key من تبويب **Package** وحطه كـ `key` في نسخة unpacked للاختبار بس. أو اختبر بنسخة الستور نفسها (المرحلة 10).

### ثانياً: النشر
- [ ] **Workers & Pages ← Create ← Pages ← Connect to Git**.

| الإعداد | القيمة |
|---|---|
| Root directory | `apps/web` |
| Build command | `npm run build` |
| Output directory | `dist` |
| `NODE_VERSION` | `22` |

- [ ] ضيف كل متغيرات `VITE_*` من `apps/web/.env.production` في **Environment variables**. دي أكتر حاجة بتتنسي: الملف مش على GitHub، ولو غيرت متغير لازم تعمل redeploy.
- [ ] مفيش أي secret key في متغيرات `VITE_`، لأنها كلها بتبقى ظاهرة للناس.
- [ ] **Custom domains**: ضيف `noetixhub.com` و `www.noetixhub.com`. يفضّل Redirect Rule من www للدومين الأساسي.
- [ ] الـ SPA شغالة لوحدها طالما مفيش `404.html`. جرّب refresh على `/pricing` و `/privacy` و `/terms` و `/refund` و `/contact` و `/library`.
- [ ] متقفلش على نسخ الـ preview (`*.pages.dev`) في الاختبار: الـ CORS مش بيسمح بيها، وده مقصود.

> Cloudflare بقت بترشّح Workers static assets للمشاريع الجديدة، بس Pages شغالة ومناسبة لمشروعك.

## المرحلة 9: صفحة الخصوصية (قبل الـ Submit)

الصفحة الحالية في `apps/web/src/LegalPages.tsx` عامة. لازم تضيف:

- [ ] إن **نص صفحة الويب أو الـ PDF أو الترانسكريبت** اللي المستخدم يختاره بيتبعت لسيرفرك ولمزود الـ AI.
- [ ] تخزين الـ PDF السحابي (Cloudflare R2) ومدة الاحتفاظ والمسح.
- [ ] أسماء المزودين: Supabase و Railway و Cloudflare و SovereignEG و FreeTranscriptAPI و Whop و Resend و Sentry و PostHog و Google و Notion.
- [ ] بيانات التحليلات وتقارير الأخطاء، وتوكن Notion المشفّر.
- [ ] جملة **Limited Use** صريحة: استخدام البيانات ملتزم بـ Chrome Web Store User Data Policy بما فيها متطلبات Limited Use، ومفيش بيع للبيانات ولا استخدامها في إعلانات.
- [ ] جملة "مش بنتتبع تاريخ التصفح" لازم تفضل مطابقة للي الكود بيعمله.

## المرحلة 10: اختبار البرودكشن من الأول للآخر

اعمله بنسخة الستور: اعمل Submit بـ visibility **Unlisted** (المرحلة 11)، وبعد الموافقة جرّب كل ده قبل ما تحوّلها Public.

**الحساب**
- [ ] تسجيل دخول بجوجل من الويب، بحساب مش حسابك.
- [ ] تسجيل الدخول بيوصل للإكستنشن، والخروج بيشتغل.
- [ ] إيميل الترحيب بيوصل ومش في الـ spam.
- [ ] قبل تسجيل الدخول الـ side panel بيعرض شاشة الدخول بس، ومن غير حساب الـ API بيرجّع 401.

**المميزات**
- [ ] يوتيوب: ترانسكريبت (فيديو عربي وإنجليزي وفيديو من غير ترجمة) وملخص وشات ونوتس.
- [ ] صفحة ويب: ملخص وشات و highlights.
- [ ] PDF: من لينك ومن الجهاز، وملف كبير.
- [ ] الملخص بيظهر **تدريجياً** (streaming) ومش مرة واحدة في الآخر.
- [ ] رفع PDF وفتحه من الويب على جهاز تاني. وبعد مسحه يختفي من R2.
- [ ] Export: Markdown و Notion و Obsidian.

**الفلوس** (بكارت حقيقي)
- [ ] اشتراك Starter، والخطة تتفعل لوحدها.
- [ ] جدول `provider_events` مفيهوش `failed`.
- [ ] Upgrade لـ Pro، والاشتراك القديم يتلغي في Whop.
- [ ] Cancel، والخطة تفضل لآخر المدة.
- [ ] صفحة إدارة الاشتراك (`manage_url`) بتفتح. دي والـ webhook الحقيقي لسه متجربوش.
- [ ] التجربة من متصفح بإعدادات مصر وواحد برّه مصر.
- [ ] مسح حساب مدفوع بيلغي الاشتراك ويمسح البيانات.
- [ ] Refund لنفسك من Whop، وشوف الخطة اتغيرت صح.

**المراقبة**
- [ ] Console مفيهوش أخطاء CORS.
- [ ] Sentry بيستقبل من الباك والويب والإكستنشن.
- [ ] Uptime monitor على `/api/v1/health/ready`.

## المرحلة 11: النشر على Chrome Web Store

### قبل الزيب
- [ ] `description` في `wxt.config.ts` قصيرة ومش بتقول المنتج بيعمل إيه. مثلاً: `Summarize YouTube videos, web pages and PDFs, ask questions, take notes and export them.` (الحد 132 حرف).
- [ ] لو هترفع زيب جديد، زوّد `version`.
- [ ] جرّب الـ production build من `.output/chrome-mv3` وافتح الـ console.
- [ ] مفيش `localhost` في `manifest.json` الناتج، والـ `host_permissions` هي الـ API و Supabase بس.

### Store listing
- [ ] وصف كامل صادق، من غير حشو كلمات مفتاحية.
- [ ] أيقونة 128×128.
- [ ] من 1 لـ 5 screenshots بمقاس 1280×800 أو 640×400، من غير بيانات شخصية.
- [ ] Small promo بمقاس 440×280 والـ marquee بمقاس 1400×560 (موجودين في `assets/store/`).
- [ ] Category: Productivity. لينك فيديو يوتيوب اختياري.
- [ ] Homepage وSupport URL (`/contact`).

### Privacy practices
- [ ] **Single purpose**:
  `Noetix helps users understand and remember the content they are viewing (YouTube videos, web pages and PDFs) through summaries, questions, highlights and notes in a side panel.`
- [ ] **مبررات الصلاحيات**. راجع كل سطر على الكود قبل ما تلزقه:

| Permission | Justification |
|---|---|
| `sidePanel` | The whole product interface runs in Chrome's side panel. |
| `activeTab` | Reads the current page only when the user opens Noetix on it. |
| `storage` | Stores the session, preferences, cached summaries locally. |
| `clipboardWrite` | Copies summaries and notes, including the Obsidian export. |
| `identity` | Signs the user in with Google through `launchWebAuthFlow`. |
| `scripting` | Injects the bundled script that reads page text and shows highlights on pages the user chose. |
| `contextMenus` | Adds a right-click action to open content in Noetix. |
| `downloads` (optional) | Saves Markdown/TXT exports; requested on first export. |
| Host permissions | Calls the Noetix API and the authentication service. |
| Optional `http/https/file` | Requested at runtime, per site, to read the page or PDF the user selects. |
| YouTube content script | Adds Noetix features on YouTube watch pages and syncs with the player. |

- [ ] **Remote code**: اختار No. كل الـ JavaScript والـ WASM جوّه الباكدج.
- [ ] **Data usage**: أعلن عن اللي بتجمعه فعلاً: Personally identifiable information و Authentication information و Website content و User activity (أحداث الاستخدام)، و Web history لأن لينكات المحتوى المختار بتتحفظ. لازم تطابق صفحة الخصوصية.
- [ ] علّم على الإقرارات التلاتة، وحط لينك `https://noetixhub.com/privacy`.

### Distribution والمراجعة
- [ ] فعّل إيميل التواصل في الحساب.
- [ ] **Trader declaration**: انت بتبيع اشتراكات، فغالباً Trader. ساعتها ممكن بيانات التواصل تظهر للمستخدمين في الاتحاد الأوروبي، فجهّز عنوان وإيميل مناسبين.
- [ ] وضّح في الوصف إن فيه خطط مدفوعة.
- [ ] **Test instructions** للمراجع (إجبارية، لأن الإكستنشن مش بيشتغل من غير دخول): خطوات التجربة، وحساب Google مخصص للاختبار (مش حسابك). تأكد إن الحساب ده يقدر يدخل من جهاز جديد من غير ما جوجل تطلب تحقق إضافي.
- [ ] Visibility: **Unlisted** الأول.
- [ ] Submit. المراجعة من ساعات لأيام، وممكن تطول بسبب الصلاحيات الاختيارية الواسعة. لو اترفض، الإيميل بيحدد السبب.
- [ ] بعد الموافقة: حط لينك الستور في `VITE_CHROME_WEB_STORE_URL` على Pages، واعمل redeploy، وتأكد إن زرار التثبيت شغال.
- [ ] خلّص اختبارات المرحلة 10، وبعدين حوّلها **Public**.

## المرحلة 12: بعد الإطلاق

- [ ] أول أسبوع راقب كل يوم: Sentry، ولوج Railway، و `provider_events`، وصرف SovereignEG و FreeTranscript.
- [ ] نسخ احتياطي: تأكد إنه شغال، وخد dump يدوي قبل أي migration.
- [ ] ترتيب أي إصدار: **migration ثم API ثم الويب ثم الإكستنشن**.
- [ ] الـ API لازم يفضل متوافق مع النسخة القديمة من الإكستنشن، لأن المستخدمين بيتحدثوا بالتدريج.
- [ ] لو حصلت مشكلة: Rollback من Railway أو Pages. الـ migrations متترجعش، اعمل migration جديدة تصلّح.

---

## الترتيب المختصر

كود نضيف ← دومين على Cloudflare ← Supabase و Google ← R2 ← المفاتيح ← Whop live ← Railway ← رفع Draft للستور (للـ ID) ← Pages ← صفحة الخصوصية ← Submit Unlisted ← اختبار كامل ← Public

## مصادر المعلومات الخارجية
- [Railway: الدومينات](https://docs.railway.com/networking/domains/working-with-domains)
- [منتدى Railway: الـ client IP](https://station.railway.com/questions/security-clarification-x-forwarded-for-fb0bba28) (مصدر ثانوي)
- [Chrome Web Store: التسجيل](https://developer.chrome.com/docs/webstore/register)
- [Chrome Web Store: التحقق بخطوتين](https://developer.chrome.com/docs/webstore/program-policies/two-step-verification)
- [Cloudflare: مقارنة Workers و Pages](https://developers.cloudflare.com/workers/static-assets/compatibility-matrix)

إعدادات لوحات التحكم، ومقاسات صور الستور، وحدود Supabase ممكن تتغير. راجعها على الشاشة وقت التنفيذ.

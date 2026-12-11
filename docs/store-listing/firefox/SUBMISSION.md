# نشر Noetix على Firefox Add-ons (AMO)

الرابط: https://addons.mozilla.org/developers/addon/submit/distribution

## 0. قبل الرفع (لازم)

1. **انشر الـ backend**: الـ CORS دلوقتي بيقبل `moz-extension://<uuid>` (`apps/backend/app/config/settings.py`).
   لو `CORS_ORIGIN_REGEX` متحدد في env الإنتاج، ضيف له `moz-extension://[0-9a-f-]{36}` (شوف `.env.production.example`)،
   وإلا الإضافة في Firefox مش هتقدر تكلم `api.noetixhub.com`.
2. **انشر الـ web**: `extension-messaging.ts` بقى يكلم الإضافة في Firefox عن طريق الـ bridge. من غيره، تسجيل الدخول من Firefox مش هيوصل للإضافة.
3. ابني الحزمة من `apps/extension`:
   ```
   npm run zip:firefox
   ```
   بيطلع ملفين في `apps/extension/.output/`:
   - `noetixextension-<version>-firefox.zip`: الإضافة نفسها
   - `noetixextension-<version>-sources.zip`: السورس للمراجع (فيه `SOURCE_CODE_REVIEW.md` و `.env.production`)
4. جرّبها في Firefox: `about:debugging#/runtime/this-firefox` ← **Load Temporary Add-on** ← اختار `.output/firefox-mv3/manifest.json`.

## نسخة جديدة لإضافة منشورة

1. `npm run zip:firefox` من `apps/extension`.
2. Developer Hub ← My Add-ons ← Noetix ← **Upload New Version** ← ارفع الـ firefox zip.
3. Source code: **Yes** ← ارفع الـ sources zip.
4. Release notes (اختياري) و Notes to Reviewer (نفس النص اللي تحت).
5. **Edit Product Page**: الوصف لكل لغة من `docs/store-listing/firefox/<lang>.txt`، والصور من `assets/store/screenshots/`.

## 1. Distribution

- **On this site** (يعني listed على AMO).
- Compatibility: **Firefox for Desktop بس**. شيل علامة Android (مفيش sidebar في Android).

## 2. Upload

- ارفع `noetixextension-<version>-firefox.zip`.
- اللينتر بتاعنا (addons-linter) طالع **0 errors**. التحذيرات الباقية:
  - `UNSAFE_VAR_ASSIGNMENT` (innerHTML): قوالب ثابتة جوه Shadow DOM بتاعنا، ومن pdf.js و React. مش بتمنع النشر.
  - `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION`: خاص بـ Android، وإحنا مش داعمينه.

## 3. Source code

- سؤال "Do you need to submit source code?": **Yes** (الكود مضغوط بـ Vite/WXT).
- ارفع `noetixextension-<version>-sources.zip`.

## 4. Listing

| الحقل | القيمة |
|---|---|
| Name | بييجي من `extNameFirefox` في `_locales` (AMO مش بيقبل أكتر من 50 حرف، فـ Firefox ليه اسم أقصر من Chrome). لو الاسم اتغير، حطه بإيدك كمان في خانة Name لكل لغة في Edit Product Page |
| Add-on URL | `noetix` |
| Summary | بييجي من `extDescription` في `public/_locales/<lang>/messages.json` |
| Description | `docs/store-listing/firefox/<lang>.txt` (لكل لغة من العشرة، من زرار تغيير اللغة فوق الفورم) |
| Categories | **Productivity** (وممكن **Education**) |
| Tags | youtube, pdf, summary, notes, ai |
| Support email | support@noetixhub.com |
| Support website | https://noetixhub.com/contact |
| Homepage | https://noetixhub.com |
| License | All Rights Reserved |
| Privacy policy | https://noetixhub.com/privacy |
| Screenshots | نفس صور Chrome/Edge (1280×800). يفضل صورة واحدة على الأقل من Firefox وفيها الـ sidebar. |

## 5. Notes to Reviewer

```
Noetix needs a free account. Sign-in opens https://noetixhub.com/login (Google sign-in); the website
then hands a one-time code to the extension through the website-bridge content script, which runs
only on noetixhub.com (Firefox has no externally_connectable).

Sign-in is Google only. Test Google account: <gmail> / <password>
(2-Step Verification is off for this account; if Google still asks to verify it, please reply here and we will approve it.)

How to test: open a YouTube video, click the Noetix toolbar button to open the sidebar, then
"Summary". On any article, click the toolbar button and allow access to that site.

Build: see SOURCE_CODE_REVIEW.md in the sources archive (npm ci && npm run zip:firefox).
Host access to sites other than YouTube is optional and requested per site when the user opens Noetix there.
Error reports (Sentry) are sent only if the user allows "technical and interaction data".
```

## 6. الفرق بين Firefox و Chrome (للدعم)

- اللوحة بتظهر كـ **sidebar** واحد للنافذة، وبيتبع التاب اللي قدامك (في Chrome لكل تاب لوحته).
- Firefox بيفتح الـ sidebar بس من زرار Noetix في شريط الأدوات. أزرار YouTube وشريط التحديد بتشتغل لو الـ sidebar مفتوح؛
  لو مقفول، بتقول للمستخدم يدوس على زرار Noetix، والطلب بيتنفذ أول ما يفتح.
- مفيش قراءة ملفات PDF من الجهاز (`file://`) في Firefox. رفع الملف من داخل Noetix شغال عادي.
- الـ gecko ID هو `noetix@noetixhub.com`. **ما يتغيرش أبدًا** بعد أول رفع.

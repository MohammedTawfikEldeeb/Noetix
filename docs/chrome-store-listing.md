# صفحة Noetix على Chrome Web Store (الإصدار 0.1.12)

النصوص الإنجليزية اللي تحت جاهزة للنسخ. خانات الداشبورد ممكن تتغير أساميها شوية.

الزيب: `apps/extension/.output/noetixextension-0.1.12-chrome.zip` (بيتعمل بـ `npm run zip` من `apps/extension`)

---

## 1. Package
**Package ← Upload new package** وارفع الزيب. الـ Item ID بيفضل زي ما هو.

## 2. Store listing

**الاسم و Summary** بيتقروا من الزيب لوحدهم (`apps/extension/public/_locales/*/messages.json`):
> Noetix - AI Summaries, Quizzes, Flashcards & Slides for YouTube, PDF, Web
>
> Summarize YouTube videos, PDFs and web pages, ask questions, then turn them into quizzes, flashcards and slides. Export your notes.

**Description** (English، نفس `docs/store-listing/en.txt`):

```text
🎁 100 free credits when you sign up. No card needed.

Noetix turns YouTube videos, PDFs and web pages into things you can study: a clear summary, answers to your questions, a quiz, flashcards and a slide deck. It opens in Chrome's side panel, right next to what you are watching or reading.

SUMMARIES YOU CAN CLICK THROUGH
• Summarize a video from its transcript, an article, or a PDF.
• Points carry a timestamp or a page number. Click one to jump to that moment.
• An overview, clear sections and key points, in the language you choose.

ASK ANYTHING
• Chat with the video, page or PDF. Answers point to the second or page they came from.
• Select text to ask about it or turn it into a note.

QUIZZES
• 5, 10 or 15 questions, easy, medium or hard.
• Every answer is checked and explained, with a link to where it was said.
• Your best score is kept. Retake a quiz any time.

FLASHCARDS
• A flashcard set from any source in seconds.
• Rate each card (Again, Hard, Good, Easy) and Noetix decides when you see it next.
• Edit cards or add your own.

SLIDES
• Turn a video, page or PDF into a slide deck, in 10 themes.
• Edit any line on noetixhub.com, present full screen, and download PowerPoint or PDF.

NOTES AND HIGHLIGHTS
• Highlight the transcript or any web page, and save notes at the exact second.
• Draft a note with AI, then edit it in your own words.

LIBRARY AND EXPORT
• Everything is saved to your library on noetixhub.com.
• Export to Notion, Obsidian, Word, PDF or Markdown.

10 LANGUAGES
Noetix works and writes in English, Arabic, Spanish, French, German, Portuguese, Hindi, Japanese, Korean and Chinese. Arabic reads right to left.

HOW IT WORKS
1. Sign in with Google. A Noetix account is required.
2. Open a YouTube video, a web page or a PDF, then open Noetix.
3. Summarize, ask, quiz yourself, or make flashcards and slides.

CREDITS AND PLANS
• New accounts get 100 free credits, valid for 30 days. No card needed.
• The free plan adds 20 credits every month.
• A summary, chat answer or AI note costs 1 credit, a quiz or flashcard set 2, a slide deck 3, and a scanned PDF page 1. Long sources and advanced AI models cost more. Noetix shows the price before you start.
• Paid plans and credit packs are on noetixhub.com.

GOOD TO KNOW
• Video summaries need a video with an available transcript.
• When you use Noetix on a page or PDF, its text is saved to your account, and the text needed for your request is sent to our AI providers.
• AI answers can be wrong. Check anything important against the source.

Noetix is not affiliated with YouTube, Google, Notion or Obsidian.

Privacy Policy: https://noetixhub.com/privacy
Support: support@noetixhub.com
```

### الصفحة بباقي اللغات
في الداشبورد اختار اللغة من فوق، والصق الوصف من `docs/store-listing/<lang>.txt`:
`ar`, `de`, `es`, `fr`, `hi`, `ja`, `ko`, `pt_BR`, `zh_CN`. الاسم والـ Summary بيتترجموا لوحدهم من الزيب.
الصور نفسها لكل اللغات.

**Screenshots** (1280×800، بالترتيب ده، من `assets/store/screenshots/`). امسح الصور القديمة كلها الأول:
1. `01-youtube-summary.png`: الإكستنشن جنب محاضرة على YouTube، ملخص وشات.
2. `02-quiz.png`: الاختبار، إجابة مشروحة ونتيجة.
3. `03-flashcards.png`: البطاقات وجدول المراجعة.
4. `04-slides.png`: الشرائح بأربع ثيمات.
5. `05-languages-export.png`: العربي من اليمين للشمال، 10 لغات و5 أماكن تصدير.

**Small promo tile** (440×280): `assets/store/small-promo-440x280.png`
**Marquee promo tile** (1400×560): `assets/store/marquee-1400x560.png`

الصور معمولة من مكونات الموقع الحقيقية ببيانات تجريبية: `apps/web-v2/shots.html` و `apps/web-v2/src/shots/`.
تتعمل تاني وانت مشغل `npm run dev` في `apps/web-v2`، افتح `http://localhost:5174/shots.html?shot=1` (لحد 5، أو `?promo=small` / `?promo=marquee`).

## 3. Privacy practices

**Single purpose:**
```text
Noetix helps users understand and remember the content they choose to open (YouTube videos, web pages and PDFs) with summaries, questions and answers, highlights and notes in Chrome's side panel, and lets them export that work.
```

**Permission justifications:**

| Permission | النص |
|---|---|
| `sidePanel` | `The whole Noetix interface runs in Chrome's side panel next to the content the user is viewing.` |
| `activeTab` | `When the user clicks the Noetix toolbar button, the extension reads the current tab's address and title to open the matching workspace for that page, video or PDF.` |
| `storage` | `Stores the user's sign-in session, settings and a local cache of their summaries, notes and highlights so the panel loads quickly.` |
| `scripting` | `Injects the extension's bundled script into pages the user has granted access to, in order to read the page text, show the selection toolbar and restore the user's highlights.` |
| `contextMenus` | `Adds right-click actions (highlight, summarize, note, ask) for text selected in Chrome's PDF viewer, which does not allow an on-page toolbar.` |
| `downloads` | `Optional, requested at the first file export, to save Markdown or text files into Noetix folders in Downloads.` |
| Host permissions | `The only host permission at install is https://www.youtube.com/*. The content script there adds Noetix buttons on video pages only and reads the player's current time for timestamped notes; the permission lets the extension add that script to YouTube tabs that were already open when it was installed or updated. Access to other sites and local files is optional and requested at runtime, only when the user opens Noetix on that page or PDF, so its text can be read.` |

**Remote code:** اختار **No, I am not using remote code**.

**Data usage:** علّم على دول:

| الفئة | تعلّم؟ | السبب |
|---|---|---|
| Personally identifiable information | ✅ | الاسم والإيميل من جوجل |
| Authentication information | ✅ | جلسة الدخول، وتوكن Notion |
| Website content | ✅ | نص الصفحات والـ PDF والترانسكريبت والتحديدات |
| Web history | ✅ | عناوين ولينكات المحتوى اللي المستخدم بيستخدم Noetix عليه |
| User activity | ✅ | السيرفر بيسجل استخدام المميزات (ملخص، شات، تصدير) |
| Personal communications / Health / Location | ❌ | مش بنجمعها كميزة |
| Financial and payment information | ❌ | الإكستنشن مش بتجمعها. الدفع على الموقع عند Whop، ومذكور في صفحة الخصوصية |

علّم على **الإقرارات التلاتة**، وحط **Privacy policy URL**:
```text
https://noetixhub.com/privacy
```

## 4. Test instructions
الدخول بجوجل بس، فالمراجع محتاج حساب. استخدم **حساب Google المخصص للمراجعة** (من غير 2FA). حط الإيميل والباسورد في خانات الداشبورد **بنفسك**، ومتكتبهمش في الريبو أو في أي شات.

```text
Noetix requires sign-in with Google. Please use the test account provided in the credentials fields. New accounts get 100 free credits, which is enough for every step below. No payment is needed.

1. Open any YouTube video with captions, for example https://www.youtube.com/watch?v=aircAruvnKk
2. Click the Noetix toolbar icon. In the side panel, click "Sign in with Google". The website opens, signs in, connects the extension and returns you to the video.
3. The panel shows a summary. Click a timestamp to jump in the video. Try the Chat and Notes tabs.
4. Open the Quiz tab and click "Make quiz", then answer a few questions. Open the Cards tab and make a flashcard set.
5. Open the Slides tab to make a slide deck; it opens on noetixhub.com.
6. Open any article, click the Noetix toolbar icon and allow access to the site when asked. Try Summary, then select text on the page to highlight it.
7. Use "Export" to download a Markdown or PDF file (the downloads permission is requested then).
```

جرّب الخطوات دي بنفسك من حساب المراجعة قبل الإرسال، واتأكد إن فيه رصيد كفاية.

## 5. Distribution
- Visibility: **Unlisted** الأول.
- Regions: كل المناطق.
- وضّح إن فيه **مشتريات** لو الداشبورد سأل.
- في آخر خطوة، شيل علامة **Publish automatically** لو حابب تنشر بإيدك بعد الموافقة.

## 6. قبل ما تدوس Submit
- [ ] الزيب `0.1.12` متجرب (ملف التجربة بمفتاح الستور: `npm run build:store-id`).
- [ ] الصور الخمسة الجديدة متركبة والقديمة اتمسحت، والـ promo tiles اتغيرت.
- [ ] الوصف اتحدث في كل اللغات العشرة.
- [ ] خطوات تعليمات المراجع نجحت من حساب المراجعة.

# صفحة Noetix على Chrome Web Store

النصوص الإنجليزية اللي تحت جاهزة للنسخ. خانات الداشبورد ممكن تتغير أساميها شوية.

الزيب: `apps/extension/.output/noetixextension-0.1.2-chrome.zip`

---

## 1. Package
**Package ← Upload new package** وارفع الزيب. الـ Item ID بيفضل زي ما هو.

## 2. Store listing

**Summary** بيتقرا من الزيب لوحده:
> Summarize YouTube videos, web pages and PDFs, ask questions, take notes and highlights, then export them.

**Description:**

```text
Noetix helps you understand and keep what you watch and read. It works in Chrome's side panel, next to the YouTube video, web page or PDF in front of you.

WHAT YOU CAN DO
• Summarize YouTube videos from their transcript, with clickable timestamps.
• Summarize web pages and PDFs, or just the passage you select.
• Ask questions about what you are watching or reading. PDF answers cite pages you can click.
• Highlight text in seven colors and keep notes, written by you or drafted with AI.
• Find everything again in your library at noetixhub.com.
• Export to Notion, Obsidian, Markdown or plain text.
• Choose the language Noetix writes in, including Arabic.

HOW IT WORKS
1. Sign in with Google. A Noetix account is required.
2. Open a YouTube video, a web page or a PDF and open Noetix.
3. Summarize, ask, highlight or take a note. Your work is saved to your account.

PLANS
The free plan includes 5 summaries, 5 chat messages and 5 AI note drafts a week, and 20 video transcripts a month. Paid plans, billed on noetixhub.com, raise these limits, add more AI models and cloud storage for PDF files. Advanced models are only on some paid plans.

GOOD TO KNOW
• Video summaries need a video with an available transcript. Some videos, including some very long ones, may not work.
• When you open Noetix on a page or PDF, its text is saved to your account and the text needed for your request is sent to our AI providers.
• AI answers can be wrong. Check anything important against the source.

Privacy Policy: https://noetixhub.com/privacy
Support: support@noetixhub.com
```

| الخانة | القيمة |
|---|---|
| Category | **Productivity** (لو متقسمة: **Tools** أو **Education**) |
| Language | **English** |
| Store icon | `apps/extension/public/icon/128.png` |
| Small promo tile | `assets/store/small-promo-440x280.png` |
| Marquee promo tile | `assets/store/marquee-1400x560.png` |
| Homepage URL | `https://noetixhub.com` |
| Support URL | `https://noetixhub.com/contact` |

**Screenshots** (الحد 5، بالترتيب ده، من `assets/store/designs/`):
1. `05-youtube.png`
2. `01-summary.png`
3. `02-highlight.png`
4. `09-pdf-chat.png`
5. `11-export.png`

⚠️ متستخدمش `10-library.png`: مكتوب فيها دومين `noetix.app` اللي مش بتاعك.

الصور دي تصميمات بمحتوى تجريبي. قارنها بالإكستنشن الحقيقية قبل الرفع، ولازم تكون معبّرة عنها. وبعضها ظاهر فيه `Claude Sonnet 5.5`، وده موديل في الخطط المدفوعة، والوصف بيقول ده.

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
| `clipboardWrite` | `Copies summaries, answers and notes when the user asks, and copies the note that is handed to Obsidian on export.` |
| `scripting` | `Injects the extension's bundled script into pages the user has granted access to, in order to read the page text, show the selection toolbar and restore the user's highlights.` |
| `contextMenus` | `Adds right-click actions (highlight, summarize, note, ask) for text selected in Chrome's PDF viewer, which does not allow an on-page toolbar.` |
| `downloads` | `Optional, requested at the first file export, to save Markdown or text files into Noetix folders in Downloads.` |
| Host permissions | `The two required hosts are the Noetix API and the authentication service. Access to other sites and local files is optional and requested at runtime, only when the user opens Noetix on that page or PDF, so its text can be read. The content script on youtube.com adds Noetix buttons on video pages only and reads the player's current time for timestamped notes.` |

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
الدخول بجوجل بس، فالمراجع محتاج حساب. اعمل **حساب Google جديد مخصص للمراجعة**، من غير 2FA، وجرّب تدخل بيه من متصفح نضيف قبل ما تبعته. حط الإيميل والباسورد في خانات الداشبورد **بنفسك**، ومتكتبهمش في الريبو أو في أي شات.

```text
Noetix requires sign-in with Google. Please use the test account provided in the credentials fields.

1. Open any YouTube video with captions, for example https://www.youtube.com/watch?v=dQw4w9WgXcQ
2. Click the Noetix toolbar icon. In the side panel, click "Sign in with Google". The website opens, signs in, connects the extension and returns you to the video.
3. The panel loads the transcript and a summary. Try the Transcript, Notes and Chat tabs.
4. Open any article, click the Noetix toolbar icon and allow access to the site when asked. Try Summary, then select text on the page to highlight it.
5. Click "Upload PDF" in the panel to open a PDF in the Noetix reader.
6. Use "Export" to download a Markdown file (the downloads permission is requested then).

The free plan has weekly limits (5 summaries, 5 chat messages, 5 AI note drafts). No payment is needed for review.
```

جرّب الخطوات دي بنفسك من حساب المراجعة قبل الإرسال، وخلّيه **مستهلكش حدوده**.

## 5. Distribution
- Visibility: **Unlisted** الأول.
- Regions: كل المناطق.
- وضّح إن فيه **مشتريات** لو الداشبورد سأل.
- في آخر خطوة، شيل علامة **Publish automatically** لو حابب تنشر بإيدك بعد الموافقة.

## 6. قبل ما تدوس Submit
- [ ] **Settings:** الاسم الظاهر `Noetix`، وإيميل التواصل متأكد، وإعلان الـ Trader.
- [ ] الزيب `0.1.2` متجرب (ملف التجربة بمفتاح الستور).
- [ ] خطوات تعليمات المراجع نجحت من حساب المراجعة.
- [ ] رصيد SovereignEG و FreeTranscriptAPI كفاية.
- [ ] الصور مطابقة لشكل الإكستنشن.

import { IconCheck, IconChat, IconGlobe, IconStar } from '../components/icons';
import { formatDate, t } from '../i18n';
import { Link } from '../lib/router';

const SUPPORT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) || 'support@noetixhub.com';
const SUPPORT_PHONE = (import.meta.env.VITE_SUPPORT_PHONE as string | undefined) || '';

/**
 * Terms, Privacy and Refund are kept in English on purpose: the English text is the binding one.
 * Only their frame (the dates line and the note) follows the app's language. Contact is translated.
 */
function LegalShell({ kicker, title, updated, children }: { kicker: string; title: string; updated: string; children: React.ReactNode }) {
  const legal = kicker === 'LEGAL';
  return (
    <main className="main glow-tr">
      <div className="legal">
        <nav className="legal-nav" aria-label={t('Legal pages')}>
          <Link to="/terms">{t('Terms')}</Link><Link to="/privacy">{t('Privacy')}</Link><Link to="/refund">{t('Refunds')}</Link><Link to="/contact">{t('Contact')}</Link>
        </nav>
        <header className="legal-head">
          <span className="legal-kicker">{legal ? t('Legal') : t('Support')}</span>
          <h1 lang={legal ? 'en' : undefined}>{title}</h1>
          <p className="legal-updated">{t('Last updated: {date}', { date: formatDate(`${updated}T12:00:00`, { dateStyle: 'long' }) })}</p>
          {legal && <p className="legal-note">{t('This document is written in English. The English version is the authoritative one.')}</p>}
        </header>
        <article className="legal-body" lang={legal ? 'en' : undefined} dir={legal ? 'ltr' : undefined}>{children}</article>
      </div>
    </main>
  );
}

export function TermsPage() {
  return (
    <LegalShell kicker="LEGAL" title="Terms of Service" updated="2026-11-28">
      <section>
        <h2>1. Overview</h2>
        <p>
          Noetix provides an AI-powered Chrome extension and companion web application for summarizing YouTube videos,
          web pages, and PDF documents, taking notes and highlights, asking questions, and exporting your notes. By
          creating an account or using Noetix, you agree to these Terms of Service.
        </p>
      </section>
      <section>
        <h2>2. Accounts &amp; Eligibility</h2>
        <p>
          You are responsible for maintaining the security of your account and all activity under it. You must provide
          accurate account information and may not share credentials or attempt to bypass usage limits or access
          controls.
        </p>
      </section>
      <section>
        <h2>3. Plans, Usage Limits &amp; Payments</h2>
        <p>
          Noetix offers a Free plan and paid plans (Starter, Pro, Ultimate) with clear per-feature allowances listed on
          our <Link to="/pricing">Pricing page</Link>. Paid plans are billed via our authorized payment processors. Prices
          and plan features may change with advance notice for future billing periods.
        </p>
      </section>
      <section>
        <h2>4. Acceptable Use</h2>
        <p>
          You agree not to misuse Noetix, reverse-engineer or overload our APIs, scrape protected content in violation
          of applicable law, or use automated scripts to abuse plan allowances.
        </p>
      </section>
      <section>
        <h2>5. Intellectual Property &amp; Your Content</h2>
        <p>
          You retain ownership of the notes, highlights, and exports you create. We only process content you explicitly
          open or submit in order to deliver the requested summaries, chat answers, and exports.
        </p>
      </section>
      <section>
        <h2>6. Termination &amp; Contact</h2>
        <p>
          You may delete your account at any time from your account settings. We may suspend accounts that materially
          violate these terms. Questions? Contact us at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </section>
    </LegalShell>
  );
}

export function PrivacyPage() {
  const mail = <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;
  return (
    <LegalShell kicker="LEGAL" title="Privacy Policy" updated="2026-12-10">
      <section>
        <h2>1. Overview</h2>
        <p>
          This policy covers the Noetix Chrome extension, the website noetixhub.com and the services behind them.
          Noetix is operated from Cairo, Egypt. Questions and privacy requests: {mail}.
        </p>
        <p>
          In short: Noetix works on the videos, pages and PDFs you open it on, saves that work to your account so you can
          return to it, and sends the text it needs to AI services to answer you. We do not sell your data, use it for
          advertising, or train AI models on your content. You need an account to use Noetix.
        </p>
      </section>

      <section>
        <h2>2. What we collect</h2>
        <ul>
          <li><strong>Account details:</strong> your name, email address and profile picture link from Google when you sign in. We never receive your Google password.</li>
          <li><strong>YouTube videos:</strong> when the Noetix panel works on a video, we save its ID, address, title and transcript to your library.</li>
          <li><strong>Web pages:</strong> when you give Noetix access to a page and open the panel on it, the page’s address, title and readable text are saved to your account. This happens when the panel loads the page, before you ask for a summary.</li>
          <li><strong>PDF documents:</strong> when Noetix opens a PDF, including one from your computer, we save its extracted text, file name, outline, a fingerprint of the file and, for a PDF from the web, its address. The file itself is covered in section 5. If you choose to have scanned pages read, the extension sends a picture of each of those pages to be turned into text; we do not keep the picture.</li>
          <li><strong>What you create:</strong> summaries, notes, highlights and the text you select, chat messages, slide decks (with any presenter name, organization name and logo you add to them), and your settings.</li>
          <li><strong>Connections and exports:</strong> if you connect Notion, an access token (stored encrypted) and your workspace name; and a history of your exports.</li>
          <li><strong>Plan and usage:</strong> your plan, billing dates, how much of each allowance you used, and technical records of AI requests (feature, model, size and cost).</li>
          <li><strong>Payments:</strong> our payment processor takes your card or wallet details; we do not receive your full card number or security code. The payment notifications it sends us can include your email address, phone number, billing address, IP address, browser details, payment method type and transaction references.</li>
          <li><strong>Product analytics:</strong> on our website, which pages you visit and a few actions such as opening pricing, with device and browser information. Our servers also record events such as signing in, creating a summary, sending a chat message or exporting, with the type of source but not its content. Signed-in events are linked to your account ID, not your name or email.</li>
          <li><strong>Errors and server logs:</strong> error reports (the error, technical details, the page or request address and your account ID) and server logs of requests, which our hosting providers may record with IP addresses.</li>
        </ul>
      </section>

      <section>
        <h2>3. What the extension can see</h2>
        <p>
          Noetix does not send us your browsing history or your YouTube watch history. It reads a page only on sites you
          allow, and sends a page’s content to us only when you use Noetix on it, as described above. On sites you have
          allowed, the extension also runs on later visits to show its selection toolbar and your saved highlights; that
          alone does not send the page to us. On YouTube watch pages it adds Noetix buttons and reads the player’s
          current time when you take a note. You can remove site access in Chrome’s extension settings at any time.
        </p>
      </section>

      <section>
        <h2>4. How we use it</h2>
        <p>
          We use your data to sign you in; to make summaries, notes, suggested questions and chat answers; to keep your
          library in sync; to export where you ask; to run plans, payments and usage limits; to send account emails such
          as the welcome and subscription messages; to answer support requests; and to keep the service secure, fix
          errors and understand how the product is used.
        </p>
      </section>

      <section>
        <h2>5. Where your PDF files are</h2>
        <ul>
          <li><strong>In your browser:</strong> a copy of a PDF you add can be kept in the browser’s storage, separately for the website and the extension. Signing out does not remove it, so remove it yourself on a shared computer. Your browser can also delete it, for example when you clear site data, so keep your own copy.</li>
          <li><strong>In the cloud:</strong> on paid plans with cloud storage, a PDF you open on the website is uploaded automatically so you can open it on your other devices. On the Free plan and the Pro trial the file stays only in your browser; its text, summaries, notes and highlights are still saved to your account.</li>
          <li><strong>If you cancel or your plan ends:</strong> files already saved to the cloud stay and you can still open them. You cannot add more beyond your plan’s allowance. Delete an item from your library to remove its file.</li>
        </ul>
      </section>

      <section>
        <h2>6. Who processes your data</h2>
        <p>We share data with these services only as needed to run Noetix:</p>
        <ul>
          <li><strong>Supabase:</strong> sign-in and database.</li>
          <li><strong>Google:</strong> sign-in. Our website and extension also load fonts from Google, and video thumbnails come from YouTube, so Google receives your IP address with those requests.</li>
          <li><strong>Railway:</strong> hosting for our servers.</li>
          <li><strong>Cloudflare:</strong> the website, cloud PDF files and incoming support email.</li>
          <li><strong>SovereignEG:</strong> AI processing. The text needed for your request (such as a transcript, page or PDF text, your question and chat context) is sent to it, for large PDFs, text used to make the document searchable, and, when you ask for scanned PDF pages to be read, pictures of those pages. SovereignEG may use the provider of the model you pick (for example Anthropic, OpenAI, Google, Meta, Mistral, Qwen or Z.ai) to produce the answer.</li>
          <li><strong>FreeTranscriptAPI:</strong> receives the ID of a YouTube video, and the caption language if one is chosen, to fetch its transcript.</li>
          <li><strong>Supadata:</strong> receives the same, only when FreeTranscriptAPI cannot return the transcript.</li>
          <li><strong>Whop:</strong> checkout, payments and subscriptions.</li>
          <li><strong>Resend:</strong> sending account emails.</li>
          <li><strong>PostHog:</strong> product analytics.</li>
          <li><strong>Sentry:</strong> error reports.</li>
          <li><strong>Notion:</strong> only if you connect it; what you export is created in your workspace.</li>
        </ul>
        <p>
          Obsidian and file exports are made on your device. These services may process data in countries other than
          yours, including in the European Union and the United Kingdom. We may also disclose data when the law requires
          it, or to protect people and the service from abuse. We do not sell your data.
        </p>
      </section>

      <section>
        <h2>7. Chrome Web Store: Limited Use</h2>
        <p>
          The use of information received by the Noetix extension adheres to the{' '}
          <a href="https://developer.chrome.com/docs/webstore/program-policies/user-data-faq" target="_blank" rel="noreferrer">Chrome Web Store User Data Policy</a>,
          including the Limited Use requirements. We use it only to provide and improve Noetix’s features. We do not
          sell it, use or transfer it for personalised or other advertising, or use it to decide creditworthiness. People
          do not read it, except with your permission, for security or abuse investigations, to comply with the law, or
          when it has been aggregated and anonymised.
        </p>
      </section>

      <section>
        <h2>8. Storage on your device</h2>
        <p>
          The extension keeps your sign-in session, settings and a cache of recent content in Chrome’s storage, and PDFs
          you upload in its own browser storage. Signing out clears your cached content and settings, not those PDF files;
          remove them in the Noetix reader, or uninstall the extension. The website keeps your sign-in session,
          preferences, layout choices, your language, PDFs you open and the name, organization and logo you use for
          slides in browser storage, and our analytics service uses cookies or similar storage.
        </p>
      </section>

      <section>
        <h2>9. How long we keep it, and deleting it</h2>
        <ul>
          <li><strong>Your library and account</strong> are kept until you delete them. Deleting a library item removes its summaries, notes, highlights and chats, and we remove its cloud file.</li>
          <li><strong>Deleting your account</strong> (at the bottom of <Link to="/preferences#danger">your settings</Link>) cancels a paid subscription and permanently removes your account, library, cloud PDF files and Notion connection from our live service. Copies may remain in backups until they expire. Pages you exported to Notion, Obsidian or files stay with you.</li>
          <li><strong>So that deleting does not reset the free allowance,</strong> we keep a scrambled (keyed hash) form of your email with how much of the free allowance you had used, until that allowance would have reset, at most about a month, and then remove it.</li>
          <li><strong>Payment records</strong> are kept after deletion for accounting, disputes and fraud prevention. They are unlinked from the deleted account, but can still contain the payment details listed in section 2.</li>
          <li><strong>Public video transcripts</strong> are also kept in a shared cache that is not linked to any user, so a video is not fetched again for each person.</li>
          <li><strong>Analytics, error reports, logs and emails</strong> are held by the services above for their retention periods, and may outlast your account.</li>
        </ul>
      </section>

      <section>
        <h2>10. Security</h2>
        <p>
          Data is sent over encrypted connections, access to your records is limited to your account, and Notion tokens
          are encrypted where we store them. No system is perfectly secure; tell us at {mail} if you find a problem.
        </p>
      </section>

      <section>
        <h2>11. Your choices and rights</h2>
        <p>
          You can view and delete your content in the library, disconnect Notion in your settings and delete your
          account. Depending on where you live, you may also have the right to ask for a copy of your data, to correct or
          delete it, or to object to or limit how we use it, including payment records and analytics. Email {mail} from
          your account address. You may also complain to your local data protection authority.
        </p>
      </section>

      <section>
        <h2>12. Changes</h2>
        <p>We will update this page when our practices change, and change the date above. We will tell you about significant changes.</p>
      </section>
    </LegalShell>
  );
}

export function RefundPage() {
  return (
    <LegalShell kicker="LEGAL" title="Refund &amp; Cancellation Policy" updated="2026-11-28">
      <section>
        <h2>1. Digital Service Delivery</h2>
        <p>
          Noetix paid plans are digital services that activate immediately upon payment confirmation, granting instant
          access to higher monthly allowances and additional AI models.
        </p>
      </section>
      <section>
        <h2>2. Cancellations</h2>
        <ul>
          <li><strong>Recurring monthly subscriptions:</strong> You can cancel at any time from your billing page. Cancellation stops future renewals while keeping your paid access active until the end of the current billing period.</li>
          <li><strong>Cloud PDF files:</strong> files you already saved stay available after you cancel or your plan ends. You cannot add more beyond your plan’s allowance.</li>
        </ul>
      </section>
      <section>
        <h2>3. Refund Eligibility</h2>
        <p>
          We offer refunds within <strong>7 days of purchase</strong> if:
        </p>
        <ul>
          <li>You experienced a verified technical issue that prevented you from using the service and our support team could not resolve it, or</li>
          <li>You were charged in error or billed twice for the same period, or</li>
          <li>You purchased by mistake and have not materially used the paid plan allowances.</li>
        </ul>
      </section>
      <section>
        <h2>4. How to Request a Refund</h2>
        <p>
          Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with your account email and payment reference
          within 7 days of the transaction. Approved refunds are processed back to the original payment method within{' '}
          <strong>5 to 10 business days</strong>, depending on your bank or wallet provider.
        </p>
      </section>
    </LegalShell>
  );
}

export function ContactPage() {
  const mail = <a href={`mailto:${SUPPORT_EMAIL}`} dir="ltr">{SUPPORT_EMAIL}</a>;
  return (
    <LegalShell kicker="SUPPORT" title={t('Contact us')} updated="2026-11-28">
      <p className="legal-lead">{t('Need help with your account, billing, or a refund request? Reach out and we will get back to you promptly.')}</p>
      <div className="contact-grid">
        <div className="contact-card">
          <span className="contact-icon"><IconChat size={18} /></span>
          <h3>{t('Email support')}</h3>
          <p>{mail}</p>
          <small>{t('For billing, technical support, and privacy inquiries.')}</small>
        </div>
        <div className="contact-card">
          <span className="contact-icon"><IconGlobe size={18} /></span>
          <h3>{t('Location')}</h3>
          <p>{t('Cairo, Egypt')}</p>
          <small>{SUPPORT_PHONE ? <>{t('Phone:')} <span dir="ltr">{SUPPORT_PHONE}</span></> : t('Operating online worldwide & in Egypt.')}</small>
        </div>
        <div className="contact-card">
          <span className="contact-icon"><IconStar size={18} /></span>
          <h3>{t('Response time')}</h3>
          <p>{t('Within 24–48 hours')}</p>
          <small>{t('Sunday through Thursday, Cairo time (EET).')}</small>
        </div>
        <div className="contact-card">
          <span className="contact-icon"><IconCheck size={18} /></span>
          <h3>{t('Billing & refunds')}</h3>
          <p><Link to="/refund">{t('View the refund policy')}</Link></p>
          <small>{t('Include your account email and receipt for faster help.')}</small>
        </div>
      </div>
    </LegalShell>
  );
}

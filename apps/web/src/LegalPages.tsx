import { Mail, MapPin, Clock, ShieldCheck } from 'lucide-react';

const SUPPORT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) || 'support@noetixhub.com';
const SUPPORT_PHONE = (import.meta.env.VITE_SUPPORT_PHONE as string | undefined) || '';

function LegalShell({ kicker, title, updated, children }: { kicker: string; title: string; updated: string; children: React.ReactNode }) {
  return (
    <main className="legal-page wrap">
      <header className="legal-head">
        <span className="section-kicker">{kicker}</span>
        <h1>{title}</h1>
        <p className="legal-updated">Last updated: {updated}</p>
      </header>
      <article className="legal-body">{children}</article>
    </main>
  );
}

export function TermsPage() {
  return (
    <LegalShell kicker="LEGAL" title="Terms of Service" updated="November 28, 2026">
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
          our <a href="/pricing">Pricing page</a>. Paid plans are billed via our authorized payment processors. Prices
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
  return (
    <LegalShell kicker="LEGAL" title="Privacy Policy" updated="November 28, 2026">
      <section>
        <h2>1. What We Collect</h2>
        <ul>
          <li><strong>Account information:</strong> Name, email address, and profile details from Google OAuth when you sign in.</li>
          <li><strong>User-saved content:</strong> Transcripts, summaries, highlights, notes, chat messages, and preferences you create inside Noetix.</li>
          <li><strong>Usage &amp; billing metadata:</strong> Plan tier, billing period dates, feature usage counts, and payment provider transaction identifiers. We never store your full card number or CVV.</li>
        </ul>
      </section>
      <section>
        <h2>2. What We Do Not Collect</h2>
        <p>
          Noetix does <strong>not</strong> track or store your general browsing history or YouTube watch history. We
          only process the specific video, web page, or PDF that you actively choose to open in the extension.
        </p>
      </section>
      <section>
        <h2>3. How We Use Your Data</h2>
        <p>
          We use your data strictly to authenticate your session, generate AI summaries and chat responses, sync your
          notes and highlights across sessions, connect optional exports (such as Notion), and manage your plan.
        </p>
      </section>
      <section>
        <h2>4. Third-Party Processors</h2>
        <p>
          We rely on trusted infrastructure providers for authentication, database hosting, AI model inference, and
          payment processing. Payment details are handled directly by our PCI-compliant payment providers.
        </p>
      </section>
      <section>
        <h2>5. Data Deletion &amp; Rights</h2>
        <p>
          You can delete your account and associated data at any time from your account preferences, or email{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> for privacy requests.
        </p>
      </section>
    </LegalShell>
  );
}

export function RefundPage() {
  return (
    <LegalShell kicker="LEGAL" title="Refund &amp; Cancellation Policy" updated="November 28, 2026">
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
          <li><strong>30-day passes (non-renewing):</strong> These plans do not auto-renew and expire automatically at the end of the 30-day period.</li>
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
  return (
    <LegalShell kicker="SUPPORT" title="Contact Us" updated="November 28, 2026">
      <p className="legal-lead">
        Need help with your account, billing, or a refund request? Reach out and we will get back to you promptly.
      </p>
      <div className="contact-grid">
        <div className="contact-card">
          <span className="contact-icon"><Mail size={18} /></span>
          <h3>Email Support</h3>
          <p><a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
          <small>For billing, technical support, and privacy inquiries.</small>
        </div>
        <div className="contact-card">
          <span className="contact-icon"><MapPin size={18} /></span>
          <h3>Location</h3>
          <p>Cairo, Egypt</p>
          {SUPPORT_PHONE && <small>Phone: {SUPPORT_PHONE}</small>}
          {!SUPPORT_PHONE && <small>Operating online worldwide &amp; in Egypt.</small>}
        </div>
        <div className="contact-card">
          <span className="contact-icon"><Clock size={18} /></span>
          <h3>Response Time</h3>
          <p>Within 24–48 hours</p>
          <small>Sunday through Thursday, Cairo time (EET).</small>
        </div>
        <div className="contact-card">
          <span className="contact-icon"><ShieldCheck size={18} /></span>
          <h3>Billing &amp; Refunds</h3>
          <p><a href="/refund">View Refund Policy</a></p>
          <small>Include your account email and receipt for faster help.</small>
        </div>
      </div>
    </LegalShell>
  );
}

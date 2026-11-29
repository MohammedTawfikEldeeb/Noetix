"""HTML and plain-text transactional email templates matching Noetix's paper-and-ink web identity."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from html import escape

from app.config.settings import settings


@dataclass(frozen=True)
class EmailMessage:
    subject: str
    html: str
    text: str


def _greeting(display_name: str | None) -> str:
    clean = (display_name or "").strip()
    return f"Hi {clean}," if clean else "Hi there,"


def _format_date(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.strftime("%B %d, %Y")


def _kicker(label: str) -> str:
    return (
        "<div style=\"margin:0 0 12px;font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;"
        "font-size:11px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#1c1c19;\">"
        "<span style=\"display:inline-block;width:8px;height:8px;border-radius:50%;background:#1f5ff3;"
        "margin-right:8px;vertical-align:middle;\"></span>"
        f"<span style=\"vertical-align:middle;\">{escape(label)}</span>"
        "</div>"
    )


def _brand_header() -> str:
    return (
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin-bottom:24px;\">"
        "<tr>"
        "<td style=\"font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;"
        "font-size:19px;font-weight:700;letter-spacing:-0.03em;color:#1c1c19;\">"
        "Noetix<span style=\"color:#1f5ff3;\">.</span>"
        "</td>"
        "<td align=\"right\" style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;color:#96938a;\">"
        "Understand more. Remember better."
        "</td>"
        "</tr>"
        "</table>"
    )


def _wrap_html(
    *,
    kicker: str,
    heading_html: str,
    body_html: str,
    cta_label: str,
    cta_url: str,
    preheader: str = "",
) -> str:
    safe_cta_label = escape(cta_label)
    safe_cta_url = escape(cta_url, quote=True)
    preheader_html = (
        f"<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;\">{escape(preheader)}</div>"
        if preheader
        else ""
    )
    return (
        "<!doctype html>"
        "<html lang=\"en\"><body style=\"margin:0;padding:0;background:#fcf9f4;"
        "font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1c1c19;\">"
        f"{preheader_html}"
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:#fcf9f4;padding:32px 16px;\">"
        "<tr><td align=\"center\">"
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"max-width:600px;background:#fffdf9;border:1px solid #e6e0d5;border-radius:14px;overflow:hidden;\">"
        "<tr><td style=\"padding:32px 32px 28px;\">"
        f"{_brand_header()}"
        f"{_kicker(kicker)}"
        f"<h1 style=\"margin:0 0 14px;font-size:24px;line-height:1.25;letter-spacing:-0.02em;font-weight:700;color:#1c1c19;\">{heading_html}</h1>"
        f"<div style=\"font-size:15px;line-height:1.65;color:#3d3c36;\">{body_html}</div>"
        "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:28px 0 0;\">"
        "<tr><td style=\"border-radius:10px;background:#1c1c19;\">"
        f"<a href=\"{safe_cta_url}\" style=\"display:inline-block;padding:13px 22px;font-size:14px;font-weight:600;"
        f"color:#fffdf9;text-decoration:none;letter-spacing:-0.01em;\">{safe_cta_label} &rarr;</a>"
        "</td></tr></table>"
        "</td></tr>"
        "<tr><td style=\"padding:18px 32px;background:#f6f1e6;border-top:1px solid #e6e0d5;\">"
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr>"
        "<td style=\"font-size:12px;color:#6c6a62;\">Noetix &middot; Understand more. Remember better.</td>"
        f"<td align=\"right\" style=\"font-size:12px;\"><a href=\"{escape(settings.web_app_base_url.rstrip('/'), quote=True)}\" "
        "style=\"color:#1f5ff3;text-decoration:none;font-weight:500;\">noetixhub.com</a></td>"
        "</tr></table>"
        "</td></tr>"
        "</table>"
        "</td></tr></table>"
        "</body></html>"
    )


def welcome_email(display_name: str | None) -> EmailMessage:
    base = settings.web_app_base_url.rstrip("/")
    library_url = f"{base}/library"
    greeting = _greeting(display_name)
    subject = "Welcome to Noetix — Your knowledge, all in one place"
    text = (
        f"{greeting}\n\n"
        "Welcome to Noetix! Turn every YouTube video, webpage, and PDF into knowledge you actually keep:\n\n"
        "1. Summary — Structured takeaways in seconds (Quick, Detailed, or Timestamped).\n"
        "2. YouTube Transcript — Full searchable transcript with clickable timestamps to jump to any moment.\n"
        "3. Highlights — Colour-coded passages saved straight from the page or PDF.\n"
        "4. Notes — Your own ideas and timestamped notes linked back to the source.\n"
        "5. Chat with Citations — Ask anything about any video, webpage, or PDF and jump straight to the exact moment or page.\n"
        "6. Library — Everything you capture stays organized and searchable in your Library, ready to revisit or export to Notion, Obsidian, or Markdown.\n\n"
        f"Check your Library: {library_url}\n\n"
        "— The Noetix Team"
    )

    body_html = (
        f"<p style=\"margin:0 0 12px;\">{escape(greeting)}</p>"
        "<p style=\"margin:0 0 22px;color:#6c6a62;\">"
        "You&rsquo;re all set. Next time you watch a YouTube video, read an article, or open a PDF, "
        "Noetix turns it into structured knowledge you can actually revisit."
        "</p>"
        # Feature 1: Summary preview card
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#f6f1e6;border:1px solid #e6e0d5;border-radius:12px;margin-bottom:12px;\">"
        "<tr><td style=\"padding:16px 18px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:6px;\">01 &middot; SUMMARY</div>"
        "<div style=\"font-size:15px;font-weight:700;color:#1c1c19;margin-bottom:6px;\">Clear takeaways in seconds</div>"
        "<div style=\"font-size:13px;line-height:1.55;color:#6c6a62;margin-bottom:10px;\">"
        "Get Quick, Detailed, or Timestamped summaries for YouTube videos, web articles, and PDFs."
        "</div>"
        "<div style=\"background:#fffdf9;border:1px solid #e6e0d5;border-radius:8px;padding:10px 12px;font-size:12px;line-height:1.5;color:#1c1c19;\">"
        "<span style=\"display:inline-block;background:#f1ece1;color:#1f5ff3;font-family:'JetBrains Mono',ui-monospace,monospace;"
        "font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px;margin-right:6px;\">04:12</span>"
        "<strong>Key insight:</strong> Active recall paired with your own highlights triples long-term retention."
        "</div>"
        "</td></tr></table>"
        # Feature 2: YouTube Transcript preview card
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#f6f1e6;border:1px solid #e6e0d5;border-radius:12px;margin-bottom:12px;\">"
        "<tr><td style=\"padding:16px 18px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:6px;\">02 &middot; YOUTUBE TRANSCRIPT</div>"
        "<div style=\"font-size:15px;font-weight:700;color:#1c1c19;margin-bottom:6px;\">Searchable transcripts with clickable timestamps</div>"
        "<div style=\"font-size:13px;line-height:1.55;color:#6c6a62;margin-bottom:10px;\">"
        "Read along with any YouTube video, search for exact phrases, and click any timestamp to jump right to that second."
        "</div>"
        "<div style=\"background:#fffdf9;border:1px solid #e6e0d5;border-radius:8px;padding:10px 12px;font-size:12px;line-height:1.65;color:#1c1c19;\">"
        "<div><span style=\"display:inline-block;background:#f1ece1;color:#1f5ff3;font-family:'JetBrains Mono',ui-monospace,monospace;"
        "font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px;margin-right:6px;\">02:18</span>"
        "Here&rsquo;s why taking notes in context beats passively rewatching lectures&hellip;</div>"
        "<div style=\"margin-top:4px;\"><span style=\"display:inline-block;background:#f1ece1;color:#1f5ff3;font-family:'JetBrains Mono',ui-monospace,monospace;"
        "font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px;margin-right:6px;\">04:12</span>"
        "Once you link each highlight back to the source, reviewing takes minutes.</div>"
        "</div>"
        "</td></tr></table>"
        # Feature 3: Highlights preview card
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#f6f1e6;border:1px solid #e6e0d5;border-radius:12px;margin-bottom:12px;\">"
        "<tr><td style=\"padding:16px 18px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:6px;\">03 &middot; HIGHLIGHTS</div>"
        "<div style=\"font-size:15px;font-weight:700;color:#1c1c19;margin-bottom:6px;\">Mark the words that matter</div>"
        "<div style=\"font-size:13px;line-height:1.55;color:#6c6a62;margin-bottom:10px;\">"
        "Highlight any passage on webpages or PDFs in colour — your highlights repaint automatically whenever you return."
        "</div>"
        "<div style=\"background:#fffdf9;border:1px solid #e6e0d5;border-radius:8px;padding:10px 12px;font-size:12px;line-height:1.6;color:#1c1c19;\">"
        "&ldquo;<span style=\"background:#ffe27a;padding:1px 4px;border-radius:3px;\">Capture ideas in context</span> "
        "so you never lose <span style=\"background:#bcd6ff;padding:1px 4px;border-radius:3px;\">where a quote came from</span>.&rdquo;"
        "</div>"
        "</td></tr></table>"
        # Feature 4: Notes preview card
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#f6f1e6;border:1px solid #e6e0d5;border-radius:12px;margin-bottom:12px;\">"
        "<tr><td style=\"padding:16px 18px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:6px;\">04 &middot; NOTES</div>"
        "<div style=\"font-size:15px;font-weight:700;color:#1c1c19;margin-bottom:6px;\">Write notes tied to the source</div>"
        "<div style=\"font-size:13px;line-height:1.55;color:#6c6a62;margin-bottom:10px;\">"
        "Jot down thoughts alongside any video, article, or PDF — and export everything cleanly to Notion, Obsidian, or Markdown."
        "</div>"
        "<div style=\"background:#fffdf9;border-left:3px solid #b5ebcb;border-top:1px solid #e6e0d5;border-right:1px solid #e6e0d5;border-bottom:1px solid #e6e0d5;"
        "border-radius:0 8px 8px 0;padding:10px 12px;font-size:12px;line-height:1.5;color:#1c1c19;\">"
        "<strong>My note:</strong> Revisit this framework before next week&rsquo;s sprint review."
        "</div>"
        "</td></tr></table>"
        # Feature 5: Chat with citations preview card
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#f6f1e6;border:1px solid #e6e0d5;border-radius:12px;margin-bottom:16px;\">"
        "<tr><td style=\"padding:16px 18px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:6px;\">05 &middot; CHAT WITH CITATIONS</div>"
        "<div style=\"font-size:15px;font-weight:700;color:#1c1c19;margin-bottom:6px;\">Ask anything about what you&rsquo;re studying</div>"
        "<div style=\"font-size:13px;line-height:1.55;color:#6c6a62;margin-bottom:10px;\">"
        "Chat directly with any YouTube video, webpage, or PDF — answers cite the exact timestamp or page so you can verify in one click."
        "</div>"
        "<div style=\"background:#fffdf9;border:1px solid #e6e0d5;border-radius:8px;padding:10px 12px;font-size:12px;line-height:1.6;color:#1c1c19;\">"
        "<div style=\"color:#6c6a62;margin-bottom:4px;\"><strong>You:</strong> What&rsquo;s the main takeaway from section 2?</div>"
        "<div><strong>Noetix:</strong> Spaced review works best when paired with your own highlights "
        "<span style=\"display:inline-block;background:#bcd6ff;color:#1c1c19;font-family:'JetBrains Mono',ui-monospace,monospace;"
        "font-size:10px;font-weight:600;padding:1px 5px;border-radius:4px;\">04:12</span> "
        "<span style=\"display:inline-block;background:#f1ece1;color:#1c1c19;font-family:'JetBrains Mono',ui-monospace,monospace;"
        "font-size:10px;font-weight:600;padding:1px 5px;border-radius:4px;\">p. 14</span></div>"
        "</div>"
        "</td></tr></table>"
        # Library callout box
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#fffdf9;border:1.5px solid #1c1c19;border-radius:12px;\">"
        "<tr><td style=\"padding:18px 20px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:6px;\">ALL SAVED IN YOUR LIBRARY</div>"
        "<div style=\"font-size:15px;font-weight:700;color:#1c1c19;margin-bottom:6px;\">Everything you capture stays in one place.</div>"
        "<div style=\"font-size:13px;line-height:1.55;color:#6c6a62;margin-bottom:12px;\">"
        "Every summary, highlight, note, and chat lives in your personal Noetix Library — synced across the browser extension and web app."
        "</div>"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;color:#1c1c19;\">"
        "<span style=\"display:inline-block;background:#ffe27a;padding:3px 8px;border-radius:6px;margin:0 6px 6px 0;font-weight:600;\">YouTube</span>"
        "<span style=\"display:inline-block;background:#bcd6ff;padding:3px 8px;border-radius:6px;margin:0 6px 6px 0;font-weight:600;\">Web Pages</span>"
        "<span style=\"display:inline-block;background:#b5ebcb;padding:3px 8px;border-radius:6px;margin:0 6px 6px 0;font-weight:600;\">PDFs</span>"
        "<span style=\"display:inline-block;background:#ffc9d9;padding:3px 8px;border-radius:6px;margin:0 0 6px 0;font-weight:600;\">Notion &amp; Obsidian</span>"
        "</div>"
        "</td></tr></table>"
    )
    heading_html = (
        "Everything you read &amp; watch, "
        "<span style=\"background:#ffe27a;padding:0 6px;border-radius:5px;\">kept in one place.</span>"
    )
    return EmailMessage(
        subject=subject,
        html=_wrap_html(
            kicker="WELCOME TO NOETIX",
            heading_html=heading_html,
            body_html=body_html,
            cta_label="Check your Library",
            cta_url=library_url,
            preheader="Summaries, highlights, and notes — all saved and searchable in your Noetix Library.",
        ),
        text=text,
    )


def subscription_activated_email(
    display_name: str | None,
    plan_name: str,
    provider: str,
    period_end: datetime | None,
) -> EmailMessage:
    base = settings.web_app_base_url.rstrip("/")
    billing_url = f"{base}/account/billing"
    greeting = _greeting(display_name)
    end_str = _format_date(period_end)
    provider_label = "Paymob" if provider == "paymob" else "Whop" if provider == "whop" else provider.title()
    billing_mode = "30-day pass (no auto-renewal)" if provider == "paymob" else "Recurring subscription"
    subject = f"Your Noetix {plan_name} plan is active"
    period_line = f"Active through {end_str}." if end_str else "Your upgraded allowances are ready right away."
    text = (
        f"{greeting}\n\n"
        f"Thank you for upgrading! Your Noetix {plan_name} plan is now active.\n\n"
        f"Plan: Noetix {plan_name}\n"
        f"Status: Active\n"
        f"Payment method: {provider_label} ({billing_mode})\n"
        f"{period_line}\n\n"
        "What's unlocked:\n"
        "- Higher summary, transcript, and chat allowances\n"
        "- Advanced & Deep AI models\n"
        "- Long PDF reading & Q&A (up to 2,000 pages)\n"
        "- Notion, Obsidian, Markdown & TXT exports\n\n"
        f"View billing & usage: {billing_url}\n\n"
        "— The Noetix Team"
    )
    period_row = (
        "<tr>"
        "<td style=\"padding:8px 0;font-size:13px;color:#6c6a62;border-top:1px solid #e6e0d5;\">Active through</td>"
        f"<td align=\"right\" style=\"padding:8px 0;font-size:13px;font-weight:600;color:#1c1c19;border-top:1px solid #e6e0d5;\">{escape(end_str)}</td>"
        "</tr>"
        if end_str
        else ""
    )
    body_html = (
        f"<p style=\"margin:0 0 12px;\">{escape(greeting)}</p>"
        f"<p style=\"margin:0 0 20px;color:#6c6a62;\">Thank you for upgrading. Your <strong>Noetix {escape(plan_name)}</strong> "
        "plan is live and your allowances have been updated immediately.</p>"
        # Receipt / Plan Summary Card
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#f6f1e6;border:1px solid #e6e0d5;border-radius:12px;margin-bottom:16px;\">"
        "<tr><td style=\"padding:18px 20px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:10px;\">PLAN RECEIPT</div>"
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\">"
        "<tr>"
        "<td style=\"padding:6px 0;font-size:13px;color:#6c6a62;\">Plan</td>"
        f"<td align=\"right\" style=\"padding:6px 0;font-size:13px;font-weight:700;color:#1c1c19;\">Noetix {escape(plan_name)}</td>"
        "</tr>"
        "<tr>"
        "<td style=\"padding:8px 0;font-size:13px;color:#6c6a62;border-top:1px solid #e6e0d5;\">Status</td>"
        "<td align=\"right\" style=\"padding:8px 0;border-top:1px solid #e6e0d5;\">"
        "<span style=\"display:inline-block;background:#b5ebcb;color:#1c1c19;font-family:'JetBrains Mono',ui-monospace,monospace;"
        "font-size:11px;font-weight:600;padding:2px 8px;border-radius:6px;\">Active</span>"
        "</td>"
        "</tr>"
        "<tr>"
        "<td style=\"padding:8px 0;font-size:13px;color:#6c6a62;border-top:1px solid #e6e0d5;\">Billed via</td>"
        f"<td align=\"right\" style=\"padding:8px 0;font-size:13px;font-weight:600;color:#1c1c19;border-top:1px solid #e6e0d5;\">{escape(provider_label)} &middot; {escape(billing_mode)}</td>"
        "</tr>"
        f"{period_row}"
        "</table>"
        "</td></tr></table>"
        # Unlocked features box
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#fffdf9;border:1.5px solid #1c1c19;border-radius:12px;\">"
        "<tr><td style=\"padding:16px 20px;\">"
        "<div style=\"font-family:'JetBrains Mono',ui-monospace,monospace;font-size:10px;font-weight:600;"
        "letter-spacing:0.06em;text-transform:uppercase;color:#1f5ff3;margin-bottom:8px;\">WHAT&rsquo;S UNLOCKED</div>"
        "<div style=\"font-size:13px;line-height:1.75;color:#1c1c19;\">"
        "&#10003;&nbsp; Higher summary, YouTube transcript, and chat allowances<br/>"
        "&#10003;&nbsp; Access to Advanced &amp; Deep AI models<br/>"
        "&#10003;&nbsp; Deep PDF reading &amp; Q&amp;A (up to 2,000 pages)<br/>"
        "&#10003;&nbsp; Expanded Notion &amp; Obsidian exports"
        "</div>"
        "</td></tr></table>"
    )
    heading_html = (
        f"Your <span style=\"background:#ffe27a;padding:0 6px;border-radius:5px;\">{escape(plan_name)} plan</span> is active."
    )
    return EmailMessage(
        subject=subject,
        html=_wrap_html(
            kicker="PAYMENT CONFIRMED",
            heading_html=heading_html,
            body_html=body_html,
            cta_label="View billing & usage",
            cta_url=billing_url,
            preheader=f"Your Noetix {plan_name} plan is active and ready to use.",
        ),
        text=text,
    )


def subscription_cancelled_email(
    display_name: str | None,
    plan_name: str,
    access_until: datetime | None,
) -> EmailMessage:
    base = settings.web_app_base_url.rstrip("/")
    billing_url = f"{base}/account/billing"
    greeting = _greeting(display_name)
    until_str = _format_date(access_until)
    subject = f"Your Noetix {plan_name} subscription update"
    access_line = (
        f"You will keep full access to your {plan_name} plan until {until_str}, after which your account will switch to the Free plan."
        if until_str
        else "Your account has switched to the Free plan. All of your saved notes, highlights, and library items remain safe."
    )
    text = (
        f"{greeting}\n\n"
        f"Your Noetix {plan_name} subscription has been cancelled.\n"
        f"{access_line}\n\n"
        f"You can renew or switch plans any time at: {billing_url}\n\n"
        "— The Noetix Team"
    )
    until_row = (
        "<tr>"
        "<td style=\"padding:8px 0;font-size:13px;color:#6c6a62;border-top:1px solid #e6e0d5;\">Access until</td>"
        f"<td align=\"right\" style=\"padding:8px 0;font-size:13px;font-weight:600;color:#1c1c19;border-top:1px solid #e6e0d5;\">{escape(until_str)}</td>"
        "</tr>"
        if until_str
        else ""
    )
    body_html = (
        f"<p style=\"margin:0 0 12px;\">{escape(greeting)}</p>"
        f"<p style=\"margin:0 0 18px;color:#6c6a62;\">Your <strong>Noetix {escape(plan_name)}</strong> subscription has been cancelled.</p>"
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        "style=\"background:#f6f1e6;border:1px solid #e6e0d5;border-radius:12px;margin-bottom:14px;\">"
        "<tr><td style=\"padding:16px 20px;\">"
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\">"
        "<tr>"
        "<td style=\"padding:4px 0;font-size:13px;color:#6c6a62;\">Plan</td>"
        f"<td align=\"right\" style=\"padding:4px 0;font-size:13px;font-weight:700;color:#1c1c19;\">Noetix {escape(plan_name)}</td>"
        "</tr>"
        "<tr>"
        "<td style=\"padding:8px 0;font-size:13px;color:#6c6a62;border-top:1px solid #e6e0d5;\">Status</td>"
        "<td align=\"right\" style=\"padding:8px 0;border-top:1px solid #e6e0d5;\">"
        "<span style=\"display:inline-block;background:#ffc9d9;color:#1c1c19;font-family:'JetBrains Mono',ui-monospace,monospace;"
        "font-size:11px;font-weight:600;padding:2px 8px;border-radius:6px;\">Cancelled</span>"
        "</td>"
        "</tr>"
        f"{until_row}"
        "</table>"
        "</td></tr></table>"
        f"<p style=\"margin:0;font-size:13px;line-height:1.6;color:#6c6a62;\">{escape(access_line)} "
        "All of your saved summaries, highlights, and notes stay safe in your Library.</p>"
    )
    return EmailMessage(
        subject=subject,
        html=_wrap_html(
            kicker="SUBSCRIPTION UPDATE",
            heading_html="Subscription cancelled",
            body_html=body_html,
            cta_label="Manage billing",
            cta_url=billing_url,
            preheader=f"Update on your Noetix {plan_name} subscription.",
        ),
        text=text,
    )

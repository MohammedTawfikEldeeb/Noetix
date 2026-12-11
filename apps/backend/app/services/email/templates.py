"""HTML and plain-text transactional emails in the look of the Noetix website (noetixhub.com).

Email clients ignore most CSS, so every style is inline and the layout is tables. The colors,
type and blue button are the website's own (apps/web-v2/src/styles/app.css, light theme).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from html import escape

from app.config.settings import settings

# The website's light theme.
BG = "#faf8f3"
SURFACE = "#ffffff"
SURFACE_2 = "#f5f2eb"
LINE = "#e9e5dc"
INK = "#1a1b1e"
INK_2 = "#3a3a40"
MUTED = "#6b6b70"
BLUE = "#1f5ff3"
BLUE_INK = "#1f4fd6"
BLUE_SOFT = "#eef3ff"
BLUE_LINE = "#bfd0fa"
GREEN_SOFT = "#e6f6ec"
GREEN_INK = "#17804a"
RED_SOFT = "#fdecee"
RED_INK = "#b42335"

FONT = "'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
DISPLAY = "'Bricolage Grotesque','Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
MONO = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"


@dataclass(frozen=True)
class EmailMessage:
    subject: str
    html: str
    text: str


def _base_url() -> str:
    return settings.web_app_base_url.rstrip("/")


def _greeting(display_name: str | None) -> str:
    clean = (display_name or "").strip()
    return f"Hi {clean}," if clean else "Hi there,"


def _format_date(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.strftime("%B %d, %Y").replace(" 0", " ")


def _plural(n: int, word: str) -> str:
    return f"{n:,} {word}" + ("" if n == 1 else "s")


# ---- building blocks ---------------------------------------------------------------------


def _pill(label: str, *, bg: str = BLUE_SOFT, color: str = BLUE_INK, border: str = BLUE_LINE) -> str:
    return (
        f"<span style=\"display:inline-block;background:{bg};color:{color};border:1px solid {border};"
        f"border-radius:999px;padding:5px 12px;font-family:{FONT};font-size:12px;font-weight:600;line-height:1;\">"
        f"{label}</span>"
    )


def _headline(text_html: str) -> str:
    """The site's display headline: heavy, tight, ending in the blue dot."""
    return (
        f"<h1 style=\"margin:18px 0 12px;font-family:{DISPLAY};font-size:34px;line-height:1.08;font-weight:800;"
        f"letter-spacing:-0.035em;color:{INK};\">{text_html}<span style=\"color:{BLUE};\">.</span></h1>"
    )


def _paragraph(text_html: str, *, muted: bool = False, margin: str = "0 0 14px") -> str:
    return (
        f"<p style=\"margin:{margin};font-family:{FONT};font-size:15px;line-height:1.65;"
        f"color:{MUTED if muted else INK_2};\">{text_html}</p>"
    )


def _label(text: str) -> str:
    return (
        f"<div style=\"margin:0 0 10px;font-family:{FONT};font-size:11px;font-weight:700;letter-spacing:0.08em;"
        f"text-transform:uppercase;color:{BLUE};\">{escape(text)}</div>"
    )


def _box(inner: str, *, bg: str = SURFACE_2, border: str = LINE, margin: str = "0 0 16px") -> str:
    return (
        f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
        f"style=\"margin:{margin};background:{bg};border:1px solid {border};border-radius:14px;\">"
        f"<tr><td style=\"padding:18px 20px;\">{inner}</td></tr></table>"
    )


def _credit_hero(amount: int, caption_html: str) -> str:
    """The big balance card: a bolt, the number, and what it is."""
    return _box(
        "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\"><tr>"
        f"<td style=\"vertical-align:middle;padding-right:14px;\">"
        f"<div style=\"width:44px;height:44px;border-radius:12px;background:{BLUE};color:#ffffff;text-align:center;"
        f"font-size:22px;line-height:44px;\">&#9889;</div></td>"
        "<td style=\"vertical-align:middle;\">"
        f"<div style=\"font-family:{DISPLAY};font-size:30px;line-height:1;font-weight:800;letter-spacing:-0.03em;color:{INK};\">"
        f"{amount:,} <span style=\"font-family:{FONT};font-size:14px;font-weight:600;letter-spacing:0;color:{MUTED};\">credits</span></div>"
        f"<div style=\"margin-top:6px;font-family:{FONT};font-size:13px;line-height:1.5;color:{MUTED};\">{caption_html}</div>"
        "</td></tr></table>",
        bg=BLUE_SOFT,
        border=BLUE_LINE,
    )


def _rows(rows: list[tuple[str, str]]) -> str:
    """Label and value rows, like a receipt. Values are HTML."""
    cells = []
    for i, (label, value_html) in enumerate(rows):
        top = "" if i == 0 else f"border-top:1px solid {LINE};"
        cells.append(
            "<tr>"
            f"<td style=\"padding:10px 0;{top}font-family:{FONT};font-size:13px;color:{MUTED};\">{escape(label)}</td>"
            f"<td align=\"right\" style=\"padding:10px 0;{top}font-family:{FONT};font-size:13px;font-weight:600;color:{INK};\">{value_html}</td>"
            "</tr>"
        )
    return f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\">{''.join(cells)}</table>"


def _status(label: str, *, ok: bool = True) -> str:
    bg, color = (GREEN_SOFT, GREEN_INK) if ok else (RED_SOFT, RED_INK)
    return (
        f"<span style=\"display:inline-block;background:{bg};color:{color};border-radius:999px;padding:3px 10px;"
        f"font-family:{FONT};font-size:12px;font-weight:700;\">{escape(label)}</span>"
    )


def _tools(items: list[tuple[str, str, str, str]]) -> str:
    """What you can do: a coloured mark, a name, one line, and what it costs."""
    rows = []
    for i, (mark, name, line, cost) in enumerate(items):
        top = "" if i == 0 else f"border-top:1px solid {LINE};"
        rows.append(
            "<tr>"
            f"<td width=\"40\" style=\"padding:12px 0;{top}vertical-align:top;\">"
            f"<div style=\"width:30px;height:30px;border-radius:9px;background:{BLUE_SOFT};color:{BLUE};text-align:center;"
            f"font-size:15px;line-height:30px;\">{mark}</div></td>"
            f"<td style=\"padding:12px 10px 12px 0;{top}vertical-align:top;\">"
            f"<div style=\"font-family:{FONT};font-size:14px;font-weight:700;color:{INK};\">{escape(name)}</div>"
            f"<div style=\"margin-top:2px;font-family:{FONT};font-size:13px;line-height:1.5;color:{MUTED};\">{escape(line)}</div></td>"
            f"<td align=\"right\" style=\"padding:12px 0;{top}vertical-align:top;white-space:nowrap;\">"
            f"<span style=\"display:inline-block;background:{SURFACE_2};border:1px solid {LINE};border-radius:999px;padding:3px 9px;"
            f"font-family:{MONO};font-size:11px;font-weight:600;color:{INK_2};\">{escape(cost)}</span></td>"
            "</tr>"
        )
    return f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\">{''.join(rows)}</table>"


def _checks(lines: list[str]) -> str:
    out = []
    for line in lines:
        out.append(
            "<tr>"
            f"<td width=\"26\" style=\"padding:5px 0;vertical-align:top;font-family:{FONT};font-size:14px;font-weight:700;color:{BLUE};\">&#10003;</td>"
            f"<td style=\"padding:5px 0;font-family:{FONT};font-size:14px;line-height:1.5;color:{INK_2};\">{escape(line)}</td>"
            "</tr>"
        )
    return f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\">{''.join(out)}</table>"


def _button(label: str, url: str) -> str:
    return (
        "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:26px 0 0;\">"
        f"<tr><td style=\"border-radius:12px;background:{BLUE};\">"
        f"<a href=\"{escape(url, quote=True)}\" style=\"display:inline-block;padding:14px 24px;font-family:{FONT};"
        f"font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;\">{escape(label)} &rarr;</a>"
        "</td></tr></table>"
    )


def _link(label: str, url: str) -> str:
    return (
        f"<a href=\"{escape(url, quote=True)}\" style=\"color:{BLUE};font-weight:600;text-decoration:none;\">"
        f"{escape(label)}</a>"
    )


def _wrap_html(*, title: str, preheader: str, body_html: str) -> str:
    base = _base_url()
    preheader_html = (
        f"<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;\">{escape(preheader)}</div>"
    )
    return (
        "<!doctype html>"
        "<html lang=\"en\"><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
        "<meta name=\"color-scheme\" content=\"light\"><meta name=\"supported-color-schemes\" content=\"light\">"
        f"<title>{escape(title)}</title>"
        "<link href=\"https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700;800&family=Inter:wght@400;600;700"
        "&family=JetBrains+Mono:wght@600&display=swap\" rel=\"stylesheet\">"
        "</head>"
        f"<body style=\"margin:0;padding:0;background:{BG};\">"
        f"{preheader_html}"
        f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:{BG};padding:36px 14px;\">"
        "<tr><td align=\"center\">"
        "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"max-width:580px;\">"
        # Wordmark above the card, as in the site's header.
        "<tr><td style=\"padding:0 6px 16px;\">"
        f"<a href=\"{escape(base, quote=True)}\" style=\"text-decoration:none;font-family:{DISPLAY};font-size:22px;font-weight:800;"
        f"letter-spacing:-0.03em;color:{INK};\">Noetix<span style=\"color:{BLUE};\">.</span></a>"
        "</td></tr>"
        # The card.
        f"<tr><td style=\"background:{SURFACE};border:1px solid {LINE};border-radius:20px;padding:34px 32px 32px;\">"
        f"{body_html}"
        "</td></tr>"
        # Footer.
        f"<tr><td style=\"padding:20px 6px 0;font-family:{FONT};font-size:12px;line-height:1.6;color:{MUTED};\">"
        "Study with anything: YouTube videos, PDFs and web pages.<br>"
        f"{_link('noetixhub.com', base)} &middot; {_link('Pricing', base + '/pricing')} &middot; "
        f"{_link('Your account', base + '/account/preferences')}"
        "</td></tr>"
        "</table>"
        "</td></tr></table>"
        "</body></html>"
    )


# ---- the emails --------------------------------------------------------------------------


def welcome_email(
    display_name: str | None,
    welcome_credits: int = 100,
    welcome_days: int = 30,
) -> EmailMessage:
    base = _base_url()
    start_url = f"{base}/youtube"
    greeting = _greeting(display_name)
    subject = f"Welcome to Noetix: {welcome_credits:,} free credits are yours" if welcome_credits > 0 else "Welcome to Noetix"

    tools = [
        ("&#9776;", "Summaries", "Clear takeaways with timestamps or page numbers you can click.", "1 credit"),
        ("&#128172;", "Ask anything", "Chat with a video, PDF or page. Every answer cites its source.", "1 credit"),
        ("&#10067;", "Quizzes", "Check what you really understood, with explanations.", "2 credits"),
        ("&#127924;", "Flashcards", "Spaced review that tells you what is due today.", "2 credits"),
        ("&#9707;", "Slides", "A full deck from what you studied. Present it or download a PPTX.", "3 credits"),
        ("&#9998;", "Notes & highlights", "Mark what matters and export it to Notion, Obsidian or Markdown.", "Free"),
    ]

    gift_html = ""
    gift_text = ""
    if welcome_credits > 0:
        gift_html = _credit_hero(
            welcome_credits,
            f"A welcome gift, free for {_plural(welcome_days, 'day')}. No card needed.",
        )
        gift_text = f"Your welcome gift: {welcome_credits:,} free credits, valid for {_plural(welcome_days, 'day')}. No card needed.\n\n"

    body_html = (
        _pill("Welcome to Noetix")
        + _headline("Study with <span style=\"color:" + BLUE + ";\">anything</span>")
        + _paragraph(escape(greeting), margin="0 0 8px")
        + _paragraph(
            "Your account is ready. Paste a YouTube link, open a PDF or a web page, and Noetix turns it into "
            "summaries, quizzes, flashcards and slides, in any of 10 languages.",
            muted=True,
            margin="0 0 22px",
        )
        + gift_html
        + _label("What your credits do")
        + _tools(tools)
        + _paragraph(
            "You always see the price on the button before you click. Everything you make is saved in your Library.",
            muted=True,
            margin="16px 0 0",
        )
        + _button("Start studying", start_url)
    )

    text = (
        f"{greeting}\n\n"
        "Welcome to Noetix. Your account is ready.\n\n"
        "Paste a YouTube link, open a PDF or a web page, and Noetix turns it into summaries, quizzes, "
        "flashcards and slides, in any of 10 languages.\n\n"
        f"{gift_text}"
        "What your credits do:\n"
        + "".join(f"- {name} ({cost}): {line}\n" for _, name, line, cost in tools)
        + "\nYou always see the price on the button before you click. Everything you make is saved in your Library.\n\n"
        f"Start studying: {start_url}\n\n"
        "The Noetix team"
    )
    return EmailMessage(
        subject=subject,
        html=_wrap_html(
            title=subject,
            preheader="Summaries, quizzes, flashcards and slides from any video, PDF or web page.",
            body_html=body_html,
        ),
        text=text,
    )


def _provider_label(provider: str) -> str:
    return {"whop": "Whop", "paymob": "Paymob"}.get(provider, provider.title())


def subscription_activated_email(
    display_name: str | None,
    plan_name: str,
    provider: str,
    period_end: datetime | None,
    monthly_credits: int | None = None,
) -> EmailMessage:
    base = _base_url()
    billing_url = f"{base}/account/billing"
    greeting = _greeting(display_name)
    end_str = _format_date(period_end)
    provider_label = _provider_label(provider)
    subject = f"You're on Noetix {plan_name}"

    rows: list[tuple[str, str]] = [
        ("Plan", f"Noetix {escape(plan_name)}"),
        ("Status", _status("Active")),
    ]
    if monthly_credits:
        rows.append(("Credits each month", f"{monthly_credits:,}"))
    if end_str:
        rows.append(("Renews on", escape(end_str)))
    rows.append(("Billed by", f"{escape(provider_label)} &middot; monthly"))

    perks = [
        f"{monthly_credits:,} credits every month, refilled on your renewal date" if monthly_credits else "A fresh credit balance every month",
        "Summaries, chat, quizzes, flashcards and slides on every source",
        "Long PDFs up to 2,000 pages, saved to every device",
        "Stronger AI models to pick from",
        "Cancel any time. You keep your plan until the end of the month you paid for.",
    ]

    hero = (
        _credit_hero(monthly_credits, "Your new monthly balance is ready to use now.")
        if monthly_credits
        else ""
    )
    body_html = (
        _pill("&#10003; Payment confirmed", bg=GREEN_SOFT, color=GREEN_INK, border="#bfe6cd")
        + _headline(f"You're on <span style=\"color:{BLUE};\">{escape(plan_name)}</span>")
        + _paragraph(escape(greeting), margin="0 0 8px")
        + _paragraph(
            f"Thank you for upgrading. Your <b style=\"color:{INK};\">Noetix {escape(plan_name)}</b> plan is active right now.",
            muted=True,
            margin="0 0 22px",
        )
        + hero
        + _box(_label("Your receipt") + _rows(rows))
        + _label("What you get")
        + _checks(perks)
        + _button("Start studying", f"{base}/youtube")
        + _paragraph(
            f"See your balance, history and invoices any time in {_link('Billing', billing_url)}.",
            muted=True,
            margin="18px 0 0",
        )
    )

    text = (
        f"{greeting}\n\n"
        f"Thank you for upgrading. Your Noetix {plan_name} plan is active right now.\n\n"
        f"Plan: Noetix {plan_name}\n"
        "Status: Active\n"
        + (f"Credits each month: {monthly_credits:,}\n" if monthly_credits else "")
        + (f"Renews on: {end_str}\n" if end_str else "")
        + f"Billed by: {provider_label}, monthly\n\n"
        "What you get:\n"
        + "".join(f"- {p}\n" for p in perks)
        + f"\nStart studying: {base}/youtube\n"
        f"Billing: {billing_url}\n\n"
        "The Noetix team"
    )
    return EmailMessage(
        subject=subject,
        html=_wrap_html(
            title=subject,
            preheader=f"Your Noetix {plan_name} plan is active and your credits are ready.",
            body_html=body_html,
        ),
        text=text,
    )


def credits_purchased_email(
    display_name: str | None,
    credits: int,
    price_usd: int | float | None = None,
) -> EmailMessage:
    base = _base_url()
    billing_url = f"{base}/account/billing"
    greeting = _greeting(display_name)
    subject = f"{credits:,} credits added to your Noetix balance"

    rows: list[tuple[str, str]] = [("Credits added", f"{credits:,}")]
    if price_usd is not None:
        rows.append(("Paid", f"${price_usd:,.2f}".replace(".00", "")))
    rows.append(("Expires", "Never"))

    body_html = (
        _pill("&#10003; Payment confirmed", bg=GREEN_SOFT, color=GREEN_INK, border="#bfe6cd")
        + _headline("Credits added")
        + _paragraph(escape(greeting), margin="0 0 8px")
        + _paragraph(
            "Thank you for your purchase. The credits are in your balance and ready to use.",
            muted=True,
            margin="0 0 22px",
        )
        + _credit_hero(credits, "Bought credits never expire. Your plan's monthly credits are used first.")
        + _box(_label("Your receipt") + _rows(rows))
        + _button("Start studying", f"{base}/youtube")
        + _paragraph(
            f"Your balance and every purchase are in {_link('Billing', billing_url)}.",
            muted=True,
            margin="18px 0 0",
        )
    )
    text = (
        f"{greeting}\n\n"
        f"Thank you for your purchase. {credits:,} credits are in your Noetix balance and ready to use.\n"
        + (f"Paid: ${price_usd:,.2f}\n".replace(".00", "") if price_usd is not None else "")
        + "Bought credits never expire. Your plan's monthly credits are used first.\n\n"
        f"Start studying: {base}/youtube\n"
        f"Billing: {billing_url}\n\n"
        "The Noetix team"
    )
    return EmailMessage(
        subject=subject,
        html=_wrap_html(title=subject, preheader=f"{credits:,} credits are ready to use. They never expire.", body_html=body_html),
        text=text,
    )


def subscription_cancelled_email(
    display_name: str | None,
    plan_name: str,
    access_until: datetime | None,
) -> EmailMessage:
    base = _base_url()
    billing_url = f"{base}/account/billing"
    greeting = _greeting(display_name)
    until_str = _format_date(access_until)
    subject = f"Your Noetix {plan_name} plan is cancelled"
    access_line = (
        f"You keep everything in {plan_name} until {until_str}. After that your account moves to the Free plan."
        if until_str
        else "Your account is now on the Free plan."
    )

    rows: list[tuple[str, str]] = [
        ("Plan", f"Noetix {escape(plan_name)}"),
        ("Status", _status("Cancelled", ok=False)),
    ]
    if until_str:
        rows.append(("Access until", escape(until_str)))

    body_html = (
        _pill("Plan update", bg=SURFACE_2, color=INK_2, border=LINE)
        + _headline("Your plan is cancelled")
        + _paragraph(escape(greeting), margin="0 0 8px")
        + _paragraph(escape(access_line), muted=True, margin="0 0 22px")
        + _box(_rows(rows))
        + _paragraph(
            "Your Library stays safe: every summary, note, quiz, flashcard set and deck is still there. "
            "Credits you bought never expire, and the Free plan refills a few credits each month.",
            muted=True,
        )
        + _button("Choose a plan", f"{base}/pricing")
        + _paragraph(f"Changed your mind? Manage everything in {_link('Billing', billing_url)}.", muted=True, margin="18px 0 0")
    )
    text = (
        f"{greeting}\n\n"
        f"Your Noetix {plan_name} plan is cancelled.\n"
        f"{access_line}\n\n"
        "Your Library stays safe: every summary, note, quiz, flashcard set and deck is still there. "
        "Credits you bought never expire, and the Free plan refills a few credits each month.\n\n"
        f"Choose a plan: {base}/pricing\n"
        f"Billing: {billing_url}\n\n"
        "The Noetix team"
    )
    return EmailMessage(
        subject=subject,
        html=_wrap_html(title=subject, preheader=f"Update on your Noetix {plan_name} plan.", body_html=body_html),
        text=text,
    )

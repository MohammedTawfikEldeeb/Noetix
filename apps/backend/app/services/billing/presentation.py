"""Turns the plan/model catalog into what a pricing page shows. Pure: no I/O.

The backend owns the wording of every limit as well as the number, so the web page, the
comparison table and the extension all render the same rows from one source and a catalog
change needs no frontend edit.
"""

from decimal import Decimal

from app.services.billing.credits import CREDIT_PACKS, PUBLIC_ACTION_CREDITS
from app.services.billing.entitlements import default_model
from app.services.billing.errors import NoModelAvailableError
from app.services.billing.fx import egp_price
from app.services.billing.quotas import QUOTA_KEYS
from app.services.billing.registry import CREDITS_KEY, TIERS, Catalog, ModelSpec, PlanSpec, Quota

PROVIDER_LABELS = {
    "openai": "OpenAI", "anthropic": "Anthropic", "google": "Google", "qwen": "Qwen",
    "meta": "Meta", "mistral": "Mistral", "glm": "GLM",
}

TIER_LABELS = {"basic": "Standard models", "advanced": "Advanced models", "deep": "Deep models"}

# `label` heads a comparison-table row; `noun` follows the number on a plan card, so it is
# already cased to read as "800 / month page & video summaries". `tier` names the models an
# allowance buys — only the scarce tiers, since listing every standard model is a wall of names.
QUOTA_COPY: dict[str, dict[str, str]] = {
    "credits": {"label": "Credits for every AI action", "noun": "credits"},
    "transcripts": {"label": "YouTube transcripts", "noun": "YouTube transcripts"},
    "highlights": {"label": "Saved highlights", "noun": "saved highlights"},
    "notes": {"label": "Saved notes (manual)", "noun": "saved notes (manual)"},
    "exports": {"label": "Exports to Notion / Obsidian", "noun": "Notion/Obsidian exports"},
    "pdf_cloud_storage_mb": {"label": "Cloud PDF storage & sync", "noun": "cloud PDF storage"},
}

FEATURE_COPY = {
    "web_pdf_reader": "Web Library & PDF Reader",
    "long_pdfs": "Long PDFs (up to 2,000 pages) & deep Q&A",
    "export_markdown": "Markdown & TXT export",
    "priority_support": "Priority support",
}

PERIOD_SUFFIX = {"day": " / day", "week": " per 7 days", "month": " / month", "total": ""}


def provider_label(provider: str) -> str:
    return PROVIDER_LABELS.get(provider, provider.capitalize())


def quota_text(quota: Quota) -> str:
    """How one cap reads on a plan card: "Unlimited", "Not included", "800 / month", "5 GB"."""
    if quota.unlimited:
        return "Unlimited"
    if not quota.included:
        return "Not included"
    if quota.key == "pdf_cloud_storage_mb" and quota.limit is not None:
        if quota.limit >= 1000 and quota.limit % 1000 == 0:
            return f"{quota.limit // 1000} GB"
        return f"{quota.limit:,} MB"
    return f"{quota.limit:,}{PERIOD_SUFFIX.get(quota.period, '')}"


def names(models: list[ModelSpec], max_shown: int = 4) -> str:
    shown = [m.display_name for m in models[:max_shown]]
    extra = len(models) - len(shown)
    return ", ".join(shown) + (f" +{extra} more" if extra > 0 else "")


def premium_models(catalog: Catalog, plan_id: str) -> list[ModelSpec]:
    """The plan's advanced and deep models, dearest first so the flagships lead a card."""
    models = [*catalog.tier_models(plan_id, "advanced"), *catalog.tier_models(plan_id, "deep")]
    return sorted(models, key=lambda m: (catalog.credits_for(m), m.pricing.output_per_million), reverse=True)


def credit_pricing() -> dict[str, object]:
    """What each action costs on a x1 model and the packs on sale, for every client to render."""
    return {
        "actions": dict(PUBLIC_ACTION_CREDITS),
        "packs": [{"id": pack.id, "credits": pack.credits, "price_usd": pack.price_usd} for pack in CREDIT_PACKS],
    }


def quota_row(catalog: Catalog, plan: PlanSpec, key: str) -> dict[str, object]:
    quota = plan.quota(key)
    copy = QUOTA_COPY.get(key, {"label": key.replace("_", " ").capitalize(), "noun": key})
    tier = copy.get("tier")
    if tier:
        models = catalog.tier_models(plan.id, tier)
        # For paid plans with many basic models, highlight the newest/strongest ones first.
        if tier == "basic" and len(models) > 4:
            models = list(reversed(models))
    else:
        models = []
    return {
        "key": key,
        "label": copy["label"],
        "noun": copy["noun"],
        "limit": quota.limit,
        "period": quota.period,
        "unlimited": quota.unlimited,
        "included": quota.included,
        "text": quota_text(quota),
        # Named so a card can say exactly which models an allowance buys, rather than "premium".
        "models": [m.display_name for m in models] if tier and quota.included else [],
        "models_text": names(models) if tier and quota.included and models else None,
    }


def build_plan_cards(catalog: Catalog, egp_per_usd: Decimal | None = None) -> list[dict[str, object]]:
    cards: list[dict[str, object]] = []
    for plan in sorted((p for p in catalog.plans.values() if p.is_active), key=lambda p: p.sort_order):
        entitled = catalog.entitled(plan.id)
        try:
            standard = default_model(catalog, plan.id)
        except NoModelAvailableError:
            standard = None
        cards.append({
            "id": plan.id,
            "name": plan.name,
            "description": plan.description,
            "badge": plan.badge,
            "price_usd_monthly": float(plan.price_usd_monthly) if plan.price_usd_monthly is not None else None,
            "price_egp_monthly": egp_price(plan.price_usd_monthly, egp_per_usd),
            "quotas": [quota_row(catalog, plan, key) for key in QUOTA_KEYS],
            "credits_monthly": plan.quota(CREDITS_KEY).limit,
            # Each model this plan reaches above the standard tier and its multiplier: one action
            # on it costs the action's price times this.
            "credit_costs": [
                {"model": m.display_name, "tier": m.tier, "credits": catalog.credits_for(m)}
                for m in premium_models(catalog, plan.id)
            ],
            # The daily ceiling on actions with standard models (fine print, every plan).
            "fair_use_daily_ai_actions": catalog.fair_use_daily_actions,
            "features": [
                {"key": key, "label": label, "included": plan.allows(key)} for key, label in FEATURE_COPY.items()
            ],
            "default_model": {"id": standard.id, "display_name": standard.display_name} if standard else None,
            "models": {
                "total": len(entitled),
                "providers": sorted({provider_label(m.provider) for m in entitled}),
                "tiers": [
                    {
                        "tier": tier,
                        "label": TIER_LABELS[tier],
                        "count": len(catalog.tier_models(plan.id, tier)),
                        "names": [m.display_name for m in catalog.tier_models(plan.id, tier)],
                    }
                    for tier in TIERS
                ],
            },
        })
    return cards

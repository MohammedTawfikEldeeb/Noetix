"""Turns the plan/model catalog into what a pricing page shows. Pure: no I/O."""

from app.services.billing.entitlements import default_model
from app.services.billing.errors import NoModelAvailableError
from app.services.billing.pricing import CREDIT_SCALE, credits_for_usage
from app.services.billing.registry import Catalog, ModelSpec
from app.services.llm.base import TokenUsage

# A reference long-video summary and chat turn, used only to translate credits into "about N summaries".
SUMMARY = TokenUsage(input_tokens=25_000, output_tokens=2_000)
CHAT_TURN = TokenUsage(input_tokens=20_000, output_tokens=700, cache_read_tokens=16_000)

PROVIDER_LABELS = {"openai": "OpenAI", "anthropic": "Anthropic", "google": "Google", "qwen": "Qwen", "meta": "Meta", "mistral": "Mistral", "glm": "GLM"}


def provider_label(provider: str) -> str:
    return PROVIDER_LABELS.get(provider, provider.capitalize())


def round_down_nice(count: float) -> int:
    """Floor to a figure that reads as an estimate: 694 -> 690, 68 -> 65, 7 -> 7."""
    whole = int(count)
    if whole >= 100:
        return whole // 10 * 10
    if whole >= 10:
        return whole // 5 * 5
    return max(whole, 0)


def _credits(catalog: Catalog, model: ModelSpec, usage: TokenUsage) -> float:
    return credits_for_usage(model.pricing, usage, catalog.rates) / CREDIT_SCALE


def _estimate(catalog: Catalog, model: ModelSpec | None, usage: TokenUsage, budget_credits: float) -> int | None:
    if model is None:
        return None
    per_request = _credits(catalog, model, usage)
    return round_down_nice(budget_credits / per_request) if per_request > 0 else None


def build_plan_cards(catalog: Catalog) -> list[dict[str, object]]:
    cards: list[dict[str, object]] = []
    seen_models: set[str] = set()
    for plan in sorted((p for p in catalog.plans.values() if p.is_active), key=lambda p: p.sort_order):
        entitled = catalog.entitled(plan.id)
        # Most capable first, so "Adds X, Y +2 more" leads with what is worth upgrading for.
        by_capability = sorted(entitled, key=lambda m: m.pricing.output_per_million, reverse=True)
        new_here = [m.display_name for m in by_capability if m.id not in seen_models]
        seen_models.update(m.id for m in entitled)
        try:
            standard = default_model(catalog, plan.id)
        except NoModelAvailableError:
            standard = None
        premium = [m for m in entitled if m.is_premium]
        cheapest_premium = min(premium, key=lambda m: _credits(catalog, m, SUMMARY), default=None)
        allowance = plan.monthly_credits / CREDIT_SCALE
        premium_budget = min(plan.premium_credit_cap / CREDIT_SCALE, allowance) if plan.premium_credit_cap is not None else allowance
        cards.append({
            "id": plan.id,
            "name": plan.name,
            "description": plan.description,
            "badge": plan.badge,
            "price_usd_monthly": float(plan.price_usd_monthly) if plan.price_usd_monthly is not None else None,
            "price_egp_monthly": float(plan.price_egp_monthly) if plan.price_egp_monthly is not None else None,
            "monthly_credits": allowance,
            "premium_credit_cap": plan.premium_credit_cap / CREDIT_SCALE if plan.premium_credit_cap is not None else None,
            "limits": {key: plan.limit(key) for key in ("highlights", "notes")},
            "features": {key: plan.allows(key) for key in ("export_obsidian", "export_notion")},
            "estimates": {
                "summaries": _estimate(catalog, standard, SUMMARY, allowance),
                "chat_messages": _estimate(catalog, standard, CHAT_TURN, allowance),
                "premium_summaries": _estimate(catalog, cheapest_premium, SUMMARY, premium_budget),
            },
            "default_model": {"id": standard.id, "display_name": standard.display_name} if standard else None,
            "models": {
                "total": len(entitled),
                "premium": len(premium),
                "providers": sorted({provider_label(m.provider) for m in entitled}),
                "new_in_this_plan": new_here,
                "premium_names": [m.display_name for m in sorted(premium, key=lambda m: m.pricing.output_per_million, reverse=True)],
            },
        })
    return cards

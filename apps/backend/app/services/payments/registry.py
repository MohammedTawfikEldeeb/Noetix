from app.config.settings import settings
from app.services.payments.base import PaymentError, PaymentProvider
from app.services.payments.paymob.provider import PaymobProvider
from app.services.payments.whop.provider import WhopProvider

# A second provider is one more entry here; nothing in services/billing changes.
PROVIDERS: dict[str, type] = {"whop": WhopProvider, "paymob": PaymobProvider}


def provider_name_for_currency(currency: str | None) -> str:
    if currency == "EGP":
        return settings.payments_provider_egp
    if currency == "USD":
        return settings.payments_provider_usd
    return settings.payments_provider


def get_provider(name: str | None = None) -> PaymentProvider:
    chosen = name or settings.payments_provider
    factory = PROVIDERS.get(chosen)
    if factory is None:
        raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
    return factory()


def recurring_providers() -> list[PaymentProvider]:
    providers: list[PaymentProvider] = []
    for factory in PROVIDERS.values():
        instance = factory()
        if getattr(instance, "supports_reconciliation", False) and (
            not hasattr(instance, "is_configured") or instance.is_configured()
        ):
            providers.append(instance)
    return providers

from app.config.settings import settings
from app.services.payments.base import PaymentError, PaymentProvider
from app.services.payments.whop.provider import WhopProvider

# A second provider is one more entry here; nothing in services/billing changes.
PROVIDERS: dict[str, type] = {"whop": WhopProvider}


def get_provider(name: str | None = None) -> PaymentProvider:
    chosen = name or settings.payments_provider
    factory = PROVIDERS.get(chosen)
    if factory is None:
        raise PaymentError("payments_not_configured", "Payments are not configured.", 503)
    return factory()

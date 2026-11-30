"""Whether a user has a renewal they can stop."""

from app.db.models import Subscription
from app.services.payments.base import PaymentError
from app.services.payments.registry import get_provider


def can_cancel_renewal(sub: Subscription | None) -> bool:
    """A recurring subscription that is still set to charge again. A period that has run out
    does not matter: while the provider may still bill it, the user must be able to stop it."""
    if sub is None or not sub.provider or not sub.provider_subscription_id:
        return False
    if sub.status not in ("active", "past_due") or sub.cancel_at_period_end:
        return False
    try:
        return get_provider(sub.provider).supports_period_end_cancel
    except PaymentError:
        return False

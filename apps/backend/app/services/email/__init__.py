from app.services.email.client import lookup_user_contact, send_email
from app.services.email.templates import (
    EmailMessage,
    subscription_activated_email,
    subscription_cancelled_email,
    welcome_email,
)

__all__ = [
    "EmailMessage",
    "lookup_user_contact",
    "send_email",
    "subscription_activated_email",
    "subscription_cancelled_email",
    "welcome_email",
]

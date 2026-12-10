from app.schemas.errors import error_payload
from app.services.billing.trial import TRIAL_PLAN_ID


class BillingError(Exception):
    """A request refused for plan or allowance reasons. Carries an HTTP status and a stable client code."""

    def __init__(self, code: str, message: str, status_code: int, **extra: object):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.extra = extra

    def payload(self) -> dict[str, object]:
        body = error_payload(self.code, self.message)
        body["error"].update(self.extra)  # type: ignore[union-attr]
        return body


class UnknownModelError(BillingError):
    def __init__(self, model_id: str):
        super().__init__("unknown_model", f"Model '{model_id}' is not available.", 400)


class ModelNotInPlanError(BillingError):
    def __init__(self, model_name: str, required_plan: str | None):
        super().__init__(
            "model_not_in_plan",
            f"{model_name} is not included in your plan.",
            403,
            required_plan=required_plan,
        )


class NoModelAvailableError(BillingError):
    def __init__(self):
        super().__init__("no_model_available", "No AI model is available right now.", 503)


class QuotaExceededError(BillingError):
    """A per-feature quota is used up: 3 summaries today, 20 chat messages this month, ...

    The client gets the key, the cap, the period and the cheapest plan that has room, so it
    can offer the right upgrade without hard-coding any plan copy.
    """

    def __init__(
        self,
        key: str,
        label: str,
        limit: int,
        period: str,
        used: int,
        required_plan: str | None,
        required_plan_name: str | None = None,
        plan_id: str | None = None,
        plan_name: str | None = None,
        resets_at: str | None = None,
        amount: int = 1,
    ):
        remaining = max(0, limit - used)
        # A weighted use (premium credits) can be refused with some allowance still left.
        message = (
            _shortfall_message(label, amount, remaining, required_plan_name)
            if amount > 1 and remaining > 0
            else _quota_message(label, limit, period, required_plan_name, plan_id)
        )
        super().__init__(
            "plan_limit_reached",
            message,
            402,
            limit=limit,
            limit_key=key,
            limit_label=label,
            period=period,
            used=used,
            amount=amount,
            required_plan=required_plan,
            required_plan_name=required_plan_name,
            plan_id=plan_id,
            plan_name=plan_name,
            resets_at=resets_at,
        )


_PERIOD_PHRASES = {
    "day": "{limit:,} {label} a day",
    "week": "{limit:,} {label} every 7 days",
    "month": "{limit:,} {label} a month",
    "total": "{limit:,} {label}",
}


def _shortfall_message(label: str, amount: int, remaining: int, required_plan_name: str | None) -> str:
    message = f"This needs {amount:,} {label} and you have {remaining:,} left."
    return f"{message} Upgrade to {required_plan_name} for more." if required_plan_name else message


def _quota_message(
    label: str, limit: int, period: str, required_plan_name: str | None, plan_id: str | None = None
) -> str:
    if limit <= 0:
        allowance = f"{label[0].upper()}{label[1:]} are not included in your plan."
    elif plan_id == TRIAL_PLAN_ID:
        # The trial's window is the trial itself: it ends on Free rather than resetting.
        allowance = f"You have used the {limit:,} {label} in your Pro trial."
    else:
        allowance = "You have used your " + _PERIOD_PHRASES.get(period, _PERIOD_PHRASES["month"]).format(
            limit=limit, label=label
        ) + "."
    return f"{allowance} Upgrade to {required_plan_name} for more." if required_plan_name else allowance


class PlanFeatureError(BillingError):
    """The plan does not include a capability (e.g. Long PDFs, Notion export)."""

    def __init__(
        self,
        feature: str,
        label: str,
        required_plan: str | None,
        required_plan_name: str | None = None,
        plan_id: str | None = None,
        plan_name: str | None = None,
    ):
        base = f"{label} is not included in your plan."
        message = f"{base} Upgrade to {required_plan_name} for access." if required_plan_name else base
        extra: dict[str, object] = {"feature": feature, "required_plan": required_plan}
        if required_plan_name is not None:
            extra["required_plan_name"] = required_plan_name
        if plan_id is not None:
            extra["plan_id"] = plan_id
        if plan_name is not None:
            extra["plan_name"] = plan_name
        super().__init__("feature_not_in_plan", message, 403, **extra)


class NotEnoughCreditsError(BillingError):
    """The balance cannot cover the action. Nothing was taken.

    The client gets what the action needs and what is left, so it can offer a credit pack or
    the cheapest plan with more credits.
    """

    def __init__(
        self,
        amount: int,
        balance: int,
        required_plan: str | None = None,
        required_plan_name: str | None = None,
        plan_id: str | None = None,
        resets_at: str | None = None,
    ):
        message = (
            f"This needs {amount:,} credits and you have {balance:,} left. Buy more credits or upgrade your plan."
            if balance > 0
            else "You have no credits left. Buy more credits or upgrade your plan."
        )
        super().__init__(
            "not_enough_credits",
            message,
            402,
            limit_key="credits",
            amount=amount,
            balance=balance,
            required_plan=required_plan,
            required_plan_name=required_plan_name,
            plan_id=plan_id,
            resets_at=resets_at,
        )

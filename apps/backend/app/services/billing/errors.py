from app.schemas.errors import error_payload


class BillingError(Exception):
    """A request refused for plan or credit reasons. Carries an HTTP status and a stable client code."""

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


class InsufficientCreditsError(BillingError):
    def __init__(self, message: str = "You have run out of credits for this period."):
        super().__init__("insufficient_credits", message, 402)


class PlanLimitError(BillingError):
    """A per-plan cap (e.g. saved highlights) is full."""

    def __init__(self, key: str, limit: int, required_plan: str | None):
        super().__init__(
            "plan_limit_reached",
            f"Your plan includes {limit:,} {key}. Upgrade to save more.",
            402,
            limit=limit,
            limit_key=key,
            required_plan=required_plan,
        )


class PlanFeatureError(BillingError):
    """The plan does not include a capability (e.g. Notion export)."""

    def __init__(self, feature: str, label: str, required_plan: str | None):
        super().__init__(
            "feature_not_in_plan",
            f"{label} is not included in your plan.",
            403,
            feature=feature,
            required_plan=required_plan,
        )


class PremiumCapReachedError(BillingError):
    def __init__(self):
        super().__init__(
            "premium_cap_reached",
            "You have used your premium-model allowance for this period. Choose a standard model.",
            402,
        )

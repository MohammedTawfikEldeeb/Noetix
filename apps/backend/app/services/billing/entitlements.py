"""Decides which model a request may use. The backend is the only authority."""

from app.services.billing.errors import ModelNotInPlanError, NoModelAvailableError, UnknownModelError
from app.services.billing.registry import Catalog, ModelSpec


def is_entitled(catalog: Catalog, plan_id: str, model_id: str) -> bool:
    model = catalog.models.get(model_id)
    return bool(model and model.is_active and model_id in catalog.plan_models.get(plan_id, frozenset()))


def default_model(catalog: Catalog, plan_id: str) -> ModelSpec:
    plan = catalog.plan(plan_id)
    if plan.default_model_id and is_entitled(catalog, plan_id, plan.default_model_id):
        return catalog.models[plan.default_model_id]
    available = catalog.entitled(plan_id)
    if not available:
        raise NoModelAvailableError()
    return available[0]


def resolve_model(
    catalog: Catalog,
    plan_id: str,
    requested: str | None = None,
    preferred: str | None = None,
) -> ModelSpec:
    """An explicit request must be valid and entitled or it is refused.

    A saved preference that is no longer usable (plan downgrade, model retired) quietly
    falls back to the plan default instead of breaking every request.
    """
    if requested:
        model = catalog.models.get(requested)
        if model is None or not model.is_active:
            raise UnknownModelError(requested)
        if not is_entitled(catalog, plan_id, requested):
            raise ModelNotInPlanError(model.display_name, catalog.required_plan(requested))
        return model
    if preferred and is_entitled(catalog, plan_id, preferred):
        return catalog.models[preferred]
    return default_model(catalog, plan_id)

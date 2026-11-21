from decimal import Decimal

import pytest

from app.services.billing.entitlements import default_model, is_entitled, resolve_model
from app.services.billing.errors import ModelNotInPlanError, NoModelAvailableError, UnknownModelError
from app.services.billing.pricing import CreditRates, ModelPricing
from app.services.billing.registry import Catalog, CatalogCache, ModelSpec, PlanSpec

PRICE = ModelPricing(input_per_million=Decimal(1), output_per_million=Decimal(2))


def model(model_id: str, *, active: bool = True, premium: bool = False, order: int = 0) -> ModelSpec:
    return ModelSpec(model_id, model_id.upper(), "qwen", model_id, None, None, None, PRICE, (), active, premium, order)


def plan(plan_id: str, order: int, default: str | None) -> PlanSpec:
    return PlanSpec(plan_id, plan_id.title(), None, 1000, None, 0, None, default, order, True)


def catalog() -> Catalog:
    return Catalog(
        models={
            "small": model("small", order=1),
            "mid": model("mid", order=2),
            "big": model("big", premium=True, order=3),
            "retired": model("retired", active=False, order=4),
        },
        plans={"free": plan("free", 0, "small"), "pro": plan("pro", 1, "mid"), "ultimate": plan("ultimate", 2, "big")},
        plan_models={
            "free": frozenset({"small"}),
            "pro": frozenset({"small", "mid", "retired"}),
            "ultimate": frozenset({"small", "mid", "big", "retired"}),
        },
        rates=CreditRates(egp_per_credit=Decimal("0.01")),
    )


def test_plan_default_is_used_when_nothing_is_requested():
    assert resolve_model(catalog(), "pro").id == "mid"


def test_explicit_model_must_be_in_the_plan_and_names_the_required_plan():
    with pytest.raises(ModelNotInPlanError) as error:
        resolve_model(catalog(), "free", requested="big")
    assert error.value.status_code == 403
    assert error.value.code == "model_not_in_plan"
    assert error.value.extra["required_plan"] == "ultimate"


def test_manually_forged_model_ids_are_rejected():
    with pytest.raises(UnknownModelError) as error:
        resolve_model(catalog(), "ultimate", requested="gpt-9000")
    assert error.value.status_code == 400


def test_disabled_models_are_unknown_even_if_linked_to_the_plan():
    with pytest.raises(UnknownModelError):
        resolve_model(catalog(), "pro", requested="retired")
    assert not is_entitled(catalog(), "pro", "retired")


def test_a_requested_model_is_authoritative_and_nothing_else_picks_the_model():
    # With no request the plan default runs, whatever a user chose in the past.
    assert resolve_model(catalog(), "ultimate").id == "big"
    assert resolve_model(catalog(), "ultimate", requested="small").id == "small"


def test_saved_preference_is_used_when_still_entitled():
    assert resolve_model(catalog(), "ultimate", preferred="big").id == "big"


def test_downgraded_user_falls_back_to_plan_default_instead_of_failing():
    assert resolve_model(catalog(), "free", preferred="big").id == "small"


def test_explicit_request_beats_preference():
    assert resolve_model(catalog(), "ultimate", requested="small", preferred="big").id == "small"


def test_missing_plan_default_falls_back_to_first_entitled_model():
    cat = catalog()
    broken = Catalog(
        models=cat.models,
        plans={**cat.plans, "pro": plan("pro", 1, "big")},
        plan_models=cat.plan_models,
        rates=cat.rates,
    )
    assert default_model(broken, "pro").id == "small"


def test_no_available_model_is_a_503():
    empty = Catalog(models={}, plans={"free": plan("free", 0, None)}, plan_models={}, rates=catalog().rates)
    with pytest.raises(NoModelAvailableError) as error:
        resolve_model(empty, "free")
    assert error.value.status_code == 503


def test_error_payload_matches_the_existing_api_error_shape():
    with pytest.raises(ModelNotInPlanError) as error:
        resolve_model(catalog(), "free", requested="mid")
    body = error.value.payload()["error"]
    assert body["code"] == "model_not_in_plan"
    assert body["required_plan"] == "pro"
    assert "message" in body


def test_unknown_plan_id_is_treated_as_free():
    assert catalog().plan("does-not-exist").id == "free"


@pytest.mark.asyncio
async def test_catalog_cache_reloads_only_after_the_ttl(monkeypatch):
    now = [0.0]
    cache = CatalogCache(ttl=60, clock=lambda: now[0])
    loads = []

    async def fake_load(session):
        loads.append(1)
        return catalog()

    monkeypatch.setattr("app.services.billing.registry.load_catalog", fake_load)
    await cache.get(None)
    now[0] = 30
    await cache.get(None)
    assert len(loads) == 1
    now[0] = 61
    await cache.get(None)
    assert len(loads) == 2
    cache.invalidate()
    await cache.get(None)
    assert len(loads) == 3

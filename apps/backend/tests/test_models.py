from sqlalchemy import CheckConstraint, ForeignKeyConstraint, UniqueConstraint

from app.db.base import Base
from app.db.models import ContentItem, Highlight, IntegrationConnection, RevokedAuthSession, TranscriptSegment, UserPreference


def test_application_data_tables_have_explicit_primary_keys():
    for name, table in Base.metadata.tables.items():
        if name == "auth.users":
            continue
        assert table.primary_key.columns, f"{name} is missing a primary key"


def test_youtube_library_constraints_are_declared():
    content_constraints = {constraint.name for constraint in ContentItem.__table__.constraints}
    assert "ck_content_items_source_type" in content_constraints
    assert "ck_content_items_source_id" in content_constraints
    assert "uq_content_items_user_source" in content_constraints
    assert any(isinstance(constraint, ForeignKeyConstraint) and "profiles.id" in str(constraint.elements[0].target_fullname)
               for constraint in ContentItem.__table__.constraints)


def test_owner_scoped_child_tables_use_composite_foreign_keys():
    for model in (TranscriptSegment, Highlight):
        assert any(isinstance(constraint, ForeignKeyConstraint) and len(constraint.elements) == 2
                   for constraint in model.__table__.constraints)


def test_integration_connection_is_unique_per_user_and_provider():
    unique_pairs = {
        tuple(column.name for column in constraint.columns)
        for constraint in IntegrationConnection.__table__.constraints
        if isinstance(constraint, UniqueConstraint)
    }
    assert ("user_id", "provider") in unique_pairs


def test_revoked_sessions_are_removed_when_account_is_deleted():
    user_fk = next(foreign_key for foreign_key in RevokedAuthSession.__table__.foreign_keys if foreign_key.parent.name == "user_id")
    assert user_fk.target_fullname == "profiles.id"
    assert user_fk.ondelete == "CASCADE"


def test_domain_checks_are_present():
    content_checks = {constraint.name for constraint in ContentItem.__table__.constraints if isinstance(constraint, CheckConstraint)}
    assert "ck_content_items_processing_status" in content_checks
    assert "ck_content_items_duration_nonnegative" in content_checks
    pref_checks = {constraint.name for constraint in UserPreference.__table__.constraints if isinstance(constraint, CheckConstraint)}
    assert "ck_user_preferences_default_tab" in pref_checks
    assert "ck_user_preferences_video_summary_type" in pref_checks
    assert "ck_user_preferences_webpage_summary_type" in pref_checks


def test_billing_tables_are_declared_with_integrity_checks():
    from app.db.models import AiModel, FeatureUsage, PlanModel, Subscription

    checks = lambda model: {c.name for c in model.__table__.constraints if isinstance(c, CheckConstraint)}  # noqa: E731
    assert "ck_ai_models_active_requires_pricing" in checks(AiModel)
    assert "ck_ai_models_tier" in checks(AiModel)
    assert "ck_feature_usage_used_non_negative" in checks(FeatureUsage)
    assert "ck_subscriptions_status" in checks(Subscription)
    assert {c.name for c in PlanModel.__table__.primary_key.columns} == {"plan_id", "model_id"}


def test_usage_is_one_row_per_user_quota_and_period():
    from app.db.models import FeatureUsage

    assert {c.name for c in FeatureUsage.__table__.primary_key.columns} == {"user_id", "key", "period_start"}


def test_webpage_summary_style_excludes_the_timestamp_breakdown():
    """A webpage has no timestamps, so "transcript" must not be selectable."""
    check = next(
        constraint for constraint in UserPreference.__table__.constraints
        if isinstance(constraint, CheckConstraint) and constraint.name == "ck_user_preferences_webpage_summary_type"
    )
    assert "transcript" not in str(check.sqltext)

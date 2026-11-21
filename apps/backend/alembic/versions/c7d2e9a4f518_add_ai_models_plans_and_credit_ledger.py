"""add AI model registry, plans, subscriptions and the credit ledger

Revision ID: c7d2e9a4f518
Revises: a1c4e77b30d9
"""
from alembic import op
import sqlalchemy as sa

revision = "c7d2e9a4f518"
down_revision = "a1c4e77b30d9"
branch_labels = None
depends_on = None

SYSTEM_CLAIM = "COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'"
CATALOG_TABLES = ("billing_settings", "ai_models", "plans", "plan_models")
# Users may read their own rows; only the system session (server code) may write.
USER_READ_TABLES = ("subscriptions", "credit_grants", "credit_ledger", "usage_events")


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    ]


def upgrade() -> None:
    op.create_table(
        "billing_settings",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("value", sa.Numeric(18, 6), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )

    op.create_table(
        "ai_models",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("display_name", sa.String(80), nullable=False),
        sa.Column("provider", sa.String(32), nullable=False),
        sa.Column("provider_model_id", sa.String(128), nullable=False),
        sa.Column("description", sa.String(240)),
        sa.Column("context_window", sa.Integer()),
        sa.Column("max_output_tokens", sa.Integer()),
        sa.Column("input_cost_per_million", sa.Numeric(14, 6), server_default=sa.text("0"), nullable=False),
        sa.Column("output_cost_per_million", sa.Numeric(14, 6), server_default=sa.text("0"), nullable=False),
        sa.Column("cache_read_cost_per_million", sa.Numeric(14, 6), server_default=sa.text("0"), nullable=False),
        sa.Column("cache_write_cost_per_million", sa.Numeric(14, 6), server_default=sa.text("0"), nullable=False),
        sa.Column("credit_multiplier", sa.Numeric(8, 3), server_default=sa.text("1"), nullable=False),
        sa.Column("capabilities", sa.JSON(), server_default=sa.text("'[]'"), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("is_premium", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        *_timestamps(),
        sa.CheckConstraint("credit_multiplier > 0", name="ck_ai_models_multiplier_positive"),
        sa.CheckConstraint(
            "input_cost_per_million >= 0 AND output_cost_per_million >= 0 "
            "AND cache_read_cost_per_million >= 0 AND cache_write_cost_per_million >= 0",
            name="ck_ai_models_costs_non_negative",
        ),
        sa.CheckConstraint(
            "NOT is_active OR (input_cost_per_million > 0 AND output_cost_per_million > 0)",
            name="ck_ai_models_active_requires_pricing",
        ),
    )

    op.create_table(
        "plans",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("name", sa.String(48), nullable=False),
        sa.Column("description", sa.String(240)),
        sa.Column("monthly_credits", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
        sa.Column("premium_credit_cap", sa.BigInteger()),
        sa.Column("rollover_max", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
        sa.Column("price_egp_monthly", sa.Numeric(12, 2)),
        sa.Column("default_model_id", sa.String(64), sa.ForeignKey("ai_models.id", ondelete="SET NULL")),
        sa.Column("sort_order", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        *_timestamps(),
        sa.CheckConstraint("monthly_credits >= 0 AND rollover_max >= 0", name="ck_plans_credits_non_negative"),
        sa.CheckConstraint("premium_credit_cap IS NULL OR premium_credit_cap >= 0", name="ck_plans_premium_cap_non_negative"),
    )

    op.create_table(
        "plan_models",
        sa.Column("plan_id", sa.String(32), sa.ForeignKey("plans.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("model_id", sa.String(64), sa.ForeignKey("ai_models.id", ondelete="CASCADE"), primary_key=True),
    )

    op.create_table(
        "subscriptions",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("profiles.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("plan_id", sa.String(32), sa.ForeignKey("plans.id"), nullable=False),
        sa.Column("status", sa.String(16), server_default=sa.text("'active'"), nullable=False),
        sa.Column("current_period_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("current_period_end", sa.DateTime(timezone=True), nullable=False),
        sa.Column("cancel_at_period_end", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("provider", sa.String(32)),
        sa.Column("provider_subscription_id", sa.String(128)),
        *_timestamps(),
        sa.CheckConstraint("status IN ('active', 'past_due', 'cancelled', 'expired')", name="ck_subscriptions_status"),
    )

    op.create_table(
        "credit_grants",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("remaining", sa.BigInteger(), nullable=False),
        sa.Column("period_start", sa.DateTime(timezone=True)),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(
            "source IN ('monthly', 'rollover', 'purchase', 'promo', 'bonus', 'adjustment')",
            name="ck_credit_grants_source",
        ),
        sa.CheckConstraint("amount > 0 AND remaining >= 0 AND remaining <= amount", name="ck_credit_grants_amounts"),
    )
    op.create_index("ix_credit_grants_user_spend", "credit_grants", ["user_id", "expires_at"])
    op.create_index(
        "uq_credit_grants_period",
        "credit_grants",
        ["user_id", "source", "period_start"],
        unique=True,
        postgresql_where=sa.text("period_start IS NOT NULL"),
    )

    op.create_table(
        "credit_ledger",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False),
        sa.Column("grant_id", sa.Uuid(), sa.ForeignKey("credit_grants.id", ondelete="SET NULL")),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("delta", sa.BigInteger(), nullable=False),
        sa.Column("request_id", sa.Uuid()),
        sa.Column("note", sa.String(240)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("kind IN ('grant', 'reserve', 'release', 'adjust', 'expire')", name="ck_credit_ledger_kind"),
    )
    op.create_index("ix_credit_ledger_user_created", "credit_ledger", ["user_id", "created_at"])
    op.create_index("ix_credit_ledger_request", "credit_ledger", ["request_id"])
    op.create_index(
        "uq_credit_ledger_request_grant_kind",
        "credit_ledger",
        ["request_id", "grant_id", "kind"],
        unique=True,
        postgresql_where=sa.text("request_id IS NOT NULL"),
    )

    op.add_column("usage_events", sa.Column("route", sa.String(32)))
    op.add_column("usage_events", sa.Column("model_id", sa.String(64)))
    op.add_column("usage_events", sa.Column("status", sa.String(16), server_default=sa.text("'completed'"), nullable=False))
    op.add_column("usage_events", sa.Column("is_premium", sa.Boolean(), server_default=sa.text("false"), nullable=False))
    for column in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"):
        op.add_column("usage_events", sa.Column(column, sa.Integer(), server_default=sa.text("0"), nullable=False))
    op.add_column("usage_events", sa.Column("provider_cost_egp", sa.Numeric(18, 8), server_default=sa.text("0"), nullable=False))
    op.add_column("usage_events", sa.Column("credits_charged", sa.BigInteger(), server_default=sa.text("0"), nullable=False))

    op.add_column("user_preferences", sa.Column("ai_model", sa.String(64)))
    op.create_foreign_key(
        "fk_user_preferences_ai_model", "user_preferences", "ai_models", ["ai_model"], ["id"], ondelete="SET NULL"
    )

    for table in (*CATALOG_TABLES, "subscriptions", "credit_grants", "credit_ledger"):
        op.execute(sa.text(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY"))

    for table in CATALOG_TABLES:
        op.execute(sa.text(f"CREATE POLICY noetix_read_{table} ON public.{table} FOR SELECT TO noetix_runtime USING (true)"))
        op.execute(sa.text(
            f"CREATE POLICY noetix_system_{table} ON public.{table} FOR ALL TO noetix_runtime "
            f"USING ({SYSTEM_CLAIM}) WITH CHECK ({SYSTEM_CLAIM})"
        ))
        op.execute(sa.text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime"))

    # usage_events was owner read/write; metering rows must not be forgeable by the user they bill.
    op.execute("DROP POLICY IF EXISTS noetix_owner_usage_events ON public.usage_events")
    for table in USER_READ_TABLES:
        op.execute(sa.text(
            f"CREATE POLICY noetix_owner_read_{table} ON public.{table} FOR SELECT TO noetix_runtime "
            f"USING ((SELECT auth.uid()) = user_id)"
        ))
        op.execute(sa.text(
            f"CREATE POLICY noetix_system_{table} ON public.{table} FOR ALL TO noetix_runtime "
            f"USING ({SYSTEM_CLAIM}) WITH CHECK ({SYSTEM_CLAIM})"
        ))
    for table in ("subscriptions", "credit_grants", "usage_events"):
        op.execute(sa.text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime"))
    op.execute("GRANT SELECT, INSERT ON public.credit_ledger TO noetix_runtime")


def downgrade() -> None:
    for table in USER_READ_TABLES:
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_owner_read_{table} ON public.{table}"))
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_system_{table} ON public.{table}"))
    op.execute(
        "CREATE POLICY noetix_owner_usage_events ON public.usage_events FOR ALL TO noetix_runtime "
        "USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)"
    )

    op.drop_constraint("fk_user_preferences_ai_model", "user_preferences", type_="foreignkey")
    op.drop_column("user_preferences", "ai_model")
    for column in (
        "credits_charged",
        "provider_cost_egp",
        "cache_write_tokens",
        "cache_read_tokens",
        "output_tokens",
        "input_tokens",
        "is_premium",
        "status",
        "model_id",
        "route",
    ):
        op.drop_column("usage_events", column)

    for table in ("credit_ledger", "credit_grants", "subscriptions", "plan_models", "plans", "ai_models", "billing_settings"):
        op.drop_table(table)

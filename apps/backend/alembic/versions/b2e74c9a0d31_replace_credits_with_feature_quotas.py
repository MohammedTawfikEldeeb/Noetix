"""replace credit metering with per-feature quotas

Plans now meter each feature by a plain count of the thing itself (summaries, chat messages,
transcripts, note drafts, saved highlights and notes) over a period, instead of a shared pool
of credits priced from model tokens. Models carry a `tier` (basic / advanced / deep) and each
tier above basic has its own per-plan allowance, because one summary costs 0.03 EGP on the
cheapest model and 16.6 EGP on the most expensive.

`credit_grants` and `credit_ledger` are dropped: they held derived billing state for a scheme
that is going away, and the downgrade recreates both.

Revision ID: b2e74c9a0d31
Revises: a7b3c5d9e1f4
"""
from alembic import op
import sqlalchemy as sa

revision = "b2e74c9a0d31"
down_revision = "a7b3c5d9e1f4"
branch_labels = None
depends_on = None

SYSTEM_CLAIM = "COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'"


def _owner_read_policies(table: str) -> None:
    """Users read their own rows; only the system session writes them."""
    op.execute(sa.text(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY"))
    op.execute(sa.text(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY"))
    op.execute(sa.text(
        f"CREATE POLICY noetix_owner_read_{table} ON public.{table} FOR SELECT TO noetix_runtime "
        f"USING ((SELECT auth.uid()) = user_id)"
    ))
    op.execute(sa.text(
        f"CREATE POLICY noetix_system_{table} ON public.{table} FOR ALL TO noetix_runtime "
        f"USING ({SYSTEM_CLAIM}) WITH CHECK ({SYSTEM_CLAIM})"
    ))
    op.execute(sa.text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime"))


def upgrade() -> None:
    op.create_table(
        "feature_usage",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("profiles.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("key", sa.String(32), primary_key=True),
        sa.Column("period_start", sa.DateTime(timezone=True), primary_key=True),
        sa.Column("used", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("used >= 0", name="ck_feature_usage_used_non_negative"),
    )
    op.create_index("ix_feature_usage_user_key", "feature_usage", ["user_id", "key"])
    _owner_read_policies("feature_usage")

    # Models: a tier replaces the premium flag and the credit multiplier.
    op.add_column("ai_models", sa.Column("tier", sa.String(16), server_default=sa.text("'basic'"), nullable=False))
    op.execute("UPDATE ai_models SET tier = CASE WHEN is_premium THEN 'advanced' ELSE 'basic' END")
    op.create_check_constraint("ck_ai_models_tier", "ai_models", "tier IN ('basic', 'advanced', 'deep')")
    op.drop_constraint("ck_ai_models_multiplier_positive", "ai_models", type_="check")
    op.drop_column("ai_models", "credit_multiplier")
    op.drop_column("ai_models", "is_premium")

    # Plans: `limits` carries every cap now, as {key: {limit, period}}. Existing rows hold the
    # old shape ({key: int}); the seed rewrites them, and anything unparseable reads as unlimited.
    op.drop_constraint("ck_plans_credits_non_negative", "plans", type_="check")
    op.drop_constraint("ck_plans_premium_cap_non_negative", "plans", type_="check")
    op.drop_column("plans", "monthly_credits")
    op.drop_column("plans", "premium_credit_cap")
    op.drop_column("plans", "rollover_max")
    op.execute("UPDATE plans SET limits = '{}'::json")

    # Usage events keep the provider cost (COGS telemetry) but record a tier, not a charge.
    op.add_column("usage_events", sa.Column("tier", sa.String(16), server_default=sa.text("'basic'"), nullable=False))
    op.execute("UPDATE usage_events SET tier = CASE WHEN is_premium THEN 'advanced' ELSE 'basic' END")
    op.drop_column("usage_events", "is_premium")
    op.drop_column("usage_events", "credits_charged")

    for table in ("credit_ledger", "credit_grants"):
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_owner_read_{table} ON public.{table}"))
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_system_{table} ON public.{table}"))
        op.drop_table(table)


def downgrade() -> None:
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
        "uq_credit_grants_period", "credit_grants", ["user_id", "source", "period_start"],
        unique=True, postgresql_where=sa.text("period_start IS NOT NULL"),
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
        "uq_credit_ledger_request_grant_kind", "credit_ledger", ["request_id", "grant_id", "kind"],
        unique=True, postgresql_where=sa.text("request_id IS NOT NULL"),
    )
    for table in ("credit_grants", "credit_ledger"):
        _owner_read_policies(table)

    op.add_column("usage_events", sa.Column("credits_charged", sa.BigInteger(), server_default=sa.text("0"), nullable=False))
    op.add_column("usage_events", sa.Column("is_premium", sa.Boolean(), server_default=sa.text("false"), nullable=False))
    op.execute("UPDATE usage_events SET is_premium = (tier <> 'basic')")
    op.drop_column("usage_events", "tier")

    op.add_column("plans", sa.Column("monthly_credits", sa.BigInteger(), server_default=sa.text("0"), nullable=False))
    op.add_column("plans", sa.Column("premium_credit_cap", sa.BigInteger()))
    op.add_column("plans", sa.Column("rollover_max", sa.BigInteger(), server_default=sa.text("0"), nullable=False))
    op.create_check_constraint(
        "ck_plans_credits_non_negative", "plans", "monthly_credits >= 0 AND rollover_max >= 0"
    )
    op.create_check_constraint(
        "ck_plans_premium_cap_non_negative", "plans", "premium_credit_cap IS NULL OR premium_credit_cap >= 0"
    )

    op.add_column("ai_models", sa.Column("is_premium", sa.Boolean(), server_default=sa.text("false"), nullable=False))
    op.add_column("ai_models", sa.Column("credit_multiplier", sa.Numeric(8, 3), server_default=sa.text("1"), nullable=False))
    op.execute("UPDATE ai_models SET is_premium = (tier <> 'basic')")
    op.create_check_constraint("ck_ai_models_multiplier_positive", "ai_models", "credit_multiplier > 0")
    op.drop_constraint("ck_ai_models_tier", "ai_models", type_="check")
    op.drop_column("ai_models", "tier")

    op.execute("DROP POLICY IF EXISTS noetix_owner_read_feature_usage ON public.feature_usage")
    op.execute("DROP POLICY IF EXISTS noetix_system_feature_usage ON public.feature_usage")
    op.drop_table("feature_usage")

"""payment provider webhook log and subscription provider fields

provider_events is the dedupe and audit trail for payment-provider webhooks: the provider's
delivery id is the primary key, so a retried delivery is recognised and never applied twice.
subscriptions gains the provider's customer id (to resolve later events) and manage URL.

Revision ID: a7b3c5d9e1f4
Revises: f6a1d3c9b5e2
"""
from alembic import op
import sqlalchemy as sa

revision = "a7b3c5d9e1f4"
down_revision = "f6a1d3c9b5e2"
branch_labels = None
depends_on = None

SYSTEM_CLAIM = "COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'"


def upgrade() -> None:
    op.add_column("subscriptions", sa.Column("provider_customer_id", sa.String(64)))
    op.add_column("subscriptions", sa.Column("provider_manage_url", sa.String(500)))
    op.create_index("ix_subscriptions_provider_customer", "subscriptions", ["provider", "provider_customer_id"])
    op.create_index("ix_subscriptions_provider_subscription", "subscriptions", ["provider", "provider_subscription_id"])

    op.create_table(
        "provider_events",
        sa.Column("provider", sa.String(32), nullable=False),
        sa.Column("id", sa.String(64), nullable=False),
        sa.Column("event_type", sa.String(64), nullable=False),
        sa.Column("provider_object_id", sa.String(128)),
        sa.Column("user_id", sa.Uuid(as_uuid=True), sa.ForeignKey("profiles.id", ondelete="SET NULL", name="fk_provider_events_user")),
        sa.Column("status", sa.String(16), nullable=False, server_default=sa.text("'received'")),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("error", sa.String(500)),
        sa.Column("received_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("provider", "id", name="pk_provider_events"),
        sa.CheckConstraint("status IN ('received', 'applied', 'ignored', 'failed')", name="ck_provider_events_status"),
    )
    op.create_index("ix_provider_events_received", "provider_events", ["received_at"])
    # Operational data: only the server (noetix_system) may touch it; no owner-read policy.
    op.execute(sa.text("ALTER TABLE public.provider_events ENABLE ROW LEVEL SECURITY"))
    op.execute(sa.text("ALTER TABLE public.provider_events FORCE ROW LEVEL SECURITY"))
    op.execute(
        sa.text(
            "CREATE POLICY noetix_system_provider_events ON public.provider_events FOR ALL TO noetix_runtime "
            f"USING ({SYSTEM_CLAIM}) WITH CHECK ({SYSTEM_CLAIM})"
        )
    )
    op.execute(sa.text("GRANT SELECT, INSERT, UPDATE ON public.provider_events TO noetix_runtime"))


def downgrade() -> None:
    op.execute(sa.text("DROP POLICY IF EXISTS noetix_system_provider_events ON public.provider_events"))
    op.drop_index("ix_provider_events_received", table_name="provider_events")
    op.drop_table("provider_events")
    op.drop_index("ix_subscriptions_provider_subscription", table_name="subscriptions")
    op.drop_index("ix_subscriptions_provider_customer", table_name="subscriptions")
    op.drop_column("subscriptions", "provider_manage_url")
    op.drop_column("subscriptions", "provider_customer_id")

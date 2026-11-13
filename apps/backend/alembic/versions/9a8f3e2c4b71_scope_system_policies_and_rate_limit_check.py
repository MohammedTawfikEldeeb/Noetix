"""scope system RLS access and constrain OTP buckets

Revision ID: 9a8f3e2c4b71
Revises: f8c9b5f0f4ab
"""
from alembic import op
import sqlalchemy as sa

revision = "9a8f3e2c4b71"
down_revision = "f8c9b5f0f4ab"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_check_constraint("ck_auth_rate_limits_positive_count", "auth_rate_limits", "request_count > 0")
    op.execute("DROP POLICY IF EXISTS noetix_runtime_oauth_states ON public.oauth_states")
    op.execute("""
        CREATE POLICY noetix_runtime_oauth_states ON public.oauth_states FOR ALL TO noetix_runtime
        USING (
            user_id = (SELECT auth.uid())
            OR COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'
        )
        WITH CHECK (
            user_id = (SELECT auth.uid())
            OR COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'
        )
    """)
    op.execute("DROP POLICY IF EXISTS noetix_runtime_revoked_auth_sessions ON public.revoked_auth_sessions")
    op.execute("""
        CREATE POLICY noetix_runtime_revoked_auth_sessions ON public.revoked_auth_sessions FOR ALL TO noetix_runtime
        USING (
            user_id = (SELECT auth.uid())
            OR COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'
        )
        WITH CHECK (
            user_id = (SELECT auth.uid())
            OR COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system'
        )
    """)
    op.execute("DROP POLICY IF EXISTS noetix_runtime_auth_rate_limits ON public.auth_rate_limits")
    op.execute("""
        CREATE POLICY noetix_runtime_auth_rate_limits ON public.auth_rate_limits FOR ALL TO noetix_runtime
        USING (COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system')
        WITH CHECK (COALESCE(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'role' = 'noetix_system')
    """)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS noetix_runtime_oauth_states ON public.oauth_states")
    op.execute("CREATE POLICY noetix_runtime_oauth_states ON public.oauth_states FOR ALL TO noetix_runtime USING (true) WITH CHECK (true)")
    op.execute("DROP POLICY IF EXISTS noetix_runtime_revoked_auth_sessions ON public.revoked_auth_sessions")
    op.execute("CREATE POLICY noetix_runtime_revoked_auth_sessions ON public.revoked_auth_sessions FOR ALL TO noetix_runtime USING (true) WITH CHECK (true)")
    op.execute("DROP POLICY IF EXISTS noetix_runtime_auth_rate_limits ON public.auth_rate_limits")
    op.execute("CREATE POLICY noetix_runtime_auth_rate_limits ON public.auth_rate_limits FOR ALL TO noetix_runtime USING (true) WITH CHECK (true)")
    op.drop_constraint("ck_auth_rate_limits_positive_count", "auth_rate_limits", type_="check")

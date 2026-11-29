"""Close the Supabase Data API: anon and authenticated get no access to the public schema.

Supabase grants every new public table, sequence and function to `anon` (the publishable key
shipped in the extension) and `authenticated` (any user token) for its REST API. Noetix never
uses that API; all access goes through the backend as `noetix_runtime`. Until now RLS alone,
with no policy for those roles, kept them out. This removes the grants as well, so one table
created or altered without RLS can never become readable or writable from the internet, and
changes the default privileges so tables created by later migrations start closed.

Revision ID: e7a3c5d1f208
Revises: d5f2c8e1a904
Create Date: 2026-11-29 13:30:00.000000
"""

from __future__ import annotations

from alembic import op

revision = "e7a3c5d1f208"
down_revision = "d5f2c8e1a904"
branch_labels = None
depends_on = None

API_ROLES = "anon, authenticated"
# SECURITY DEFINER helpers the Supabase advisor reports as callable over /rest/v1/rpc.
DEFINER_FUNCTIONS = ("create_profile_for_auth_user()", "rls_auto_enable()")


def _for_existing_functions(statement: str) -> None:
    for signature in DEFINER_FUNCTIONS:
        name = signature.split("(")[0]
        op.execute(f"""
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                           WHERE n.nspname = 'public' AND p.proname = '{name}') THEN
                    {statement.format(function=f"public.{signature}")};
                END IF;
            END $$;
        """)


def upgrade() -> None:
    op.execute(f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {API_ROLES}")
    op.execute(f"REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM {API_ROLES}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM {API_ROLES}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM {API_ROLES}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM {API_ROLES}")
    _for_existing_functions(f"REVOKE EXECUTE ON FUNCTION {{function}} FROM PUBLIC, {API_ROLES}")


def downgrade() -> None:
    # Back to Supabase's defaults.
    _for_existing_functions(f"GRANT EXECUTE ON FUNCTION {{function}} TO PUBLIC, {API_ROLES}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO {API_ROLES}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO {API_ROLES}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO {API_ROLES}")
    op.execute(f"GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO {API_ROLES}")
    op.execute(f"GRANT ALL ON ALL TABLES IN SCHEMA public TO {API_ROLES}")

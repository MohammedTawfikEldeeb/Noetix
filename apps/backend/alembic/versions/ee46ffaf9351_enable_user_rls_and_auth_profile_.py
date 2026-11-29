"""Enable RLS, create a restricted runtime role, and provision profiles.

Revision ID: ee46ffaf9351
Revises: 1589d30b9389
"""
import os

import sqlalchemy as sa
from alembic import op

revision = "ee46ffaf9351"
down_revision = "1589d30b9389"
branch_labels = None
depends_on = None

USER_TABLES = {
    "profiles": "id",
    "user_preferences": "user_id",
    "integration_connections": "user_id",
    "content_items": "user_id",
    "transcripts": "user_id",
    "transcript_segments": "user_id",
    "summaries": "user_id",
    "notes": "user_id",
    "highlights": "user_id",
    "conversations": "user_id",
    "messages": "user_id",
    "exports": "user_id",
    "usage_events": "user_id",
}
SYSTEM_TABLES = ("oauth_states", "revoked_auth_sessions")


def upgrade() -> None:
    password = os.environ.get("NOETIX_RUNTIME_DB_PASSWORD", "")
    if len(password) < 32:
        raise RuntimeError("NOETIX_RUNTIME_DB_PASSWORD must be at least 32 characters.")
    op.execute(sa.text("SELECT set_config('noetix.runtime_db_password', :password, true)").bindparams(password=password))
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noetix_runtime') THEN
                -- Roles are cluster-wide, so a re-run (downgrade/upgrade, a second database) lands
                -- here. Only the password is set: on Supabase `postgres` is not a superuser and may
                -- not restate attributes such as BYPASSRLS. A role that gained one is refused.
                IF EXISTS (
                    SELECT 1 FROM pg_roles WHERE rolname = 'noetix_runtime'
                    AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)
                ) THEN
                    RAISE EXCEPTION 'noetix_runtime exists with privileges it must not have (superuser, createdb, createrole, inherit or bypassrls)';
                END IF;
                EXECUTE format('ALTER ROLE noetix_runtime WITH LOGIN PASSWORD %L', current_setting('noetix.runtime_db_password'));
            ELSE
                EXECUTE format('CREATE ROLE noetix_runtime LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS', current_setting('noetix.runtime_db_password'));
            END IF;
        END
        $$;
    """)
    op.execute("GRANT USAGE ON SCHEMA public, auth TO noetix_runtime")
    op.execute("GRANT EXECUTE ON FUNCTION auth.uid() TO noetix_runtime")
    op.execute("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated")

    for table, owner_column in USER_TABLES.items():
        op.execute(sa.text(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY"))
        policy = f"noetix_owner_{table}"
        op.execute(sa.text(
            f"CREATE POLICY {policy} ON public.{table} FOR ALL TO noetix_runtime "
            f"USING ((SELECT auth.uid()) = {owner_column}) "
            f"WITH CHECK ((SELECT auth.uid()) = {owner_column})"
        ))
        op.execute(sa.text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime"))

    for table in SYSTEM_TABLES:
        op.execute(sa.text(f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"ALTER TABLE public.{table} FORCE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"CREATE POLICY noetix_runtime_{table} ON public.{table} FOR ALL TO noetix_runtime USING (true) WITH CHECK (true)"))
        op.execute(sa.text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON public.{table} TO noetix_runtime"))

    op.execute("""
        CREATE OR REPLACE FUNCTION public.create_profile_for_auth_user()
        RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
            INSERT INTO public.profiles (id, display_name)
            VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name'))
            ON CONFLICT (id) DO NOTHING;
            RETURN NEW;
        END;
        $$;
    """)
    op.execute("REVOKE ALL ON FUNCTION public.create_profile_for_auth_user() FROM PUBLIC")
    op.execute("""
        CREATE TRIGGER noetix_create_profile_after_signup
        AFTER INSERT ON auth.users
        FOR EACH ROW EXECUTE FUNCTION public.create_profile_for_auth_user()
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS noetix_create_profile_after_signup ON auth.users")
    op.execute("DROP FUNCTION IF EXISTS public.create_profile_for_auth_user()")
    for table in (*USER_TABLES, *SYSTEM_TABLES):
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_owner_{table} ON public.{table}"))
        op.execute(sa.text(f"DROP POLICY IF EXISTS noetix_runtime_{table} ON public.{table}"))
        op.execute(sa.text(f"ALTER TABLE public.{table} NO FORCE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"ALTER TABLE public.{table} DISABLE ROW LEVEL SECURITY"))
        op.execute(sa.text(f"REVOKE ALL ON public.{table} FROM noetix_runtime"))
    op.execute("REVOKE USAGE ON SCHEMA public, auth FROM noetix_runtime")
    op.execute("REVOKE EXECUTE ON FUNCTION auth.uid() FROM noetix_runtime")
    op.execute("""
        DO $$
        BEGIN
            DROP ROLE IF EXISTS noetix_runtime;
        EXCEPTION WHEN dependent_objects_still_exist THEN
            -- PostgreSQL roles are cluster-wide. If another database still has
            -- grants or policies for this shared role, leave it locked instead
            -- of making this database's downgrade fail.
            ALTER ROLE noetix_runtime NOLOGIN;
        END
        $$;
    """)

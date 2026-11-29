"""Database-wide guarantees, read from the catalog of the migrated schema.

Supabase exposes the `public` schema through its Data API to anyone holding the publishable key
(the `anon` role) or a user token (`authenticated`). The API never uses those roles, so they
must have no access at all; every user-owned table must be forced under RLS for the runtime
role; and deleting an account must take every row it owns with it.
"""

import pytest

from tests.integration.conftest import scalar

# Payment provider events are an audit trail kept after an account is deleted: their user_id is
# set to NULL instead (no personal data stays attached).
KEPT_AFTER_DELETION = {"provider_events"}
# Shared reference data and bookkeeping without a user owner.
NOT_USER_OWNED = {"alembic_version", "plans", "ai_models", "plan_models", "billing_settings", "oauth_states", "fx_rates", "auth_rate_limits", "payment_events", "webhook_events"}


def _rows(engine, sql: str) -> list[tuple]:
    from sqlalchemy import text

    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(text(sql))]


def test_runtime_role_cannot_bypass_rls_or_escalate(admin_engine):
    row = _rows(admin_engine, "select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit, rolcanlogin from pg_roles where rolname = 'noetix_runtime'")
    assert row == [(False, False, False, False, False, True)]


def test_supabase_api_roles_have_no_access_to_any_public_table(admin_engine):
    exposed = _rows(admin_engine, """
        select c.relname, r.rolname, p.privilege
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        cross join (values ('anon'), ('authenticated')) as r(rolname)
        cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) as p(privilege)
        where c.relkind in ('r', 'v', 'm', 'p') and has_table_privilege(r.rolname, c.oid, p.privilege)
        order by 1, 2, 3
    """)
    assert exposed == [], f"Readable or writable through the Supabase Data API: {exposed}"


def test_every_table_with_a_user_id_is_forced_under_rls_with_a_runtime_policy(admin_engine):
    unprotected = _rows(admin_engine, """
        select c.relname, c.relrowsecurity, c.relforcerowsecurity,
               exists (select 1 from pg_policy p where p.polrelid = c.oid and 'noetix_runtime'::regrole = any(p.polroles)) as has_policy
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        where c.relkind in ('r', 'p')
          and (exists (select 1 from information_schema.columns col
                       where col.table_schema = 'public' and col.table_name = c.relname and col.column_name = 'user_id')
               or c.relname = 'profiles')
          and not (c.relrowsecurity and c.relforcerowsecurity
                   and exists (select 1 from pg_policy p where p.polrelid = c.oid and 'noetix_runtime'::regrole = any(p.polroles)))
        order by 1
    """)
    assert unprotected == [], f"User data without forced RLS and a runtime policy: {unprotected}"


def test_every_user_id_foreign_key_cascades_when_the_account_is_deleted(admin_engine):
    not_cascading = _rows(admin_engine, """
        select tc.table_name, rc.delete_rule
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
        join information_schema.referential_constraints rc on rc.constraint_name = tc.constraint_name and rc.constraint_schema = tc.table_schema
        join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.constraint_schema = tc.table_schema
        where tc.table_schema = 'public' and tc.constraint_type = 'FOREIGN KEY'
          and kcu.column_name = 'user_id' and ccu.table_name = 'profiles'
          and rc.delete_rule <> 'CASCADE'
        order by 1
    """)
    not_cascading = [row for row in not_cascading if not (row[0] in KEPT_AFTER_DELETION and row[1] == "SET NULL")]
    assert not_cascading == [], f"Rows that would block or outlive account deletion: {not_cascading}"


def test_profiles_cascade_from_supabase_auth_users(admin_engine):
    assert scalar(admin_engine, """
        select rc.delete_rule from information_schema.referential_constraints rc
        join information_schema.table_constraints tc on tc.constraint_name = rc.constraint_name and tc.table_name = 'profiles'
        where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'
    """) == "CASCADE"


def test_user_id_columns_without_a_foreign_key_are_known(admin_engine):
    orphans = {row[0] for row in _rows(admin_engine, """
        select col.table_name from information_schema.columns col
        where col.table_schema = 'public' and col.column_name = 'user_id'
          and not exists (
            select 1 from information_schema.key_column_usage kcu
            join information_schema.table_constraints tc on tc.constraint_name = kcu.constraint_name and tc.constraint_type = 'FOREIGN KEY'
            where kcu.table_schema = 'public' and kcu.table_name = col.table_name and kcu.column_name = 'user_id')
    """)}
    assert orphans <= NOT_USER_OWNED, f"user_id with no foreign key (rows survive account deletion): {sorted(orphans - NOT_USER_OWNED)}"


@pytest.mark.parametrize("extension", ["vector", "pgcrypto"])
def test_extensions_production_relies_on_are_installed(admin_engine, extension):
    assert scalar(admin_engine, "select count(*) from pg_extension where extname = :name", name=extension) == 1

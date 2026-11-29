from __future__ import annotations

import os
import subprocess
import sys
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url


def _sync_url(value: str):
    url = make_url(value)
    driver = "postgresql+psycopg" if url.drivername.startswith("postgresql") else url.drivername
    return url.set(drivername=driver)


def test_clean_database_upgrade_downgrade_and_reupgrade():
    admin_value = os.getenv("TEST_ADMIN_DATABASE_URL")
    if not admin_value:
        pytest.skip("Set TEST_ADMIN_DATABASE_URL to run the migration round-trip test.")
    admin_url = _sync_url(admin_value)
    database_name = f"noetix_migration_test_{uuid4().hex[:12]}"
    engine = create_engine(admin_url)
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        connection.exec_driver_sql(f'CREATE DATABASE "{database_name}"')
    migration_url = admin_url.set(database=database_name)
    migration_engine = create_engine(migration_url)
    try:
        with migration_engine.begin() as connection:
            connection.exec_driver_sql("CREATE SCHEMA auth")
            connection.exec_driver_sql("CREATE TABLE auth.users (id uuid PRIMARY KEY, raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb)")
            connection.exec_driver_sql("CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$")
            connection.exec_driver_sql("GRANT USAGE ON SCHEMA auth TO PUBLIC")
            connection.exec_driver_sql("GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC")
        with engine.begin() as connection:
            connection.exec_driver_sql("""
                DO $$ BEGIN
                    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
                    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
                END $$;
            """)
        backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(__file__)))
        env = os.environ.copy()
        env["MIGRATION_DATABASE_URL"] = migration_url.render_as_string(hide_password=False)
        env["NOETIX_RUNTIME_DB_PASSWORD"] = env.get("NOETIX_RUNTIME_DB_PASSWORD", "migration-round-trip-runtime-password-123456789")
        for command in (("upgrade", "head"), ("downgrade", "base"), ("upgrade", "head"), ("check",)):
            subprocess.run([sys.executable, "-m", "alembic", *command], cwd=backend_dir, env=env, check=True, capture_output=True, text=True)
    finally:
        migration_engine.dispose()
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{database_name}" WITH (FORCE)'))
        engine.dispose()

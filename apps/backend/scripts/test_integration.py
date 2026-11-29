"""Run the integration tests against the local Supabase PostgreSQL container.

    uv run python scripts/test_integration.py            # start the DB if needed, migrate, test
    uv run python scripts/test_integration.py -k chat    # extra arguments go to pytest
    uv run python scripts/test_integration.py --down     # also stop the container afterwards

The container (docker-compose.test.yml) keeps its data in tmpfs, so a restart starts clean.
Only 127.0.0.1 is ever targeted; this script cannot touch Supabase Cloud.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
COMPOSE = ["docker", "compose", "-f", str(BACKEND / "docker-compose.test.yml")]
PORT = 54329
RUNTIME_PASSWORD = "local-integration-runtime-password-0123456789"
ADMIN_URL = f"postgresql+psycopg://postgres:postgres@127.0.0.1:{PORT}/postgres"
RUNTIME_URL = f"postgresql+asyncpg://noetix_runtime:{RUNTIME_PASSWORD}@127.0.0.1:{PORT}/postgres"


def run(command: list[str], env: dict[str, str] | None = None) -> None:
    print("$", " ".join(command), flush=True)
    subprocess.run(command, cwd=BACKEND, env=env, check=True)


def main() -> int:
    args = [arg for arg in sys.argv[1:] if arg != "--down"]
    stop_after = "--down" in sys.argv[1:]

    run([*COMPOSE, "up", "-d", "--wait"])
    env = {
        **os.environ,
        # Every variable the app or alembic would otherwise read from .env (which points at the
        # cloud project) is set explicitly to the local container.
        "MIGRATION_DATABASE_URL": ADMIN_URL,
        "DATABASE_URL": RUNTIME_URL,
        "TEST_ADMIN_DATABASE_URL": ADMIN_URL,
        "TEST_DATABASE_URL": RUNTIME_URL,
        # Roles are cluster-wide: every migration run must agree on this password.
        "NOETIX_RUNTIME_DB_PASSWORD": RUNTIME_PASSWORD,
        "NOETIX_ENV": "development",
    }
    try:
        run([sys.executable, "-m", "alembic", "upgrade", "head"], env)
        result = subprocess.run([sys.executable, "-m", "pytest", "tests/integration", "-q", *args], cwd=BACKEND, env=env)
        return result.returncode
    finally:
        if stop_after:
            run([*COMPOSE, "down"])


if __name__ == "__main__":
    raise SystemExit(main())

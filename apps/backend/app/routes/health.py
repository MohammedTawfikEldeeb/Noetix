import asyncio
import logging

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.db.session import get_system_session
from app.services.billing.registry import catalog_cache

logger = logging.getLogger(__name__)
router = APIRouter(tags=["health"])


@router.get("/health")
async def health() -> dict[str, str]:
    """Zero-dependency liveness probe for container/hosting restarts."""
    return {"status": "ok"}


async def _check_readiness() -> None:
    async with get_system_session() as session:
        await session.execute(text("SELECT 1"))
        await catalog_cache.get(session)


@router.get("/health/ready")
async def health_ready():
    """Deep readiness probe checking Postgres connectivity and the billing catalog."""
    try:
        await asyncio.wait_for(_check_readiness(), timeout=2.0)
    except Exception:
        logger.warning("health.readiness_failed", exc_info=True)
        return JSONResponse(status_code=503, content={"status": "degraded", "db": "error"})
    return {"status": "ok", "db": "ok"}

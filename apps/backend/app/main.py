import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.auth.security import warm_jwks
from app.config.settings import production_config_problems, settings
from app.db.session import dispose_engine, get_system_session
from app.observability.logging import RequestIdMiddleware, configure_logging
from app.observability.sentry import init_sentry
from app.routes import api_router
from app.services.analytics import init_analytics, shutdown_analytics
from app.services.billing.errors import BillingError
from app.services.billing.registry import catalog_cache, catalog_problems, load_catalog
from app.services.maintenance import start_maintenance
from app.utils.body_limit import BodySizeLimitMiddleware
from app.utils.http import close_shared_clients


async def _require_seeded_catalog() -> None:
    async with get_system_session() as session:
        problems = catalog_problems(await load_catalog(session))
    if problems:
        raise RuntimeError(
            "Billing catalog is not seeded (" + "; ".join(problems) + "). "
            "Run `python -m app.services.billing.seed` after migrating."
        )


async def _warm_startup(warm_db: bool) -> None:
    """Warm JWKS, DB connection pool, and billing catalog in the background without blocking startup."""
    try:
        tasks = [warm_jwks()]
        if warm_db:
            async def _warm_catalog() -> None:
                async with get_system_session() as session:
                    await catalog_cache.get(session)
            tasks.append(_warm_catalog())
        await asyncio.gather(*tasks, return_exceptions=True)
    except asyncio.CancelledError:
        raise
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_analytics()
    if settings.is_production:
        problems = production_config_problems(settings)
        if problems:
            raise RuntimeError("Production configuration is incomplete: " + "; ".join(problems) + ".")
        # Fail the deploy rather than serve unlimited quotas from an unseeded catalog.
        await _require_seeded_catalog()
    run_jobs = settings.run_maintenance_jobs if settings.run_maintenance_jobs is not None else settings.is_production
    jobs = start_maintenance() if run_jobs else []
    warmup = asyncio.create_task(_warm_startup(warm_db=bool(settings.database_url) and not settings.is_production))
    yield
    warmup.cancel()
    for job in jobs:
        job.cancel()
    await asyncio.gather(warmup, *jobs, return_exceptions=True)
    shutdown_analytics()
    await close_shared_clients()
    await dispose_engine()


configure_logging()
init_sentry()
docs = {} if not settings.is_production else {"docs_url": None, "redoc_url": None, "openapi_url": None}
app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan, **docs)
# Added before CORS so CORS stays outermost and a 413 still carries CORS headers.
app.add_middleware(RequestIdMiddleware)
app.add_middleware(BodySizeLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=settings.cors_origins,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Noetix-Model"],
)
app.include_router(api_router, prefix=settings.api_prefix)


@app.exception_handler(BillingError)
async def billing_error_handler(_: Request, error: BillingError) -> JSONResponse:
    return JSONResponse(status_code=error.status_code, content=error.payload())

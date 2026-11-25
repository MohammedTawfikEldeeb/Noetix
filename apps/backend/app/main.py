import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config.settings import settings
from app.db.session import dispose_engine, get_system_session
from app.routes import api_router
from app.services.billing.errors import BillingError
from app.services.billing.registry import catalog_problems, load_catalog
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


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.is_production:
        # Fail the deploy rather than serve unlimited quotas from an unseeded catalog.
        await _require_seeded_catalog()
    run_jobs = settings.run_maintenance_jobs if settings.run_maintenance_jobs is not None else settings.is_production
    jobs = start_maintenance() if run_jobs else []
    yield
    for job in jobs:
        job.cancel()
    await asyncio.gather(*jobs, return_exceptions=True)
    await close_shared_clients()
    await dispose_engine()


docs = {} if not settings.is_production else {"docs_url": None, "redoc_url": None, "openapi_url": None}
app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan, **docs)
# Added before CORS so CORS stays outermost and a 413 still carries CORS headers.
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

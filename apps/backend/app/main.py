from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config.settings import settings
from app.routes import api_router
from app.services.billing.errors import BillingError
from app.utils.http import close_shared_clients


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    await close_shared_clients()


docs = {} if not settings.is_production else {"docs_url": None, "redoc_url": None, "openapi_url": None}
app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan, **docs)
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

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, HttpUrl

app = FastAPI(title="Noetix API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"chrome-extension://.*",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


class ProcessRequest(BaseModel):
    source_type: str
    url: HttpUrl
    language: str | None = None


@app.get("/api/v1/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/v1/content/process", status_code=501)
def process_content(_: ProcessRequest) -> dict[str, object]:
    return {
        "error": {
            "code": "NOT_IMPLEMENTED",
            "message": "Content extraction is planned for Phase 2.",
            "retryable": False,
            "request_id": None,
        }
    }

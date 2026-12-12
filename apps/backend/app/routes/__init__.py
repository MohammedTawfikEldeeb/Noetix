from fastapi import APIRouter

from app.routes.content import router as content_router
from app.routes.health import router as health_router
from app.routes.highlights import router as highlights_router
from app.routes.notes import router as notes_router
from app.routes.transcripts import router as transcript_router
from app.routes.summaries import router as summary_router
from app.routes.exports import router as exports_router
from app.routes.auth import router as auth_router
from app.routes.chat import router as chat_router
from app.routes.integrations import router as integrations_router
from app.routes.billing import router as billing_router
from app.routes.payments import router as payments_router
from app.routes.decks import router as decks_router
from app.routes.quizzes import router as quizzes_router
from app.routes.flashcards import router as flashcards_router
from app.routes.study_jobs import router as study_jobs_router
from app.routes.whiteboard import router as whiteboard_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(content_router)
api_router.include_router(notes_router)
api_router.include_router(highlights_router)
api_router.include_router(transcript_router)
api_router.include_router(summary_router)
api_router.include_router(exports_router)
api_router.include_router(auth_router)
api_router.include_router(chat_router)
api_router.include_router(integrations_router)
api_router.include_router(billing_router)
api_router.include_router(payments_router)
api_router.include_router(decks_router)
api_router.include_router(quizzes_router)
api_router.include_router(flashcards_router)
api_router.include_router(study_jobs_router)
api_router.include_router(whiteboard_router)

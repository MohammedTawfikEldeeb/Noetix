"""Text embeddings for retrieval (multilingual-e5-large on the SovereignEG gateway).

e5 models are trained with role prefixes: stored text is embedded as `passage: …` and a
search as `query: …`. Leaving them out noticeably hurts ranking, so callers go through
`embed_passages` / `embed_query` rather than the provider directly.
"""

from __future__ import annotations

import asyncio
import logging
import uuid

from app.config.settings import settings
from app.db.models import EMBEDDING_DIMENSIONS, UsageEvent
from app.db.session import get_system_session
from app.services.llm.budget import truncate_to_tokens
from app.services.llm.factory import get_llm_provider

logger = logging.getLogger(__name__)

# e5-large reads at most 512 tokens; our estimate is coarse, so leave headroom for the prefix.
MAX_INPUT_TOKENS = 480
BATCH_SIZE = 64
MAX_CONCURRENT_BATCHES = 2


def embedding_model() -> str:
    return settings.sovereigneg_embedding_model


async def _embed(inputs: list[str]) -> tuple[list[list[float]], int]:
    provider = get_llm_provider()
    batches = [inputs[start:start + BATCH_SIZE] for start in range(0, len(inputs), BATCH_SIZE)]
    semaphore = asyncio.Semaphore(MAX_CONCURRENT_BATCHES)

    async def run(batch: list[str]) -> tuple[list[list[float]], int]:
        async with semaphore:
            return await provider.embed(batch, model=embedding_model())

    results = await asyncio.gather(*(run(batch) for batch in batches))
    vectors = [vector for batch_vectors, _ in results for vector in batch_vectors]
    for vector in vectors[:1]:
        if len(vector) != EMBEDDING_DIMENSIONS:
            raise ValueError(f"Embedding model returned {len(vector)} dimensions, expected {EMBEDDING_DIMENSIONS}.")
    return vectors, sum(tokens for _, tokens in results)


async def embed_passages(texts: list[str]) -> tuple[list[list[float]], int]:
    """Vectors for stored chunks, plus the tokens the provider billed."""
    return await _embed([f"passage: {truncate_to_tokens(text, MAX_INPUT_TOKENS)}" for text in texts])


async def embed_query(text: str) -> list[float]:
    vectors, _ = await _embed([f"query: {truncate_to_tokens(text, MAX_INPUT_TOKENS)}"])
    return vectors[0]


async def record_embedding_usage(user_id: uuid.UUID, route: str, tokens: int) -> None:
    """Log embedding spend for cost visibility. It does not consume any plan quota."""
    if tokens <= 0:
        return
    try:
        async with get_system_session(user_id) as session:
            session.add(UsageEvent(
                user_id=user_id,
                event_type="embedding",
                request_id=uuid.uuid4(),
                route=route,
                model_id=embedding_model(),
                status="completed",
                input_tokens=tokens,
            ))
    except Exception:
        logger.exception("embeddings.usage_record_failed", extra={"user_id": str(user_id)})


def vector_literal(vector: list[float]) -> str:
    """pgvector's text form. Sent as text and cast in SQL, so asyncpg needs no vector codec.

    SQL must name the type and operators as `extensions.vector` / `OPERATOR(extensions.<=>)`:
    the pooler keeps server connections open for a long time, and one opened before the
    role's search_path was changed cannot resolve the bare names.
    """
    return "[" + ",".join(f"{value:.7g}" for value in vector) + "]"

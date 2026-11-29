import json
import logging
from contextlib import aclosing
from typing import Any, AsyncIterator

logger = logging.getLogger(__name__)

STREAM_FAILED_MESSAGE = "Something went wrong on our side. Please try again."


def sse_event(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def guarded_stream(events: AsyncIterator[str]) -> AsyncIterator[str]:
    """Ends a stream with an `error` event instead of a dropped connection.

    Routes turn the failures they expect (billing, provider, validation) into their own error
    events. Anything else (a database blip, a bug) would otherwise surface in the client as a
    bare network error once the 200 header is already sent. It is logged with its traceback,
    which also reports it to Sentry. Cancellation is a BaseException and passes through.
    """
    async with aclosing(events) as stream:
        try:
            async for item in stream:
                yield item
        except Exception:
            logger.exception("sse.stream_failed")
            yield sse_event({"type": "error", "code": "STREAM_FAILED", "message": STREAM_FAILED_MESSAGE, "retryable": True, "request_id": None})

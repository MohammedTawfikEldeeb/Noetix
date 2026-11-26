"""Reject oversized request bodies before they are buffered and parsed.

Schema limits run only after the whole body is in memory, so without this a client could
send hundreds of megabytes to any JSON route. Both a declared Content-Length and the bytes
actually streamed (chunked uploads declare none) are checked.
"""

from starlette.types import ASGIApp, Message, Receive, Scope, Send

# The largest legitimate body is a transcript import: 2M characters, up to ~4 MB of UTF-8
# for Arabic, plus per-segment JSON overhead.
MAX_BODY_BYTES = 8 * 1024 * 1024
# A PDF's extracted text: up to 3M characters (6+ MB of UTF-8 for Arabic) plus JSON overhead.
PATH_LIMITS = {"/content/pdf": 16 * 1024 * 1024}


class _TooLarge(Exception):
    pass


class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp, max_bytes: int = MAX_BODY_BYTES, path_limits: dict[str, int] | None = None):
        self.app = app
        self.max_bytes = max_bytes
        self.path_limits = PATH_LIMITS if path_limits is None else path_limits

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        max_bytes = self.path_limits.get(scope.get("path", ""), self.max_bytes)
        declared = dict(scope.get("headers") or []).get(b"content-length")
        if declared is not None and (not declared.isdigit() or int(declared) > max_bytes):
            await _reject(send)
            return

        received = 0
        response_started = False

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > max_bytes:
                    raise _TooLarge
            return message

        async def tracking_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracking_send)
        except _TooLarge:
            if not response_started:
                await _reject(send)


async def _reject(send: Send) -> None:
    body = b'{"detail":"Request body is too large."}'
    await send({
        "type": "http.response.start",
        "status": 413,
        "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
    })
    await send({"type": "http.response.body", "body": body})

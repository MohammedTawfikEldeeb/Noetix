"""Process-wide HTTP clients for the hot outbound paths (LLM, transcripts, Notion).

Creating an `httpx.AsyncClient` per request throws away the connection pool, so every call
pays a fresh TCP + TLS handshake. These clients are created on first use, reused for the life
of the process, and closed on application shutdown.
"""

import httpx

_clients: dict[str, httpx.AsyncClient] = {}


def shared_client(name: str, *, timeout: httpx.Timeout) -> httpx.AsyncClient:
    """The pooled client for one upstream service. `timeout` applies when it is first created."""
    client = _clients.get(name)
    if client is None or client.is_closed:
        client = httpx.AsyncClient(
            timeout=timeout,
            follow_redirects=False,
            limits=httpx.Limits(max_connections=100, max_keepalive_connections=20, keepalive_expiry=30),
        )
        _clients[name] = client
    return client


async def close_shared_clients() -> None:
    clients = list(_clients.values())
    _clients.clear()
    for client in clients:
        await client.aclose()

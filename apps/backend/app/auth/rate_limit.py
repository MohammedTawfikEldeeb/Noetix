from __future__ import annotations

import ipaddress
import logging
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException, Request
from sqlalchemy import case, delete, or_, update
from sqlalchemy.dialects.postgresql import insert

from app.auth.security import session_hash
from app.config.settings import settings
from app.db.models import AuthRateLimit
from app.db.session import get_system_session
from app.services.billing.errors import BillingError

logger = logging.getLogger(__name__)
_warned_untrusted_forwarding = False


async def _consume(session, bucket: str, maximum: int, window: timedelta, now: datetime) -> bool:
    """Count one hit against a fixed window. Returns True when the limit is exceeded."""
    expired = AuthRateLimit.window_started_at <= now - window
    statement = insert(AuthRateLimit).values(
        bucket_hash=session_hash(bucket),
        window_started_at=now,
        request_count=1,
        expires_at=now + window,
    ).on_conflict_do_update(
        index_elements=[AuthRateLimit.bucket_hash],
        set_={
            "window_started_at": case((expired, now), else_=AuthRateLimit.window_started_at),
            "request_count": case((expired, 1), else_=AuthRateLimit.request_count + 1),
            "expires_at": case((expired, now + window), else_=AuthRateLimit.expires_at),
        },
        where=or_(expired, AuthRateLimit.request_count < maximum),
    ).returning(AuthRateLimit.request_count)
    count = await session.scalar(statement)
    return count is None or count > maximum


def _normalize_ip(raw: str) -> str:
    """Normalise an address into a stable rate-limit key.

    IPv6 clients control an entire /64 and rotate the host suffix (RFC 8981 privacy extensions)
    daily, so bucketing by the full address would hand out a fresh guest try every day. Folding
    IPv6 to its /64 network closes that hole; IPv4-mapped IPv6 addresses (::ffff:1.2.3.4) unwrap
    to their IPv4 address so dual-stack sockets share one bucket.
    """
    value = raw.strip()
    if not value:
        return "unknown"
    try:
        addr = ipaddress.ip_address(value)
    except ValueError:
        return value
    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None:
            return str(addr.ipv4_mapped)
        return str(ipaddress.IPv6Network((addr, 64), strict=False))
    return str(addr)


def client_ip(request: Request) -> str:
    """The caller's IP (or IPv6 /64 prefix) for per-IP limits.

    Behind `trusted_proxy_hops` proxies, the real client is the address the outermost trusted
    proxy appended to X-Forwarded-For — counted from the right, because anything to its left was
    written by the client and can be forged. With no proxies configured the socket address is
    the only trustworthy value.
    """
    hops = settings.trusted_proxy_hops
    if not hops and settings.is_production and request.headers.get("x-forwarded-for"):
        _warn_untrusted_forwarding()
    if hops:
        forwarded = [part.strip() for part in request.headers.get("x-forwarded-for", "").split(",") if part.strip()]
        if len(forwarded) >= hops:
            return _normalize_ip(forwarded[-hops])
    return _normalize_ip(request.client.host) if request.client else "unknown"


def _warn_untrusted_forwarding() -> None:
    """A proxy is forwarding to us but none is trusted, so every guest shares the proxy's IP
    and one guest's use spends everyone's per-IP allowance. Said once per process."""
    global _warned_untrusted_forwarding
    if not _warned_untrusted_forwarding:
        _warned_untrusted_forwarding = True
        logger.warning(
            "rate_limit.untrusted_forwarding: requests carry X-Forwarded-For but TRUSTED_PROXY_HOPS is 0; "
            "per-IP guest limits are being counted against the proxy address. Set it to the number of proxies."
        )


async def _limit(bucket: str, maximum: int, window: timedelta, detail: str) -> None:
    now = datetime.now(UTC)
    async with get_system_session() as session:
        exceeded = await _consume(session, bucket, maximum, window, now)
    if exceeded:
        raise HTTPException(status_code=429, detail=detail)


# What a guest gets before signing in (sign-in is free): one video's transcript, one summary
# (webpage or video), one AI note and two chat messages. Highlights and the one manual note never
# reach the server, so the extension counts those. Everything is pinned to the client IP for
# GUEST_TRIAL_WINDOW, so clearing the extension's storage or opening a private window does not
# hand out another try.
GUEST_TRIAL_WINDOW = timedelta(days=30)
GUEST_TRIAL_VIDEOS = 1
GUEST_SUMMARY_LIMIT = 1
GUEST_NOTE_DRAFT_LIMIT = 1
GUEST_CHAT_LIMIT = 2
# Suggested questions for the trial video.
GUEST_QUESTIONS_LIMIT = 5
# Bookkeeping ceiling for the per-(IP, video) marker; only its existence matters.
_SEEN_MARKER_MAX = 1_000_000

SIGN_IN_REQUIRED = "sign_in_required"
SIGN_IN_MESSAGE = "You've used your free try. Sign in to keep using Noetix; it's free."

# Suggested questions spend no plan quota at the basic tier, so they get their own ceiling.
USER_QUESTIONS_LIMIT = 60
USER_QUESTIONS_WINDOW = timedelta(hours=1)

# Each connect creates a Supabase session; normal use needs one per browser. Attempts the
# extension then fails to complete are counted too, so leave room to retry while fixing it.
EXTENSION_CONNECT_LIMIT = 30
EXTENSION_CONNECT_WINDOW = timedelta(hours=1)


def sign_in_required(message: str = SIGN_IN_MESSAGE) -> BillingError:
    """The refusal every guest limit raises, with a stable code the extension turns into its
    sign-in prompt. Kept at HTTP 429 (not 403) so older extension builds that only match 429
    on signed-out refusals still show their sign-in button alongside `error.message`."""
    return BillingError(SIGN_IN_REQUIRED, message, 429)


def _seen_bucket(request: Request, video_id: str) -> str:
    return f"guest-video:ip:{client_ip(request)}:{video_id}"


async def _seen(session, bucket: str, now: datetime) -> bool:
    row = await session.get(AuthRateLimit, session_hash(bucket))
    return row is not None and row.expires_at > now


async def claim_guest_video(request: Request, video_id: str) -> None:
    """Let a guest use `video_id` only if it is their one trial video.

    The first video an IP opens becomes its trial video; opening it again is free (the panel
    reloads it often). Any other video, cached or not, is refused with `sign_in_required`.
    One transaction: a refused claim records nothing.
    """
    now = datetime.now(UTC)
    bucket = _seen_bucket(request, video_id)
    async with get_system_session() as session:
        if await _seen(session, bucket, now):
            return
        if await _consume(session, f"guest-videos:ip:{client_ip(request)}", GUEST_TRIAL_VIDEOS, GUEST_TRIAL_WINDOW, now):
            raise sign_in_required()
        await _consume(session, bucket, _SEEN_MARKER_MAX, GUEST_TRIAL_WINDOW, now)


async def require_guest_video(request: Request, video_id: str) -> None:
    """Refuse guest AI work on any video other than the IP's trial video."""
    now = datetime.now(UTC)
    async with get_system_session() as session:
        if not await _seen(session, _seen_bucket(request, video_id), now):
            raise sign_in_required()


_GUEST_ALLOWANCES = {
    "questions": ("questions", GUEST_QUESTIONS_LIMIT, SIGN_IN_MESSAGE),
    "chat": ("chat", GUEST_CHAT_LIMIT, "You've used your free chat messages. Sign in to keep chatting; it's free."),
    "note_draft": ("note-draft", GUEST_NOTE_DRAFT_LIMIT, "You've used your free AI note. Sign in to draft more; it's free."),
    "summary": ("summary", GUEST_SUMMARY_LIMIT, "You've used your free summary. Sign in to summarize more; it's free."),
}


async def limit_guest_ai(request: Request, route: str) -> str:
    """Spend one of a guest's uses, or refuse. Returns the bucket, for `refund_guest_ai`.

    Any route without its own allowance (the summaries) shares the summary one, so a new guest
    route is limited by default rather than free.
    """
    kind, maximum, message = _GUEST_ALLOWANCES.get(route, _GUEST_ALLOWANCES["summary"])
    bucket = f"guest-{kind}:ip:{client_ip(request)}"
    async with get_system_session() as session:
        exceeded = await _consume(session, bucket, maximum, GUEST_TRIAL_WINDOW, datetime.now(UTC))
    if exceeded:
        raise sign_in_required(message)
    return bucket


async def refund_guest_ai(bucket: str) -> None:
    """Give back a use the model produced nothing for: a failure must not cost the free try."""
    key = session_hash(bucket)
    async with get_system_session() as session:
        # A row cannot hold zero (ck_auth_rate_limits_positive_count): giving back the last use
        # removes it. The delete locks the row, so a concurrent hit lands before or after both.
        removed = await session.execute(
            delete(AuthRateLimit).where(AuthRateLimit.bucket_hash == key, AuthRateLimit.request_count <= 1)
        )
        if not removed.rowcount:
            await session.execute(
                update(AuthRateLimit)
                .where(AuthRateLimit.bucket_hash == key, AuthRateLimit.request_count > 1)
                .values(request_count=AuthRateLimit.request_count - 1)
            )


async def limit_user_questions(user_id) -> None:
    """Caps unmetered suggested-question calls per signed-in user."""
    await _limit(f"user-questions:{user_id}", USER_QUESTIONS_LIMIT, USER_QUESTIONS_WINDOW,
                 "Too many question suggestions. Try again later.")


async def limit_extension_connects(user_id) -> None:
    """Caps how often an account can create a new extension session."""
    await _limit(f"extension-connect:{user_id}", EXTENSION_CONNECT_LIMIT, EXTENSION_CONNECT_WINDOW,
                 "Too many extension sign-in attempts. Try again later.")

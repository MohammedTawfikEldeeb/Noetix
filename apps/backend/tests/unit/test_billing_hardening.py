"""Guest limits, the guest import, row-quota locking, early renewal, stream refunds, upkeep jobs."""

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.auth import rate_limit
from app.auth.security import AuthenticatedUser, get_current_user
from app.db.models import Subscription
from app.main import app
from app.routes import content as content_routes
from app.services import maintenance
from app.services.billing import quotas as quota_module
from app.services.billing.errors import BillingError, QuotaExceededError
from app.services.billing.metering import ReleaseIfUnstarted
from app.services.billing.registry import CatalogCache
from app.services.billing.subscriptions import EventType, SubscriptionEvent
from app.services.payments.base import ResolvedEvent
from app.services.payments.webhooks import superseded_membership
from tests.billing_factories import catalog

NOW = datetime(2026, 11, 25, 12, tzinfo=timezone.utc)
USER = AuthenticatedUser(id=uuid4(), claims={}, access_token="t")


# --- Guest limits ---------------------------------------------------------------------------

class TrialSession:
    """In-memory stand-in for auth_rate_limits, enough for the guest-trial functions."""

    def __init__(self, store):
        self.store = store

    async def get(self, _model, bucket_hash):
        return self.store.get(bucket_hash)


def _trial(monkeypatch):
    store: dict[str, SimpleNamespace] = {}

    @asynccontextmanager
    async def system_session(_acting_for=None):
        snapshot = {key: SimpleNamespace(**vars(row)) for key, row in store.items()}
        try:
            yield TrialSession(store)
        except BaseException:
            store.clear()
            store.update(snapshot)  # a refused claim rolls back, like the real transaction
            raise

    async def consume(session, bucket, maximum, window, now):
        key = rate_limit.session_hash(bucket)
        row = store.get(key)
        if row is None or row.expires_at <= now:
            store[key] = SimpleNamespace(request_count=1, expires_at=now + window)
            return False
        if row.request_count >= maximum:
            return True
        row.request_count += 1
        return False

    monkeypatch.setattr(rate_limit, "get_system_session", system_session)
    monkeypatch.setattr(rate_limit, "_consume", consume)
    return store


def _guest(ip="1.2.3.4"):
    return SimpleNamespace(headers={}, client=SimpleNamespace(host=ip))


@pytest.mark.guest_trial
@pytest.mark.asyncio
async def test_a_guest_gets_one_video_then_must_sign_in(monkeypatch):
    _trial(monkeypatch)
    guest = _guest()
    await rate_limit.claim_guest_video(guest, "video_one__")
    await rate_limit.claim_guest_video(guest, "video_one__")  # reopening the trial video is free
    await rate_limit.require_guest_video(guest, "video_one__")
    with pytest.raises(BillingError) as refused:
        await rate_limit.claim_guest_video(guest, "video_two__")
    assert (refused.value.code, refused.value.status_code) == ("sign_in_required", 429)
    # The refused video was not recorded, so it cannot be summarised either.
    with pytest.raises(BillingError):
        await rate_limit.require_guest_video(guest, "video_two__")
    await rate_limit.claim_guest_video(guest, "video_one__")  # the trial video still works
    # Another IP gets its own try.
    await rate_limit.claim_guest_video(_guest("5.6.7.8"), "video_two__")


@pytest.mark.guest_trial
@pytest.mark.asyncio
async def test_guest_ai_is_a_couple_of_attempts_on_the_trial_video(monkeypatch):
    _trial(monkeypatch)
    guest = _guest()
    for _ in range(rate_limit.GUEST_SUMMARY_LIMIT):
        await rate_limit.limit_guest_ai(guest, "video_summary")
    with pytest.raises(BillingError) as refused:
        await rate_limit.limit_guest_ai(guest, "video_summary")
    assert refused.value.code == "sign_in_required"
    await rate_limit.limit_guest_ai(guest, "questions")  # questions have their own small bucket


def test_the_guest_trial_is_one_video_and_lasts_long_enough_to_mean_sign_in():
    assert rate_limit.GUEST_TRIAL_VIDEOS == 1
    assert rate_limit.GUEST_SUMMARY_LIMIT <= 2
    assert rate_limit.GUEST_TRIAL_WINDOW >= timedelta(days=30)


# --- Guest import ---------------------------------------------------------------------------

class ImportQuotas:
    def __init__(self, handoff_left: bool, refuse: str | None = None):
        self.handoff_left = handoff_left
        self.refuse = refuse
        self.consumed: list[str] = []

    async def claim_once(self, key):
        assert key == content_routes.GUEST_IMPORT_KEY
        left, self.handoff_left = self.handoff_left, False
        return left

    async def consume(self, key, amount=1):
        if key == self.refuse:
            raise QuotaExceededError(key=key, label=key, limit=1, period="month", used=1, required_plan=None)
        self.consumed.append(key)


class ImportSession:
    def __init__(self, existing_id=None, summary_text=None):
        self.executed: list[str] = []
        self.added: list[object] = []
        self.existing_id = existing_id
        self.summary = SimpleNamespace(summary_text=summary_text) if summary_text else None
        self._scalars = iter([existing_id] + ([self.summary] if existing_id else []) + [0])

    async def execute(self, statement, params=None):
        self.executed.append(str(statement))

    async def scalar(self, _statement):
        return next(self._scalars)

    def add(self, row):
        self.added.append(row)


def _import_client(monkeypatch, session: ImportSession, quotas: ImportQuotas, has_transcript: bool):
    saved: list[str] = []

    @asynccontextmanager
    async def system_session(_user_id=None):
        yield session

    async def quotas_for(_session, _user_id):
        return quotas

    async def transcript_for_content(_session, _content_id, _user_id):
        return (object(), [object()]) if has_transcript else (None, [])

    async def upsert(_session, _user_id, _video_id, **_):
        return session.existing_id or uuid4()

    async def save(_session, **_):
        saved.append("transcript")

    async def cached(_video_id, allow_stale=False):
        return None

    monkeypatch.setattr(content_routes, "get_system_session", system_session)
    monkeypatch.setattr(content_routes, "quotas_for", quotas_for)
    monkeypatch.setattr(content_routes, "transcript_for_content", transcript_for_content)
    monkeypatch.setattr(content_routes, "upsert_youtube_content", upsert)
    monkeypatch.setattr(content_routes, "save_transcript", save)
    monkeypatch.setattr(content_routes, "read_cached_transcript", cached)
    app.dependency_overrides[get_current_user] = lambda: USER
    return TestClient(app), saved


BODY = {
    "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "title": "Guest video",
    "transcript": [{"text": "Guest segment", "start_seconds": 0}],
    "summary": "A guest summary.",
}


@pytest.fixture(autouse=True)
def _clear_overrides():
    yield
    app.dependency_overrides.clear()


def test_the_first_guest_import_into_an_account_is_free(monkeypatch):
    session, quotas = ImportSession(), ImportQuotas(handoff_left=True)
    client, saved = _import_client(monkeypatch, session, quotas, has_transcript=False)
    assert client.post("/api/v1/content/import", json=BODY).status_code == 200
    assert quotas.consumed == [] and saved == ["transcript"] and len(session.added) == 1
    assert any("pg_advisory_xact_lock" in sql for sql in session.executed)


def test_later_imports_spend_a_transcript_and_a_summary_like_the_work_they_stand_for(monkeypatch):
    session, quotas = ImportSession(), ImportQuotas(handoff_left=False)
    client, saved = _import_client(monkeypatch, session, quotas, has_transcript=False)
    assert client.post("/api/v1/content/import", json=BODY).status_code == 200
    assert quotas.consumed == ["transcripts", "basic_summaries"] and saved == ["transcript"]


def test_an_import_with_no_quota_left_is_refused_and_saves_nothing(monkeypatch):
    session, quotas = ImportSession(), ImportQuotas(handoff_left=False, refuse="transcripts")
    client, saved = _import_client(monkeypatch, session, quotas, has_transcript=False)
    response = client.post("/api/v1/content/import", json=BODY)
    assert response.status_code in (402, 403, 429) and saved == [] and session.added == []


def test_re_importing_what_the_account_already_has_costs_nothing_and_keeps_the_hand_off(monkeypatch):
    session = ImportSession(existing_id=uuid4(), summary_text=BODY["summary"])
    quotas = ImportQuotas(handoff_left=True)
    client, saved = _import_client(monkeypatch, session, quotas, has_transcript=True)
    assert client.post("/api/v1/content/import", json=BODY).status_code == 200
    assert quotas.consumed == [] and quotas.handoff_left and saved == [] and session.added == []


# --- Row-counted quotas ---------------------------------------------------------------------

@pytest.mark.asyncio
async def test_row_quotas_take_a_per_user_lock_before_counting(monkeypatch):
    order: list[str] = []

    class Session:
        async def execute(self, statement, params=None):
            order.append("lock" if "pg_advisory_xact_lock" in str(statement) else "other")
            assert params["key"] == f"rows:{USER.id}:notes"

    class FakeQuotas:
        async def used(self, key):
            order.append("count")
            return 3

        async def check_rows(self, key, used):
            order.append(f"check:{used}")

    async def quotas_for(_session, _user_id):
        return FakeQuotas()

    monkeypatch.setattr(quota_module, "quotas_for", quotas_for)
    await quota_module.enforce_rows(Session(), USER.id, "notes")
    assert order == ["lock", "count", "check:3"]


# --- Early renewal --------------------------------------------------------------------------

def _stored(membership="mem_old", status="active", ends_in=timedelta(days=20)):
    return Subscription(
        user_id=USER.id, plan_id="starter", status=status, provider="whop", provider_subscription_id=membership,
        current_period_start=NOW - timedelta(days=10), current_period_end=NOW + ends_in,
    )


def _event(kind=EventType.CREATED, membership="mem_new"):
    return ResolvedEvent(
        SubscriptionEvent(kind, plan_id="pro", period_start=NOW, period_end=NOW + timedelta(days=30),
                          provider="whop", provider_subscription_id=membership),
        USER.id,
    )


def test_a_new_membership_bought_while_the_old_one_runs_supersedes_it():
    assert superseded_membership(_stored(), "whop", _event(), NOW) == "mem_old"
    assert superseded_membership(_stored(), "whop", _event(EventType.RENEWED), NOW) == "mem_old"


@pytest.mark.parametrize(
    "sub, event",
    [
        (None, _event()),
        (_stored("mem_new"), _event()),  # the same membership renewing
        (_stored(status="expired"), _event()),  # nothing left to cancel
        (_stored(ends_in=timedelta(days=-1)), _event()),
        (_stored(), _event(EventType.CANCELLED)),  # not a purchase
    ],
)
def test_nothing_is_cancelled_when_no_live_membership_is_being_replaced(sub, event):
    assert superseded_membership(sub, "whop", event, NOW) is None


# --- Streams abandoned before they start ----------------------------------------------------

class CountingLLM:
    def __init__(self):
        self.released = 0

    async def release(self):
        self.released += 1


@pytest.mark.asyncio
async def test_a_stream_that_never_starts_gives_its_unit_back():
    llm = CountingLLM()
    guard = ReleaseIfUnstarted(llm)

    async def events():
        yield "never"

    guard.wrap(events())
    await guard()
    assert llm.released == 1


@pytest.mark.asyncio
async def test_a_stream_that_started_leaves_the_release_to_its_own_finally():
    llm = CountingLLM()
    guard = ReleaseIfUnstarted(llm)

    async def events():
        yield "a"

    assert [item async for item in guard.wrap(events())] == ["a"]
    await guard()
    assert llm.released == 0


# --- Catalog cache and upkeep jobs ----------------------------------------------------------

@pytest.mark.asyncio
async def test_concurrent_requests_at_ttl_expiry_reload_the_catalog_once(monkeypatch):
    loads = []

    async def slow_load(_session):
        loads.append(1)
        await asyncio.sleep(0.01)
        return catalog()

    monkeypatch.setattr("app.services.billing.registry.load_catalog", slow_load)
    cache = CatalogCache(ttl=60, clock=lambda: 0.0)
    await asyncio.gather(*(cache.get(None) for _ in range(20)))
    assert len(loads) == 1


@pytest.mark.asyncio
async def test_an_upkeep_job_runs_only_on_the_worker_that_claims_its_lease(monkeypatch):
    claims = iter([True, False])
    ran: list[str] = []

    async def claim(name, window, now=None):
        assert name == "purge" and window == timedelta(minutes=54)
        return next(claims)

    async def job():
        ran.append("ran")
        return 7

    monkeypatch.setattr(maintenance, "claim_run", claim)
    window = maintenance.lease_window(60 * 60)
    assert await maintenance.run_exclusive("purge", job, window) == 7
    assert await maintenance.run_exclusive("purge", job, window) is None
    assert ran == ["ran"]


@pytest.mark.asyncio
async def test_the_lease_is_committed_before_the_job_so_no_transaction_spans_it(monkeypatch):
    """The claim's session must be closed by the time the job runs: reconciliation calls the
    payment provider per subscription and must not hold a transaction open across that."""
    events: list[str] = []
    calls: list[tuple] = []

    @asynccontextmanager
    async def system_session():
        events.append("open")
        yield SimpleNamespace()
        events.append("commit")

    async def consume(_session, bucket, maximum, window, now):
        calls.append((bucket, maximum, window))
        return False  # not exceeded: this worker gets the lease

    async def job():
        events.append("job")
        return 1

    monkeypatch.setattr(maintenance, "get_system_session", system_session)
    monkeypatch.setattr(maintenance, "consume_window", consume)
    assert await maintenance.run_exclusive("reconcile", job, timedelta(hours=1)) == 1
    assert events == ["open", "commit", "job"]
    assert calls == [("maintenance:reconcile", 1, timedelta(hours=1))]

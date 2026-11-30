"""A signed-in user whose library holds one video, for summary route tests without a database."""

from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

from app.auth.security import AuthenticatedUser, get_current_user
from app.main import app

USER = AuthenticatedUser(id=uuid4(), claims={}, access_token="t")


class _Session:
    def __init__(self, content):
        self.content = content

    async def get(self, _model, _key):
        return None

    async def scalar(self, statement):
        sql = str(statement)
        if "max(summaries.version)" in sql:
            return 0
        if "FROM content_items" in sql:
            return self.content
        return None

    def add(self, _row):
        pass


def stub_video_library(monkeypatch, texts: list[str], title: str = "Video") -> None:
    """Signs `USER` in and gives them a saved video whose transcript is `texts`.

    The dependency override is cleared by the `_clear_overrides` fixture in conftest.
    """
    content = SimpleNamespace(id=uuid4(), title=title, source_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    rows = [SimpleNamespace(text=text, start_seconds=index, duration_seconds=1) for index, text in enumerate(texts)]

    @asynccontextmanager
    async def user_session(_user_id):
        yield _Session(content)

    async def transcript_for_content(_session, _content_id, _user_id):
        return SimpleNamespace(language="en"), rows

    async def no_limit(_user_id):
        return None

    monkeypatch.setattr("app.routes.summaries.get_user_session", user_session)
    monkeypatch.setattr("app.routes.summaries.transcript_for_content", transcript_for_content)
    monkeypatch.setattr("app.routes.summaries.limit_user_questions", no_limit)
    app.dependency_overrides[get_current_user] = lambda: USER

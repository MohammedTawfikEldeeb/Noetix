from datetime import datetime, timedelta, timezone

from app.db.models import Summary
from app.routes.content import preferred_summary, selection_summaries_to_show

NOW = datetime.now(timezone.utc)


def row(language, minutes_ago, source_hash="current", selected_text=None) -> Summary:
    return Summary(
        output_language=language, source_hash=source_hash, selected_text=selected_text,
        summary_text=f"{language}-{minutes_ago}", created_at=NOW - timedelta(minutes=minutes_ago),
    )


def test_switching_language_keeps_showing_the_saved_summary():
    rows = [row("ar", 1), row("fr", 5)]
    assert preferred_summary(rows, "en", "current").output_language == "ar"
    assert preferred_summary(rows, None, "current").output_language == "ar"
    assert preferred_summary([], "en", "current") is None


def test_the_current_language_wins_and_prefers_the_current_text():
    rows = [row("ar", 1), row("en", 2, "old"), row("en", 3)]
    assert preferred_summary(rows, "en", "current").summary_text == "en-3"
    assert preferred_summary(rows[:2], "en", "current").summary_text == "en-2"


def test_one_summary_per_selected_passage_in_the_current_language_when_possible():
    rows = [row("ar", 1, selected_text="a"), row("en", 2, selected_text="a"), row("ar", 3, selected_text="b")]
    assert [item.summary_text for item in selection_summaries_to_show(rows, "en")] == ["en-2", "ar-3"]

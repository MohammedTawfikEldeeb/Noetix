"""Picks the parts of a long source that matter for a question.

Chat used to cut every source at a fixed length, so on a long lecture the assistant could not
see the second half at all — and never said so. When a source fits the budget it is passed
through unchanged (which keeps the prompt prefix stable for provider-side prompt caching);
only longer sources are reduced to the passages most relevant to the conversation, plus the
opening for context and an even spread of the rest when the question matches nothing.
"""

from collections import Counter
from dataclasses import dataclass
import logging
import math
import re

from app.services.llm.base import LLMClient

logger = logging.getLogger(__name__)

_WORD = re.compile(r"\w+", re.UNICODE)
_ARABIC_DIACRITICS = re.compile(r"[\u064b-\u065f\u0670\u0640]")
_ARABIC_CHAR = re.compile(r"[\u0600-\u06ff]")
_LATIN_CHAR = re.compile(r"[A-Za-z]")
_ARABIC_TRANS = str.maketrans({"إ": "ا", "أ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي"})

_EN_STOP = (
    "the and for are but not you all any can had her was one our out has have this that with what when where which who "
    "why how from they them then than there their about into more some such only also just very will would could should "
    "does did its it's your yours explain tell please video page"
)
_AR_STOP_RAW = (
    "من في على عن إلى الى مع هذا هذه ذلك تلك التي الذي الذين اللاتي كيف لماذا ماذا متى أين اين هل ما هو هي هم هن "
    "انا انت نحن كان كانت يكون تكون ليس ان أن إن او أو ثم لكن بل حتى كل بعض غير بين عند بعد قبل هنا هناك فيديو صفحة "
    "صفحه اشرح لخص قول قل ايه إيه ازاي إزاي ليه فين امتى ده دي دول اللي عشان علشان يعني بس كده جدا جداً ممكن لو سمحت"
)


def _normalize_raw(word: str) -> str:
    cleaned = _ARABIC_DIACRITICS.sub("", word.casefold())
    return cleaned.translate(_ARABIC_TRANS)


_STOP = frozenset(_normalize_raw(token) for token in (_EN_STOP + " " + _AR_STOP_RAW).split())

GAP = "[…]"


@dataclass(frozen=True)
class PassageSelection:
    """Result of selecting source passages to fit a character budget."""

    text: str
    truncated: bool
    matched: bool


def _normalize_word(word: str) -> str:
    normalized = _normalize_raw(word)
    if normalized.startswith("ال") and len(normalized) >= 5 and normalized not in _STOP:
        normalized = normalized[2:]
    return normalized


def _terms(text: str) -> list[str]:
    terms: list[str] = []
    for match in _WORD.findall(text):
        word = _normalize_word(match)
        if len(word) > 2 and word not in _STOP:
            terms.append(word)
    return terms


def group_lines(lines: list[str], size: int = 2_000) -> list[str]:
    """Consecutive lines joined into passages of roughly `size` characters."""
    passages: list[str] = []
    current: list[str] = []
    length = 0
    for line in lines:
        line = line.strip()
        if not line:
            continue
        if current and length + len(line) + 1 > size:
            passages.append("\n".join(current))
            current, length = [], 0
        current.append(line[:size])
        length += len(line) + 1
    if current:
        passages.append("\n".join(current))
    return passages


def keyword_scores(passages: list[str], query: str) -> list[float]:
    """IDF-weighted overlap between each passage and the query's terms (Arabic-normalised)."""
    count = len(passages)
    wanted = set(_terms(query))
    passage_terms = [set(_terms(passage)) for passage in passages]
    document_frequency = Counter(term for terms in passage_terms for term in terms if term in wanted)
    return [
        sum(math.log(1 + count / document_frequency[term]) for term in terms & wanted)
        for terms in passage_terms
    ]


def select_passages_detail(
    passages: list[str],
    query: str,
    budget: int,
    *,
    keep_head: int = 1,
) -> PassageSelection:
    """Return selected passages along with truncation and keyword-match metadata."""
    if not passages:
        return PassageSelection("", truncated=False, matched=False)
    if sum(len(passage) + 1 for passage in passages) <= budget:
        return PassageSelection("\n".join(passages), truncated=False, matched=True)

    count = len(passages)
    scores = keyword_scores(passages, query)
    matched = any(score > 0 for score in scores)

    chosen: set[int] = set()
    used = 0

    def take(index: int) -> None:
        nonlocal used
        cost = len(passages[index]) + len(GAP) + 2
        if 0 <= index < count and index not in chosen and used + cost <= budget:
            chosen.add(index)
            used += cost

    for index in range(min(keep_head, count)):
        take(index)
    for index in sorted(range(count), key=lambda i: (-scores[i], i)):
        if scores[index] <= 0:
            break
        for neighbour in (index, index - 1, index + 1):
            if 0 <= neighbour < count:
                take(neighbour)
    # Fill what is left with an even spread, so broad questions ("what is this about?") still
    # see the whole arc of the source rather than only its opening.
    if used < budget:
        avg_len = max(1, sum(len(p) for p in passages) // count)
        step = max(1, count // max(1, (budget - used) // avg_len))
        for index in range(0, count, step):
            take(index)

    if not chosen:
        if budget <= 0:
            return PassageSelection("", truncated=True, matched=matched)
        return PassageSelection(passages[0][:budget], truncated=True, matched=matched)

    parts: list[str] = []
    previous = -1
    for index in sorted(chosen):
        if previous >= 0 and index != previous + 1:
            parts.append(GAP)
        parts.append(passages[index])
        previous = index
    return PassageSelection("\n".join(parts), truncated=True, matched=matched)


def select_passages(passages: list[str], query: str, budget: int, *, keep_head: int = 1) -> str:
    """The source to send: everything if it fits `budget`, otherwise the best-matching passages
    (with their neighbours) in original order, separated by a gap marker."""
    return select_passages_detail(passages, query, budget, keep_head=keep_head).text


def has_script_mismatch(query: str, sample: str) -> bool:
    """Return True when query and source sample are clearly written in different scripts (Arabic vs Latin)."""
    sample_slice = sample[:2_000]
    q_ar = len(_ARABIC_CHAR.findall(query))
    q_lat = len(_LATIN_CHAR.findall(query))
    s_ar = len(_ARABIC_CHAR.findall(sample_slice))
    s_lat = len(_LATIN_CHAR.findall(sample_slice))
    sample_alpha = s_ar + s_lat
    if sample_alpha == 0:
        return False
    if q_ar >= 3 and s_lat >= 20 and (s_ar / sample_alpha) < 0.05:
        return True
    if q_lat >= 3 and s_ar >= 20 and (s_lat / sample_alpha) < 0.05:
        return True
    return False


async def expand_query_keywords(query: str, source_sample: str, *, llm: LLMClient) -> str:
    """Generate 5-8 short search keywords in the source's language for lexical passage retrieval."""
    messages = [
        {
            "role": "system",
            "content": (
                "Extract 5 to 8 short search keywords or phrases from the user's question, translated into "
                "the same language as the source sample. Output only space-separated keywords with no punctuation "
                "or explanation."
            ),
        },
        {
            "role": "user",
            "content": f"Source sample:\n{source_sample[:600]}\n\nQuestion:\n{query.strip()[:500]}",
        },
    ]
    try:
        raw = await llm.complete(messages, temperature=0.0, max_tokens=48)
    except Exception as exc:
        logger.warning("retrieval.expand_query_failed", extra={"error": str(exc)})
        return ""
    cleaned = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL)
    return " ".join(cleaned.split())[:200]

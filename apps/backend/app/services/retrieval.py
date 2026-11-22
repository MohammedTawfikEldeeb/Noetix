"""Picks the parts of a long source that matter for a question.

Chat used to cut every source at a fixed length, so on a long lecture the assistant could not
see the second half at all — and never said so. When a source fits the budget it is passed
through unchanged (which keeps the prompt prefix stable for provider-side prompt caching);
only longer sources are reduced to the passages most relevant to the conversation, plus the
opening for context and an even spread of the rest when the question matches nothing.
"""

import math
import re
from collections import Counter

_WORD = re.compile(r"\w+", re.UNICODE)
_STOP = frozenset(
    "the and for are but not you all any can had her was one our out has have this that with what when where which who "
    "why how from they them then than there their about into more some such only also just very will would could should "
    "does did its it's your yours explain tell please video page".split()
)

GAP = "[…]"


def _terms(text: str) -> list[str]:
    return [word for word in (match.lower() for match in _WORD.findall(text)) if len(word) > 2 and word not in _STOP]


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


def select_passages(passages: list[str], query: str, budget: int, *, keep_head: int = 1) -> str:
    """The source to send: everything if it fits `budget`, otherwise the best-matching passages
    (with their neighbours) in original order, separated by a gap marker."""
    if sum(len(passage) + 1 for passage in passages) <= budget:
        return "\n".join(passages)
    count = len(passages)
    wanted = set(_terms(query))
    passage_terms = [set(_terms(passage)) for passage in passages]
    document_frequency = Counter(term for terms in passage_terms for term in terms if term in wanted)
    scores = [
        sum(math.log(1 + count / document_frequency[term]) for term in terms & wanted)
        for terms in passage_terms
    ]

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
        step = max(1, count // max(1, (budget - used) // max(1, sum(len(p) for p in passages) // count)))
        for index in range(0, count, step):
            take(index)

    parts: list[str] = []
    previous = -1
    for index in sorted(chosen):
        if previous >= 0 and index != previous + 1:
            parts.append(GAP)
        parts.append(passages[index])
        previous = index
    return "\n".join(parts)

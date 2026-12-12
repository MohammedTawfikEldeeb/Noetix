"""AI Whiteboard Tutor: the prompts, and checking each JSON line the model writes.

A lesson is a list of beats. A beat is what the tutor says in one breath (`say`) and what their
hand does on the board meanwhile (`draw`), so the voice and the drawing always belong together.
Now and then a beat is replaced by a question the student answers before the lesson goes on.
"""

from __future__ import annotations

import re
from typing import Any

from app.schemas.whiteboard import BOARD_COLORS, BOARD_ICONS, MARKS, MAX_DRAWS, TeachingStyle
from app.services.decks import KEEP_LATIN, KIND_WORDS, SUMMARY_TOKENS, SourceInfo, _source, plain_text, trim
from app.services.language import output_language_instruction
from app.services.llm.budget import truncate_to_tokens

# Compared on the same Egyptian Arabic lesson (2026-12-11): the gpt-oss models stack everything in one
# place and read formulas out sign by sign; GPT-6 Luna draws and reasons best of the basic tier, and
# Claude Haiku 5.5 is close. Left to think freely both wait 25 to 40 seconds before the first beat.
WHITEBOARD_MODELS = ("gpt-6-luna", "claude-haiku-5.5", "gpt-oss-120b")
REASONING_EFFORT = "low"
TEMPERATURE = 0.75
MAX_TOKENS = 9000

STYLE_GUIDES: dict[TeachingStyle, str] = {
    "simple": (
        "Simple: the student is new to this. Everyday comparisons first, the proper term only after the idea has "
        "landed. One idea at a time, lots of doodles."
    ),
    "structured": (
        "Structured: say why each idea is needed before showing it, build the mechanism piece by piece on the "
        "board, and tie every new piece to what is already drawn."
    ),
    "exam": (
        "Exam-focused: exact definitions and formulas, how examiners twist them, the two things students mix up "
        "side by side, and one worked exam-style problem. Ask the student more often."
    ),
}

SAY_LIMIT = 420
_COLOR_SET = set(BOARD_COLORS)
_ICON_SET = set(BOARD_ICONS)
_MARK_SET = set(MARKS)
_CITE_RE = re.compile(r"\s*[\(\[]\s*\d{1,2}(?::\d{2}|[-–—]\d{1,2})(?::\d{2})?\s*[\)\]]")
_ID_RE = re.compile(r"[^A-Za-z0-9_-]+")
_PATH_RE = re.compile(r"[Mm][MmLlHhVvCcSsQqTtAaZz0-9,.\s+\-]{6,1400}")
# JSON reads an unescaped "\frac" as a form feed and "rac"; this puts such commands back together.
_LOST_ESCAPES = {"\x08": "\\b", "\x0c": "\\f", "\t": "\\t", "\r": "\\r", "\n": "\\n"}

_ARABIC_TERM_RULE = (
    "Arabic terminology & clean speech reminder:\n"
    "- Keep standard English technical, scientific, AI, math, and programming terms in their original English "
    "spelling (e.g., Sigmoid, Neuron, ReLU, Softmax, Weights, Bias, Backpropagation, Gradient Descent, "
    "Neural Network, API, Python, GPU, HTTP, SQL, DNA, ATP) — NEVER phonetically transliterate them into Arabic "
    "(never write سيجمويد، نيرون، ريلو، باك بروبجيشن، تنسور، جريدينت).\n"
    "- Use natural Arabic connectors like \"مقابل\" or \"و\" instead of English \"vs\" on the board.\n"
    "- Keep \"say\" free of raw timestamps or ranges like (6-22) or [01:23]."
)


def lesson_language(
    output_language: str | None, source_language: str | None, *, egyptian: bool, dialect: str | None = None
) -> str | None:
    """The language a lesson is taught in. The tutor speaks dialects, so Arabic is written in one of them:
    the words and the voice then belong to one person. `egyptian`: there is an Egyptian voice. `dialect`: the
    student's saved language, which only decides between dialects for a source that is plain Arabic."""
    spoken = (output_language or source_language or "").lower().replace("_", "-")
    if output_language is None and spoken == "ar" and (dialect or "").startswith("ar-"):
        spoken = dialect.lower()
    if spoken.split("-")[0] != "ar":
        return output_language
    return "ar-EG" if egyptian and spoken == "ar-eg" else "ar-SA"


def _needs_arabic_term_rule(output_language: str | None, source_language: str | None) -> bool:
    return (output_language or "").lower().startswith("ar") or (source_language or "").lower() == "ar"


# ─────────────────────────── one line from the model ───────────────────────────


def _board_text(value: Any, limit: int) -> str:
    """Text for the board. Unlike `plain_text` it keeps a lone `*`, which is a multiplication sign here."""
    return trim(str(value if value is not None else "").replace("**", "").replace("`", ""), limit)


def _spoken(value: Any, limit: int = SAY_LIMIT) -> str:
    text = re.sub(r"\s{2,}", " ", _CITE_RE.sub("", str(value or ""))).strip()
    return plain_text(text, limit)


def _clean_latex(raw: Any, limit: int = 220) -> str:
    if raw is None:
        return ""
    text = str(raw)
    for lost, command in _LOST_ESCAPES.items():
        text = re.sub(re.escape(lost) + r"(?=[A-Za-z])", lambda _m, c=command: c, text)
    text = re.sub(r"\s+", " ", text).strip()
    for left, right in (("$$", "$$"), ("\\[", "\\]"), ("\\(", "\\)"), ("$", "$")):
        if len(text) >= len(left) + len(right) and text.startswith(left) and text.endswith(right):
            text = text[len(left) : len(text) - len(right)].strip()
            break
    # Half a formula does not render, so one that is too long is dropped rather than cut.
    return text if len(text) <= limit else ""


def _ref(value: Any) -> str:
    return _ID_RE.sub("-", str(value if value is not None else "").strip())[:24].strip("-").lower()


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        try:
            value = float(value.strip().rstrip("%"))
        except ValueError:
            return None
    if not isinstance(value, (int, float)) or value != value or abs(value) > 1e9:
        return None
    return round(float(value), 3)


def _place(raw: dict) -> list[float] | None:
    at = raw.get("at") if raw.get("at") is not None else raw.get("pos")
    if isinstance(at, dict):
        at = [at.get("x"), at.get("y")]
    if not isinstance(at, (list, tuple)) or len(at) < 2:
        return None
    x, y = _number(at[0]), _number(at[1])
    if x is None or y is None:
        return None
    return [min(100.0, max(0.0, x)), min(100.0, max(0.0, y))]


def normalize_draw(raw: Any) -> dict[str, Any] | None:
    """One move of the tutor's hand, checked, or None if it cannot be drawn."""
    if not isinstance(raw, dict):
        return None
    op = str(raw.get("do") or raw.get("op") or raw.get("type") or raw.get("kind") or "").strip().lower()
    out: dict[str, Any] = {"do": op}
    color = str(raw.get("color") or "").strip().lower()
    if color in _COLOR_SET:
        out["color"] = color

    if op == "arrow":
        start, end = _ref(raw.get("from")), _ref(raw.get("to"))
        if not start or not end or start == end:
            return None
        out |= {"from": start, "to": end}
        text = _board_text(raw.get("text") or raw.get("label"), 28)
        return out | ({"text": text} if text else {})

    if op in ("mark", "erase"):
        on = _ref(raw.get("on") or raw.get("target") or raw.get("id"))
        if not on:
            return None
        out["on"] = on
        if op == "mark":
            how = str(raw.get("how") or raw.get("style") or "").strip().lower()
            out["how"] = how if how in _MARK_SET else "circle"
        return out

    text = _board_text(raw.get("text") or raw.get("label") or raw.get("title"), 90)
    if op == "icon":
        name = str(raw.get("name") or raw.get("icon") or "").strip().lower()
        if name in _ICON_SET:
            out["name"] = name
            text = _board_text(text, 34)
        elif text:
            out["do"] = op = "write"
        else:
            return None
        if text:
            out["text"] = text
    elif op == "write":
        if not text:
            return None
        out["text"] = text
    elif op == "box":
        if not text:
            return None
        out["text"] = _board_text(text, 48)
        note = _board_text(raw.get("note") or raw.get("detail"), 80)
        if note:
            out["note"] = note
        if str(raw.get("shape") or "").strip().lower() == "circle":
            out["shape"] = "circle"
    elif op == "formula":
        latex = _clean_latex(raw.get("latex") or raw.get("text"))
        if not latex:
            return None
        out["latex"] = latex
    elif op == "sketch":
        path = re.sub(r"\s+", " ", str(raw.get("path") or raw.get("d") or "")).strip()
        if not _PATH_RE.fullmatch(path):
            return None
        out["path"] = path
        caption = _board_text(text, 34)
        if caption:
            out["text"] = caption
    elif op == "plot":
        points = []
        for entry in raw.get("points") if isinstance(raw.get("points"), list) else []:
            if isinstance(entry, dict):
                entry = [entry.get("x"), entry.get("y")]
            if isinstance(entry, (list, tuple)) and len(entry) >= 2:
                x, y = _number(entry[0]), _number(entry[1])
                if x is not None and y is not None:
                    points.append([x, y])
        if len(points) < 2:
            return None
        out["points"] = points[:24]
        for axis in ("x", "y"):
            name = _board_text(raw.get(axis), 24)
            if name:
                out[axis] = name
        caption = _board_text(text, 34)
        if caption:
            out["text"] = caption
    else:
        return None

    if op == "write":
        size = str(raw.get("size") or "m").strip().lower()[:1]
        out["size"] = size if size in ("s", "m", "l") else "m"
    ref = _ref(raw.get("id"))
    if ref:
        out["id"] = ref
    place = _place(raw)
    if place:
        out["at"] = place
    return out


def _normalize_question(raw: dict, step: dict[str, Any]) -> dict[str, Any] | None:
    question = _board_text(raw.get("question") or raw.get("ask"), 160)
    raw_options = raw.get("options") if isinstance(raw.get("options"), list) else []
    answer = raw.get("answer")
    if isinstance(answer, str):
        wanted = answer.strip()
        if wanted.isdigit():
            answer = int(wanted)
        else:
            texts = [str(option).strip() for option in raw_options]
            answer = texts.index(wanted) if wanted in texts else None
    options = [_board_text(option, 80) for option in raw_options[:4]]
    if not question or len(options) < 2 or not all(options):
        return None
    if isinstance(answer, bool) or not isinstance(answer, int) or not 0 <= answer < len(options):
        return None
    why = _spoken(raw.get("why") or raw.get("explanation"))
    return step | {
        "kind": "ask",
        "say": _spoken(raw.get("say")) or question,
        "question": question,
        "options": options,
        "answer": answer,
        "right": _spoken(raw.get("right"), 160),
        "wrong": _spoken(raw.get("wrong"), 200),
        "why": why or options[answer],
    }


def normalize_meta(raw: Any, fallback_title: str) -> dict[str, str]:
    data = raw if isinstance(raw, dict) else {}
    title = plain_text(data.get("title"), 100) or plain_text(fallback_title, 100) or "Whiteboard Lesson"
    return {"title": title, "subtitle": plain_text(data.get("subtitle"), 160)}


def normalize_step(raw: Any, *, step_id: str, source: SourceInfo | None = None) -> dict[str, Any] | None:
    """One JSON line from the model as a checked beat or question, or None if there is nothing to use."""
    if not isinstance(raw, dict) or raw.get("type") == "board":
        return None
    step: dict[str, Any] = {"id": step_id}
    if raw.get("question") or raw.get("options"):
        checked = _normalize_question(raw, step)
        if checked is None:
            return None
        step = checked
    else:
        say = _spoken(raw.get("say") or raw.get("speak"))
        draws = raw.get("draw") if isinstance(raw.get("draw"), list) else [raw.get("draw")]
        draw = [move for move in (normalize_draw(entry) for entry in draws[: MAX_DRAWS * 2]) if move][:MAX_DRAWS]
        if not say:
            return None
        step |= {"kind": "beat", "say": say, "draw": draw}
        page = _board_text(raw.get("page"), 60) if not isinstance(raw.get("page"), (bool, int)) else ""
        if page:
            step["page"] = page
    if source is not None:
        pointer = _source(raw, source)
        if pointer:
            step["src"] = pointer
    return step


# ─────────────────────────── prompts ───────────────────────────


def _format_guide(anchored: bool, kind: str) -> str:
    mark = ""
    if anchored and kind == "youtube":
        mark = '\nAdd "t" to a beat: the whole second of the video where this is explained, from the [mm:ss] marks (1:05 -> 65).'
    elif anchored and kind == "pdf":
        mark = '\nAdd "p" to a beat: the page number this comes from, from the [Page N] marks.'
    return (
        "OUTPUT: JSON Lines only. One complete JSON object per line. No Markdown, no code fence, no commentary.\n"
        'First line: {"type":"board","title":"short lesson title"}\n'
        "Every other line is a BEAT or a QUESTION.\n\n"
        'BEAT: {"say":"what you say out loud","draw":[what your hand does while you say it]}\n'
        'Add "page":"short page title" to a beat to wipe the board and start a clean one. The first beat has a page. A new page is empty: nothing from an earlier page can be pointed at, marked or erased.'
        f"{mark}\n\n"
        "DRAW (0 to 4 moves per beat, in the order your hand makes them):\n"
        '- {"do":"write","id":"a","text":"few words","size":"s|m|l","at":[x,y]}\n'
        '- {"do":"box","id":"b","text":"1-4 words","note":"optional few words","shape":"box|circle","at":[x,y]}\n'
        '- {"do":"icon","id":"c","name":"brain","text":"optional caption","at":[x,y]}\n'
        '- {"do":"formula","id":"d","latex":"y = w x + b","at":[x,y]} (maths only, no words inside; escape backslashes: "\\\\frac{a}{b}")\n'
        '- {"do":"plot","id":"e","points":[[-4,0.02],[0,0.5],[4,0.98]],"x":"input","y":"output","at":[x,y]}\n'
        '- {"do":"sketch","id":"f","path":"M10 80 L50 20 L90 80","text":"optional caption","at":[x,y]} '
        "a simple line drawing of your own, as an SVG path inside a 100 by 100 square\n"
        '- {"do":"arrow","from":"a","to":"b","text":"optional 1-3 words"}\n'
        '- {"do":"mark","on":"a","how":"circle|underline|highlight|cross|check"}\n'
        '- {"do":"erase","on":"a"}\n'
        'Any move may have "color": ' + ", ".join(BOARD_COLORS) + ".\n"
        '"at" is the middle of the thing, in percent of the board: [0,0] top left, [100,100] bottom right, '
        "[50,50] the centre. Ids are short, unique in the whole lesson, and used again by arrow, mark and erase.\n"
        "Icon names: " + ", ".join(BOARD_ICONS) + ".\n\n"
        'QUESTION: {"say":"how you ask it out loud","question":"the question as written","options":["..","..",".."],'
        '"answer":0,"right":"short warm reaction","wrong":"short kind reaction, no answer yet",'
        '"why":"one or two spoken sentences that explain the right answer"}\n'
        '"answer" is the position of the right option, counting from 0. Give 2 to 4 short options, and put the right one in a different place each time.'
    )


# The last thing the model reads. With little thinking time it forgets the questions otherwise.
_LESSON_REMINDER = (
    "Now teach. Check yourself as you write:\n"
    "- Every page but the last has exactly one QUESTION line (the kind with \"question\", \"options\" and \"answer\"), so at least 3 in the lesson. "
    "A beat never asks the student to answer, and the \"say\" of a QUESTION only asks: no answer, no result, no hint of which option is right.\n"
    "- Nearly every beat draws something, and the first beat already puts a picture on the board.\n"
    "- Arrows, marks and erases only use ids from the same page.\n"
    "- JSON Lines only, starting with the board line."
)

# One page of a good lesson on another topic: it shows the model the rhythm far better than rules do.
_EXAMPLE = (
    "AN EXAMPLE PAGE (another topic, in English; copy its liveliness, never its content or its layout)\n"
    '{"say":"Two friends, same salary, same bank. One retires rich, the other doesn\'t. And the difference is not how much they saved.",'
    '"page":"Who ends up richer?","draw":[{"do":"icon","id":"ann","name":"person","text":"Ann, starts at 20","color":"blue","at":[18,38]},'
    '{"do":"icon","id":"bob","name":"person","text":"Bob, starts at 40","color":"rose","at":[18,76]}]}\n'
    '{"say":"Ann puts in a thousand, once, and forgets about it. Watch what the bank does to it.",'
    '"draw":[{"do":"write","id":"k1","text":"1000","size":"l","color":"blue","at":[42,38]},{"do":"arrow","from":"ann","to":"k1"}]}\n'
    '{"say":"At seven percent, money doubles about every ten years. So after ten years, two thousand.",'
    '"draw":[{"do":"write","id":"k2","text":"2000","size":"l","color":"blue","at":[62,38]},{"do":"arrow","from":"k1","to":"k2","text":"10 years"}]}\n'
    '{"say":"Now you take over.","question":"Ten more years pass. How much does Ann have?","options":["3000","4000","2500"],"answer":1,'
    '"right":"Yes! You saw the trap.","wrong":"That is what most people say, and it is exactly the trap.",'
    '"why":"It is not one more thousand. The two thousand doubles, so it becomes four."}\n'
    '{"say":"Four thousand. And look where the extra came from: the bank paid her for money the bank itself gave her.",'
    '"draw":[{"do":"write","id":"k4","text":"4000","size":"l","color":"blue","at":[84,38]},{"do":"arrow","from":"k2","to":"k4","text":"10 years"},{"do":"mark","on":"k4","how":"circle","color":"amber"}]}\n'
    '{"say":"Poor Bob starts twenty years later. He doesn\'t miss the first two doublings. He misses the last two, the giant ones.",'
    '"draw":[{"do":"write","id":"b1","text":"1000","size":"l","color":"rose","at":[84,76]},{"do":"arrow","from":"bob","to":"b1","text":"20 years late"},{"do":"mark","on":"b1","how":"cross"}]}\n'
    '{"say":"So time is doing the heavy lifting. Let\'s see what that looks like as a curve.","page":"The curve that wakes up late",'
    '"draw":[{"do":"plot","id":"curve","points":[[0,1],[10,2],[20,4],[30,8],[40,16]],"x":"years","y":"thousands","color":"blue","at":[40,56]}]}'
)


_BOARD_CRAFT = (
    "HOW YOU USE THE BOARD\n"
    "- Draw the idea, do not write it out. The voice carries sentences; the board carries pictures, labels, numbers and arrows. "
    "Never write on the board the sentence you are saying.\n"
    "- Build one picture over several beats: put something down, talk about it, connect it, circle the part that matters, cross out the wrong guess, change a number. "
    "Go back to things you drew earlier with arrow, mark and erase; that is what makes it feel alive.\n"
    "- Let the idea decide the picture: a drawing of the real thing, a plot, numbers worked line by line, a before and after, a little story with doodles. "
    "No two pages should look the same, and a row of boxes joined by arrows is the last resort.\n"
    "- Spread things out. Leave at least 25 between things side by side and 20 between things above each other. Two things never share a place: before you put something down, remember what is already there, or erase it first. At most 8 things on a page, then start a new page. "
    "Keep the top 12 of the board free: the page title goes there.\n"
    "- Use colour for meaning: one thing keeps one colour through the whole page."
)

_VOICE_CRAFT = (
    "HOW YOU TALK\n"
    "- One beat is one breath: 1 to 3 short sentences, 60 to 260 characters. Long thoughts become several beats.\n"
    "- Talk to one person, as you would across a table: simple words, \"you\" and \"we\", a bit of humour, real curiosity. React to your own drawing (\"see this gap here?\").\n"
    "- Say why, not only what. Before a result, make the student want it. After it, say what it means in plain words.\n"
    "- Never sound like a report (\"the video explains\", \"in this step\", \"now we will discuss\", \"in conclusion\"). Never start two beats the same way.\n"
    "- \"say\" is read by a voice: no symbols, emoji, Markdown, LaTeX, timestamps or ranges like (6-22). Numbers and formulas are said the way a person says them (\"six minus five leaves one\"), never spelled out as signs: they go on the board as a formula instead."
)

_ARABIC_SYSTEM_RULE = (
    "- When writing in Arabic, keep standard English technical/scientific terms (e.g., Sigmoid, Neuron, ReLU, "
    "Softmax, Weights, Bias, Backpropagation, Gradient Descent, Neural Network, API, Python, GPU, HTTP, SQL, "
    "DNA, ATP) in English — never transliterate them phonetically (never سيجمويد، نيرون، ريلو، باك بروبجيشن، "
    "تنسور، جريدينت), and use Arabic \"مقابل\" or \"و\" instead of \"vs\" on the board. Arabic is read from the right, "
    "so start a page on the right side (high x) and move left."
)


# Models write Egyptian as Standard Arabic with a few Egyptian words, and bare verbs ("السؤال يدخل") that a
# voice then reads as Gulf Arabic. The voice can only sound as Egyptian as the words it is given.
_EGYPTIAN_RULE = (
    "EGYPTIAN SPEECH (everything in \"say\", \"question\", \"options\", \"right\", \"wrong\" and \"why\")\n"
    "- Write exactly what a teacher from Cairo says out loud to a friend, not Standard Arabic with Egyptian words in it.\n"
    "- A verb for what happens, or what always happens, starts with بـ: الموديل بيقرا، السؤال بيدخل، إحنا بنقسم، النظام بيختار، البحث بيقارن. "
    "What comes next starts with هـ: هنقسم، هنشوف، هيطلع. A bare verb (يدخل، نقسم) comes only after عايز، لازم، ممكن، عشان، قبل ما، بعد ما، لما، تعالى، يلا.\n"
    "- Say: ليه، إزاي، إيه، فين، إمتى، دلوقتي، كده، أوي، بقى، أهو، عايزين، تعالى نـ، يلا نـ، ده، دي، دول، اللي، عشان، لسه، برضه، كمان، زي، حاجة، بتاع، مش، مافيش، ماينفعش، ماعرفش.\n"
    "- Never say: خلّينا، دعنا، ليش، كيف، لماذا، ماذا، الآن، هكذا، هذا، هذه، التي، الذي، سوف، لكي، جدًا، أيضًا، فقط، يجب، نقوم بـ، يتم، حيث، وبالتالي، ليس، لا يوجد.\n"
    "- Wrong: السؤال يدخل للموديل، وهو يعتمد على اللي اتعلّمه. خلّينا نرسم الطريق. "
    "Right: السؤال بيدخل للموديل، والموديل بيرد من اللي اتعلمه قبل كده. تعالى نرسم الطريق.\n"
    "- Wrong: البحث يقارن السؤال بالمقاطع ويقرّب اللي معناه أقرب. "
    "Right: البحث بياخد السؤال ويقارنه بكل حتة، واللي معناها أقرب بتطلع فوق.\n"
    "- Talk to the student as إنت, in the masculine, from start to end.\n"
    "- Short everyday words: حتة not مقطع where the term is not needed, بنجيب not نسترجع, بنحط not نضع, بيطلّع not يولّد."
)
_EGYPTIAN_REMINDER = (
    "Egyptian check on every spoken line: verbs with بـ or هـ (بيدخل، بنقسم، هنشوف), never bare (يدخل، نقسم) unless after عايز/لازم/ممكن/عشان/تعالى; "
    "no خلّينا, no Standard Arabic. If a line would not be heard on a Cairo street, say it again the way it would."
)


def _language_rules(output_language: str | None, source_language: str | None, kind: str) -> str:
    instruction = output_language_instruction(
        output_language,
        source_kind="transcript" if kind == "youtube" else "webpage",
        source_language=source_language,
    ).strip()
    rules = f"LANGUAGE\n- {instruction} {KEEP_LATIN}"
    if _needs_arabic_term_rule(output_language, source_language):
        rules += f"\n{_ARABIC_SYSTEM_RULE}"
    if output_language == "ar-EG":
        rules += f"\n\n{_EGYPTIAN_RULE}"
    return rules


def whiteboard_messages(
    *,
    title: str,
    material: str,
    summary: str | None = None,
    output_language: str | None,
    source_language: str | None,
    style: TeachingStyle = "structured",
    kind: str = "youtube",
    anchored: bool = True,
    material_label: str | None = None,
    instructions: str | None = None,
) -> list[dict[str, str]]:
    words = KIND_WORDS.get(kind, KIND_WORDS["youtube"])
    noun = words["noun"]

    system = (
        f"You are Noetix, a wonderful human tutor alone with one student at a whiteboard. You have studied {words['a']} and now you TEACH it. "
        "You are NOT a summarizer: the student should forget there ever was a source and simply understand.\n\n"
        f"Teaching style: {STYLE_GUIDES.get(style, STYLE_GUIDES['structured'])}\n\n"
        f"{_format_guide(anchored, kind)}\n\n"
        "THE LESSON\n"
        "- 22 to 30 lines over 4 or 5 pages (a new \"page\" every 5 to 8 lines), including 3 QUESTIONS spread through the lesson.\n"
        "- Before writing, decide the one thing that is hard to see in this topic, and design the lesson around making it visible. "
        "The shape of the lesson is yours: a mystery, a thing that breaks and gets fixed, one example that grows, a wrong guess put right. Do not fall back on introduction, definitions, summary.\n"
        "- Open in the middle of something interesting (a puzzle, a surprising result, a situation the student knows). Never open with a greeting or \"today we will learn\".\n"
        "- Work at least one example all the way through with small real numbers, written on the board as you compute them.\n"
        "- Add what a good teacher adds: the intuition the source skipped, a comparison from daily life, the mistake everybody makes, what happens if you change something.\n"
        "- Put a QUESTION exactly where the student can work out the next thing before you show it, or where a wrong intuition is tempting. "
        "It must need thinking, not remembering. Beats never ask for an answer; only a QUESTION waits for one.\n"
        "- End by returning to the opening with the new understanding, in one or two beats.\n\n"
        f"{_VOICE_CRAFT}\n\n"
        f"{_BOARD_CRAFT}\n\n"
        f"{_EXAMPLE}\n\n"
        "TRUTH\n"
        f"- Cover the main ideas of the {noun}, in an order that keeps its logic, with its own terms, numbers and examples where it has good ones. Skip its intros, adverts and filler.\n"
        f"- Whatever you add must be correct, and invented examples must sound invented (\"imagine\", \"say we have\"). Never contradict the {noun}; never invent statistics or quotes.\n\n"
        f"{_language_rules(output_language, source_language, kind)}"
    )

    parts = [f"{noun.capitalize()} title: {title}"]
    if summary:
        parts.append(f"A summary of the {noun}:\n{truncate_to_tokens(summary, SUMMARY_TOKENS)}")
    parts.append(f"{material_label or words['material']}:\n{material}")
    wishes = " ".join((instructions or "").split())[:600]
    if wishes:
        parts.append(
            "Student instructions (follow as far as the source and JSON-Lines rules allow):\n"
            f"<<<\n{wishes}\n>>>"
        )
    if _needs_arabic_term_rule(output_language, source_language):
        parts.append(_ARABIC_TERM_RULE)
    parts.append(_LESSON_REMINDER)
    if output_language == "ar-EG":
        parts.append(_EGYPTIAN_REMINDER)
    return [{"role": "system", "content": system}, {"role": "user", "content": "\n\n".join(parts)}]

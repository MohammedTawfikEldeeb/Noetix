"""A small, dependency-free guess at which language a text is written in.

It exists so prompts can name the language instead of saying "the source's language", which a
small model sometimes gets wrong (English pages answered in German). It only has to be right
when it answers: whenever the evidence is thin or mixed it returns None, and the prompt falls
back to the general rule.
"""

import re
from collections import Counter

_SAMPLE_CHARS = 6_000

# Scripts that identify one language (or one we can safely assume).
_SCRIPTS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("arabic", re.compile(r"[ء-يٮ-ۓݐ-ݿ]")),
    ("cyrillic", re.compile(r"[Ѐ-ӿ]")),
    ("el", re.compile(r"[Ͱ-Ͽ]")),
    ("he", re.compile(r"[א-ת]")),
    ("th", re.compile(r"[ก-๛]")),
    ("devanagari", re.compile(r"[ऀ-ॿ]")),
    ("bn", re.compile(r"[ঀ-৿]")),
    ("ta", re.compile(r"[஀-௿]")),
    ("ko", re.compile(r"[가-힯]")),
    ("kana", re.compile(r"[぀-ヿ]")),
    ("han", re.compile(r"[一-鿿]")),
    ("latin", re.compile(r"[A-Za-zÀ-ɏḀ-ỿ]")),
)
# Letters Persian and Urdu add to the Arabic script; their presence means it may not be Arabic.
_NOT_ARABIC = re.compile(r"[پچژگٹڈڑے]")

# Frequent short words. Words shared by several languages are fine: only the margin matters.
_STOPWORDS: dict[str, frozenset[str]] = {
    code: frozenset(words.split())
    for code, words in {
        "en": "the and of to is are was you we it that this for with on can what how why does do my your be have not "
              "here there they he she so me from will would which about when where who its our an at as but if just",
        "de": "der die das und ist nicht ein eine einen einem mit zu den von auf für ich sie er es wir auch als bei "
              "wird sind man wie was welche welchen warum dass dem des im oder aber noch nur",
        "fr": "le la les et est des une du que qui pour dans pas sur avec ce cette sont plus au aux il elle nous vous "
              "ils comme mais ou où quel quelle comment pourquoi être fait",
        "es": "el la los las y es son que de en un una por para con no se su lo como pero más qué cómo cuál está esta "
              "este del al también muy fue ser",
        "it": "il lo gli la le e è sono che di in un una per con non si su come ma più cosa quale perché della delle "
              "questo questa anche molto nel alla",
        "pt": "o os as e é são que de em um uma por para com não se seu como mas mais qual porque da do das dos este "
              "esta também muito foi ser você isso",
        "nl": "de het een en is zijn niet met van voor op dat die deze ook als maar wat hoe waarom wordt je ik we ze "
              "er aan bij naar",
        "tr": "ve bir bu da de için ile olarak çok daha gibi ne nasıl neden ama veya en sonra kadar değil var olan "
              "şu mi mı",
        "id": "yang dan di ke dari untuk dengan ini itu adalah tidak akan pada juga saya kita anda bisa apa bagaimana "
              "mengapa atau karena sudah",
        "pl": "i w na z do nie się to jest że jak co dla od po ale czy oraz który która przez są tym tego",
        "sv": "och att det som en ett är på för med inte av till om den har jag vi du kan vad hur varför eller men "
              "också",
    }.items()
}
_WORD = re.compile(r"[^\W\d_]+")


def _sample(text: str) -> str:
    """The start and the middle: a page may open with navigation in another language."""
    if len(text) <= _SAMPLE_CHARS:
        return text
    half = _SAMPLE_CHARS // 2
    middle = len(text) // 2
    return text[:half] + " " + text[middle:middle + half]


def _latin_language(text: str, *, short: bool) -> str | None:
    words = _WORD.findall(text.lower())
    if not words:
        return None
    counts = Counter(words)
    scores = sorted(
        ((sum(n for word, n in counts.items() if word in stopwords), code) for code, stopwords in _STOPWORDS.items()),
        reverse=True,
    )
    (best, code), (second, _) = scores[0], scores[1]
    if short:
        # A question: little evidence, so the winner has to stand clearly alone.
        return code if best >= 2 and best >= 2 * second else None
    if best < max(4, len(words) * 0.08) or best < second * 1.25:
        return None
    return code


def detect_language(text: str | None, *, short: bool = False) -> str | None:
    """An ISO 639-1 code, or None when unsure. `short` is for a chat question rather than a source."""
    if not text:
        return None
    # Timestamps, page marks and links are the same in every language.
    cleaned = re.sub(r"https?://\S+|\[[^\]\n]{0,40}\]", " ", _sample(text))
    letters = {name: len(pattern.findall(cleaned)) for name, pattern in _SCRIPTS}
    total = sum(letters.values())
    if total < (6 if short else 40):
        return None
    if letters["kana"] >= total * 0.1:
        return "ja"
    script, count = max(letters.items(), key=lambda item: item[1])
    if count < total * 0.55:
        return None
    if script == "arabic":
        return None if len(_NOT_ARABIC.findall(cleaned)) > count * 0.01 else "ar"
    if script == "cyrillic":
        lowered = cleaned.lower()
        if re.search("[іїє]", lowered):
            return "uk" if re.search("[їє]", lowered) else None
        return "ru" if re.search("[ыэ]", lowered) else None
    if script == "devanagari":
        return "hi" if re.search(r"(?:^|\s)(?:है|हैं)(?:\s|$|।)", cleaned) else None
    if script == "han":
        return "zh"
    if script == "latin":
        return _latin_language(cleaned, short=short)
    return script

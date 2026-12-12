"""Short names that people say as a word, not letter by letter.

A voice spells anything in capitals ("R-A-G"). The same name in small letters is read as a word, in
every language we teach in. Only what is heard changes: the board and the subtitles keep "RAG".
Names that are spelled out (API, GPU, SQL, DNA) are left alone, so a name belongs here only if
everybody says it as a word.
"""

from __future__ import annotations

import hashlib
import re

_SAID_AS_WORDS = (
    # AI and data
    "RAG", "BERT", "RoBERTa", "LoRA", "QLoRA", "PEFT", "GAN", "ReLU", "GELU", "YOLO", "SMOTE", "LASSO", "ROUGE", "BLEU",
    # computing
    "RAM", "ROM", "JSON", "YAML", "CRUD", "REST", "ACID", "CUDA", "NAND", "CAPTCHA", "ASCII",
    # science, medicine, business
    "NASA", "LASER", "LiDAR", "RADAR", "COVID", "SARS", "AIDS", "ANOVA", "FIFO", "LIFO", "EBITDA", "SWOT", "GAAP", "OPEC", "NATO",
)
_WORDS = {name: name.lower() for name in _SAID_AS_WORDS}
# Latin letters only at the edges: Arabic is often written against the name ("الRAG", "وRAG").
_NAMES = re.compile(r"(?<![A-Za-z0-9])(" + "|".join(sorted(_WORDS, key=len, reverse=True)) + r")(?=s?(?![A-Za-z0-9]))")


def spoken(text: str) -> str:
    """`text` as it should be given to a voice."""
    return _NAMES.sub(lambda match: _WORDS[match[1]], text)


def recording_name(key: str, text: str) -> str:
    """What the recording of `text` is stored under. One that is said differently from how it is
    written has a name of its own, so a recording that spelled the word out is made again."""
    said = spoken(text)
    return key if said == text else f"{key}-{hashlib.sha256(said.encode()).hexdigest()[:8]}"

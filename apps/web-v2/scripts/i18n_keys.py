"""Lists every English sentence the app translates and what each language file is missing.

    python scripts/i18n_keys.py              counts per language
    python scripts/i18n_keys.py --json       all keys as JSON
    python scripts/i18n_keys.py --missing ar the keys Arabic lacks, as JSON
"""
import json
import pathlib
import re
import sys

SRC = pathlib.Path(__file__).resolve().parent.parent / 'src'
LOCALES = ['ar', 'es', 'fr', 'de', 'pt', 'hi', 'ja', 'ko', 'zh']
STR = r'''"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)\''''
ERRORS = re.compile(r'new (?:Api)?Error\(\s*(?:' + STR + ')')
PATTERNS = [
    re.compile(r'(?<![\w.])t\(\s*(?:' + STR + ')'),
    ERRORS,
    re.compile(r",\s*'(Could not [^'\n]*|Something went wrong)'\s*\)"),
]
# Words passed to t() through a variable.
EXTRA = ['blue', 'yellow', 'green', 'pink', 'purple', 'orange', 'red']
ESCAPES = {'n': '\n', 't': '\t', "'": "'", '"': '"', '\\': '\\'}


def unquote(raw: str) -> str:
    return re.sub(r'\\(.)', lambda m: ESCAPES.get(m.group(1), m.group(1)), raw)


def keys() -> list[str]:
    found = set(EXTRA)
    for path in SRC.rglob('*.ts*'):
        if 'dictionaries' in path.parts or 'export' in path.parts:
            continue
        text = path.read_text(encoding='utf-8')
        for pattern in PATTERNS:
            for m in pattern.finditer(text):
                raw = next((g for g in m.groups() if g is not None), None)
                # An error that starts in lowercase ('encoder stalled') is for the console, never shown.
                if pattern is ERRORS and raw and raw[0].islower():
                    continue
                if raw and re.search('[A-Za-z]', raw):
                    found.add(unquote(raw))
    return sorted(found)


def dictionary(code: str) -> dict:
    path = SRC / 'i18n' / 'dictionaries' / f'{code}.ts'
    if not path.exists():
        return {}
    body = path.read_text(encoding='utf-8')
    return json.loads(body[body.index('{'):body.rindex('}') + 1])


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    all_keys = keys()
    if '--json' in sys.argv:
        print(json.dumps(all_keys, ensure_ascii=False, indent=1))
    elif '--missing' in sys.argv:
        have = dictionary(sys.argv[sys.argv.index('--missing') + 1])
        print(json.dumps([k for k in all_keys if k not in have], ensure_ascii=False, indent=1))
    else:
        bad = 0
        for code in LOCALES:
            have = dictionary(code)
            missing = [k for k in all_keys if k not in have]
            bad += len(missing)
            print(code, f'{len(all_keys) - len(missing)}/{len(all_keys)}')
        sys.exit(1 if bad else 0)

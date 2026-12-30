"""Generate public/defs/<puzzle id>.json: short definitions for every answer and retired word.

Definitions come from WordNet 3.0 (Princeton; free to use, see
https://wordnet.princeton.edu/license-and-commercial-use), except the ones we wrote in
scripts/our_definitions.json, which win when a word is in both. Each puzzle gets its
own small file, which the game loads when that puzzle is opened, so nothing is
looked up online while playing.

Needs NLTK and its WordNet data, kept outside the project:

    python3 -m venv /tmp/wn-venv && /tmp/wn-venv/bin/pip install nltk
    /tmp/wn-venv/bin/python -c "import nltk; nltk.download('wordnet')"
    /tmp/wn-venv/bin/python -I scripts/build_definitions.py
"""

import json
from pathlib import Path

from nltk.corpus import wordnet as wn

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "defs"
OURS = json.loads((ROOT / "scripts" / "our_definitions.json").read_text())
MAX_SENSES = 3
MAX_LEN = 160
POS = {"n": "noun", "v": "verb", "a": "adjective", "s": "adjective", "r": "adverb"}


def senses(lemma):
    """Most common senses first (WordNet's usage counts), at most MAX_SENSES."""
    found = []
    for s in wn.synsets(lemma):
        count = sum(l.count() for l in s.lemmas() if l.name().lower() == lemma)
        found.append((count, s))
    found.sort(key=lambda x: -x[0])  # stable: ties keep WordNet's order
    out, seen = [], set()
    for _, s in found:
        d = s.definition().strip()
        if d in seen:
            continue
        seen.add(d)
        if len(d) > MAX_LEN:
            d = d[: MAX_LEN - 1].rsplit(" ", 1)[0] + "…"
        out.append({"pos": POS.get(s.pos(), s.pos()), "def": d})
        if len(out) == MAX_SENSES:
            break
    return out


def define(word):
    """{'defs': [...]} plus 'base' and 'note' when the word is a form of another."""
    if word in OURS:
        return OURS[word]
    if wn.synsets(word):
        return {"defs": senses(word)}
    base = wn.morphy(word)
    if base and base != word:
        return {"base": base, "note": f"a form of {base}", "defs": senses(base)}
    # Comparatives WordNet doesn't know: fierier -> fiery, bigger -> big, nicer -> nice
    candidates = []
    if word.endswith("ier"):
        candidates.append(word[:-3] + "y")
    if word.endswith("er"):
        candidates += [word[:-2], word[:-1]]
        if len(word) > 4 and word[-3] == word[-4]:
            candidates.append(word[:-3])  # bigger -> big
    for c in candidates:
        adj = [s for s in wn.synsets(c) if s.pos() in "as"]
        if adj:
            return {"base": c, "note": f"more {c}", "defs": senses(c)[:2]}
    return None


def main():
    puzzles = json.loads((ROOT / "public" / "puzzles.json").read_text())["puzzles"]
    OUT.mkdir(parents=True, exist_ok=True)
    missing = total = 0
    for p in puzzles:
        defs = {}
        for w in [*p["answers"], *p.get("retired", [])]:
            total += 1
            d = define(w)
            if d and d["defs"]:
                defs[w] = d
            else:
                missing += 1
        (OUT / f"{p['id']}.json").write_text(json.dumps(defs, separators=(",", ":"), ensure_ascii=False))
    size = sum(f.stat().st_size for f in OUT.glob("*.json"))
    print(f"wrote {len(puzzles)} files to public/defs ({size // 1024} KB); {missing} of {total} words have no definition")


if __name__ == "__main__":
    main()

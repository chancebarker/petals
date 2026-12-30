"""Remove junk answers from public/puzzles.json without changing any puzzle's letters.

The system word list the puzzles were built from includes abbreviations (bldg, acct),
Roman numerals (xxxix), jargon (grep, tarball) and typos. An answer is kept if:
  - ENABLE knows it (a public-domain word-game list, the standard for word games), or
  - WordNet knows it or its base form (fierier -> fiery), or
  - it is in scripts/keep_words.txt (current words both lists are too old for).

A puzzle left without a seven-letter word (pangram) is replaced by a fresh puzzle
built only from kept words, so every puzzle still has one. Puzzle ids, order and the
start date never change. Safe to rerun.

    curl -sSfL -o /tmp/enable1.txt https://raw.githubusercontent.com/dolph/dictionary/master/enable1.txt
    /tmp/wn-venv/bin/python -I scripts/clean_answers.py /tmp/enable1.txt
    /tmp/wn-venv/bin/python -I scripts/build_definitions.py

(/tmp/wn-venv with NLTK + WordNet: see the top of build_definitions.py.)
"""

import json
import random
import sys
from collections import defaultdict
from pathlib import Path

from nltk.corpus import wordnet as wn

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzles as bp  # noqa: E402  (same rules: blocklist, scoring, limits)

ROOT = Path(__file__).resolve().parent.parent
PUZZLES = ROOT / "public" / "puzzles.json"


def in_wordnet(w):
    base = wn.morphy(w)
    return bool(wn.synsets(w) or (base and wn.synsets(base)))


def main():
    enable = set(Path(sys.argv[1]).read_text().split())
    keep = {
        l.strip() for l in (ROOT / "scripts" / "keep_words.txt").read_text().splitlines() if l.strip() and not l.startswith("#")
    }
    good = lambda w: w in enable or w in keep or in_wordnet(w)  # noqa: E731

    data = json.loads(PUZZLES.read_text())
    puzzles = data["puzzles"]
    removed = set()
    for p in puzzles:
        kept = [w for w in p["answers"] if good(w)]
        removed |= set(p["answers"]) - set(kept)
        p["answers"] = kept

    # Replacement puzzles, from clean words only, for any that lost every pangram.
    letters = lambda p: bp.mask(p["center"] + p["outer"])  # noqa: E731
    no_pangram = [p for p in puzzles if not any(bp.mask(w) == letters(p) for w in p["answers"])]
    if no_pangram:
        roots, exact = bp.load_blocklist()
        words = {
            w
            for w in bp.WORDLIST.read_text(encoding="utf-8").split()
            if len(w) >= 4 and w.isascii() and w.isalpha() and w.islower() and "s" not in w
            and not bp.is_blocked(w, roots, exact) and good(w)
        }
        by_mask = defaultdict(list)
        for w in sorted(words):
            if bin(bp.mask(w)).count("1") <= 7:
                by_mask[bp.mask(w)].append(w)
        used = {letters(p) for p in puzzles}
        candidates = sorted(m for m in by_mask if bin(m).count("1") == 7 and m not in used)
        rng = random.Random(bp.SEED + 1)
        rng.shuffle(candidates)
        for p in no_pangram:
            for pm in candidates:
                pool, sub = [], pm
                while sub:
                    pool.extend(by_mask.get(sub, ()))
                    sub = (sub - 1) & pm
                bits = [b for b in range(26) if pm >> b & 1]
                for c in sorted(bits, key=lambda _: rng.random()):
                    answers = sorted(w for w in pool if bp.mask(w) >> c & 1)
                    total = sum(bp.score(w, bp.mask(w) == pm) for w in answers)
                    if bp.MIN_ANSWERS <= len(answers) <= bp.MAX_ANSWERS and bp.MIN_SCORE <= total <= bp.MAX_SCORE:
                        p.update(center=chr(97 + c), outer="".join(chr(97 + b) for b in bits if b != c), answers=answers)
                        break
                else:
                    continue
                candidates.remove(pm)
                print(f"replaced puzzle {p['id']} (no pangram left): {p['center'].upper()} + {p['outer'].upper()}")
                break

    PUZZLES.write_text(json.dumps(data, separators=(",", ":")))
    counts = [len(p["answers"]) for p in puzzles]
    print(f"removed {len(removed)} distinct words; answers per puzzle now {min(counts)}-{max(counts)}")
    print("removed:", " ".join(sorted(removed)))


if __name__ == "__main__":
    main()

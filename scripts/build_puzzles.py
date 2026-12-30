"""Generate public/puzzles.json from a system word list.

Each puzzle is seven distinct letters: one center letter plus six outer
letters. A valid answer is 4+ letters, uses only those letters (repeats
allowed), and always includes the center letter. Every puzzle is seeded
from a real word that uses all seven letters, so each has at least one
pangram.

Usage: python3 -I scripts/build_puzzles.py [wordlist] [count]
"""

import json
import random
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORDLIST = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/usr/share/dict/american-english")
COUNT = int(sys.argv[2]) if len(sys.argv) > 2 else 400
SEED = 20261225
START_DATE = "2026-12-20"  # a Sunday; puzzle 1 is the puzzle for the week starting this date

# Sized for a weekly puzzle: about 60 words on average.
MIN_ANSWERS, MAX_ANSWERS = 40, 100
MIN_SCORE, MAX_SCORE = 150, 500


def load_blocklist():
    roots, exact = [], set()
    for line in (ROOT / "scripts" / "blocklist.txt").read_text().splitlines():
        line = line.strip().lower()
        if not line or line.startswith("#"):
            continue
        if line.endswith("*"):
            roots.append(line[:-1])
        else:
            exact.add(line)
    return roots, exact


def is_blocked(word, roots, exact):
    return word in exact or any(word.startswith(r) for r in roots)


def mask(word):
    m = 0
    for ch in word:
        m |= 1 << (ord(ch) - 97)
    return m


def score(word, is_pangram):
    return (1 if len(word) == 4 else len(word)) + (7 if is_pangram else 0)


def main():
    roots, exact = load_blocklist()
    words = set()
    for w in WORDLIST.read_text(encoding="utf-8").split():
        # lowercase-only drops proper nouns; isalpha drops possessives/hyphens
        if len(w) >= 4 and w.isascii() and w.isalpha() and w.islower() and "s" not in w:
            if not is_blocked(w, roots, exact):
                words.add(w)

    # Sorted so the same word list and SEED always give the same puzzles
    # (Python's set order changes from run to run).
    by_mask = defaultdict(list)
    for w in sorted(words):
        m = mask(w)
        if bin(m).count("1") <= 7:
            by_mask[m].append(w)

    pangram_masks = sorted(m for m in by_mask if bin(m).count("1") == 7)
    rng = random.Random(SEED)
    rng.shuffle(pangram_masks)

    puzzles = []
    for pm in pangram_masks:
        bits = [b for b in range(26) if pm >> b & 1]
        # every subset of the 7 letters that has words
        pool = []
        sub = pm
        while sub:
            pool.extend(by_mask.get(sub, ()))
            sub = (sub - 1) & pm
        centers = bits[:]
        rng.shuffle(centers)
        for c in centers:
            answers = sorted(w for w in pool if mask(w) >> c & 1)
            total = sum(score(w, mask(w) == pm) for w in answers)
            if MIN_ANSWERS <= len(answers) <= MAX_ANSWERS and MIN_SCORE <= total <= MAX_SCORE:
                outer = "".join(chr(97 + b) for b in bits if b != c)
                puzzles.append({
                    "id": len(puzzles) + 1,
                    "center": chr(97 + c),
                    "outer": outer,
                    "answers": answers,
                })
                break
        if len(puzzles) >= COUNT:
            break

    out = ROOT / "public" / "puzzles.json"
    out.write_text(json.dumps({"version": 1, "start": START_DATE, "puzzles": puzzles}, separators=(",", ":")))
    counts = [len(p["answers"]) for p in puzzles]
    print(f"{len(words)} candidate words, {len(pangram_masks)} pangram letter sets")
    print(f"wrote {len(puzzles)} puzzles to {out.relative_to(ROOT)} ({out.stat().st_size // 1024} KB)")
    print(f"answers per puzzle: min {min(counts)}, max {max(counts)}, avg {sum(counts) / len(counts):.1f}")


if __name__ == "__main__":
    main()

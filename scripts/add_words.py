"""Add the words in scripts/add_words.txt to every upcoming puzzle they fit.

Puzzles that have already started are left alone, so nobody's rank moves. Letters, puzzle order and existing answers never change. Safe to rerun; run it
after build_puzzles.py and clean_answers.py, then rebuild the definitions:

    python3 -I scripts/add_words.py
    /tmp/wn-venv/bin/python -I scripts/build_definitions.py
"""

import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
PUZZLES = ROOT / "public" / "puzzles.json"


def main():
    lines = (ROOT / "scripts" / "add_words.txt").read_text().splitlines()
    words = [w.strip() for w in lines if w.strip() and not w.startswith("#")]
    data = json.loads(PUZZLES.read_text())
    today = datetime.now(ZoneInfo("America/Denver")).date()  # puzzles change Sundays, Mountain time
    started = (today - date.fromisoformat(data["start"])).days // 7 + 1
    for p in data["puzzles"][max(started, 0):]:
        letters = set(p["center"] + p["outer"])
        new = {w for w in words if len(w) >= 4 and p["center"] in w and set(w) <= letters} - set(p["answers"])
        if new:
            p["answers"] = sorted([*p["answers"], *new])
            print(f"puzzle {p['id']}: added {', '.join(sorted(new))}")
    PUZZLES.write_text(json.dumps(data, separators=(",", ":")))


if __name__ == "__main__":
    main()

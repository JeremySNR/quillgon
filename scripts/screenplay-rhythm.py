"""Measure speaking turns in local, text-based, single-column screenplay PDFs.

Optional research tool. Requires Python 3 and PyMuPDF. No network requests.
Prints aggregate statistics per filename, never script text or character names.
"""

import csv
import re
import statistics
import sys
from collections import Counter
from pathlib import Path

import fitz


def body_lines(pdf):
    """Exclude page furniture. Assume a roughly US Letter live area in points."""
    for page in pdf:
        rows = []
        for block in page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)["blocks"]:
            for line in block.get("lines", []):
                x, y = map(round, line["bbox"][:2])
                text = "".join(span["text"] for span in line["spans"]).strip()
                if 52 <= y <= 745 and text and 70 <= x <= 527:
                    rows.append((y, x, text))
        yield sorted(rows)


def measure(pdf):
    rows = [row for page in body_lines(pdf) for row in page]
    cue = Counter(x for _, x, s in rows
                  if 229 <= x <= 308 and s.isupper() and len(s) < 35 and "(" not in s)
    speech = Counter(x for _, x, s in rows if 156 <= x <= 201 and not s.startswith("("))
    if max(cue.values(), default=0) < 150 or max(speech.values(), default=0) < 300:
        return None

    cx, dx = cue.most_common(1)[0][0], speech.most_common(1)[0][0]
    turns = []
    active = False
    last_name = ""
    for y, x, text in rows:
        name = text.split("(")[0].strip()
        if abs(x - cx) <= 3 and name.isupper() and len(text) < 52:
            if not (y < 96 and "CONT" in text and name == last_name and turns):
                turns.append(0)
            active = True
            last_name = name
        elif abs(x - dx) <= 3:
            if active:
                turns[-1] += len(re.findall(r"[^\W_]+(?:[’'][^\W_]+)*", text))
        elif x < dx - 15 or y > 737:
            active = False

    lengths = sorted(n for n in turns if n)
    if not lengths:
        return None
    n = len(lengths)
    return {
        "turns": n,
        "spoken_words": sum(lengths),
        "median": statistics.median(lengths),
        "p90": lengths[int(0.90 * (n - 1))],
        "pct_1_to_3": round(100 * sum(k <= 3 for k in lengths) / n, 1),
        "pct_30_plus": round(100 * sum(k >= 30 for k in lengths) / n, 1),
    }


if __name__ == "__main__":
    if not sys.argv[1:]:
        sys.exit("Usage: python3 scripts/screenplay-rhythm.py path/to/*.pdf")
    output = None
    for filename in sorted(sys.argv[1:]):
        with fitz.open(filename) as doc:
            stats = measure(doc)
        if stats is None:
            print("No consistent cue/dialogue columns:", filename, file=sys.stderr)
            continue
        row = {"file": Path(filename).stem, **stats}
        if not output:
            output = csv.DictWriter(sys.stdout, fieldnames=list(row))
            output.writeheader()
        output.writerow(row)

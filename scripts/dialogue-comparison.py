"""Explore the original Cornell Movie-Dialogs ZIP locally. Requires Python 3 + NumPy.

Use the corpus linked from docs/screenplay-analysis.md. No network or extraction
to disk. The unit of analysis is a film. Only aggregate results are printed.
"""

import collections
import re
import sys
import zipfile

import numpy as np

WORD = re.compile(r"[^\W_]+(?:[’'][^\W_]+)*")
FIELDS = " +++$+++ "
METRICS = ["median", "p90", "1–3 (%)", "30+ (%)", "? after ? (%)",
           "shared (%)", "unpaired (%)", "shared minus unpaired (pp)"]


def rows(archive, name):
    with archive.open(f"cornell movie-dialogs corpus/{name}.txt") as file:
        for row in file:
            yield row.decode("latin-1").rstrip("\n\r").split(FIELDS)


def lengths_and_pairs(archive):
    lines = {}
    lengths = collections.defaultdict(list)
    for uid, person, movie, _, text in rows(archive, "movie_lines"):
        words = WORD.findall(text.lower())
        if not words:
            continue
        lengths[movie].append(len(words))
        lines[uid] = (person, "?" in text, {word for word in words if len(word) >= 4})

    pairs = collections.defaultdict(lambda: collections.defaultdict(list))
    for _, _, movie, chain in rows(archive, "movie_conversations"):
        ids = re.findall(r"L\d+", chain)
        for a, b in zip(ids, ids[1:]):
            if a not in lines or b not in lines:
                continue
            left, right = lines[a], lines[b]
            if left[0] != right[0]:
                pairs[movie][left[0], right[0]].append((left, right))
    return lengths, pairs


def measures(lengths, by_speaker):
    lengths = sorted(lengths)
    n = len(lengths)
    questions = double = exchanges = shared = 0
    unpaired = 0.0
    for pairs in by_speaker.values():
        for a, b in pairs:
            questions += a[1]
            double += a[1] and b[1]
        # Compare a reply to all OTHER prompts from the same speaking
        # partner in this film. Count each observed exchange once.
        if len(pairs) < 2:
            continue
        exchanges += len(pairs)
        for i, (_, reply) in enumerate(pairs):
            shared += not reply[2].isdisjoint(pairs[i][0][2])
            unpaired += sum(not reply[2].isdisjoint(prompt[2])
                            for j, (prompt, _) in enumerate(pairs) if i != j) / (len(pairs) - 1)
    if not exchanges or not questions:
        return None
    return [np.median(lengths), lengths[int(0.90 * (n - 1))],
            100 * sum(v <= 3 for v in lengths) / n,
            100 * sum(v >= 30 for v in lengths) / n,
            100 * double / questions, 100 * shared / exchanges,
            100 * unpaired / exchanges, 100 * (shared - unpaired) / exchanges]


def compare(archive):
    lengths, pairs = lengths_and_pairs(archive)
    films = []
    for mid, _, date, score, votes, genres in rows(archive, "movie_titles_metadata"):
        if int(votes) < 1000 or len(lengths[mid]) < 120:
            continue
        metrics = measures(lengths[mid], pairs[mid])
        if metrics:
            films.append((float(score), int(date[:4]), int(votes),
                          set(re.findall(r"'([^']+)'", genres)), len(lengths[mid]), metrics))

    low = [row for row in films if row[0] <= 6]
    high = [row for row in films if row[0] >= 7.5]
    for name, sample in [("All eligible", films), ("At most 6.0", low), ("At least 7.5", high)]:
        print(name, len(sample), "films,", sum(r[4] for r in sample), "turns, median year",
              np.median([r[1] for r in sample]), "median votes", np.median([r[2] for r in sample]))

    # Descriptive intervals only. The films themselves are a convenience sample.
    rng = np.random.default_rng(2026)
    def summaries(group):
        values = np.array([row[-1] for row in group])
        draws = rng.integers(0, len(group), (5000, len(group)))
        return np.median(values, axis=0), np.median(values[draws], axis=1)

    lower, samples_low = summaries(low)
    higher, samples_high = summaries(high)
    bounds = np.percentile(samples_high - samples_low, [2.5, 97.5], axis=0)

    # Sensitivity check on the continuous scale using all eligible films.
    # Estimate each feature as a function of historical rating, year,
    # log(vote count) and common genres. No causal interpretation.
    counts = collections.Counter(genre for row in films for genre in row[3])
    genres = sorted(genre for genre, count in counts.items() if count >= 20)
    x = np.array([[1, score, year - 1990, np.log(votes), *(g in tags for g in genres)]
                  for score, year, votes, tags, _, _ in films])
    y = np.array([row[-1] for row in films])
    slope = np.linalg.lstsq(x, y, rcond=None)[0][1]
    print("Groups are film medians. Gap is high minus low. Slope is per rating point.")
    print(f"{'Measure':29} {'All':>6} {'Low':>6} {'High':>6} {'Gap':>6} {'Bootstrap 95%':>15} {'Slope':>7}")
    for i, label in enumerate(METRICS):
        print(f"{label:29} {np.median(y[:, i]):6.2f} {lower[i]:6.2f} {higher[i]:6.2f} "
              f"{higher[i] - lower[i]:6.2f} [{bounds[0,i]:6.2f},{bounds[1,i]:6.2f}] {slope[i]:7.3f}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 scripts/dialogue-comparison.py path/to/cornell_movie_dialogs_corpus.zip")
    with zipfile.ZipFile(sys.argv[1]) as corpus:
        compare(corpus)

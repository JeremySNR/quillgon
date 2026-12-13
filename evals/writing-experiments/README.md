# Writing experiments: the manuscripts and the raw reports

The material behind [docs/writing-experiments.md](../../docs/writing-experiments.md): every full manuscript the pipeline produced for the test book *Quorum*, the plan each was written from, and every evaluation exactly as the scripts wrote it. Nothing here is used by the app or by the automated tests; it is for anyone who wants to check a figure, read what a score was given to, or compare their own run against these.

All five books were generated end to end by Quillgon from one concept, [scripts/concepts/quorum.md](../../scripts/concepts/quorum.md), with the default models, and were not edited by hand. Absolute paths in logs and reports have been shortened (`~`, `<scratch>`).

## What is here

| Folder | What it holds |
|---|---|
| `manuscripts/` | The full text of each build, one Markdown file each, with chapter and scene headings. |
| `plans/` | For each build, every scene's plan: point of view, purpose, steps, outcome and how it ends. |
| `reports/quorum-N/` | What the build itself wrote: the build summary, the plan check and its revisions, the proofread (builds 4 and 5), the app's test reads of the plan and of the text (`.json` and `.md`), style counts, the cost of every model call (`costs.jsonl`) and the health log. |
| `reports/quorum-3-proofread/` | The first trial of the whole-book proofread, on a copy of build 3. |
| `reports/quorum-3-stricter-reader/` | Build 3 read again by the app's test reader after its scale was made stricter. |
| `tough-reader/` | The tough reader's results for each build (`scripts/tough-read.ts`): faults and score for ten scenes, every blind pairing with its reason, the whole-book verdict, and the two controls. |
| `scene-comparisons/` | The four scene comparisons (`scripts/scene-ablation.ts`): every version of every scene, its score, its contradictions and every blind pairing, with the printed summary beside each (`.txt`). `4-trial-prompt.md` is the writer prompt tried in the fourth. |
| `build-logs/` | The timed log of each build (`.txt`). |

## The builds

| Build | What was new in it | Scene score (of 5) | Whole book (of 10) |
|---|---|---|---|
| `quorum-1` | The pipeline before these experiments | 3.6 | 5 |
| `quorum-2` | Leaner scene plans | 3.5 | 6 |
| `quorum-3` | The short-brief writer | 4.0 | 5 |
| `quorum-3-proofread` | Build 3 after the whole-book proofread (reports only; the text differs from build 3 in five scenes) | 4.0 | 6 |
| `quorum-4` | A fuller brief, proofread built in | 3.9 | 6 |
| `quorum-5` | The plan revised until its check passes | 4.0 | 6 |

`tough-reader/quorum-1-first-scale.json` is build 1 read before the reference scenes were made a fairer match in length (3.5); `quorum-1.json` is the read the table uses.

## What is not here

- **The published reference scenes.** The tough reader compares against scenes from five published novels, named in each result file. Their text is kept out of the repository; `scripts/tough-read.ts prepare` builds your own set from plain-text files.
- **The author's own book.** The experiments log also reports scores for *Gybergoria*; its manuscripts and reports are not included.

## Running the same thing yourself

```bash
npx tsx scripts/rebuild-from.ts scripts/concepts/quorum.md ~/Novels/Quorum-mine --title Quorum --kind wildcard
npx tsx scripts/tough-read.ts read ~/Novels/Quorum-mine --scenes 10 --bouts 3 --out mine.json
npx tsx scripts/scene-ablation.ts ~/Novels/Quorum-mine --work /tmp/quorum-copy --set brief
```

A build costs about $7 and takes about two hours; a tough read about $1; a scene comparison about $1.50. Scores vary by a few tenths from run to run, and whole-book grades by a point.

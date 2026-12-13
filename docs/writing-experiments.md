# What we tested, what we changed, and what it bought

A record of the experiments behind Quillgon's writing pipeline (December 2026): each change, why it was made, how it was measured and what the measurement said. The README gives the summary; this is the working log, including the changes that did not help.

All figures come from the scripts in `scripts/` and can be re-run. The full manuscripts of every Quorum build and the raw reports behind each figure are in [evals/writing-experiments](../evals/writing-experiments/README.md). They are small samples (six to ten scenes, one book at a time), so read a difference of 0.2 in a score or two or three blind pairings as noise.

## How things are measured

**The tough reader** (`scripts/tough-read.ts`), run on gpt-6.3-astra, a different model from the one that writes:

- **Scene score, 1 to 5.** Faults are named before the score. 3 is a competent draft, 4 would sit comfortably in a published novel.
- **Blind pairings.** Each scene is paired, three times, against a scene from a published novel and against an "unplanned" scene (the same model given the story so far and one line of purpose). The reader must pick one.
- **Whole-book grade, 1 to 10.** One read of the whole manuscript. 5 is a competent unpublished manuscript, 7 is publishable.
- **Controls.** Published scenes score 4.5 and win about half their pairings. Unplanned scenes score 4.0.

**The scene comparison** (`scripts/scene-ablation.ts`): six scenes of a finished book are each rewritten several ways. Every version is scored, every pair of versions is compared blind in both orders, and each version is checked for contradictions with the book and for whether it reaches the planned ending.

**The app's own test reader** was giving nearly every scene 5 out of 5, so it could not tell these changes apart. It was made stricter part-way through (see step 6).

## The books

Two concepts were built repeatedly: *Gybergoria* (the author's original book, rebuilt from its concept) and *Quorum* (galactic politics, written to test the pipeline on a different kind of story). Each Quorum build is 20 scenes and 38,000 to 40,000 words.

| Build | What was new in it | Scene score | Wins vs published | Wins vs unplanned | Whole book | Cost, time |
|---|---|---|---|---|---|---|
| Gybergoria, original | The first pipeline | 2.3 | — | — | 3 | — |
| Gybergoria rebuild 1 | Early pipeline improvements | 3.7 | — | — | 5 | — |
| Gybergoria rebuild 2 | Further pipeline improvements | 3.8 | — | — | 6 | — |
| Quorum | Same pipeline as rebuild 2 | 3.6 | 0 of 30 | 0 of 30 | 5 | — |
| Quorum-2 | Leaner scene plans (step 1) | 3.5 | 0 of 30 | 0 of 30 | 6 | $5.18, 82 min |
| Quorum-3 | Short-brief writer (step 3) | 4.0 | 0 of 30 | 2 of 30 | 5 | $5.80, 98 min |
| Quorum-3, proofread | Whole-book proofread (step 4) | 4.0 | 0 of 30 | 5 of 30 | 6 | + about $1, 14 min |
| Quorum-4 | Fuller brief, proofread built in (step 5) | 3.9 | 0 of 30 | 1 of 30 | 6 | $7.26, 121 min |
| Quorum-5 | Plan revised until its check passes (step 7) | 4.0 | 0 of 30 | 5 of 30 | 6 | $7.06, 117 min |

A dash means the figure was not recorded.

## The changes, in order

### 1. Leaner scene plans

- **Why:** plans in the first Quorum averaged 7.8 steps and 415 words per scene. The suspicion was that the writer was transcribing the plan.
- **Change:** the planner was held to three to five steps of one sentence each.
- **Result (Quorum-2):** plans fell to 4.9 steps and 104 words. The whole-book grade rose from 5 to 6; the scene score did not move (3.6 to 3.5) and the book still lost every blind pairing.
- **Verdict:** kept. It helped the book's shape, not the scenes.

### 2. Finding which stage was hurting

Three scene comparisons on Quorum-2, six scenes each.

**Which stage helps?**

| Version | Score | Blind pairings won (of 36) |
|---|---|---|
| Unplanned | 4.00 | 36 |
| The plan given to a bare model | 3.17 | 18 |
| The app's writer (plan plus the long rulebook) | 3.33 | 7 |
| The writer's scene after the editing passes | 3.33 | 11 |

Every planned version lost every pairing against the unplanned one. The editing passes beat the unedited writer 8 times in 12, so they were helping a little.

**Which part of the plan hurts?**

| Version | Score | Blind pairings won (of 36) |
|---|---|---|
| Unplanned | 3.83 | 34 |
| Unplanned, but told where the scene must end and what must come out | 3.67 | 24 |
| The whole plan and its context, without the steps | 3.33 | 8 |
| The whole plan | 3.17 | 6 |

Telling the writer only the destination cost little. Everything else the plan carried (the steps, who knows what, voice notes, threads) cost a lot: handed all of it, the model wrote people confirming what was already settled.

### 3. The short-brief writer

- **Change:** the writer's prompt went from about 1,000 words to a short one, and its brief was cut to the story so far, what the scene is for, where it must end and what must come out. What the plan knows is used to check the scene afterwards. A setting ("How the AI uses your scene plans") brings step-by-step following back.
- **Result (scene comparison, six Quorum-2 scenes):**

| Version | Score | Contradictions | Missed the planned ending | Blind pairings won (of 24) |
|---|---|---|---|---|
| Unplanned | 3.83 | 24 | 6 of 6 | 19 |
| New writer, short brief | 4.00 | 2 | 0 of 6 | 10 |
| New writer, following the steps | 3.67 | 2 | 0 of 6 | 7 |

- **Result (Quorum-3, a full build):** scene score rose from 3.5 to 4.0 and the book won its first pairings against unplanned scenes (2 of 30). But the whole-book grade fell from 6 to 5. With less in the brief, a deadline moved between scenes, two characters changed between "he" and "she", and the same kind of opening recurred.
- **Verdict:** kept, with the next two steps to repair what it broke.

### 4. Whole-book proofread

- **Change:** one read of every scene for slips between them and for moves used too often, then a correction of each scene named, changing only those words (`scripts/proof.ts`; "Proofread the whole book" in the app).
- **Result (a copy of Quorum-3):** 8 slips found, 5 scenes corrected, 14 minutes. Whole-book grade 5 to 6; wins against unplanned scenes 2 to 5 of 30; the continuity complaints disappeared from the verdict.
- **Verdict:** kept, and now runs at the end of every build.

### 5. A brief that holds people and figures still

- **Change:** the brief now lists who is present (who they are, he or she, one line on how each talks), the figures and dates already fixed, and how the last six scenes opened. Scene outcomes were held to one or two sentences.
- **Result (Quorum-4):** 3.9, 1 of 30 against unplanned, whole book 6. No continuity or repeated-opening complaints. The proofread still found 9 slips.
- **Verdict:** kept. It prevents the slips at source; it did not raise the grade beyond what the proofread alone had reached.

### 6. A stricter test reader in the app

- **Change:** the app's reader now says where its attention drifted and what it would skip before it scores, on a scale where 3 is a sound scene. It also gives a whole-book verdict (repetition, where it sags, the ending, a grade out of 10).
- **Result (Quorum-3):** the old reader averaged 5.0 out of 5; the new one 3.05, with a whole-book grade of 6 and the same faults the tough reader named. On Quorum-4 it averaged 3.6.
- **Verdict:** kept. The app's numbers now mean something.

### 7. Revising the plan until its check passes

- **Why:** Quorum-4's two largest faults (one character given the same moral test five times; the central character kept out of the viewpoint at decisive moments) had both been named by the plan check before any prose was written. One round of revision had not fixed them.
- **Change:** the plan is revised, checked again and revised once more while serious findings remain ("Revise the plan to fix these" in the app). The planner was also told to put the central person in the room, and in the viewpoint, for the hardest moments, and not to give a character the same test twice.
- **Result (Quorum-5):** two rounds, 11 scene plans changed, findings 4 to 3. Scene score 4.0, 5 of 30 against unplanned, whole book 6. Those two faults did not appear in its verdict.
- **Verdict:** kept, but it did not lift the grade.

### 8. Trial: three extra instructions to the writer

- **Why:** the faults that remain are habits of the prose (below).
- **Change tried:** do not narrate the viewpoint character weighing the easy option and declining it; bring in something from a life outside the room; cut gestures that could be moved to any other scene.
- **Result (scene comparison, six Quorum-5 scenes):** trial 4.00 against the current writer's 3.83; won 7 of their 12 pairings; 2 contradictions against 4.
- **Verdict:** not adopted yet. The edge is within noise on this sample.

## Where it stands

- **Scenes** have gone from 2.3 to about 4.0 out of 5, level with what the same model writes with no plan, while reaching the planned ending every time and contradicting the book about a tenth as often (2 contradictions in six scenes against 24).
- **Books** have gone from 3 to 6 out of 10 and have held at 6 for three builds running.
- **No build has won a blind pairing against a published scene.**
- **Cost** has risen from about $5 and 80 minutes to about $7 and two hours a book, mostly the proofread and the stricter final read.

**What holds the grade at 6.** The tough reader makes the same complaints on every recent build:

- characters all argue in the same clipped, precise way;
- the viewpoint character notices the expedient option, weighs it and declines, repeatedly;
- a small stock of gestures (cups, chairs, pressing send) fills the gaps and ends too many scenes;
- the public argument is fully worked out while the private life behind the central choice is thin.

## Not yet tested

- Whether the gains carry to a different book: Gybergoria has not been rebuilt with the current pipeline, and the proofread has not been run on it.
- The published reference scenes are older, out-of-copyright novels; modern ones may be a harder or an easier bar.
- The two new buttons in the app (proofread, revise the plan) against a live model.

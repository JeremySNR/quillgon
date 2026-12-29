# Adaptive writing

A scene can do exactly what was planned and still feel wrong. This experiment lets Quillgon use what happened on the page to reconsider its own plan at a few points in a first draft. You can start with a premise. The rest of the writing tools still work independently.

**Standard is the default.** The choice belongs to one project. The experiment keeps the model, role and reasoning settings you chose. A comparison uses more calls. It can find an interesting change, miss one or disagree with itself.

## Try it on the desktop

1. Create a project. Choose Practice to try the controls without an API. Practice writes placeholder text.
2. Open **Settings → Adaptive writing**. Choose **Adaptive**. Select the checks you want and set an allowance for extra work. Choose **Save version and enable**. Quillgon saves your work and a return point. No drafting has started.
3. For a new novel, enter the idea and choose **Draft from brief**. This delegates the plot, the first proposed structure, the scene plans, a review and a first draft. Keep using **Story planning** if you want to make those choices yourself. For a screenplay, choose **Continue with the film brief** and write from the Film desk. A memoir starts with your interviews and chapter choices.
4. Look in **Writing history** on the same settings tab. You can see the passages that supported a choice, disagreements, checks that failed and comparisons skipped for cost. A reader’s impression is one possible response to those pages.
5. After a stop, resume the same draft. If you changed the brief, pinned events or pending choices, continue in Story planning. Quillgon avoids choosing over an existing manual plan.

### Get your earlier work back

| What you want | How to do it |
| --- | --- |
| Keep the current pages and turn off the experiment | Choose **Standard → Use standard writing**. |
| Return to just before enabling | Find the `before-adaptive-…` name in Writing history. Open it in **What-ifs**. |
| See an earlier take when a different sequence won | Look for `first-take-…` under that decision. Open it in **What-ifs**. |
| Start from a specific save | Choose **History → Continue from here → Open new what-if**. |
| Return to the latest draft | Select the branch you were on in **What-ifs**. |

Opening an automatic bookmark creates a new editable branch. The bookmark stays at its original version. Opening a normal branch continues that branch. A first take ends at the comparison, so it does not contain later chapters. History covers saved work in that project folder. Make a separate backup of the entire folder, including hidden files, before moving between app versions or computers. Audio recordings stay outside Git. Older app versions may discard unfamiliar settings when saving.

## What the switches do

**Try two voices before planning.** The writer tries an ordinary moment and a demanding one in each treatment. The judge gets the writing alone. A clear preference yields a direction for the writer and up to two quoted examples in Writing history. The sample events have no place in the story record. An existing chosen voice takes precedence.

**Read without the outline.** At selected chapter and sequence boundaries, a reader gets recent pages and its previous impression. It reports where attention moved, what it expects, a passage it would miss and any loss of interest. A matching quotation is required. The writer may receive one live question and one unambiguous passage. A prediction cannot give a character knowledge. The app connects planning concerns to a uniquely identified scene only after the reading. Changed pages invalidate affected readings.

**Try a different choice across two scenes.** The planner can consider adjoining scenes together. During drafting a selected pair gets two paths from the same preceding pages. The second scene lets the reader see a consequence. Both paths must respect the brief and allow the surrounding story to continue. The reader sees the two versions in both orders. A split or a tie keeps the first. Two rejections of both can trigger one fresh proposal within budget. A winning change also has to pass the story checks. The related cards, summaries, pages and extracted state are saved together. A changed card, placement, chapter direction or lock removes permission to adapt that plan.

**Protect distinctive writing.** The novel line editor can set aside a verified passage. If a new scene departs from a machine-generated direction, the system can compare it with the usual correction before adopting either. A disputed claim can trigger a separate reading for a possible guess or bluff. The reviser gets evidence from two distinct passages. This reading cannot grant knowledge, resolve a warning, override a planned reveal or skip the repair. In scripts the dialogue edit can keep a line or silent action. The usual continuity and format checks remain in place.

**Adjust the remaining word targets.** The novel writer remeasures finished pages and divides the balance across unwritten scenes. A consistent difference between requested and actual length can affect future requests. A manual edit still counts toward the total, but drops that sample from the prediction. Each request stays within roughly 20% of its original allocation. These are targets, never a reason to pad a final paragraph. Film length uses the screenplay layout shared with PDF export. Exclude the title sheet when counting story pages.

Life writing uses a narrower set of choices. It compares arrangements of traceable words from interviews with the narrator. It keeps another witness’s account distinct from the narrator’s voice. Sensitive, withdrawn and off-record statements are ineligible. Conflicting versions and uncertain details can remain in the source material without being auditioned. Earlier chapters must be approved and their sources eligible to contribute a reading. The existing interview, pen and approval controls still apply.

## What it costs

The extra allowance starts at **US$1**. Change it from $0 to $100. That amount applies across branches and sessions in this project folder. **Ordinary planning, drafting, checking, corrections and any separately requested edit or comparison are additional.** Check your normal estimate separately. Reverting the manuscript cannot refund calls.

The adapter reserves a conservative estimate before a metered request and settles it using reported usage and configured prices. A request may be skipped even if a small balance remains. Missing prices or an unreadable local spending record prevent further metered experiments. An interrupted request with unknown usage can leave a reservation. The file `.engine/adaptive-spent.json` is local to the project and outside version history. A folder copied without it has no spending history. The estimate is independent of your provider’s billing and account limits. Subscription-backed Codex calls use their own quota. A dollar allowance cannot measure that quota. Set the allowance to zero to skip extra calls, or use Standard to disable the whole experiment.

## From a source checkout

These commands run from the repository root after installing dependencies. Start in a new folder. The example is offline. Omit `--offline` only when you intend to use a configured provider.

```sh
pnpm quillgon init example --title "The portrait" --premise "A sculptor has three hours to make the only portrait of her father." --words 9700 --offline
pnpm quillgon adaptive on --budget 1 --dir example
pnpm quillgon estimate --dir example
pnpm quillgon adaptive draft --yes --dir example
pnpm quillgon adaptive status --dir example
pnpm quillgon log --json --dir example
pnpm quillgon branch --dir example
```

For film use `--screenplay --pages 100` with `init` in place of `--words 9700`. Supply `--brief file` or `--premise text`. New projects also accept `--adaptive`. Replace the example names and hash below with the actual bookmark and full commit ID from your own book.

```sh
pnpm quillgon adaptive off --dir example
pnpm quillgon branch switch before-adaptive-0123456789 --dir example
pnpm quillgon adaptive continue FULL_COMMIT_ID --yes --dir example
```

The commit must belong to the current branch’s history. Each recovery opens a new branch. Using `off` alone keeps all existing text.

## Compare complete works

Make a separate folder for each version, with the same form, brief, targets, provider settings and cost limits. Keep the prompts and results separate. The following command creates a private, offline reading panel. It does not contact anyone.

```sh
pnpm quillgon edit panel --dir first --against second --out new-panel
pnpm quillgon edit score new-panel
```

Give each reader a different file from `readers`. A day later give them the matching file in `recall` before they reread. Put returned JSON files in `responses`. Score them before revealing which book was which. Keep `private` with the organiser. The HTML files contain the complete works. Get permission before sharing any text. Reader feedback is separate from the story and never changes it automatically.

The next command sends both complete novels or screenplays to the first project’s configured judge. It has its own spending limit for metered calls. A Codex judge uses subscription quota. Run it only with permission to send both manuscripts. If they cannot fit, it does not silently compare excerpts.

```sh
pnpm quillgon adaptive compare --dir first --against second --budget 1 --yes
```

The combined verdict uses `a` for the first project and `b` for the second. The second individual ballot reverses them. These are two readings by the same judge. Treat disagreement as inconclusive. A win against an earlier draft only tells you about that pair. Check other briefs, full-length work, outside comparisons and readers’ reasons before drawing conclusions about quality.

## Local checks

- `pnpm test` exercises drafting, recovery, interruptions, source permissions, spending and the existing writing modes.
- `pnpm e2e:adaptive` runs the desktop renderer against a temporary offline project.
- `pnpm check:adaptive-lengths --film` checks printed film lengths, exports and reimport. `pnpm check:adaptive-lengths --prose` uses controlled word-count errors to test the forecast. Neither measures literary quality.

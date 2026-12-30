# Adaptive writing

**Standard is the default.** You can try two other ways of writing a first draft. Each choice belongs to one project and uses the models, roles and reasoning settings you chose.

## Write fiction straight from the idea

1. Choose **Fiction**. Give the story a working title. Under **How would you like to start?**, choose a short story, novella or novel with flexible length. For an empty project, you can also choose a method in **Settings → Adaptive writing**.
2. Choose **Create book**. Quillgon saves a return point. No drafting starts yet. Check the writing allowance, enter your idea and choose **Draft from brief**. Practice mode uses placeholders without contacting an AI provider.
3. Short stories take one pass. For a novella or novel the writer sees the previous chapters in full and decides whether the book ends with the current one. The next call includes any edits you made to the earlier text. Each chapter gets a separate save in History.
4. If the writer pauses, check the allowance and choose **Resume first draft**. After 32 chapters in one run, Quillgon pauses between chapters. It never asks for an ending to fit that pause. Provider input limits still apply. If the manuscript becomes too large for the selected writer, the previous chapters stay saved. No earlier pages are silently removed.

The writer sees the title, genre, premise, point of view, tense and any author directions in the brief, including locked plot points and a chosen voice. The usual automatic outline, scene cards, style passes, continuity extraction and rewrites are skipped. The manuscript still needs an ordinary reading for contradictions. A narrator and a scene per chapter let you edit and export it. For a project with an existing plan, start from a saved version before planning or use a planned draft.

For a spelling or style check, save your settings and choose **Settings → Style → Check the whole book**. This runs locally and leaves the text unchanged. Put any style instructions essential to a direct draft in your brief.

You can change the saved pages between chapters. To change the brief or form after writing starts, open the earlier version in **History**. Direct writing takes no numerical word target. A rich brief is welcome, including any personal constraints you do want observed.

### A note for a short story

In **Settings → Adaptive writing** choose **Short story**. **Try a character note** offers one suggestion for the brief.

> Each person in this story has a life the premise knows nothing about. Allow what they want for themselves to complicate it. Trust the reader to notice.

You can edit the note, write your own, or clear it before saving. It is off by default. The writer receives it alongside your existing notes in the same call. The original brief stays intact. A saved story note only applies to the short story method. It has no effect on a novella, novel, film, life story or planned draft.

![Adaptive writing in Practice mode with a short story selected, the optional character note filled in and a one-dollar writing allowance](screenshots/adaptive-writing.png)

In a small trial one model preferred the added direction on four different short stories under two questions in both reading orders. These were four pairs of first drafts. Repeated readings by the same model do not measure human preference. There is no evidence here for applying that direction to every story or genre.

## Write with a plan

1. Create a project. Choose Practice to try the controls without an API. Practice writes placeholder text.
2. Open **Settings → Adaptive writing**. Choose **Adaptive**. Select the checks you want and set an allowance for extra work. Choose **Save version and enable**. Quillgon saves your work and a return point. No drafting has started.
3. For a new novel, leave **Draft method** on **Plan first**, enter the idea and choose **Draft from brief**. This delegates the plot, the first proposed structure, the scene plans, a review and a first draft. Keep using **Story planning** if you want to make those choices yourself. For a screenplay, choose **Continue with the film brief** and write from the Film desk. A memoir starts with your interviews and chapter choices.
4. Look in **Writing history** on the same settings tab. You can see the passages that supported a choice, disagreements, checks that failed and comparisons skipped for cost. A reader’s impression is one possible response to those pages.
5. After a stop, resume the same draft. If you changed the brief, pinned events or pending choices, continue in Story planning. Quillgon avoids choosing over an existing manual plan.

### Get your earlier work back

| What you want | How to do it |
| --- | --- |
| Keep the current pages and turn off the experiment | Choose **Standard → Use standard writing**. |
| Try the same fiction brief again | After a direct draft, choose **Try another draft → Open original brief**. This opens a new what-if at the original brief and settings, before the first chapter. Your later edits stay on the current branch. Check the model and allowance before starting. |
| Return to just before enabling | Find the `before-adaptive-…` name in Writing history. Open it in **What-ifs**. |
| See an earlier take when a different sequence won | Look for `first-take-…` under that decision. Open it in **What-ifs**. |
| Start from a specific save | Choose **History → Continue from here → Open new what-if**. |
| Return to the latest draft | Select the branch you were on in **What-ifs**. |

Opening an automatic bookmark creates a new editable branch. The bookmark stays at its original version. Opening a normal branch continues that branch. A first take ends at the comparison, so it does not contain later chapters. History covers saved work in that project folder. Make a separate backup of the entire folder, including hidden files, before moving between app versions or computers. Audio recordings stay outside Git. Older app versions may discard unfamiliar settings when saving.

## What the switches do

**Try two voices before planning.** The writer tries an ordinary moment and a demanding one in each treatment. The judge gets the writing alone. A clear preference yields a direction for the writer and up to two quoted examples in Writing history. The sample events have no place in the story record. An existing chosen voice takes precedence.

**Remember earlier events.** For adaptive novels, the context looks for earlier events related to the current scene and its planned revelations, even across viewpoints. It uses only earlier extractions that match the saved prose. A related event can be a promise, refusal or something already done. It supplies context without transferring knowledge to another character. You can turn this off in **Settings → Writing**. An existing choice takes precedence.

**Read without the outline.** At selected chapter and sequence boundaries, a reader gets recent pages and its previous impression. It reports where attention moved, what it expects, a passage it would miss and any loss of interest. A matching quotation is required. The writer may receive one live question and one unambiguous passage. A prediction cannot give a character knowledge. The app connects planning concerns to a uniquely identified scene only after the reading. Changed pages invalidate affected readings.

**Try a different choice across two scenes.** The planner can consider adjoining scenes together. During drafting a selected pair gets two paths from the same preceding pages. The second scene lets the reader see a consequence. Both paths must respect the brief and allow the surrounding story to continue. The reader sees the two versions in both orders. A split or a tie keeps the first. Two rejections of both can trigger one fresh proposal within budget. A winning change also has to pass the story checks. The related cards, summaries, pages and extracted state are saved together. A changed card, placement, chapter direction or lock removes permission to adapt that plan.

**Protect distinctive writing.** The novel line editor can set aside a verified passage. If a new scene departs from a machine-generated direction, the system can compare it with the usual correction before adopting either. A disputed claim can trigger a separate reading for a possible guess or bluff. The reviser gets evidence from two distinct passages. This reading cannot grant knowledge, resolve a warning, override a planned reveal or skip the repair. In scripts the dialogue edit can keep a line or silent action. The usual continuity and format checks remain in place.

**Aim for a word count.** This starts off for new adaptive fiction. With it off, the size you chose helps plan the scope. The writer gets no scene quota and an alternative cannot lose for changing the word count. An explicit choice saved on an earlier project stays in place. With it on, the novel writer remeasures finished pages and divides the balance across unwritten scenes. A consistent difference between requested and actual length can affect future requests. A manual edit still counts toward the total, but drops that sample from the prediction. Each request stays within roughly 20% of its original allocation. These are targets, never a reason to pad a final paragraph. Film length uses the screenplay layout shared with PDF export. Exclude the title sheet when counting story pages.

A planned novel still uses the style sheet when the word count is off. To skip AI line editing, set **Settings → Style → Tidying rounds** to **0**. Local checks and automatic fixes such as spelling and preferred replacements still run. The estimate covers the selected maximum number of editing rounds. The editor can stop early.

Life writing uses a narrower set of choices. It compares arrangements of traceable words from interviews with the narrator. It keeps another witness’s account distinct from the narrator’s voice. Sensitive, withdrawn and off-record statements are ineligible. Conflicting versions and uncertain details can remain in the source material without being auditioned. Earlier chapters must be approved and their sources eligible to contribute a reading. The existing interview, pen and approval controls still apply.

## What it costs

The allowance starts at **US$1**. Change it from $0 to $100. The same amount applies across branches and sessions in this project folder. Reverting the manuscript cannot refund calls.

- **Direct fiction** uses the allowance for all metered calls in the direct draft. As the book grows, each chapter sends more pages. Long manuscripts can cost more than the starting allowance. A pause keeps the chapters already written.
- **Plan first**, **screenplays** and **life writing** use it for the extra readings, trials and competing drafts. Ordinary planning, drafting, checking and corrections cost extra. Check the usual estimate separately.
- Separately requested edits, reports and comparisons have their own costs.

The adapter reserves a conservative estimate before a metered request and settles it using reported usage and configured prices. A request may be skipped even if a small balance remains. Missing prices or an unreadable local spending record prevent further metered experiments. When a provider reports a cut-off answer, the draft keeps the last complete chapter. A request with missing usage can leave a reservation. The file `.engine/adaptive-spent.json` is local to the project and outside version history. A folder copied without it has no spending history. The estimate is independent of your provider’s billing and account limits. Subscription-backed Codex calls use their own quota. A dollar allowance cannot measure that quota. Set the allowance to zero to pause direct writing or skip optional calls. Use Standard to disable the experiment.

## From a source checkout

These commands run from the repository root after installing dependencies. Start in a new folder. The example is offline. Omit `--offline` only when you intend to use a configured provider.

```sh
pnpm quillgon init example --title "The portrait" --premise "A sculptor has three hours to make the only portrait of her father." --adaptive --form novella --offline
pnpm quillgon adaptive on --budget 1 --dir example
pnpm quillgon adaptive draft --yes --dir example
pnpm quillgon adaptive status --dir example
pnpm quillgon log --json --dir example
pnpm quillgon branch --dir example
```

For other direct forms use `--form story` or `--form novel`. For a plan use `--form planned` and optionally `--words 9700` to set its scope on creation. Only add `--word-target` if you want the scene requests to aim for that length. Turn it off again with `adaptive on --word-target=false`. For film replace `--form novella` with `--screenplay --pages 100`. Supply `--brief file` or `--premise text`.

For a short story you can add `--character-note` or `--story-note "Your direction"` to `init --adaptive --form story` or `adaptive on --form story`. Use `adaptive on --story-note=` to clear the note before drafting.

After a direct draft, `pnpm quillgon adaptive another --dir example --yes` opens a new what-if from the original brief. It does not start writing or reset the amount spent.

Use the bookmark and full commit ID from your own book in the recovery commands below.

```sh
pnpm quillgon adaptive off --dir example
pnpm quillgon branch switch before-adaptive-0123456789 --dir example
pnpm quillgon adaptive continue FULL_COMMIT_ID --yes --dir example
```

The commit must belong to the current branch’s history. Each recovery opens a new branch. Using `off` alone keeps all existing text.

## Compare complete works

For two versions in one project, open **Settings → Adaptive writing → Compare drafts**. Choose another finished version. Both should use the same form. The current version is A and the saved version is B in the combined AI result. The second reading for each question swaps those letters. The branch stays where it is.

- **Export blind reader copies** creates five offline copies under `export`. The reader order varies. Keep the file in `private/versions.json` with the key. It lists the current version as the original and the selected version as the revision.
- **Ask the AI reader** sends both works in full for four readings to the current project’s judge. Check the provider and separate comparison budget before confirming. Changes to either version or the judge during confirmation invalidate that request. The report stays in `export` and includes the reasons, order and quoted evidence. No text is changed. Practice mode only offers the offline copies.

For a controlled experiment, keep the same form, brief, provider settings, optional targets and cost limits. Keep writing inputs separate from the assessments. For versions in **different project folders**, the following command creates a private, offline reading panel. It does not contact anyone.

```sh
pnpm quillgon edit panel --dir first --against second --out new-panel
pnpm quillgon edit score new-panel
```

Give each reader a different file from `readers`. A day later give them the matching file in `recall` before they reread. Put returned JSON files in `responses`. Score them before revealing which book was which. Keep `private` with the organiser. The HTML files contain the complete works. Get permission before sharing any text. Reader feedback is separate from the story and never changes it automatically.

The next command sends both complete novels or screenplays to the first project’s configured judge. It has its own spending limit for metered calls. A Codex judge uses subscription quota. Run it only with permission to send both manuscripts. If they cannot fit, it does not silently compare excerpts. A paused direct draft must reach its ending before a whole-book comparison.

```sh
pnpm quillgon adaptive compare --dir first --against second --budget 1 --yes
```

Instead of `--against second` you can use `--against-branch other-name` for an AI comparison with a different local branch.

The default `--reading craft` considers a crucial moment and what follows. Try `--reading open` to ask which work the judge wants to give another reader. `--reading both` runs both questions separately under one budget. It sends each work four times, once per order and question. All four votes must agree to name a winner. The output distinguishes a consistent tie, an order split, a change between questions and a missing quotation. These comparisons cannot edit the manuscript.

The combined verdict uses `a` for the first project and `b` for the second. The second individual ballot reverses them. If a quotation fails the exact match, the comparison lists it under `unmatched` with the order, ballot letter and original project. The votes for that question are discarded. A missing word or a changed capital letter can be enough. Each question gets two readings by the same judge. Treat disagreement as inconclusive. A win against an earlier draft only tells you about that pair. Check other briefs, full-length work, outside comparisons and readers’ reasons before drawing conclusions about quality.

## Local checks

- `pnpm test` exercises drafting, recovery, interruptions, source permissions, spending and the existing writing modes.
- `pnpm e2e:adaptive` runs the desktop renderer against a temporary offline project.
- `pnpm check:adaptive-lengths --film` checks printed film lengths from 1 to 180 pages. After reimporting Fountain it compares both Fountain and Final Draft files byte for byte. `pnpm check:adaptive-lengths --prose` uses controlled word-count errors with the optional target switched on to test the forecast. Neither measures literary quality.

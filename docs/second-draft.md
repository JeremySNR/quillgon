# A second draft for a novel

A proofread can catch a deadline moving from Wednesday to Friday. A developmental edit can ask why the person who set that deadline would grant an extension. Quillgon lets you see how a proposed answer would change the story before you commit to it.

## Choose the size of the edit

Open **Reader report** and choose **Type of edit**. The default developmental edit can change whole scenes and update their plans. The two other options work on individual passages in the finished prose and preserve the existing plan.

- **Private lives** looks for a relationship that could change what the reader feels about later events. Try it when two people only seem to meet to exchange information. This differs from the character portraits in Writing settings, which help before drafting.
- **A difficult choice** tests one decision against a specific objection. For example, “Why would she give up two weeks of paid work before asking about a later train?” Supply the objection yourself or leave the field blank to use the weakest moment in a whole-book reader report for these exact pages. If the report is missing or out of date, the editor asks for direction before making a paid call.

Give priorities for a passage edit **before planning**. The editor reads the book, proposes exact replacements and reads the linked passages together. It can leave the whole draft alone. If it restores one half of a dependent change it restores the other half too. A plan targets at most 8% of the words in the book and 23% of the words in any one scene. Both the old and the replacement passages must fit. Preview shows the proposed text in context and checks its consequences. Changing the instructions requires a new plan.

## Review a draft

1. Finish the prose for every scene. Check **Settings → AI and cost** for the models and their prices. With a live provider the editor sends the complete manuscript, its brief and relevant style material to your configured provider. Practice mode uses local demonstration text and cannot judge writing.
2. For a broad rewrite, leave **Developmental edit** selected in **Reader report**. Under **Priorities and spending limit**, set an optional focus, a maximum number of scenes (default 5) and a dollar limit for this letter and its previews (default $1). Choose **Plan a second draft**. You can go directly from the finished first draft to the letter. A test read is optional.
3. Read what the editor would protect. It may propose up to three changes, each affecting one or more scenes. Open a scene to see the evidence, an exact phrase to retain, the action to change and what to cut. The editor also looks for repeated dramatic moves and explains when a repetition earns its place. You can disable this part. Questions of taste stay with you.
4. Choose the changes you want, add your instructions and preview them. Each proposed group stays together. Compare the changed passages or read both versions in full. Review the connections to other chapters, facts, consequences and potential lost payoffs. To change the direction, edit your instructions or selection and request another preview.
5. **Keep the original** discards the letter and preview. **Save** applies the selected scenes, scene plans and extracted facts as one change. Undo the group in **History**. A reader score from earlier pages will be labelled. Run the usual proofread and test reader on the finished version if you want a fresh report.

The letter and latest completed preview are private working material under `.engine/proposals/second-draft.json`. You can leave and come back. A failed or stopped preview leaves the book intact. Repeating a preview can incur a new charge. Previously saved cost records stay in place.

### Limits and checks

- The editor works inside existing scenes of novels up to 150,000 words. The model's own context limit may be lower. Leave locked scenes in place as context. Resolve outstanding card and prose differences before editing those scenes.
- Each group needs valid citations for every scene. Quillgon skips a group if a target is unavailable, already assigned, beyond the scene limit or missing a quotation. The protected phrase is checked again after rewriting and line editing, allowing differences in quotation marks and spacing.
- A linked preview stages pages and facts in reading order on a copy. Line editing still checks wording within the revised scene. The developmental assessment separately compares the original and revised scenes against the selected change, with opening and closing passages from surrounding scenes.
- Saving stops for a stale source, a missing protected line, an incomplete group, a new graph error, a new high-severity continuity or obligation issue, or a scene outside 50–160% of its original length. Inspect any other warnings and acknowledge them before saving. A warning about the origin of a fact asks whether a person who announced a decision knew it at that point.
- When re-reading a changed scene loses an established fact, the editor can propose restoring a character’s knowledge. The review has to identify a unique passage that survives in both versions. For an action originally credited only to its recipient, the quotation must also name the actor. Later reveals, explicit forgetting and conflicting evidence can prevent restoration. Read the passage carefully. The software verifies its location and checks the story records. An author must judge what the words prove and explicitly acknowledge the warning. The review runs as part of the existing assessment.
- If a reading assigns knowledge to a name outside the cast, Quillgon leaves that entry out of the story records and displays the unmatched name for review. It never guesses which character was intended. A fresh extraction replaces the warning.
- When a reading misses a planned payoff, check the scene and **Setups and payoffs**. If another reading found the payoff on pages that still match its text, you can jump there to compare. The warning stays open until you decide whether the story or the plan should change.
- These checks can miss damage to voice, intent or logic. Read across the joins yourself. A reader report can inform a new letter only when its pages match the current manuscript. Earlier reports without a page fingerprint stay available for reference.

### What costs money

A developmental letter uses one whole-book read. Each selected scene gets a rewrite, a line edit, possible wording comparisons and fresh fact extraction. The group gets one final assessment. Hybrid E uses Sol for the editorial work, Terra for line edits and Luna for extraction. Existing books keep their own routing.

A passage plan uses one whole-book read and a second if any proposals survive the local checks. Preview uses one extraction per changed scene and one assessment. It leaves the other paragraphs alone and skips the whole-scene rewrite and line edit. The price depends on manuscript length, the number of scenes involved, output length and the configured models.

Quillgon estimates each paid request using the book's prices, a conservative allowance for input and the maximum output. It reserves the allowance before a call and replaces it with reported usage. A call with unknown usage can leave its reservation in place. This can stop an edit early. A dollar limit depends on accurate local prices and provider usage reports. Check your provider statement for actual charges.

The limit covers one letter and its previews. Discarding the letter and asking for another starts a new allowance. Generating voice and scene notes, portraits and trial openings, proofing and test reading are separate requests. Exporting and scoring a reading panel are local. Subscription models use subscription quota.

## Optional choices before drafting

Open **Settings → Writing** after you have a cast and an opening scene. Save the choices you want. The book's existing pages stay intact. For a fair comparison, try one option at a time.

| Option | What reaches the writer |
| --- | --- |
| Voice and scene notes | One request reads your outline, cast and brief. Review and edit the suggested direction, example and one note per scene. Enable them and save. Each writer receives only its own note and the shared voice. An explicitly chosen voice takes precedence. The generated sample stays out of the line editor’s reference material. Changing the brief, cast or scene information used to generate the notes deactivates them. |
| Memory | Up to two relevant reminders from earlier scenes with current extractions. If pages have changed, refresh the extraction. Older projects can use the generated timeline if the prose still matches. |
| Pace | A share of the book's word target based on turning points, reveals and payoffs. Give individual scenes a weight from 0.1 to 4 or leave it blank. With the plan complete the targets add up to the book target. Actual drafts can differ. |
| Private lives | A suggested detail of attention, memory and contradiction for each viewpoint character. Edit them and add your own observations before enabling. Only the current viewpoint's details enter its brief. |
| Voice | Two trial openings in one request. Choose one, refine the direction, keep a short passage and name a habit to avoid. The first 1,050 characters of the chosen sample serve as a style reference. Your own pages stay separate. |

## Command line

Run these in the book folder or supply `--dir <book>`. From a source checkout use `pnpm quillgon` in place of `quillgon`.

To review a new suggestion before drafting, use `quillgon compose suggest`. Only this step uses a model. `quillgon compose show` prints the suggestion again. `quillgon compose use` enables it. `quillgon compose off` disables it and keeps the saved notes in the book.

For a passage edit, start with one of these commands in place of the developmental plan below. Use `quillgon edit preview --choose 1` for the linked group, without `--notes`. If there are no proposals, inspect the reasons with `quillgon edit status` and discard the letter.

```sh
quillgon edit plan --relationships --budget 2 --scenes 4
quillgon edit plan --resistance --budget 2 --focus "Why does the witness agree to testify?"
```

For a developmental edit, the preview can take additional direction.

```sh
quillgon edit plan --scenes 5 --budget 1 --focus "Where does the ending lose credibility?"
quillgon edit status
quillgon edit preview --choose 1,2 --notes "Keep the silence after the offer."
quillgon edit panel --out ../private-reading
quillgon edit score ../private-reading
```

Numbers in `--choose` start at 1. Omit it to preview all eligible changes. Use `--no-repetitions` with `plan` to skip the pattern review. Read the preview and choose either `quillgon edit accept` or `quillgon edit discard`. Add `--acknowledge` to accept only after checking warnings. It cannot override a blocker. Use `--json` to inspect structured results.

## Ask readers before making the change a default

Export the panel **before** saving the preview. Give each of five readers one different HTML file from `readers/`. Share only that file. It contains unpublished text, works offline and lets the reader download their response. The A/B order varies across readers. Each sees the same linked scenes in both versions with adjacent context where available.

To compare two complete projects, use the following command from a source checkout. Both books must have prose for every scene in the reading order. This works across different chapter layouts and requires no editorial preview or model calls.

```sh
pnpm quillgon edit panel --dir ./first-book --against ./second-book --out ./private-reading --focus "The reader identifies what made the refusal costly."
```

The second project counts as the revision for scoring. Each reader gets both complete texts, with numbered chapters in each book’s own order. The files exclude chapter titles, scene cards and editorial notes. Check the prose itself for identifying material before sharing. The optional focus goes only into the private criteria. If you leave it out, write the intended improvement into `private/criteria.json` before collecting feedback.

Keep `private/` to yourself. Collect the five response files in `responses/`. Before opening the key, read the reasons against `private/criteria.json`. Set `noticed` to true only when the reader identifies an intended gain without prompting. Verify any serious new error against the pages and fill `seriousNewError` in `private/coding.json`. Use true or false for each judgement. Leave unresolved answers null.

`quillgon edit score <folder>` counts each reader once, reports ties separately and stays pending until coding is complete unless a serious regression has already been found. A useful threshold for a pilot is four of five preferring the revision, three independently recognising the gain and zero serious new errors. That screens one book. Use other premises and whole-book readers before drawing conclusions about the method.

## Verify locally

`pnpm test` covers the engine, adapter and ballot checks. `pnpm e2e:editor` runs the desktop workflow with a disposable practice book in Chromium. Neither check assesses literary quality.

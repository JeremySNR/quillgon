# Finding the novel in the draft

Suppose a shopkeeper offers her assistant a permanent post in chapter one. Eight chapters later the assistant loses her home. If the assistant turns down the post and goes on the road, the reader will remember the offer. Will the writer? Quillgon can bring the original exchange back when the choice comes due. It can also try a book in which the shopkeeper gets the decisive scene.

These three tools are optional. You can use any of them independently on a novel. They start off and leave the usual planning, writing and [second draft](second-draft.md) workflows available. The offline model demonstrates the steps with sample text.

## Before the outline

1. Give the book a premise. Open **Story planning → Turning points → Explore before outlining** before requesting chapter structures. Pin any events you have decided on.
2. Choose **Write trial pages**. An optional question can be as small as “What does the shopkeeper get out of being generous?” Read the experiments and the separate reading of them. Quillgon checks the quotations against at least two different trials.
3. Edit the proposed experience for the reader, the possible shape of the story and the voice. Consider leaving a discovery unresolved. Keep plot information out of the voice instruction.
4. Choose **Use this direction** or discard the suggestion. The planner gets the approved direction when proposing turns, structures and cards. Of these three fields, only voice goes to individual scene writers. The trial pages never become scenes or evidence of story events.

Changing the premise, tone, themes, hard rules, ending brief, title, genre, target length, tense or point of view pauses the saved direction. Removing a direction affects future work. Pages already written stay in place.

## After planning the scenes

Open **Story planning → Writing → Prepare the turning points** when all chapters have scene cards and there are at least two scenes. Choose **Suggest earlier moments**. Read the two sides of each link separately.

- **Earlier scene** gives the earlier writer one thing worth doing now. “Show the assistant planning where to put her own kettle” leaves room for surprise. Remove any reference to the eviction, the later choice or a promise the book has yet to make.
- **Later choice** gives the later writer the credible alternatives. “Would the permanent post cover a room? What would accepting it cost her?” lets the character answer through action.
- **Find earlier passages** takes one word or phrase per line. Pick distinctive terms that could occur in the earlier scene. Use **Omit link** to drop a weak connection.

**Use these links** saves up to 16 pairs. For a later choice, the writer receives up to two short matching passages per link from the current, reconciled earlier prose. A missing match is identified as a gap. The writer still has to check what each person could know. A real conflict can stop drafting with an explanation before the new scene is saved. Reconsider the offer, the later outcome or the instruction before retrying.

Changing the plan, relevant facts or approved direction can pause the links. Check the **In use** badge. Running the tool on a completed book affects subsequent writing only.

## After the first draft

Open **Reader report → Explore a different structure**. Finish all scenes and reconcile their plans and prose first. Resolve any outstanding reference or file errors.

1. Ask one question that could change the book. Set a spending limit and the maximum number of distinct scenes to change. Moves, additions and cuts count towards the limit. Choose whether to line edit new pages.
2. **Propose a new structure** reads the entire manuscript. Look for the passage the editor wants to protect and the loss it expects. It can suggest keeping the book as it is. Inspect the proposed chapters, cuts, viewpoints and writing assignments before proceeding.
3. **Preview alternative** builds the change in a separate working copy. It can add people, places and chapters, move scenes or transfer the duties of cut scenes. New pages are written in reading order. The writer gets earlier revised passages and summaries. Up to three short excerpts from unchanged earlier scenes can supply the editor’s cited evidence, an approved link or a setup. Excerpts share a fixed space allowance. The editor rereads the complete alternative and checks the joins.
4. **Read both manuscripts** switches between the complete original and the alternative. Check who has a choice, what changed because of it, and which details you miss. If an early change works but its consequence feels false, use **Revise part of the alternative**. Choose the first scene to redo and give a short direction. Quillgon keeps earlier work, rewrites the chosen and subsequent assignments, rereads the book and clears previous comparisons.
5. Use **Compare in both orders** or **Export whole-book reader copies** if you want another opinion. You can keep the original at any time. **Save structural draft** accepts the entire change together. In a project with Git history, undo it as one revision in **History**. Cut scenes are archived under `cuts/<proposal>/<scene>`.

![Structural preview and reader comparison in practice mode](screenshots/novel-structure.png)

### Try ending one beat earlier

Under **Explore a different structure**, choose **Try a shorter ending**. This lists up to twelve earlier stopping points at sentence or paragraph boundaries in the final scene. Read the new closing lines alongside the exact words that would be removed. Check the outcome and the list of beats for anything the shortened scene no longer contains. Choose **Prepare this cut**. These steps are local and free.

**Preview alternative** reads the shorter scene for story facts and checks the complete novel. With a live provider, those readings use the same structural budget. The retained prose stays verbatim. The writer and the line editor are skipped. Compare the endings, then save or discard the proposal. To try a different stopping point, discard this proposal and start a new one.

![Choosing an earlier last line in practice mode](screenshots/novel-ending.png)

For this type of comparison, each model reading receives the shared text once and two possible final pages. The second reading reverses their order. The reader must quote from the final pages themselves. The private panel still provides complete books.

### When the book is blocked

A lost protected passage, a new high-severity continuity or obligation problem, a conflict reported in the whole-book reading, or a stale preview prevents acceptance. An issue present in both versions stays visible. Acknowledging warnings cannot override a blocker. Locked prose is protected and pinned events cannot be cut. Check any rewrite of a scene with a pinned event yourself. Reference checks cannot prove the new words fulfil it.

A rereading can sometimes miss a previously recorded discovery. For a change to a character’s knowledge, inspect the exact supporting passage on the new page. The same character must have been recorded as learning the same fact in the scene before revision. A later reveal, forgotten fact or competing conflict prevents this correction.

**Check actions without rewriting** appears for some disputed references. For instance, a character opening a gate may have been recorded as speaking about the opening. One additional reading can propose removing that particular reference when the timeline, named actor, fact and a unique passage agree. The check leaves knowledge, events, other references, the complete reading and the manuscript untouched. Every accepted correction requires your review. If the evidence is insufficient, the problem stays open. Read the line in context before agreeing.

Proposals live under `.engine/proposals/`. A stopped structural preview can resume from completed scenes with the same instructions. A fresh preview can cost more. If you edit the book or change settings while a proposal is open, discard the stale proposal and start again. Discarding work leaves the model charges in place.

## What calls cost

| Operation | Initial limit in USD | What uses it |
| --- | ---: | --- |
| Trial pages | 1 | Writing the trials and reading them |
| Turning points | 1 | Reading the outline and proposing links |
| Structural alternative | 3 | Planning, rewrites, extraction, optional line editing, full readings, action checks and model comparisons in that proposal |

The limits are editable and are ceilings for the configured estimates. They do not predict a bill. Ordinary planning, drafting and other tools use their own accounting. Approved notes and earlier passages can increase the input tokens on those calls. A new suggestion has its own limit. A structural proposal shares its limit across retries and restarts. Before an API request the adapter checks a conservative input allowance plus maximum output, then reconciles it against reported usage. Unknown usage may keep the allowance reserved. Check the model and cache prices in **Settings → AI and cost**. Offline and Codex have different billing arrangements and skip the API estimate guard.

The manuscript limit is 150,000 words. Model comparisons count both books combined, with the common opening counted once for a shorter ending. A model's own context window can be smaller. A live provider receives the relevant brief, material and instructions, including the complete manuscript for structural planning and review. A comparison uses two readings in opposite orders. Names, places and identifying details in the fiction remain visible even when version labels and production notes are withheld. Use the local panel for a pair too long for comparison.

### Checking for an improvement

One model choosing the same book twice is a preference from one model. A change of mind with order is inconclusive. Before reading the results, write down one expected gain and what would make the new book worse. Ask whether a reader discovered the difference unaided.

The panel creates five different reading files locally. Give each reader a different file from `readers/`. Keep the answers and the `private/` folder with the organiser. Follow the exported instructions to code reasons and check new errors before opening the key. The panel screens for at least four preferences for the revision, three independent descriptions of the intended gain and no verified serious new error. Test several different premises before treating a result as a pattern.

## Command line

Run the commands from a book directory or pass `--dir <book>`. These are separate operations. Review the output before taking the next step.

```sh
quillgon discover suggest --focus "What does the shopkeeper want?" --budget 1
quillgon discover show --json
quillgon discover use

quillgon prepare suggest --budget 1
quillgon prepare show --json
quillgon prepare use

quillgon reshape plan --focus "What if the shopkeeper gets the decisive scene?" --scenes 6 --budget 3
quillgon reshape status
quillgon reshape preview --notes "Keep the original last line if it still fits."
quillgon reshape pages --json
quillgon reshape preview --from s008 --notes "Give the assistant a real chance to accept."
quillgon reshape inspect
quillgon reshape compare
quillgon reshape panel --out /path/to/new-panel
quillgon edit score /path/to/new-panel
quillgon reshape accept
```

For a shorter ending, run `quillgon reshape endings` and choose a line with `quillgon reshape stop <id> --budget 3`. Optionally supply `--outcome "…"` and `--beats file.json` containing an array of up to eight scene beats. Continue with `quillgon reshape preview` without writing instructions.

For your own edits, pass `--from file.json` to `discover use` with the edited `reading.direction` object, or to `prepare use` with the edited `reading.links` array. Use `discard` for a pending suggestion or `off` for an approved one. For a structural preview, `--from` takes an assigned scene ID. The `inspect` command is available only for eligible warnings. Use `--no-polish` when planning to omit line editing. Use `reshape resume` to retry a stopped plan and `reshape preview` to continue a stopped preview. Add `--acknowledge` to acceptance after checking warnings. Use `reshape discard` to keep the original.

# Writing a screenplay in Quillgon

Choose **A screenplay** on the welcome screen. Set the title, genre and a target of 1–180 **script pages**. A blank byline leaves the title on its own. Choose **Practice mode** under **More options** for a dry run with a deliberately repetitive sample and no model calls. Use a configured writing model for original pages.

![A two-page backstage comedy on the Film desk](screenshots/film-desk.png)

## Write a film

1. **Film desk.** Give the character an immediate job, someone who has a good reason to stop them, and something they stand to lose. Include the country, period, intended audience and any rules that matter. A useful direction for fast dialogue is to let an interruption change what the speaker was about to ask. Give a quiet character equal power to derail the conversation.
2. **Plan film.** Read the sequences and the cast. Each card has a heading, people present, pressure, something unsaid, an outcome and a relative size. For one to three pages, a model plan without a scene count gets one sustained scene. The model can still specify cuts. For a longer film, Quillgon reads across the planned sequences for conflicting handoffs or duplicated reveals. You can edit its working assumptions under **Continuity** on the film desk. Click a card to change the scene. Mark **Heard only** for a character on the other end of a phone call. The planner lists voice-only performers for every new scene. If it lists a known performer only among the voices, that person is added to the scene’s cast and stays off camera. You can check what that person says. Assign visible physical actions to someone on screen. The arrows change order. **Setups and payoffs** connects related cards and flags a missing or reversed link. Open **Story checks** for the questions that guide the draft and the passages a reader finds as each scene is written.
3. **Cast & voices.** Give the character a want, a private stake, a way of dealing with someone and one or two sample lines. Try specifying how their voice changes when they're caught in a lie. In new films, generated sample lines stay on the cast card so the writer has to find the words for this encounter. Add or edit a sample to send it as a reference. Older films without this record keep their existing examples. A later change to a cue name guides future writing. It leaves previously written dialogue alone.
4. **Write screenplay.** After you draft part of a film, this button becomes **Write remaining scenes**. You can also choose **Plan and write** at the start. To include one automatic review cycle, check **Finish with a table read and revisions** for this run. This allows winning changes to any unlocked scene, including earlier pages. A final read checks the revised script without starting another rewrite. Every saved scene gets a history checkpoint. A stop takes effect between work units. Resume to fill gaps. For a single scene, open its card, then choose **Write scene**. Lock the scene to protect it.
5. **Script pages.** Page through the proof, use the left and right arrows, and click a heading to open that scene. Edit the plain text in **Fountain**. A scene preview starts on an empty sheet. Use the whole script view for the actual page breaks.
6. **Table read.** The local counts and line checks run without a model. Under **Dialogue by character**, select a name to read that part in story order. Toggle **Show surrounding dialogue** to hear what the character is responding to and what the other person says next. **Hide the cues** shuffles speaking turns of at least four words. Read one aloud, guess the speaker, then reveal the name. Try the same exercise with someone who hasn't read the plan. **Run table read** sends the drafted scenes together to the selected reader and asks for the strongest moment, the arc, the ending and specific revisions. Each linked objection must quote an actual passage. This is a text review. It does not synthesize voices.
7. **Revise.** Open a note to try a direction and compare the pages before accepting. **Revision length** lets you request a cut or an expansion of a quarter, half or full page. The comparison shows each version’s printed lines and the effect of reflowing the entire screenplay. **Keep original** discards the proposal. For a complete screenplay, **Try the notes across the script** offers to apply winning changes to unlocked scenes. It groups notes by scene, checks the new layout and compares the two versions in both reading orders. Both readings must prefer the revision. Layout errors or a worse page-count miss keep the original. You can recover earlier versions in **History**. A changed script makes the previous read stale. Read it again to check the new cut.

If the provider interrupts a draft, for example when credit runs out during a read, retry **Write remaining scenes**. Quillgon keeps completed responses for that unfinished scene under `.engine` on this computer. When the instructions, models and inputs still match it can reuse a completed take or read and repeat the local checks. Partial streams cannot be recovered. A failed request or retry can still incur provider fees.

The brief and the plan serve different purposes. Editing the brief guides future generations. The saved scene plan stays in place. Start a new project for a different structure.

## Character-led writing

On **Film desk**, select **Character-led writing** and choose **Save brief**. Switch it on before planning to get the full effect. It starts off for every film. Switching it later leaves the existing cast, cards and pages in place. It applies to future work on this film only.

* **Try the turn two ways.** From four pages up, the planner tries two ways a choice could affect someone and return in a different light. If the author fixed the events, it can vary the staging. In an abstract film it can explore images or sounds. Only the selected version goes to the sequence planners. In a film with multiple sequences a brief passage can give some of its pages to a longer encounter. The overall target stays fixed.
* **Recognise shorter cues.** If the cast lists Jo Hart under the ID `jo` and nobody else in the cast has Jo in their name, Quillgon can recognise both JO and JO HART. For Joanna Hart with the same ID, an introduction like `JOANNA “JO” HART, 42, waits outside.` followed by her first JO cue in that scene can establish the nickname for later pages. Quillgon uses the last performance to find examples of the voice. The same check applies to entrances and evidence. Adding another Jo or removing the introduction can invalidate a previous match. It never renames a character on the page.
* **Follow the action across cuts.** In a multi-scene plan with story questions, the planner can move a cause or consequence while developing the cards. It must locate each one on a single final card using words from the pressure or outcome. This determines where Quillgon asks for evidence. It still needs to read the actual pages to find out whether the scene delivered.
* **Remember what was on screen.** Up to four of the ten earlier details can be lines of action. For example, when an envelope returns, the writer might see the exact inscription even after you changed it by hand. The search uses linked pages, capitalised or quoted labels and words the earlier action has in common with the current scene. It can miss a detail described in different words. It gives no character privileged knowledge.
* **Pick up after a cutaway.** When an unchanged generated card returns to the same heading, place and time after one other scene, Quillgon checks for returning people who stayed out of sight during the cutaway. If the earlier scene ended on one short action, both writers can see the exact line. They can start from what changed or preserve an intentional overlap. Gaps, a conflicting heading and explicit time jumps disable the reminder.
* **Remember an answer.** Two people may have settled who took the compass while leaving the reason unspoken. On an unchanged generated card, the writer can see one earlier question and reply when the same uncommon word appears on both cards and in the action on either side of the exchange. Both speakers must return. Ambiguous matches are skipped and a cutaway reminder takes priority. This can miss paraphrases. It gives the writer context without deciding which characters heard the answer.
* **Give the listener a reason to act.** The planner describes the cost of failure and how a character approaches different people. A scene can give the listener a private aim. Suppose a witness has to surrender a key. Her brother might offer her his own. If the handover must happen through a slot in the door, put that in the constraints. The writer can invent tactics on unchanged, newly generated cards. The heading, physical facts, required acts and outcome still apply. Hand-edited directions, imported or older plans, custom writer prompts and explicit rewrites keep stricter staging instructions.
* **Remember a bargain.** A writer can see the condition that prompted a verified answer, the reply itself and the first reaction. The evidence reader still sees the original excerpt. Without a verified link, the writer can sometimes recover a distinctive exchange between returning speakers from earlier pages. This uses exact words from the current plan and past dialogue. It can miss paraphrases. Ambiguous results leave the usual samples alone. Each voice keeps its first example, existing partnerships stay represented and the examples must fit in the same space.
* **Keep what works.** With **Review dialogue after each scene** on, the reader can spend one of its four suggestions on an exact excerpt of speech or action and offer up to three dialogue edits. Look under **Draft notes** for **Worth keeping**. It can be a single word. The excerpt must identify one line on the current pages. A later automatic polish that removes that line, duplicates the excerpt or changes its speaker is refused. You can still change it by hand or accept a revision yourself.
* **Keep an eye on the page.** When a new take runs slightly long, Quillgon first tries joining adjacent action paragraphs within its layout rules. This preserves the words and the final image. A larger miss can still need a rewrite. Length corrections happen before the reader chooses a moment, so that protection cannot guarantee a line survives every attempt.

This mode keeps the project's models, effort levels, output limits and retry limits. It schedules no extra AI steps. Actual usage depends on the generated pages, retries and which edits go to a comparison. It makes no promise about how an audience will respond. Read the whole script, including the quiet scenes, before deciding which version works.

### Timing a scene

**Line checks** can flag an unusually tight stretch between two visible clock readings in any screenplay. For instance, if a clock reads 8:19 PM and then flips to 8:20 PM, the actors have at most a minute. Read the passage aloud with the action. An earlier first insert may preserve a good exchange.

Line checks also compare actions when the same heading returns after a cut to another scene. Look for a **repeat** note if at least three distinct action lines share phrases of four or more words with the earlier scene, including one phrase of six words or more. This only looks back four scenes. A character can repeat a gesture for a reason. The question is whether anything has changed between the two performances.

With character-led writing on, the next scene can also use the last clock reading from the previous three scenes and the number of spoken words since it appeared. Both takes get the same information. A time jump or an unwritten scene breaks the count.

The local check looks for explicit times in action, such as “Her watch reads 8:19 PM.” It allows the full displayed minute unless the text gives seconds or catches the clock changing. It flags at least 20 spoken words at more than four words per second over a short span of up to four adjacent scenes. That is a prompt to listen. Overlap, voice-over, separate clocks and cuts can explain it. It skips unwritten gaps and recognises some English time jumps. It can miss others. The check itself never trims a scene, changes a clock or predicts running time.

## Catch story problems before writing

Leave **Test the story before drafting** on to have a separate reader challenge the assembled plan. Where is the obvious way out? Why does someone risk trusting this person again? Who heard the news? Why would a character volunteer a secret? What happened to the deadline? The reader quotes the original premise when it has at least eight characters and tests that request against a separate quotation from the scene plan. The planner gets both passages. This matters when a plan has replaced a difficult goal with an easier one. The first question protects the main effect the author asked for, even when the plan is sound. Further questions are optional. This reader sees the brief and the order of events, without private motives or the treatment’s account of how the story is meant to end. It must cite the pressure or the turn on a card. Extremely short cards with nothing to quote and offline practice can have no questions. For films of eight pages or more it can suggest borrowing a little time from one scene to develop another. The total page target stays the same.

The planner answers each question with a **cause** and a **consequence**. For a single scene, the model does not generate a list of continuity rules between scenes. Your own continuity instructions still apply. Both should be things an audience can see or hear. In a courtroom drama, “the witness decides to trust her” is hard to check. Try “the lawyer gives up her chance to use the sealed record” followed by “the witness slides the missing photo across the table.” Open the scene where the consequence occurs to edit either instruction, pick who must act, or remove a check that would spoil an intentional ambiguity. A line spoken by someone else cannot stand in for the named character’s reply. A physical response is always possible. Use **Require physical action** when the event itself matters. An order to stop cannot prove that a motor stopped.

**Story checks** on the scene plan also tracks callbacks. When a linked scene is written, a separate reader sees the current pages, the required actions and any cited earlier passage. Quillgon looks up the selected words, speaker and source line in the script and checks that the cause precedes the consequence. **On the page** means the reader chose evidence that passed those checks. Use **Read in context** for the lines around a short quote. A reader can still mistake a rehearsal for the real event or miss a meaningful silence. **Check citation** means that the reader supplied unusable evidence, such as the wrong speaker. That mistake alone cannot trigger a rewrite. **Open to interpretation** means the right person spoke and the reader was unsure. Quillgon keeps the exchange, shows you its context and leaves the action unconfirmed.

If you write out of order, an unverified earlier event cannot serve as established evidence. The writer gets a request for a reason visible in the current scene. Editing the pages or a linked instruction can invalidate evidence. Use **Recheck** on the earlier scene first, then on the later one. This updates the report on a locked or unlocked scene and leaves the screenplay untouched. A whole-film **Table read** is a separate review.

## Model calls and judgement

**Review dialogue after each scene** is on by default. When there are story checks, this same editor also assesses each event without seeing the evidence reader’s answers. The writer and editor also see the audience question where the consequence happens. The editor can flag a reaction when the action happens but the person responding could have no way to know. The evidence reader sees only the event it has to find and any relevant earlier quotation. A disagreement or uncertain reading goes to **Open to interpretation**. It cannot on its own trigger an automatic rewrite or become a fact for the next scene. The two calls can use the same model and can both be wrong. A manual recheck only looks up evidence. It leaves the draft untouched. A reader records an exit note and can offer up to four replacements for complete spoken lines. The engine rejects ambiguous matches, action edits, new speakers and substantial expansions. It protects the question as well as the answer by keeping a small window around each citation out of automatic line edits. If a substantial private note appears word for word in action or speech, Quillgon asks for a playable alternative within the same correction pass. This check covers the scene’s unsaid note and untouched AI continuity notes. Your own continuity instructions can prescribe exact wording.

The writer gets earlier encounters, short samples of returning characters’ actual speech including what they were responding to, relevant setups, the next few handoffs and a small set of lines containing numbers from earlier pages. This helps preserve details such as an address, a measurement or a price after hand edits. The engine checks the cast and reserves future entrances. The editor must check for contradictions even if it found every required action. A continuity correction requires two verifiable quotes. One comes from the draft. The other can come from the scene context or directly from the author’s premise, ending or a hard rule. Tentative notes alone cannot justify a correction. A pair of real quotes can still support a mistaken reading. If there is a contradiction or missing story action, Quillgon can check an unused take first. It allows at most one combined correction for the scene. It checks the new layout, reads again and compares both ways before replacing a take. Unresolved problems appear in **Line checks** and the scene view. Keeping this option on gives the next writer a factual account of how the scene actually ended. With it off, the writer still gets the plan and the available pages. Automatic checks on the finished scene are skipped. You can request a story check later.

**Rehearse dialogue** is a separate, optional pass for a scene with speech. Add a direction such as “He needs her to stay, but he can’t offer her a job.” The actors can change a whole exchange, including a particular occurrence of a repeated reply. The engine only accepts changes to numbered spoken lines. It keeps the cues, parentheticals and action intact, checks the length, and shows you both versions and the reader's recommendation. Nothing is saved until you choose to apply it.

**Try two takes of every scene** is optional. It costs more. A second writer starts fresh with fewer directions, the same author brief, the same print measurements and the continuity it needs. It cannot see the first take. Each take gets at most three attempts, including repairs. The engine prefers a usable take within budget. Two fitting, distinct takes get two anonymous readings with the order reversed. A split keeps the first. The dialogue pass follows selection. Expand **Draft notes** in a scene to see the measurements and reasons.

An order swap can expose a positional preference. It cannot certify that the scene is good. A model can consistently prefer a safer line. Listen for the particular word or action that forces a change in the other person. See the [craft notes, studies, close readings and measurements](screenplay-analysis.md).

Testing the plan adds a reader call and can add a planner call for a short film. Reading the evidence adds a call on each linked scene reviewed, including any fresh check of an alternate or corrected version. Draft cost estimates use the remaining scene count and configured model rates. Actual usage depends on planning, reasoning effort, retries and editing. A whole-script table read and subsequent revisions are extra. A reader must have enough context for the full draft. Model calls send the relevant text to the provider you selected. Keys saved in Quillgon live in the app settings on this machine, outside the manuscript.

## Layout, length and interchange

If a newly generated closing scene spills onto an extra page, Quillgon first tries grouping adjacent action into paragraphs of at most three printed lines. It keeps all the words, speeches, short isolated beats and final image. The regrouping is used only if it fits. It never changes an existing manuscript just to export or read it.

A final scene can reach the page target by barely spilling onto another sheet. When fewer than six lines land there and a standard or longer closing scene falls at least twelve printed lines short of its budget, Quillgon can try developing the choice before the last image. A planned short tag can stay short. When a draft misses its length and repeats a substantial five-speech exchange across the cut, the next attempt starts fresh from the preceding scene’s exit. A callback can still be intentional. This check alone never spends another attempt or rejects an otherwise usable scene. The same three-attempt limit applies. If two usable drafts miss in the same direction, the final attempt gets a fresh start with a suggested number of turns and action paragraphs measured from that scene. If both responses have formatting or cast errors, the third attempt starts from the brief and the corrections, without the unusable draft. Quillgon keeps the best usable fit. If no take passes the format and cast checks, the scene stays unwritten.

The PDF and desktop use the same array of printed lines. On a US Letter sheet, action starts 1½ inches from the left and ends at 7½ inches. Dialogue starts at 2½ inches, parentheticals at 3.1 inches and cues at 4 inches. The typesetter uses 12-point Courier metrics, 10 characters per inch, 6 lines per inch and 54 usable lines. It keeps headings with following material, moves short speeches together and adds continuation marks to long speeches that cross a page. The title page and first script page are unnumbered. Page two carries `2.` at top right.

The engine apportions remaining space among unwritten scenes by dramatic size. It typesets each attempt before deciding whether to request a tighter scene or a developed complication. Authored and locked pages count towards the target. The last scene has a six-page ceiling on its request. A scene may still miss, and the final count reports any difference. A complete table read takes the target into account. The optional revision pass can develop or trim scenes with pacing notes. It asks for a change of at most a quarter of the scene or one page, whichever is smaller. It rejects an automatic change that would move the full film farther from its target. The engine never pads the file with empty sheets or cuts off a speech to meet a number. Time a performance separately. [Stephen Follows' comparison of script pages with film lengths](https://stephenfollows.com/is-the-page-per-minute-rule-correct/) explains why the page-a-minute convention is approximate.

| Format | Use |
| --- | --- |
| PDF | Fixed layout with a separate title sheet. The PDF embeds Courier Prime and uses Noto Sans Mono for additional characters, including Greek and Cyrillic. If a glyph is unavailable the export names it. Use an editable format to preserve it. |
| Fountain | UTF-8 source with simple title metadata, one blank line between blocks and a speaker on the line above dialogue. |
| Final Draft | Editable `.fdx` XML with typed paragraphs, title and optional byline. The receiving application reflows the pages with its font and template. |

For a poster or a sign with several lines of text, put `!` before the first line of lettering. Quillgon can recognise an all-capitals block with a multiword first line after an introduction such as “A poster reads:” and adds the marker on Fountain export. That keeps the sign out of the cast and dialogue count. If a person shouts immediately after such an introduction, use `@` before the speaker’s name.

Use **Import Fountain** on an empty film. The project title stays on the cover. Import recognises a simple title block, conventional INT./EXT. headings, action, uppercase cues, parentheticals and transitions. A leading `.` forces a heading, `@` forces a cue, `!` forces action and `>` marks a transition. Advanced Fountain markup, dual dialogue, notes, scene numbers, revision colours and production page locks are outside this subset. Check imported pages before relying on the final count.

```fountain
INT. BUS STATION - NIGHT

Alma holds a seat with a paper bag. The bus doors fold open.

DRIVER
He's not coming.

ALMA
(through the glass)
I know. His lunch is.
```

For formatting conventions see the [Academy's sample](https://www.oscars.org/sites/oscars/files/scriptsample.pdf), [Final Draft's guide](https://www.finaldraft.com/learn/how-to-format-a-screenplay/) and [Fountain syntax](https://fountain.io/syntax/). Production templates vary.

## From the terminal

From a checkout with dependencies installed, use a new directory for each project. Here `idea.txt` is a plain text file containing your premise.

```bash
pnpm quillgon init my-film --screenplay --title "Last Bus" --genre "Drama" --pages 95 --brief idea.txt --character-led --two-takes
pnpm quillgon screenplay plan --dir my-film
pnpm quillgon estimate --dir my-film
pnpm quillgon screenplay write --dir my-film
pnpm quillgon screenplay check --dir my-film --json
pnpm quillgon screenplay read --dir my-film
pnpm quillgon screenplay rehearse s001 --dir my-film --direction "Let the driver try to buy a minute."
pnpm quillgon export --dir my-film --format pdf
pnpm quillgon export --dir my-film --format fountain
pnpm quillgon export --dir my-film --format fdx
```

The default uses the OpenAI API. Add `--offline` or `--codex` to `init` to choose another mode. Omit `--two-takes` for a single draft per scene. Pass `--no-story-check` to `init` to skip the new audience questions and automatic checks of callback evidence. `--no-dialogue-pass` skips the post-scene review. `pnpm quillgon screenplay verify s001 --dir my-film --json` rechecks the story actions assigned to a written scene. Supply the ID from the plan. `screenplay write` plans when necessary and resumes an existing project. For an uninterrupted run with one full revision cycle, use `pnpm quillgon screenplay write --dir my-film --polish --yes`. The terminal rehearsal prints a preview. Add `--yes` to apply a new rehearsal only when both readings prefer it. After a table read, `pnpm quillgon screenplay polish --dir my-film --yes` authorises applying winning revisions. Run the read and export again after changes.

To bring in existing work, create an empty screenplay, then run `pnpm quillgon screenplay import my-draft.fountain --dir my-film`. Project files use the same local folder and history as a book. The main text lives in `scenes/<id>/prose.md` beneath its metadata. Scene plans live in `card.yaml`. Keep the folder together.

## Listen to the dialogue

For an audible timing check, use the separate [local reading tool](../scripts/reading/README.md) on a Quillgon FDX export. It can make a narrated track, a dialogue-only track, captions and a player with searchable, synchronised lines. It uses stock English-language voices on your computer. Setup needs Python, FFmpeg and a locally downloaded speech model.

Try a scene with a visible countdown. Time the dialogue between clock cues and subtract that from the time available. Can the remaining action take place while the actors speak? If it needs more room, try moving a piece of information into a prop. Read both versions at the same speed.

## Testing and repeatability

```bash
pnpm exec vitest run packages/core/test/screenplay.test.ts packages/core/test/film-memory.test.ts packages/agents/test/screenplay*.test.ts packages/server/test/screenplay-export.test.ts
pnpm e2e:screenplay
node --import tsx scripts/eval-screenplay.ts --dir /tmp/film-practice --title "Last Bus" --brief idea.txt --pages 5 --character-led
node --import tsx scripts/check-screenplay-lengths.ts --from 1 --to 5 --vary --out /tmp/film-lengths --character-led
```

The last command exports one practice PDF per length to a fresh directory. Set `--to 180` to test the full range. `--vary` deliberately varies the simulated writer’s first attempts between 55% and 151% of the requested row budget. The script writes one JSON result per length, reopens each temporary project, checks pagination, scene completion and evidence, and returns a failing exit code if a target is missed. Each PDF includes a separate title sheet.

The unit tests include deliberately malformed responses, a speaker change, a split vote, a concurrent author edit, locks, continuations, silence, invented or out-of-order evidence, rechecking a locked scene, edits to the project and a full 100-page practice draft. The API transport test replaces network responses. The browser test exercises the real server, the interface, downloads and re-import with placeholders. Practice mode measures the software only.

To make paid requests, configure an OpenAI key in Quillgon or set `OPENAI_API_KEY` in the environment. Then opt in explicitly.

```bash
node --import tsx scripts/eval-screenplay.ts --live --dir /tmp/film-live --title "Last Bus" --genre "Drama" --brief idea.txt --pages 3 --budget 1 --two-takes --compare s001 --match-control
```

* Add `--character-led` when starting a fresh run to enable this mode. A resumed run remembers its original setting. To compare the two workflows, use separate new directories and the same title, brief, genre, length, models, budget and optional passes. The plans may differ. Hide the version labels from readers and let them prefer either version, tie or reject both. Record the passage behind each decision. Check costs, ending, clarity, different voices and how the scene plays aloud.
* `--budget` is a USD estimate checked at phase boundaries for this invocation. A single provider request, retry or group already in flight can cross it. Use provider controls for a billing cap.
* `--limit 2` writes at most two missing scenes. To continue, specify `--live --resume --dir /tmp/film-live` and a new budget. `--polish` explicitly applies the revision pass to a completed film and reads again if it changed.
* `--compare s001` writes a basic same-model control and a randomly ordered pair in `export/`. `--match-control` lets the control try up to two length corrections. A match is within 12% of the finished scene's printed line count, with four lines of minimum tolerance, and on the same number of pages for a single-scene film. Check `matched` before interpreting the verdict. The control has access to the same scene task and requested outcome. The two versions can use different amounts of computation.
* `export/measurements.json` contains page counts, checks, model usage for the invocation and coverage. A completed script off target or with format errors exits unsuccessfully. Inspect the exported PDF independently, including its last page. Run a blind human read before drawing broad conclusions about quality.

### Compare character-led and standard writing

The paired test has a short premise and a fuller brief for each of six genres. It writes two ten-page projects per idea. Each version develops its own plan from the same starting brief. The test compares the complete workflows. It cannot isolate which change mattered.

```bash
node --import tsx scripts/compare-screenplay-writing.ts --list
node --import tsx scripts/compare-screenplay-writing.ts --out /tmp/film-pairs
```

Without `--live` the test uses placeholders and makes no provider calls. For a paid comparison select **one** case, a new output folder, `--live` and `--budget-per-film` in USD. The budget applies separately to each of two films and is checked between jobs. Provider charges can exceed it. Both versions use the normal role assignments and reasoning settings. Neither requests a second take or whole-script polish.

The runner randomises generation order and reading order separately. It records performance, usage and version labels in `results.json` and keeps project files under `projects/`. If a version fails, it records the failure and stops. A complete live pair gets a `read/` folder containing the premise and anonymous PDFs. Give readers only that folder. Keep ties, rejections of both and incomplete trials in the results. A useful question for performers is “Where did something the other person said or did change how you played the next line?” Compare notes only after voting.

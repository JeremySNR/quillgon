<div align="center">

<a href="https://quillgon.vercel.app">
  <img src="docs/media/quillgon-teaser.gif" alt="Quillgon: start with one idea" width="100%">
</a>

<h1>Quillgon</h1>

<p><strong>A whole novel. Still your story.</strong></p>

<p>The local, open-source writing desk that plans, drafts and revises a full-length novel with AI,<br>while <em>you</em> keep control of every plot point, character and word.</p>

<p>
  <a href="https://github.com/JeremySNR/quillgon/releases/tag/v0.1.0-alpha.1"><img alt="Release" src="https://img.shields.io/github/v/release/JeremySNR/quillgon?include_prereleases&label=release&color=345d49&style=flat-square"></a>
  <a href="https://github.com/JeremySNR/quillgon/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/JeremySNR/quillgon/ci.yml?label=CI&style=flat-square"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-65806c?style=flat-square"></a>
  <a href="https://github.com/JeremySNR/quillgon/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/JeremySNR/quillgon?color=233d32&style=flat-square"></a>
  <a href="CONTRIBUTING.md"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-607c65?style=flat-square"></a>
</p>

<p>
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-your_files,_your_machine-233d32?style=flat-square">
  <img alt="Works offline" src="https://img.shields.io/badge/works_offline-no_API_key_needed-345d49?style=flat-square">
  <img alt="Git-backed" src="https://img.shields.io/badge/every_change-a_git_commit-65806c?style=flat-square&logo=git&logoColor=white">
</p>

<p>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-47848F?style=flat-square&logo=electron&logoColor=white">
  <img alt="Node.js 22+" src="https://img.shields.io/badge/Node.js-22%2B-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white">
  <img alt="OpenAI" src="https://img.shields.io/badge/OpenAI-Responses_%2B_Codex-412991?style=flat-square&logo=openai&logoColor=white">
  <img alt="Anthropic" src="https://img.shields.io/badge/Anthropic-supported-191919?style=flat-square&logo=anthropic&logoColor=white">
</p>

<h3>
  <a href="#-quick-start">Quick start</a>
  <span> · </span>
  <a href="https://quillgon.vercel.app">Website</a>
  <span> · </span>
  <a href="https://quillgon.vercel.app/get-started/">Writing guides</a>
  <span> · </span>
  <a href="https://github.com/JeremySNR/quillgon/releases/tag/v0.1.0-alpha.1">Download</a>
  <span> · </span>
  <a href="https://github.com/JeremySNR/quillgon/issues">Feedback</a>
</h3>

</div>

<br>

![Quillgon writing desk](docs/screenshots/ui-refresh/desk-light.png)

## Adaptive writing

To write directly from an idea, start **Fiction**, choose a short story, novella or novel with flexible length, and give it a working title. Set a writing allowance before you start. The writer gets the brief and the pages so far, chooses where to end and saves each chapter. There’s no word quota or automatic rewrite.

For a planned draft, try **Settings → Adaptive writing**. Quillgon can audition voices, read the work without the outline and compare different choices across two scenes. For memoir and life writing, the trials use the speaker’s recorded words. This route charges ordinary writing costs separately from optional calls.

Both experiments save an earlier version in **What-ifs**. Standard writing remains available. See [the walkthrough, costs, limits and comparison tools](docs/adaptive-writing.md).

## Screenplays

Select **A screenplay** on the welcome screen. Start from a film idea or import a Fountain script. Before writing, a reader can challenge a risky decision or a forgotten promise. Open **Story checks** to see what the planner changed and where a reader found it on the finished pages. Edit the scene order, write for a page target and read the dialogue with the character names hidden. Quillgon shares one page layout between the screen, the writer’s length checks and the PDF. The title sheet is separate. You can keep editing in Fountain or Final Draft.

Try [Character-led writing](docs/screenplays.md#character-led-writing) on the Film desk. It gives each person a stake in the conversation, brings back relevant exchanges from earlier pages and lets the scene reader protect a line or silent action during automatic edits. The setting is optional for each film.

Read the [walkthrough and test instructions](docs/screenplays.md) or the [dialogue research and script analysis](docs/screenplay-analysis.md). The optional [local listening tool](scripts/reading/README.md) makes a timed read with synthetic voices from the exported FDX.

## ✨ Why Quillgon?

Most AI writing tools hand you a wall of text and wish you luck. By chapter twelve, a character knows something they never learned, a clue never pays off, and the twist was obvious from page three.

Quillgon works the other way round. **The story graph is the source; prose is compiled output.** Intent, plot points, threads, character knowledge and scene cards define what is true. Prose is generated from them, you can edit any of it, and every edit is read back into the graph so the two never drift.

<table>
<tr>
<td width="33%" valign="top">

### 🧭 You stay the author
Pin the plot points that must happen. Pick between **three** structures and **two** beat sequences per chapter. Keep or bin every idea. Nothing changes without your say-so.

</td>
<td width="33%" valign="top">

### 🌊 Ripples, not rewrites
Change one scene and Quillgon maps the **blast radius**: which later scenes, character knowledge and threads it breaks. Review the diffs, accept or reject per scene, then revert the whole ripple in one click.

</td>
<td width="33%" valign="top">

### 🧵 Every setup pays off
An **obligations ledger** tracks every clue, promise and Chekhov's gun from where it's planted to where it lands. The writer is told what to plant. Dangling setups get flagged.

</td>
</tr>
<tr>
<td width="33%" valign="top">

### 🎭 Twists that land
A simulated **reader report** charts engagement, confusion and boredom, and judges every twist from both sides: was it guessed early, and did it feel fair looking back? Run it on the outline, before any prose exists.

</td>
<td width="33%" valign="top">

### ✍️ Your voice, enforced
A style sheet of dials checks **every word** against your rules as you type. Deterministic fixes happen automatically. Edits you keep making by hand become rules you can accept.

</td>
<td width="33%" valign="top">

### 🎨 Covers from your story
Generate a **front cover from the book itself**: its genre, characters, places and opening scenes. Choose an art medium, keep every version, and check how it reads as a thumbnail.

</td>
</tr>
<tr>
<td width="33%" valign="top">

### 🔒 Local and open
Your book is a **git repo of Markdown and YAML** on your own machine. Edit it in any editor and the app reloads. Works with OpenAI, your Codex subscription, Anthropic, or fully offline.

</td>
<td width="33%" valign="top">

### 🌿 What-if branches
Try a different ending without losing the one you have. Create, compare and **merge story branches** from the top bar, backed by real git.

</td>
<td width="33%" valign="top">

### ⌨️ Built for flow
A command palette for every scene, character and thread, focus mode, and **keyboard-driven review** of every proposed change.

</td>
</tr>
</table>

### 📏 Why the writing holds up: it is measured, not assumed

Most AI writing tools are tuned by adding instructions until the output looks right to whoever wrote the prompt. Quillgon is tuned against a reader that is hard to please, and anything that does not survive a blind comparison is taken out.

**A reader that does not flatter.** The usual AI "reader" gives every competent scene five out of five, which tells you nothing. Quillgon's tough reader (`scripts/tough-read.ts`, and the whole-book verdict in the app's Reader report) works the way an acquiring editor does:

- It names the weakest line, where attention drifted and what it would cut **before** it scores, on a fixed scale where 3 means "a competent draft" and most competent scenes are a 3.
- It is made to **choose**, blind and in both orders, between a scene from your book and a reference scene: published fiction on one side, the same model's unprompted scenes on the other. You cannot score well by being inoffensive.
- It reads the **whole manuscript** once for what no single scene shows (a move repeated too often, a sagging middle, an ending that does not pay off the opening) and grades it out of 10, where 5 is a competent unpublished manuscript and 7 is publishable.
- It is checked against itself: held-out published scenes and held-out unprompted scenes are scored as if they were books, so you can see what the reader's numbers are worth.

**Every stage has to earn its place.** `scripts/scene-ablation.ts` writes the same scene of a finished book several ways and has the tough reader compare them blind. The result that reshaped the writer:

| The same six scenes, written by | Scene score | Reaches the planned ending | Contradicts the book |
| --- | :---: | :---: | :---: |
| A writer made to follow the scene plan step by step | 3.7 | 6 of 6 | 2 times |
| The model with no plan at all | 3.8 | **0 of 6** | 24 times |
| **Quillgon's writer now: a short brief** | **4.0** | **6 of 6** | 2 times |

The detailed plan and the long rulebook were making scenes worse (the previous writer, given both, averaged 3.3 on these scenes and lost every blind pairing against the model with no plan): handed everything the book knows, the model wrote people confirming what was already settled. With no plan it wrote livelier scenes that belonged to a different book. So the writer now gets a **short brief** (the story so far, what the scene is for, where it must end, what must come out) and finds its own way there, and everything the plan knows is used to **check the scene after it is written**, not to steer it beforehand. In blind pairs this writer beat the step-by-step one two times in three. If you have worked out a scene beat by beat and want it followed, one setting ("How the AI uses your scene plans") brings that back.

**What that buys you, together with the story graph:**

- **Scenes with a cost in them.** The brief asks for one thing above all: someone has to choose, risk or give up something on the page.
- **A book that stays one book.** The scene lands where the plan needs it, setups are planted and paid off, and what each character knows is checked against the prose, across 20 scenes or 200.
- **Plans that do not go slack.** The planner and its critic refuse the shapes that make a long story predictable: a setback undone in the scene that raised it, a question settled twice, a character making the same move a third time, an outcome that is a status report and not an event.
- **A proofread across the whole book.** Scenes written one at a time drift between themselves: a deadline moves, someone who was "he" becomes "she", the same opening turns up six times. So the brief names the people present, the figures already fixed and how the last scenes opened, and when the book is written one read of all of it finds what still slipped and corrects only those scenes (`scripts/proof.ts`, and "Proofread the whole book" on the Reader report page). On the first book it was tried on, that moved the tough reader's grade from 5 to 6 and removed every continuity complaint.
- **A plan revised until its check is satisfied.** The plan check's findings are sent back to the scenes they name, the plan is checked again, and it goes round once more if serious problems remain ("Revise the plan to fix these" in the app).
- **Honest numbers.** In the archived experiments, a short novel of about 40,000 words took about two hours and cost about $7 with the earlier model settings. Across the last three builds of the same book the tough reader scored the scenes 3.9 to 4.0 out of 5 (an unplanned scene by the same model scores 4.0, a published one 4.5) and graded the book 6 out of 10 each time. The reader kept finding characters who argue in the same precise way, a few stock gestures, and too little of the private life behind the public choice.

The full log of what was tested, what each change did to the scores and what did not help is in [docs/writing-experiments.md](docs/writing-experiments.md), and the full manuscripts and raw evaluation reports are in [evals/writing-experiments](evals/writing-experiments/README.md).

### How it compares

| | Chat-based AI writing | Quillgon |
| --- | :---: | :---: |
| Remembers what each character knows, scene by scene | ❌ | ✅ |
| Shows what a change breaks before you apply it | ❌ | ✅ |
| Tracks setups and payoffs across the whole book | ❌ | ✅ |
| Checks twists for guessability before you write them | ❌ | ✅ |
| Hand edits flow back into the plan | ❌ | ✅ |
| Your manuscript lives in plain files you own, under version control | ❌ | ✅ |
| Generates a cover from the story itself | ❌ | ✅ |
| Judges compare both orderings to cancel position bias | ❌ | ✅ |
| A strict reader that must choose between your scene and published fiction, and grades the whole book | ❌ | ✅ |
| Each stage of the pipeline is kept only if it wins a blind comparison | ❌ | ✅ |
| Interviews you and ghostwrites your life story, without inventing it | ❌ | ✅ |

## 📸 Take the tour

| | |
| :---: | :---: |
| ![Scene editor](docs/screenshots/ui-refresh/editor.png)<br>**Scene editor:** card on the left, prose on the right | ![Scene details](docs/screenshots/ui-refresh/editor-details.png)<br>**Scene details:** what each scene plants and pays off |
| ![Manuscript](docs/screenshots/ui-refresh/manuscript.png)<br>**Manuscript:** the whole book at a glance | ![Story planning](docs/screenshots/ui-refresh/planning.png)<br>**Planning:** six gates from idea to prose |
| ![Characters](docs/screenshots/ui-refresh/characters.png)<br>**Characters:** who knows what, and when | ![Reader report](docs/screenshots/ui-refresh/reader.png)<br>**Reader report:** engagement and twist verdicts |
| ![Setups and payoffs](docs/screenshots/ui-refresh/ledger.png)<br>**Setups and payoffs:** nothing left dangling | ![Settings](docs/screenshots/ui-refresh/settings.png)<br>**Settings:** models, style dials and prompts |

## 🚀 Quick start

You need **Node.js 22 or newer**, **pnpm 10**, and **Git**.

```bash
git clone https://github.com/JeremySNR/quillgon.git
cd quillgon
pnpm install
pnpm build          # build the UI
pnpm serve          # http://127.0.0.1:4317, then "Open the sample novella"
```

> [!TIP]
> **No API key? No problem.** Choose **Offline** models when you create a book (or set `QUILLGON_OFFLINE=1`). Offline output is placeholder text, but every screen and workflow works, so you can explore the whole app for free.

For the Electron shell, stop the server and run `pnpm desktop` (it also needs Node.js on your `PATH`). To build an installer instead, see [Desktop app and installers](#desktop-app-and-installers). For development, `pnpm dev` runs the API and the Vite dev server with hot reload on http://localhost:5173.

Books are stored in local Markdown and YAML files. Connected AI providers receive relevant story context when you use generation or analysis.

> [!NOTE]
> **Quillgon is an early-stage source preview.** The sample novella and offline workflows are tested end to end. A complete 80,000-word novel with live models has not yet been validated. No installers have been published yet; you can build one with `pnpm dist` (see [Desktop app and installers](#desktop-app-and-installers)). [Tell us what breaks](https://github.com/JeremySNR/quillgon/issues).

### 🔌 Connect a model

**New OpenAI novels use Hybrid E.** Save your key in **Settings → AI and cost** or set `OPENAI_API_KEY` in the launch environment and restart Quillgon. The app uses the official OpenAI SDK and the Responses API. Model choices are saved in `book.yaml` for each project.

API usage is metered against the organisation that owns the key. Eligible ChatGPT plans can [link API credits](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) to one organisation. Check [credit grants](https://platform.openai.com/settings/organization/billing/credit-grants) and [spend by key](https://platform.openai.com/settings/organization/analytics/spend) before a large run. Quillgon estimates costs before credits.

#### OpenAI defaults for new novels

| Tier | Default | Used by |
| --- | --- | --- |
| frontier | `gpt-6.1-sol` | planning, writing, revision, whole-book proofreading, critique and judging |
| mid | `gpt-6.1-terra` | line editing for style, habits and character voice |
| small | `gpt-6-luna` | fact extraction, scene continuity checks and brainstorming chat |
| reader | `gpt-6.1-sol` | simulated reader |

**Existing books keep their settings.** To switch a novel, open **Settings → AI and cost**, select **OpenAI, your own key**, choose **Use Hybrid E** if shown, then **Save**. The preset replaces custom model choices, including a separate scene writer, job assignments and effort overrides. It leaves the manuscript and scene plans alone. Screenplays, memoirs and life stories retain Sol for the mid tier and low effort on Luna. Practice mode and Codex keep their previous defaults.

The preset assigns `agents.extractor` to `small`. Both extraction and line editing use medium effort. The whole-book proofreader uses Sol even though individual continuity checks use Luna. Terra's editable estimates of $1 per million input tokens and $5 per million output tokens are provisional. Check the [OpenAI model catalog](https://developers.openai.com/api/docs/models) for availability and pricing.

**Effort is set per agent as well as per tier.** The judge gives a one-line verdict and runs at `low`. The writer drafts at `medium` because the scene is already planned on its card. Change either under Settings → AI and cost, or with `efforts:` in `book.yaml`. `quillgon costs` shows how long each agent's calls took.

**A model just for drafting scenes** is optional. Set `models.writer` in `book.yaml` (or Settings → AI and cost → Advanced → Scene writer) to point the writer at a fiction-tuned or open-weight model behind an OpenAI-compatible endpoint, while planning, judging and extraction stay on their tiers. The writer answers in plain text, so any chat-completions server will do.

Anthropic (`ANTHROPIC_API_KEY`) and OpenAI-compatible Chat Completions endpoints remain available per tier.

<details>
<summary><strong>Use your Codex subscription instead of an API key</strong></summary>

<br>

1. Install the [Codex CLI](https://developers.openai.com/codex/cli), then run `codex login` on the same computer and OS account as Quillgon. Choose **Sign in with ChatGPT** with a plan that includes Codex.
2. Choose **Codex subscription** when creating a book, or in Settings → Models, then save. CLI: `pnpm quillgon init my-book --title "My book" --codex`.
3. Leave the model blank to use your Codex account's default, or enter a model available to your plan.

Quillgon calls the official local [Codex SDK](https://developers.openai.com/codex/sdk). Codex manages sign-in and token refresh; Quillgon does not read or copy your authentication tokens. Each request runs in a fresh empty directory with read-only access, shell and web search disabled, and no MCP servers. The supplied story context is sent to OpenAI. Codex sessions may persist locally under your Codex home.

Your subscription's usage limits, available models, workspace rules, and data policies apply. Quillgon logs token usage with **$0 API cost** for Codex; this does not mean unlimited usage or a free subscription. Authentication or quota errors never fall back to API billing. API credentials are excluded from the Codex child process and ChatGPT authentication is required.

Verification: a short synthetic request through the real Codex SDK and local ChatGPT sign-in succeeded. API adapter behavior is covered by mocked SDK tests; a live Responses API call still needs `OPENAI_API_KEY`. This is not a full-novel quality evaluation.

</details>

## Desktop app and installers

`pnpm desktop` runs the Electron shell from your checkout. To build an installer for the computer you are on:

```bash
pnpm install
pnpm dist           # installers in apps/desktop/release/
```

| Platform | Output |
| --- | --- |
| macOS (Apple silicon) | `.dmg` and `.zip` |
| Windows (x64) | NSIS installer (`.exe`) |
| Linux (x64) | `.AppImage` and `.deb` |

`pnpm dist` builds the UI, bundles the server into a single file with esbuild, rebuilds `better-sqlite3` for Electron, and runs electron-builder (see `apps/desktop/scripts/prepare-package.mjs` and `apps/desktop/electron-builder.config.cjs`). The installed app runs that bundled server with its own Electron runtime, so it needs neither Node.js nor the source tree. The `better-sqlite3` rebuild needs a C/C++ toolchain, Python 3 and network access to electronjs.org for the Electron headers. `pnpm -C apps/desktop dist:dir` skips the installer and leaves the unpacked app in `apps/desktop/release/`.

Pushing a `v*` tag runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds all three platforms and attaches the installers to a draft GitHub release.

Before you install one:

- **Installers are unsigned unless you configure signing.** macOS builds are only ad-hoc signed, so macOS reports an unidentified developer: Control-click the app and choose **Open** the first time. Windows SmartScreen warns about an unknown publisher. To sign, set electron-builder's variables (`CSC_LINK` and `CSC_KEY_PASSWORD`, plus `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` to notarize); the release workflow reads them from the repository secrets listed at its top.
- **Git must be installed.** Every book is a Git repository. The `.deb` depends on `git`.
- **Saved keys take precedence over environment variables.** The desktop keeps saved keys outside the book in the current user’s Quillgon settings. An app started from the Dock, the Start menu or a launcher does not see variables set in your shell profile. Start it from a terminal where `OPENAI_API_KEY` is set (on macOS, `/Applications/Quillgon.app/Contents/MacOS/Quillgon`), or use Offline models.
- **Codex subscription in an installed app needs your own Codex binary.** The Codex SDK runs the binary from its own npm package, which the installer does not include. Install the Codex CLI and set `QUILLGON_CODEX_PATH` to its path (the output of `which codex`) in the environment that launches Quillgon.
- The installers use Electron's default icon.

Verified so far: on Linux x64, electron-builder produces the AppImage, the `.deb` and the unpacked app, and the packaged app starts its bundled server and shows the UI. Not yet verified: opening a book in an installed build, which needs `better-sqlite3` rebuilt for Electron (the release workflow does this; it could not be done where the packaging was developed), and the macOS and Windows installers, which so far are built only by the release workflow.

## 🛠️ How it works

```mermaid
flowchart LR
    A[💡 Idea] --> B[🎯 Intent] --> C[📌 Plot points] --> D[🏛️ Structure] --> E[🗂️ Scene cards] --> F[✍️ Prose]
    F -- your edits are read back --> G[(Story graph)]
    G -- ripples & diffs for review --> E
```

1. **Build** walks you through six gates, top down:
   1. **Idea** (optional): start from a seed. Four different personas propose what-ifs, loglines, characters and twists, each with its own estimate of how typical it is; the least typical come first, near-duplicates are dropped and anything close to a stock cliché is flagged. You keep or bin each one, add your own, then grow the premise one level at a time (one sentence → one paragraph → one page → the cast, with what each wants, needs, the wound and the lie they believe).

      Beside the board, a **thinking partner** lets you talk the idea through. It asks one question at a time, pushes back on what is vague or familiar, and offers a few directions of its own. Every reply also edits the board: what you say is filed in your words (a person in the cast, the ending, the tone, something the book must never do), its own suggestions go to your pile to keep or bin, and questions still open are listed. The parts it just changed light up, each change is listed under the reply, and **Undo** takes a reply's changes back. The speech-bubble button on any part of the board (a rung, a character, an idea) points the conversation at it. Tone, ending, themes and never-rules settled here go into the intent, and the interviewer does not ask about them again.
   2. **Intent:** answer a few questions about your premise. Only what's missing is asked.
   3. **Plot points:** pin what must happen; the planner proposes the rest.
   4. **Structure:** pick one of **three** different act/chapter structures (expected, breaks an expectation, wild card). **Critique them first** runs a critic that looks for the shapes AI-planned stories fall into: one storyline, stakes that don't rise, everything resolving at once, a stated theme, a protagonist things happen to.
   5. **Scene cards:** pick one of **two** beat sequences per chapter. Cards record what each scene plants for later and what it pays off, **what stays unsaid** (what someone wants and will not say: the writer plays it and never states it) and **how the scene ends** (an action, a line, an image; a quiet realisation only sparingly). `quillgon critique --chapter <id>` checks a chapter's cards for the tells no line edit can remove: scenes that all end on someone coming to terms, nothing left unsaid, news that arrives as hearsay.
   6. **Prose:** the writer drafts the scene as plain text and you watch it arrive. It is given a short brief, not the whole plan: the story so far, how the last scene ended, what this scene is for, where it must end and what must come out in it, plus any setup to plant or pay off. How it gets there is the writer's to decide (blind tests found this gives clearly better scenes; **Settings → How the AI uses your scene plans** switches to following every step). The draft is saved at once; the line edit and the read-back into the story then run side by side, and the read-back is where the plan does its work: a scene that misses its outcome, reveals the wrong thing or has someone speak of what they cannot know is sent back to be fixed. The writer is shown a few of your sample pages if you have given any, never a list of banned phrases: naming a phrase to a model makes it likelier to appear, so those are caught by code afterwards and repaired.
2. **Outline:** drag to reorder. If the new order breaks what characters know, you're offered a ripple.
3. **Scene editor:** the card on the left (simple fields first, the rest under "More"), the prose on the right in a 66-character reading column. Banners show the sync state and tell you what to do next. Every word is checked against your style sheet as you type: broken rules are underlined, and the toolbar chip opens the list. **How predictable is this turn?** asks the model what it would have made happen here; if it guesses your turn, readers will too.
4. **Ripple review:** the change, a blast-radius map of where it lands in the book, the affected scenes (conflicts pinned to the top), and card and prose diffs. Accept or reject each scene. Use `j`/`k` to move, `a`/`r` to decide, `⇧↵` to apply the round. Each applied round is one git commit, and you can revert the whole ripple.
5. **Characters:** a scene-by-scene grid of what each person knows. Click a square to change it; the book is checked for knock-on effects.
6. **Threads → Setups and payoffs:** the obligations ledger. Every clue, promise, question and Chekhov's gun, drawn across the book from where it is planted to where it pays off. The writer is told what to plant, what to pay off and what to keep open; extraction checks the prose actually did it; a setup that never pays off is flagged.
7. **Reader report:** an engagement curve, confusion, runs of boredom, and every twist judged from both sides: was it guessed early, and did it feel fair looking back? Read the **outline** before any prose exists to catch a guessable twist when it's cheap to fix. The **plan check** runs the structural critic on the whole book. After a full read it also gives a **verdict on the whole book**: the strongest and weakest thing in it, where it sags, whether the ending pays off the opening, what it repeats to its cost, and a strict grade out of 10.
8. **Book covers:** generate a front cover from your story (title, genre, intent, characters, locations, opening scene cards; no finished draft needed), or pick an art style and add creative direction. Keep every version, check thumbnail readability, and download a 1600 × 2560 PNG sized for ebook stores. Uses OpenAI's GPT Image 2.5 Sunburst with separate API billing; see the [cover workflow, research and setup](docs/book-covers.md).
9. **Settings → Style:** the style sheet (`style/style.yaml`) as dials. **Enforced** rules (spelling, quotes, dialogue tags, em dashes, semicolons, never-words, preferred words, sentence length) are checked by code on every word after every draft; deterministic ones are fixed outright, the rest go to a line editor that proposes span-level edits (for the style sheet, for the habits of machine prose, and for dialogue that has drifted from a character's voice sheet, in one pass), and an edit is kept only if code confirms it fixed something without breaking anything, or a judge prefers it in **both** orders. Edits that add a figure of speech or lengthen the scene are refused by code before any judge sees them, because model judges favour ornament. **Habits** (similes, lists of three, "not X but Y", sentences ending on an "-ing" phrase, stock physical reactions, even rhythm) are counted against human writing: your samples, plus anything you put in `style/reference/`. **Guided** rules (rhythm, dialogue share, adverbs, filter words) are measured and nudged. **Set the dials from these** measures your voice samples; **Learned from your edits** turns changes you keep making by hand into rules you can accept.

### Explore a novel before and after drafting

In **Story planning → Turning points**, try **Explore before outlining**. Read trial pages, then edit what you want the planner to take from them. In **Writing**, use **Prepare the turning points** to give a later decision a history. The writer can check it against earlier pages as the book takes shape.

For a finished novel, **Reader report → Explore a different structure** lets you see what happens if another character takes the lead, a scene disappears or the ending changes. Switch between the two manuscripts, export private reader copies or request a comparison in both orders. The original stays in place until you choose to save the alternative. These tools are optional. [See the guide to discovery and structural revision](docs/novel-discovery.md).

### A second draft for a novel

Once every scene has prose, open **Reader report → Plan a second draft**. The editor reads the whole book and proposes up to three changes. Each points to the exact pages, a line to protect and a cut to make room. Choose a proposal, give your own instructions and compare the linked scenes before saving them together. You can also export five private A/B reading copies or keep the original.

**Settings → Writing** offers optional character portraits, two trial openings, reminders of actual events and variable scene lengths. These controls start off. [Read the guide](docs/second-draft.md) for costs, privacy, the CLI and how to check whether the book improved.

### ⌨️ Keyboard first

| Shortcut | Action |
| --- | --- |
| `⌘K` / `Ctrl K` | Command palette: every scene, character, thread and action |
| `⌘\` | Collapse the sidebar |
| `⌘.` | Focus mode |
| `⌘1`–`⌘8` | Switch views |
| `j` / `k`, `a` / `r`, `⇧↵` | Move, accept/reject, apply a ripple round |

The **what-if** menu in the top bar creates, compares and merges git branches, so you can try a different ending without losing the one you have.

## 📖 Life stories and memoirs

Quillgon also writes true stories. Choose **A life story** or **A memoir** when you create a book (or `quillgon init --life`), and it works like a professional ghostwriter: it interviews you, drafts the chapters itself, and goes back and forth with you on revisions. The left-hand menu changes to suit (Sessions, Shaping the book, Timeline, People, Themes, Ghostwriter’s notebook, Before you share), and the novel tools that have no meaning for a true story (twists, plot points) step aside. Everything still lives in the same git repo of plain files.

- **Interview sessions.** Each session opens with an agenda and a reason for each item (a gap in the years, a story with no particular moment yet, a promise to come back). You answer by talking or typing. The ghostwriter asks one open question at a time and labels the technique it is using. It moves each story up a ladder (what happened, one particular time, who was there, what it looked and sounded like, what was said, how it felt then, what it means now) and chases surprising or vague answers. What you say is filed as you go (people, stories, dates, questions for later), every change is listed under the reply, and **Undo** takes it back.
- **What it will not do.** Code checks every question before you see it. A question that suggests a detail you never gave (“Was it raining?”) is refused, because suggesting details and asking you to confirm them can create false memories. So is anything on your off-limits list. “I don't remember” is a full answer, and it moves on. Answers marked off the record are never sent to the model. Other people's versions are kept as theirs and never merged into yours.
- **Chapters with margin notes.** Each chapter has its own stage: Gathering, Ready, Draft, Your notes, Revising, Approved. Chapter 1 is the voice sample. Where the material runs out, the draft leaves a `[TK: …]` gap instead of guessing. Margin notes mark gaps, two tellings that disagree, thin passages and voice choices. Every sentence is checked against what you actually said, and anything nothing supports is underlined. Answer a note by holding the mic.
- **Revision rounds.** Say what is wrong in your own words (“it's too posh”, “Dad wasn't like that”). The ghostwriter reads back a numbered plan, then proposes changes passage by passage for you to accept or reject. It may push back once; you decide. Feedback that applies to the whole book becomes a style rule, and each applied round is one git commit. Approving a chapter locks it.
- **Ghostwriter's notebook.** What it has learned about you (how you talk, what is off limits, what it promised to come back to, what you have settled) is an editable page, not a hidden prompt.
- **Timeline and Before you share.** The timeline shows your life by year with your age beneath, and shades empty stretches so you can ask to be asked about them. Changing a date carries it into the stories and scenes told from it. Before you share lists claims with no source, open gaps, real people who have not agreed to appear, and sensitive stories, then writes an author's note from your choices. That list is information, not legal advice.

Session recordings stay in the book folder under `audio/` and are kept out of git.

### 🎙️ Dictation

Every prose editor, note and answer box has a microphone: click it, or hold `Alt D` to talk. Speech is recorded in the app, split at pauses, transcribed, and then tidied by a small model that removes fillers and false starts without changing your words. If the tidy-up adds a name or rewrites a sentence, the raw transcript is kept instead. Names from your book (people, places) are passed to the recogniser so it spells them right. Choose the speech model under **Settings → Voice**:

| Speech model | Setup |
| --- | --- |
| OpenAI (`gpt-4o-mini-transcribe`) | `OPENAI_API_KEY`, as for writing |
| Local whisper.cpp, nothing leaves your machine | Set `QUILLGON_WHISPER_CMD` to the `whisper-cli` binary and `QUILLGON_WHISPER_MODEL` to a ggml model file |
| Offline | A placeholder transcript (`QUILLGON_OFFLINE_TRANSCRIPT` sets its text), for trying the workflow |

In the desktop app, only the app's own pages can use the microphone. On macOS the system asks for permission the first time.

The research behind this mode, covering how memoirs are structured, how ghostwriters work, and how Wispr Flow-style dictation is built, is in [docs/life-stories-and-dictation.md](docs/life-stories-and-dictation.md).

## 💻 CLI

The same engine, headless. `quillgon` lives at `packages/cli/bin/quillgon.mjs`; `pnpm quillgon <command>` also works.

<details>
<summary><strong>Show all commands</strong></summary>

```
quillgon init <dir> [--title T] [--words 12000] [--offline]
        [--life | --memoir] [--about "Name"] [--born 1948]   a true story; --about for someone else's life
quillgon init <dir> --screenplay --pages 100 --brief idea.txt [--character-led] [--two-takes] [--no-story-check] [--no-dialogue-pass]
quillgon screenplay plan|write|check|read|import [file] --dir <dir>
quillgon screenplay verify s001 --dir <dir>
quillgon screenplay rehearse s001 --direction "Give her a reason to stay" --dir <dir>
quillgon screenplay polish --yes --dir <dir>
quillgon screenplay write --polish --yes --dir <dir>
quillgon export --format pdf|fountain|fdx --dir <dir>
quillgon session [--minutes 30] [--speaker Name]   life stories: an interview with your ghostwriter
quillgon validate [dir]                 schema + reference check with file/field-precise errors
quillgon status | sync | log | costs
quillgon spark ["seed"] [--genre G]     idea → premise: diverge, keep/bin, logline → synopsis → cast
quillgon talk ["message"] [--about logline|cast:<id>]   talk the idea through; what you settle goes on the board
quillgon intent | plan | cards <chapter|all> [--default] | write <scene|chapter|all>
quillgon ledger                         setups and payoffs, and what is unpaid
quillgon style [check|learn|fit]        check prose against style.yaml; rules from your edits; dials from samples
quillgon style rates [--scene s05]      habits of machine prose, counted against human writing
quillgon style lexicon                  the words and phrases this book's generated prose leans on
quillgon critique [--scene s05 | --chapter ch-2]   plan critic, one chapter's scene cards, or how predictable one scene's turn is
quillgon impact <entity>                preview what a change touches (no model calls)
quillgon change <entity>                edit in $EDITOR → impact → card diffs → prose diffs → commit
        entity: scene:s04  state:mara@s04  thread:ledger  plot:pp-drowning  character:mara  structure
quillgon extract <scene>                read a hand edit back; "your edit changed these facts"
quillgon ripple [revert|abandon|list]
quillgon discover suggest|show|use|discard|off    explore scenes before choosing the structure
quillgon prepare suggest|show|use|discard|off     link an early experience to a later choice
quillgon reshape plan|preview|status|pages        try a different structure or ending
quillgon reshape endings | reshape stop <id>       try stopping earlier without rewriting the final page
quillgon reshape inspect|compare|panel            check disputed actions or compare the alternatives
quillgon reshape resume|accept|discard            resume the plan, save the draft or keep the original
quillgon edit plan|preview|status|accept|discard   review a proposed second draft
quillgon edit panel | edit score <dir>            export and score private reading copies
quillgon read [--act act-1] [--outline] | check [--mechanical] | voice | estimate
quillgon export [--format md|docx|epub]   (docx/epub need Pandoc)
quillgon branch [name | switch <b> | merge <b> | delete <b>]
quillgon serve [--dir book] [--port 4317]
quillgon eval [--offline|--codex] [--limit N] [--only a,b] [--all-scenes]   score the frozen premise set
quillgon eval compare <runA> <runB>     judge run B's key scenes against run A's, both ways
quillgon eval calibrate export <runA> <runB> [--controls dir]   blind pairs for you to label
quillgon eval calibrate score <dir>     how often the judge agrees with your labels
quillgon eval-life [--offline|--codex] [--limit N] [--sessions N] [--turns N]   score the ghostwriter on simulated lives
```

</details>

Pass `--yes` to accept the defaults at every gate (useful for scripting). Without a terminal and without `--yes`, any choice that changes the book stops with an error rather than answering itself. Use `--record <dir>` / `--replay <dir>` to record model responses as test fixtures or replay them.

## 🏗️ Architecture

```
apps/desktop/        Electron shell + React/Vite UI (talks to the server over HTTP + SSE)
apps/site/           the website (https://quillgon.vercel.app)
packages/core/       schemas, graph store, SQLite index, impact analyser, sync,
                     pipeline, ripple engine, quality checks, git
packages/agents/     nine agents (prompt.md + schemas), model adapter, offline suite
packages/server/     local JSON API, background jobs, file watching
packages/cli/        the `quillgon` command
fixtures/novella/    "The Tidekeeper's Ledger": 12 scenes, 4 characters, 3 threads, 2 plot points
```

<details>
<summary><strong>Design principles and internals</strong></summary>

<br>

- **The local API is locked to the app.** The server binds to 127.0.0.1 and requires a per-launch token on every API request; the UI reads it from the page the server serves. Requests with a non-loopback `Host` (DNS rebinding) or a foreign `Origin` are refused, request bodies must be JSON, and git refs from the UI are validated before they reach git. Set `QUILLGON_TOKEN` to choose the token yourself, for example to script against `pnpm serve`. A book's `api_key_env` must name a variable ending in `_API_KEY`, so a shared book file cannot send another secret to a model endpoint.
- **Only the graph store writes to the manuscript.** Agents return structured output, validated with Zod, and the store writes files, updates the index and commits.
- **A book is a git repo of Markdown and YAML** (`book.yaml`, `intent.md`, `plot-points/`, `threads/`, `characters/<id>/{bio.md,voice.md,state.yaml}`, `scenes/<id>/{card.yaml,prose.md,facts.yaml}`, `obligations/`, `idea.yaml` (the idea board and its conversation), `structure.yaml`, `timeline.yaml`, `style/` (samples, banned patterns, `style.yaml`), `reports/`). You can edit any of it in another editor; the app reloads.
- **The index is disposable.** `.engine/index.sqlite` holds entities, references, facts and scene embeddings. Delete it and it rebuilds. Embeddings are local and deterministic (hashed term vectors), so impact analysis needs no network.
- **Sync** compares the card hash the prose was generated from with the prose hash at its last extraction. The result is `in_sync`, `card_ahead`, `prose_ahead` or `conflict`, and a conflict blocks generation.
- **Impact analysis** walks references, facts and per-scene state. Hop 0 is the edited scene, hop 1 a direct reference, hop 2 a thread or character state, and hop 3 similarity only (listed, never proposed). Locked scenes become conflicts with three choices: unlock, keep (recorded in `reports/known-inconsistencies.md`), or revert.
- **Model adapter:** `complete(messages, schema, options) → parsed object`. OpenAI Responses streams structured JSON with the configured reasoning effort and `store: false`. Schemas containing arbitrary-key records use JSON mode and local validation. The adapter validates with Zod and re-prompts with validation errors up to twice. Codex subscription uses the local Codex SDK; Anthropic and compatible endpoints are optional. Every completed call is logged to `reports/costs.jsonl`, including cache tokens and estimated API cost.
- **Judges never see one order only.** Any comparison (a line edit against the original, two candidates) is judged twice with the texts swapped; a split verdict is a tie and the original stays. An OpenAI-compatible backend is included for other vendors.
- **Prompts are Markdown** (`packages/agents/src/agents/<name>/prompt.md`). Edit them in the app; overrides are saved to `prompts/<agent>.md` in the book. The intent and its hard rules are always in the system prompt.

</details>

The UI design follows the research brief in [docs/design.md](docs/design.md); the quality systems are grounded in [docs/research.md](docs/research.md).

## 🧪 Tests and roadmap

```bash
pnpm test           # unit, integration, CLI and UI tests, no model calls
pnpm e2e            # drives the real UI in Chromium (offline models)
pnpm e2e:editor     # opening choices, linked preview, reader copies and save
pnpm e2e:screenplay # desktop film workflow, page counts, PDF, Fountain, FDX and re-import
pnpm e2e:life       # the life-story workflow in Chromium, with a fake microphone
pnpm scale-check    # prompt sizes and write latency on a 96-scene book
pnpm quillgon eval --offline --limit 2   # the eval harness, offline (see below)
pnpm screenshots    # regenerates docs/screenshots
pnpm typecheck
pnpm test:live      # live-model tests; needs QUILLGON_LIVE=1 and an API key
```

Three scripts test the writing itself with live models (each prints its cost):

```bash
# Build a whole book from a concept file, through every gate, with no one at the keyboard
npx tsx scripts/rebuild-from.ts scripts/concepts/quorum.md ~/Novels/Quorum --title Quorum

# The tough reader: fault-first scores, blind bouts against reference scenes, a whole-book grade.
# Reference scenes live outside the repo in ~/.quillgon/anchors (add your own published excerpts);
# "prepare" builds a starter set from Project Gutenberg texts you have downloaded.
npx tsx scripts/tough-read.ts prepare <folder-of-gutenberg-txt-files>
npx tsx scripts/tough-read.ts read ~/Novels/Quorum --scenes 10 --bouts 3

# Which stage helps and which hurts: the same scenes written several ways, compared blind
npx tsx scripts/scene-ablation.ts ~/Novels/Quorum --work /tmp/quorum-copy --set brief
npx tsx scripts/proof.ts ~/Novels/Quorum --copy /tmp/quorum-proofed   # proofread a copy; leave --copy out to fix the book itself
```

### Evaluating prompt and model changes

`quillgon eval` runs the frozen set in `evals/premises.yaml` (20 premises, each with a fixed intent) through every gate: plot points, structure, scene cards, then the opening, the turn and the ending (or every scene with `--all-scenes`), and the simulated reader. It scores each run with deterministic measures:

| Measure | What it catches |
| --- | --- |
| Slop per 1,000 words | Banned patterns and stock machine phrasing |
| Style violations per 1,000 words | Breaks of the code-checked style sheet |
| Continuity errors, structural tells | Knowledge errors; single-track plots, sagging middles, tidy endings |
| Scene-card tells | Acceptance endings, nothing left unsaid, reveals by hearsay, scenes all one shape |
| Prose habits outside the human range | Similes, lists of three, deny-then-assert turns, stock body beats, even rhythm |
| Twists guessed early, engagement | The simulated reader's predictions and interest |
| Shared names, trigram overlap, plan diversity | Books in one run converging on the same story |

Results and a report go to `evals/runs/<id>/`, with the generated books. To test a change, run the set before and after it, then `quillgon eval compare <before> <after>`: every key scene is judged against its counterpart in both orders, a split verdict counts as a tie, and the result is a win rate and the Elo difference it implies. A live run calls the model for every gate, so start with `--limit`. Pass `--record <dir>` to keep the model responses and `--replay <dir>` to re-score them without new calls.

**Check the judge before you trust it.** Model judges lean towards polished, decorated, explanatory prose, which is the direction skilled readers mark as machine-written, so a win rate from an unchecked judge can rise while the writing gets worse. `quillgon eval calibrate export <runA> <runB>` writes the two runs' key scenes as blind pairs (300 to 500 words each, sides shuffled) to `pairs.md`, with a `labels.yaml` to fill in: `first`, `second` or `tie`, as an editor choosing which to keep. `quillgon eval calibrate score <dir>` then judges the same pairs and reports how often the judge chose what you chose, with a 95% interval, and whether each of you preferred run B. About 66 pairs where you both chose a side are needed to tell a 70/30 judge from a coin; fifty labelled pairs is a sensible first sitting. `--controls <dir>` adds passages the judge should get right without you: `human/` (writing you admire, which should beat generated prose) and `decoy/` (deliberately overwritten passages, which should lose). Until the judge is `trustworthy`, leave `writing.key_scene_drafts` at 1: choosing between drafts with a judge that does not share your taste selects for the wrong thing.

Once it is, `writing: { key_scene_drafts: 2 }` in `book.yaml` (or `quillgon write <scene> --drafts 2`) writes the opening, the ending, plot points and payoffs more than once, each draft shown different sample pages, and keeps the first unless another clearly wins a both-ways tournament.

`quillgon eval-life` does the same for the ghostwriter. Each life in `evals/lives.yaml` is a simulated person with hidden facts, revealed only to questions that earn them. The ghostwriter interviews each person (two sessions of ten turns by default), shapes the book and drafts every chapter. The run is scored on:

| Measure | Better |
| --- | --- |
| Hidden facts drawn out, and deeper facts beyond the gist | higher |
| Follow-up on surprising answers | higher |
| Questions refused by the code checks | lower |
| Leading or off-limits questions that reached the person | always 0 (the run fails otherwise) |
| Drafted sentences with no source in what was said | lower |

An offline run checks the plumbing only; the scores mean something with live models.

| Phase | Status |
| --- | --- |
| 1. Schemas and store | ✅ Fixture validates; 12 kinds of corruption reported with exact file and field; index rebuild matches its snapshot |
| 2. Impact analyser | ✅ 15 named changes with expected affected sets; removing Mara's `knows` fact in s04 flags exactly the later scenes where she speaks of it |
| 3. Adapter and extractor | ✅ Adapter: retries, cost logging, tier routing, record/replay. Extractor: scoring harness and contradiction flagging tested with scripted output. ⏳ The live 90% accuracy run (`extractor.live.test.ts`) needs an API key and has not been run |
| 4. Pipeline via CLI | ✅ Every gate end to end with offline models; result validates, all scenes in sync, reader run completes. ⏳ A 10–15k-word live novella has not been generated yet |
| 5. Ripples | ✅ Plot-point change touches the expected scenes, a locked scene raises a conflict, and continuity is clean afterwards; a prose edit that changes a fact triggers the right ripple; cascade cap; full revert |
| 6. Quality systems | ✅ Planted twist: early guesses detected with how early; a hand-made knowledge error is caught; incremental model-assisted continuity |
| 7. UI views 1–3 | ✅ Browsed and edited in Chromium; also smoke-tested in Electron |
| 8. UI views 4–6 | ✅ `scripts/e2e-ui.ts` completes the phase 5 ripple scenario entirely in the UI, accepting and rejecting individually |
| Research additions | ✅ Obligations ledger (fixture ledger complete; dangling, early and out-of-order payoffs flagged; obligation changes ripple), style sheet (enforced spans, deterministic fixes, repair rounds rejected when they add violations or lose a both-ways judge, rules learned from edits), both-ways judging removes position bias, predictability test, outline reader with two-sided twist verdicts, idea stage (personas, dedupe, cliché flags, Snowflake expansion). See [docs/research.md](docs/research.md) |
| 9. Full novel | ✅ Short novels (20 scenes, about 38,000 words) built end to end with live models by `scripts/rebuild-from.ts`, read by the tough reader, and the writer reshaped by what it found (see “Why the writing holds up”). ⏳ An 80k+ word book has not been generated yet |

<details>
<summary><strong>Notes and deviations from the plan</strong></summary>

<br>

- **OpenAI Responses API and Codex SDK.** Quillgon owns the story graph and review workflow; each writing agent requests a structured result through the official OpenAI SDK. A hosted Agents API execution environment is unnecessary for these calls. The local Codex SDK provides a separate path for users signing in with ChatGPT.
- **Electron runs the core as a separate process.** From a checkout (`pnpm desktop`) it is a plain Node process running the CLI through tsx, so `better-sqlite3` needs no Electron rebuild; it needs `node` on your `PATH` (or set `QUILLGON_NODE`). An installed app runs the bundled server with Electron's own Node (`ELECTRON_RUN_AS_NODE`) and a `better-sqlite3` rebuilt for it. Either way the window only shows the server's own pages: other navigation is blocked, web and mail links open in your browser, permission requests are denied (except the microphone, for the app's own pages), and if the server stops the app offers to restart it.
- **Reader prediction matching is mechanical** (embedding similarity, synonym folding, and the prediction must name the right person). A cheap model judge would be more accurate and is an easy swap.
- **Two small additions to the data model:** `scenes/<id>/facts.yaml` holds extracted facts, so the index can rebuild from files, and an optional `locations.yaml` / `facts.yaml` glossary gives ids human-readable names.

</details>

## 🤝 Contributing

Quillgon is young and there's a lot of story left to write. Bug reports, ideas and pull requests are all welcome; start with [CONTRIBUTING.md](CONTRIBUTING.md) or [open an issue](https://github.com/JeremySNR/quillgon/issues).

The most useful thing you can do right now: **run a real book through it with a live model and tell us what breaks.**

## 📄 License

[MIT](LICENSE). Your stories are yours; so is the code.

<div align="center">

<br>

**If Quillgon helps you finish a book, give it a ⭐. It helps other writers find it.**

<a href="https://quillgon.vercel.app">quillgon.vercel.app</a>

</div>

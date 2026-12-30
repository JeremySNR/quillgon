#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import {
  adaptiveStatus, setAdaptive, draftFromBrief, anotherFictionDraft, compareReadings, ReadingMethod, savedReading, wholeWorkPair, modelForTier, DEFAULT_AGENT_TIERS, FictionForm, CHARACTER_NOTE,
  analyseImpact,
  CharacterBio,
  CharacterVoice,
  Engine,
  GraphStore,
  initProject,
  isLifeBook,
  loadProject,
  mechanicalContinuity,
  bookHealth,
  openIssues,
  repairBook,
  partitionImpacts,
  paths,
  PlotPoint,
  Ripple,
  SceneCard,
  sceneOrder,
  StateSnapshot,
  Structure,
  Thread,
  costSummary,
  checkStyle,
  fingerprint,
  obligationIssues,
  readEdits,
  suggestRules,
  suggestSheet,
  countWords,
  LEXICON_MIN_REFERENCE_WORDS,
  proseRates,
  rangesFrom,
  rateFindings,
  REFERENCE_MIN_WORDS,
  referenceText,
  slopLexicon,
  writtenScenes,
  scoreReadingPanel,
  saveWholeBookPanel,
  type Change,
  type Impact,
  type RippleItem,
} from '@quillgon/core';
import { createSuite, suiteMode } from '@quillgon/agents';
// Keys saved in the app (Settings → Models and cost) work from the command line too.
import { loadSavedKeys } from '@quillgon/server/keys';
import { diffLines, diffWords } from 'diff';
import { parseArgs } from './args.js';

// ------------------------------------------------------------------ args & output

loadSavedKeys();
const { flags, args } = parseArgs(process.argv.slice(2));
const cmd = args.shift() ?? 'help';
const yes = !!flags.yes;
/** Without a terminal there is nobody to answer: questions take their defaults, but confirmations refuse. */
const interactive = !!process.stdin.isTTY;

process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});

const tty = process.stdout.isTTY;
const c = (code: number) => (s: string | number) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = c(1);
const dim = c(2);
const red = c(31);
const green = c(32);
const yellow = c(33);
const cyan = c(36);
const say = (...s: unknown[]) => console.log(...s);

const rl = () => createInterface({ input: process.stdin, output: process.stdout });
async function ask(q: string, def = ''): Promise<string> {
  if (yes || !interactive) return def;
  const r = rl();
  const a = (await r.question(`${q}${def ? dim(` [${def}]`) : ''} `)).trim();
  r.close();
  return a || def;
}
/** A choice that changes the book: like confirm, never answered by default without a terminal. */
async function decide(q: string, def: string): Promise<string> {
  if (!yes && !interactive) throw new Error(`"${q}" needs an answer. Run this in a terminal, or pass --yes to accept the defaults.`);
  return ask(q, def);
}
async function confirm(q: string, def = true): Promise<boolean> {
  if (!yes && !interactive) {
    // A piped or scripted run must not silently accept a change (and commit it).
    throw new Error(`"${q}" needs an answer. Run this in a terminal, or pass --yes to accept the defaults.`);
  }
  const a = (await ask(`${q} ${dim(def ? '(Y/n)' : '(y/N)')}`, def ? 'y' : 'n')).toLowerCase();
  return a.startsWith('y');
}

function projectDir(): string {
  const d = (flags.dir as string) ?? process.env.QUILLGON_PROJECT ?? '.';
  if (!fs.existsSync(path.join(d, paths.book))) {
    console.error(red(`No book.yaml in ${path.resolve(d)}. Run \`quillgon init <dir>\` or pass --dir.`));
    process.exit(1);
  }
  return d;
}

function fictionOptions(kind: string, saved?: string | null) {
  const form = flags.form;
  const note = flags['story-note'];
  const preset = flags['character-note'];
  if (form === undefined && flags['word-target'] === undefined && note === undefined && preset === undefined) return {};
  if (kind !== 'novel') throw new Error('Use fiction forms, story notes or word targets only with fiction.');
  if (form !== undefined && form !== 'planned' && !FictionForm.safeParse(form).success) {
    throw new Error('Use --form planned, story, novella or novel.');
  }
  const method = form ?? saved;
  if (note !== undefined || preset !== undefined) {
    if (method !== 'story') throw new Error('Use a story note only with --form story.');
    if (note !== undefined && (typeof note !== 'string' || preset !== undefined)) {
      throw new Error('Use --story-note "text" or --character-note.');
    }
  }
  if (method && method !== 'planned' && flags['word-target']) throw new Error('Only planned drafts use word targets.');
  return {
    ...(form === undefined ? {} : { form: form === 'planned' ? null : FictionForm.parse(form) }),
    ...(typeof note === 'string' ? { story_note: note } : preset === undefined ? {} : { story_note: preset ? CHARACTER_NOTE : '' }),
    ...(flags['word-target'] === undefined ? {} : { length: !!flags['word-target'] }),
  };
}

function openEngine(): Engine {
  const store = GraphStore.open(projectDir());
  if (store.book.kind === 'screenplay' && !['screenplay', 'plan', 'write', 'estimate', 'impact', 'adaptive'].includes(cmd)) {
    store.close();
    throw new Error('For scripts use quillgon screenplay plan, write, check, verify, read, rehearse, polish or import.');
  }
  const agents = createSuite(store, { record: flags.record as string | undefined, replay: flags.replay as string | undefined });
  if (suiteMode(store) === 'offline' && !flags.quiet && !flags.json) say(dim('Offline models: placeholder output, no API calls.'));
  return new Engine(store, agents);
}

const progress = (stage: string, detail?: string) => say(dim(`  · ${detail ?? stage}`));

function showImpact(impacts: Impact[], hopLimit: number) {
  const { conflicts, proposals, listed } = partitionImpacts(impacts, hopLimit);
  if (!impacts.length) return say(green('  No other scene is affected.'));
  for (const i of conflicts) say(`  ${red('■ conflict')} ${bold(i.scene)} hop ${i.hop} ${dim(`(${i.conflict!.lock} lock)`)}\n      ${i.reasons.join('\n      ')}`);
  for (const i of proposals) say(`  ${yellow('●')} ${bold(i.scene)} hop ${i.hop} ${dim(`${Math.round(i.confidence * 100)}%`)}\n      ${i.reasons.join('\n      ')}`);
  for (const i of listed) say(`  ${dim(`○ ${i.scene} hop ${i.hop} — ${i.reasons.join('; ')}`)}`);
}

function printDiff(a: string, b: string, words = false) {
  const parts = words ? diffWords(a, b) : diffLines(a, b);
  let out = '';
  for (const p of parts) out += p.added ? green(words ? `[+${p.value}]` : prefix(p.value, '+ ')) : p.removed ? red(words ? `[-${p.value}]` : prefix(p.value, '- ')) : words ? p.value : dim(prefix(p.value, '  '));
  say(out);
}
const prefix = (s: string, p: string) => s.replace(/\n$/, '').split('\n').map((l) => p + l).join('\n') + '\n';

async function discoveryCommand(step: 'discovery' | 'preparation') {
  const { discovery, store } = openEngine();
  const action = args[0] ?? 'show';
  if (action === 'off') {
    await discovery.clear(step);
    return say(flags.json ? '{"enabled":false}' : 'Removed from future writing.');
  }
  const s = action === 'suggest'
    ? await discovery.suggest(step, { focus: String(flags.focus ?? ''), budgetUSD: Number(flags.budget ?? 1) }, flags.json ? undefined : progress)
    : discovery.current(step);
  if (!s) {
    if (action === 'show') return say(JSON.stringify(store.book.writing[step] ?? null, null, flags.json ? 0 : 2));
    throw new Error('Request a suggestion first.');
  }
  if (action === 'discard') {
    discovery.discard(step, s.id);
    return say(flags.json ? '{"discarded":true}' : 'Suggestion discarded.');
  }
  if (action === 'use') {
    const edits = typeof flags.from === 'string' ? JSON.parse(fs.readFileSync(flags.from, 'utf8')) : undefined;
    const result = await discovery.apply(step, s.id, edits);
    return say(flags.json ? JSON.stringify(result) : 'Saved for future writing.');
  }
  if (action !== 'show' && action !== 'suggest') throw new Error('Choose suggest, show, use, discard or off.');
  if (flags.json) return say(JSON.stringify(s));
  say(dim('$' + s.spent.toFixed(4)));
  if (s.step === 'discovery') {
    for (const page of s.pages) say(bold(page.title), '\n' + page.prose);
    for (const e of s.reading.evidence) say(`“${e.quote}”`, e.discovery);
    say(bold('Let go'), s.reading.let_go);
    const { vision, shape, voice } = s.reading.direction;
    say(bold('Vision'), vision, '\n' + bold('Structure'), shape, '\n' + bold('Voice'), voice);
  } else {
    say(s.reading.reading);
    for (const l of s.reading.links) say(bold(l.earlier), l.prepare, '\n' + bold(l.later), l.choice, '\n' + dim(l.trace.join(', ')));
  }
}

// ------------------------------------------------------------------ commands

const commands: Record<string, { help: string; run: () => Promise<void> | void }> = {
  help: {
    help: 'Show this help',
    run() {
      say(bold('quillgon') + ' — the story graph is the source; prose is compiled output.\n');
      for (const [k, v] of Object.entries(commands)) say(`  ${cyan(k.padEnd(10))} ${v.help}`);
      say(`\nOptions: --dir <book>  --yes (accept defaults)  --record <dir> / --replay <dir> (model fixtures)`);
    },
  },

  init: {
    help: 'init <dir> [--title T] [--premise text | --brief file] [--adaptive [--form planned|story|novella|novel] [--word-target] [--character-note | --story-note text]] [--words 12000] [--offline | --codex] [--life | --memoir | --screenplay --pages 100 --brief file [--character-led] [--two-takes] [--no-story-check] [--no-dialogue-pass]] [--about "Name"] [--born 1948]   Create a new book (OpenAI API by default); --life or --memoir for a true story, --about for someone else\'s life',
    async run() {
      const dir = args[0] ?? (await ask('Folder for the new book:', 'my-book'));
      const title = (flags.title as string) ?? (await ask('Title:', path.basename(dir)));
      if ([flags.screenplay, flags.life, flags.memoir].filter(Boolean).length > 1) throw new Error('Choose one kind of project.');
      const kind = flags.screenplay ? 'screenplay' : flags.memoir ? 'memoir' : flags.life ? 'life-story' : 'novel';
      const adaptive = fictionOptions(kind);
      if (!flags.adaptive && Object.keys(adaptive).length) throw new Error('Add --adaptive to choose a writing form or word target.');
      const store = await initProject(dir, {
        title,
        target_words: Number(flags.words) || undefined,
        genre: typeof flags.genre === 'string' ? flags.genre : undefined,
        ...(kind === 'screenplay' ? {
          screenplay: {
            pages: flags.pages === undefined ? 100 : Number(String(flags.pages)),
            author: typeof flags.author === 'string' ? flags.author : '',
            story_check: !flags['no-story-check'],
            character_led: !!flags['character-led'] || undefined,
            dialogue_pass: !flags['no-dialogue-pass'],
            two_takes: !!flags['two-takes'],
          },
        } : {}),
        ...(kind === 'screenplay' || kind === 'novel' ? {
          premise: typeof flags.brief === 'string' ? fs.readFileSync(flags.brief, 'utf8') : typeof flags.premise === 'string' ? flags.premise : '',
        } : {}),
        offline: !!flags.offline,
        codex: !!flags.codex,
        kind,
        subject_name: typeof flags.about === 'string' ? flags.about : undefined,
        life: typeof flags.born === 'string' ? { born: flags.born } : {},
      });
      if (flags.adaptive) await setAdaptive(store, { enabled: true, ...adaptive });
      say(green(`Created ${store.dir}`));
      if (flags.adaptive && !isLifeBook(store.book)) say('To draft from your idea, run quillgon adaptive draft --dir ' + dir + ' --yes');
      else if (kind === 'novel') say(`Next: ${cyan(`quillgon spark --dir ${dir}`)} to develop an idea, or ${cyan(`quillgon intent --dir ${dir}`)} if you have a premise.`);
      else if (kind === 'screenplay') say('Next: quillgon screenplay write --dir ' + dir + ' [--brief file]');
      else say(`Next: ${cyan(`quillgon session --dir ${dir}`)} to start the first interview with your ghostwriter.`);
      store.close();
    },
  },

  adaptive: {
    help: 'adaptive status|on [--budget USD] [--form planned|story|novella|novel] [--word-target] [--character-note | --story-note text]|off|draft --yes [--premise text]|another --yes|continue <full-hash> --yes|compare (--against <other project> | --against-branch <name>) [--reading open|craft|both] --budget USD --yes   Save a return point and try adaptive writing. The allowance covers direct fiction writing or the extra calls in a planned draft.',
    async run() {
      const e = openEngine();
      const { store } = e;
      try {
        const [action = 'status', hash] = args;
        let result: unknown;
        if (flags['against-branch'] !== undefined && action !== 'compare') throw new Error('Use --against-branch with adaptive compare.');
        if (flags.reading !== undefined && action !== 'compare') throw new Error('Use --reading with adaptive compare.');
        if (action !== 'on' && (flags.form !== undefined || flags['word-target'] !== undefined ||
          flags['character-note'] !== undefined || flags['story-note'] !== undefined)) {
          throw new Error('Set your writing options with adaptive on before drafting.');
        }
        if (action === 'on' || action === 'off') {
          const budget = flags.budget;
          if (budget !== undefined && (typeof budget !== 'string' || !budget.trim() || action !== 'on')) throw new Error('Use adaptive on --budget <amount in USD>.');
          result = await setAdaptive(store, { enabled: action === 'on', ...fictionOptions(store.book.kind, store.book.adaptive?.form), ...(budget === undefined ? {} : { budget_usd: Number(budget) }) });
        } else if (action === 'status') result = adaptiveStatus(store);
        else if (action === 'draft') {
          if (!yes) throw new Error(store.book.adaptive?.form ? 'Add --yes to write from the brief using the adaptive allowance.'
            : 'Add --yes to let Quillgon choose a plan and write a first draft. Normal model charges apply in addition to the adaptive allowance.');
          result = await draftFromBrief(e, { premise: typeof flags.premise === 'string' ? flags.premise : undefined,
            progress: flags.quiet || flags.json ? undefined : progress });
        } else if (action === 'compare') {
          const method = ReadingMethod.safeParse(flags.reading ?? 'craft');
          if (!method.success) throw new Error('Choose --reading open, craft or both.');
          const other = flags.against;
          const branch = flags['against-branch'];
          if (branch !== undefined && (typeof branch !== 'string' || !branch || other !== undefined)) {
            throw new Error('Choose either --against <other project> or --against-branch <name>.');
          }
          if (!branch && (typeof other !== 'string' || !fs.existsSync(path.join(other, paths.book)))) throw new Error('Set --against to another project folder.');
          const limit = Number(flags.budget);
          if (!yes || typeof flags.budget !== 'string' || !Number.isFinite(limit) || limit <= 0 || limit > 100) {
            throw new Error('Use --yes and a positive --budget in USD to send both complete works to this project’s judge in both orders.');
          }
          const judge = modelForTier(store.book.models, store.book.agents.judge ?? DEFAULT_AGENT_TIERS.judge);
          if (suiteMode(store) !== 'live' || judge.provider === 'offline' || !e.agents.adaptive || !e.agents.withBudget) {
            throw new Error('Choose a live judge for this comparison. Use edit panel for an offline human reading.');
          }
          if (judge.provider === 'codex') process.stderr.write('This comparison uses Codex subscription quota. The USD budget applies only to metered calls.\n');
          const alternative = branch ? await savedReading(store, branch) : loadProject(String(other)).project;
          const pair = wholeWorkPair(store.project, alternative);
          const outcome = await e.agents.withBudget(limit, () => compareReadings(e.agents, pair, method.data));
          result = { first: branch ? await store.repo.currentBranch() : store.book.title, second: branch || path.basename(path.resolve(String(other))), ...outcome,
            note: 'A is the current work. B is the other version. The second vote for each question reverses A and B. All votes come from one model.' };
        } else if (action === 'another') {
          if (!yes) throw new Error('Use adaptive another --yes to open the original brief on a separate branch. No writing will start.');
          result = await anotherFictionDraft(store);
        } else if (action === 'continue') {
          if (!yes || !hash) throw new Error('Use adaptive continue <full-hash> --yes to work from a saved version on a new branch.');
          result = await store.continueFrom(hash);
        } else throw new Error(commands.adaptive.help);
        if (flags.json || action === 'draft' || action === 'another' || action === 'continue' || action === 'compare') say(JSON.stringify(result, null, 2));
        else {
          const status = adaptiveStatus(store);
          say('Adaptive writing ' + (status.settings.enabled ? 'on' : 'off'));
          if (status.historyWarning) say(status.historyWarning);
          if (status.spent === null) say('The local spending record is unreadable. Extra calls are paused.');
          else if (status.settings.form) say(`Direct ${status.settings.form} · $${status.spent.toFixed(4)} used · $${status.remaining.toFixed(4)} left for writing.`);
          else say(`Extra calls · $${status.spent.toFixed(4)} used · $${status.remaining.toFixed(4)} left. Standard drafting is separate.`);
          if (suiteMode(store) === 'live' && Object.values(store.book.models).some((m) => m?.provider === 'codex')) {
            say('Codex consumes subscription quota. The USD allowance tracks metered calls only.');
          }
          if (status.checkpoint) say('Saved version · ' + status.checkpoint);
          if (status.settings.enabled && status.settings.form === 'story' && status.settings.story_note) say('Story note · ' + status.settings.story_note);
          if (status.voice) say(status.voice);
          for (const d of status.decisions) say([d.step, d.scenes.join(', '), d.result, ...d.reasons].filter(Boolean).join(' · '));
        }
      } finally { store.close(); }
    },
  },

  screenplay: {
    help: 'screenplay plan|write [--polish --yes]|check|verify <scene>|read|rehearse <scene> [--direction text] [--yes]|polish --yes|import [file] [--brief file]   Build or resume a film, inspect the pages, run a table read, or import Fountain',
    async run() {
      const e = openEngine();
      try {
        if (e.store.book.kind !== 'screenplay') throw new Error('Start with quillgon init <dir> --screenplay.');
        const [action = 'check', file] = args;
        if (action === 'write' && flags.polish && !yes) throw new Error('Add --yes to allow revisions to unlocked scenes after drafting.');
        if ((action === 'plan' || action === 'write') && typeof flags.brief === 'string') {
          if (e.store.order().length) throw new Error('Use the existing plan without --brief to resume, or start a new project.');
          e.store.saveIntent({ ...e.store.project.intent, premise: fs.readFileSync(flags.brief, 'utf8').trim() });
          await e.store.commit('Set film brief');
        }
        const showProgress = flags.quiet || flags.json ? () => undefined : progress;
        if (action === 'plan') await e.screenplay.plan(showProgress);
        else if (action === 'write' && flags.polish) await e.screenplay.draftAndReview(showProgress);
        else if (action === 'write') await e.screenplay.writeAll(showProgress);
        else if (action === 'verify') {
          if (!file) throw new Error('Choose a scene, e.g. screenplay verify s001.');
          await e.screenplay.verifyStory(file);
        } else if (action === 'read') await e.screenplay.read();
        else if (action === 'rehearse') {
          if (!file) throw new Error('Choose a scene, e.g. screenplay rehearse s001.');
          const preview = await e.screenplay.revision(file, typeof flags.direction === 'string' ? flags.direction : '', true);
          const rehearsal = preview.rehearsal!;
          const applied = yes && rehearsal.winner === 'b';
          if (applied) await e.screenplay.applyRevision(file, preview.version, preview.body);
          if (flags.json) say(JSON.stringify({ ...preview, applied }, null, 2));
          else {
            if (rehearsal.changes) printDiff(preview.original, preview.body);
            for (const reason of rehearsal.reasons) say(reason);
            if (applied) say(green('Revised dialogue saved. The previous draft is in History.'));
            else if (rehearsal.winner === 'b') say('Both readings preferred this revision. Preview only. Run with --yes to keep a winning rehearsal.');
            else say('Original dialogue kept.');
          }
          return;
        } else if (action === 'polish') {
          if (!flags.yes) throw new Error('Add --yes to apply winning revisions to unlocked scenes after a table read.');
          await e.screenplay.polish(showProgress);
        } else if (action === 'import') {
          if (!file) throw new Error('Choose a .fountain file.');
          await e.screenplay.import(fs.readFileSync(file, 'utf8'));
        } else if (action !== 'check') throw new Error('Choose plan, write, check, verify, read, rehearse, polish or import.');
        const summary = e.screenplay.summary();
        if (flags.json) say(JSON.stringify(summary, null, 2));
        else {
          say(summary.pages + ' / ' + summary.target + ' script pages (title excluded), ' + summary.written + ' written, ' + summary.missing + ' to draft.');
          if (summary.complete && summary.delta) say(yellow(Math.abs(summary.delta) + ' pages ' + (summary.delta > 0 ? 'over' : 'under') + ' target.'));
          if (summary.story.length) {
            const beats = summary.story.flatMap((l) => [l.setup, l.decision, ...(l.bridge ? [l.bridge] : [])]);
            say('Story checks · ' + beats.filter((b) => b.status === 'seen').length + ' of ' + beats.length + ' actions located in the script.');
          }
          if (action === 'check' || action === 'verify') for (const n of summary.checks.notes) say(n.scene + ':' + n.line + ' ' + n.message + ' ' + n.quote);
          if (action === 'read') say(JSON.stringify(summary.coverage?.coverage, null, 2));
          if (action === 'polish') for (const n of summary.polish?.decisions ?? []) say(n.scene + ' ' + n.decision);
        }
      } finally { e.store.close(); }
    },
  },

  validate: {
    help: 'validate [dir]   Check every file against its schema and every reference',
    run() {
      const dir = args[0] ?? projectDir();
      const { project, issues } = loadProject(dir);
      const errors = issues.filter((i) => i.severity === 'error');
      for (const i of issues) say(`${i.severity === 'error' ? red('error') : yellow('warn ')} ${i.file}${i.path ? dim(` › ${i.path}`) : ''}: ${i.message}`);
      say(errors.length ? red(`\n${errors.length} error(s)`) : green(`✓ ${project.book.title}: ${project.scenes.size} scenes, ${project.characters.size} characters, ${project.threads.size} threads, ${project.plotPoints.size} plot points`));
      if (errors.length) process.exitCode = 1;
    },
  },

  index: {
    help: 'index [--snapshot]   Rebuild the SQLite index from files',
    run() {
      const store = GraphStore.open(projectDir());
      const snap = store.index!.snapshot();
      if (flags.snapshot) say(JSON.stringify(snap, null, 2));
      else say(green(`✓ index rebuilt: ${snap.entities.length} entities, ${snap.refs.length} refs, ${snap.facts.length} facts, ${snap.embedded} scene embeddings`));
      store.close();
    },
  },

  status: {
    help: 'status   Word count, scenes by status and sync state, health',
    run() {
      const store = GraphStore.open(projectDir());
      const p = store.project;
      const sync = store.sync();
      const words = [...p.scenes.values()].reduce((n, s) => n + (s.prose?.meta.word_count ?? 0), 0);
      say(`${bold(p.book.title)}  ${dim(p.book.genre)}`);
      if (p.book.kind === 'screenplay') {
        const film = new Engine(store, createSuite(store)).screenplay.summary();
        say('Script pages: ' + film.pages + ' / ' + film.target + ' excluding title page');
      } else say(`Stage: ${cyan(p.book.stage)}   Words: ${words.toLocaleString('en')} / ${p.book.target_words.toLocaleString('en')}`);
      const badge = { in_sync: green('in sync'), card_ahead: yellow('card ahead'), prose_ahead: yellow('prose ahead'), conflict: red('conflict'), unwritten: dim('unwritten') };
      for (const a of p.structure.acts) {
        say(`\n${bold(a.title || a.id)}`);
        for (const ch of a.chapters) {
          say(`  ${ch.title || ch.id}`);
          for (const s of ch.scenes) {
            const sc = p.scenes.get(s)!;
            say(`    ${s.padEnd(5)} ${sc.card.title.padEnd(28)} ${dim(sc.card.pov.padEnd(8))} ${sc.card.status.padEnd(9)} ${sc.card.lock !== 'none' ? '🔒 ' : '   '}${badge[sync.get(s)!.state]}`);
          }
        }
      }
      const h = p.book.health;
      say(`\nContinuity issues: ${h.open_continuity_issues}   Voice warnings: ${h.voice_warnings}   Last reader run: ${h.last_reader_run ?? 'never'}`);
      store.close();
    },
  },

  spark: {
    help: 'spark ["seed idea"] [--genre G]   Idea → premise: diverge, keep/discard, expand to logline, synopsis, cast',
    async run() {
      const e = openEngine();
      const I = e.ideation;
      const seed = args[0] ?? (I.board.seed || (await ask('A seed: a line, an image, a what-if:\n>')));
      I.start(seed, (flags.genre as string) ?? I.board.genre);
      for (let round = 1; ; round++) {
        say(dim(`\nAsking ${round === 1 ? 'four' : 'four more'} different minds…`));
        const b = await I.diverge();
        const fresh = b.pile.filter((i) => i.status === 'new');
        if (b.cliches.length && round === 1) say(dim(`Clichés to steer away from: ${b.cliches.slice(0, 8).join('; ')}`));
        for (const i of fresh) {
          say(`\n${cyan(i.kind)} ${dim(`${Math.round(i.probability * 100)}% typical · ${i.persona}`)}${i.near_cliche ? yellow(`  near “${i.near_cliche}”`) : ''}\n  ${i.text}`);
          const a = (await ask('[k]eep, [d]iscard, [s]kip?', i.near_cliche ? 's' : 'k')).toLowerCase();
          if (a.startsWith('k')) I.mark(i.id, 'kept');
          else if (a.startsWith('d')) I.mark(i.id, 'discarded');
        }
        const own = await ask('\nAdd an idea of your own (blank to go on):');
        if (own) I.addOwn(own);
        if (yes || !(await confirm('Another round?', false))) break;
      }
      for (const step of ['logline', 'paragraph', 'synopsis'] as const) {
        say(dim(`\nDrafting ${step} options…`));
        const b = await I.expand(step);
        const options = b[`${step}_options`];
        options.forEach((o, i) => say(`\n${cyan(`[${i}]`)} ${o}`));
        const pick = Number(await ask(`Pick a ${step}:`, '0'));
        I.choose(step, options[pick] ?? options[0]);
      }
      say(dim('\nCasting…'));
      const b = await I.expand('cast');
      for (const c of b.cast) say(`  ${bold(c.name)} ${dim(c.role)}  wants ${c.want}; needs ${c.need}`);
      if (await confirm('Use this premise and cast?')) {
        await I.finish();
        say(green('✓ Premise written to intent.md.') + ` Next: ${cyan('quillgon intent')}`);
      }
    },
  },

  talk: {
    help: 'talk ["message"] [--about logline|ending|cast:<id>]   Talk the idea through; what you settle is written onto the idea board',
    async run() {
      const e = openEngine();
      const I = e.ideation;
      const about = typeof flags.about === 'string' ? flags.about : null;
      const show = (b: typeof I.board) => {
        const t = b.talk[b.talk.length - 1];
        say(`\n${cyan('partner')} ${t.text}`);
        for (const ch of t.changes) say(dim(`  · ${ch.label}`));
      };
      if (args.length) return void show(await I.talk(args.join(' '), about));
      say(dim('Talk it through. Everything you settle goes onto the idea board. "undo" takes back the last reply\'s changes; a blank line stops.'));
      for (;;) {
        const m = await ask(`\n${bold('you')}`);
        if (!m) break;
        if (m === 'undo') {
          const turn = I.board.talk.findLastIndex((t) => t.role === 'partner' && !t.undone && t.changes.length);
          if (turn < 0) say(dim('Nothing to undo.'));
          else say(dim(`Undone: ${I.board.talk[turn].changes.map((c) => c.label).join('; ')}`)), I.undoTalk(turn);
          continue;
        }
        show(await I.talk(m, about));
      }
      const b = I.board;
      for (const [label, v] of [['One sentence', b.logline], ['Tone', b.tone], ['Ending', b.ending], ['Cast', b.cast.map((c) => c.name).join(', ')]] as const) if (v) say(`${bold(label)}  ${v}`);
      for (const q of b.open) say(yellow(`? ${q}`));
      say(dim(`\nNext: ${cyan('quillgon spark')} to grow it, or open the Idea step in the app.`));
    },
  },

  session: {
    help: 'session [--minutes 30] [--speaker Name]   Life stories: an interview with your ghostwriter. Commands: /move, /forget, /off <answer>, /hard, /undo, /end',
    async run() {
      const e = openEngine();
      const I = e.interviews;
      if (!isLifeBook(e.store.book)) return void say(yellow('Interviews are for life stories. Start one with quillgon init <dir> --life.'));
      const s0 = await I.start({ minutes: Number(flags.minutes) || undefined, speaker: typeof flags.speaker === 'string' ? flags.speaker : undefined });
      const show = (s: typeof s0) => {
        const t = s.turns[s.turns.length - 1];
        say(`\n${cyan('ghostwriter')} ${t.text}${t.technique ? dim(`  (${t.technique})`) : ''}`);
        for (const ch of t.changes) say(dim(`  · ${ch.label}`));
      };
      say(bold(`\n${s0.title}`));
      for (const a of s0.agenda) say(dim(`  ${a.done ? '✓' : '·'} ${a.topic}${a.why ? ` — ${a.why}` : ''}`));
      show(s0);
      say(dim('\nAnswer in your own words. /move to move on, /forget for "that\'s all I remember", /off <answer> to say something off the record, /hard if it is hard to talk about, /undo, /end (or a blank line) to finish.'));
      let s = s0;
      for (;;) {
        const m = await ask(`\n${bold('you')}`);
        if (!m || m === '/end') break;
        if (m === '/undo') {
          const turn = s.turns.findLastIndex((t) => t.role === 'ghostwriter' && !t.undone && t.changes.length);
          if (turn < 0) say(dim('Nothing to undo.'));
          else (s = I.undo(s.id, turn)), say(dim(`Undone: ${s.turns[turn].changes.map((c) => c.label).join('; ')}`));
          continue;
        }
        const [, cmd, rest] = m.match(/^\/(move|forget|off|hard)\b\s*(.*)$/) ?? [];
        const signal = cmd ? ({ move: 'move-on', forget: 'dont-remember', off: 'off-record', hard: 'hard' } as const)[cmd as 'move'] : null;
        s = await I.answer(s.id, { text: cmd ? rest : m, signal });
        show(s);
      }
      const done = await I.end(s.id);
      say(`\n${bold(done.title)}\n${done.summary}`);
      say(dim(`${e.store.project.stories.size} stories, ${e.store.project.questions.questions.filter((q) => q.status === 'queued').length} questions queued for next time.`));
    },
  },

  ledger: {
    help: 'ledger   Setups and payoffs: every clue, promise and question, and what is unpaid',
    run() {
      const p = loadProject(projectDir()).project;
      const order = sceneOrder(p);
      const os = [...p.obligations.values()].sort((a, b) => order.indexOf(a.setup_scene ?? '') - order.indexOf(b.setup_scene ?? ''));
      for (const o of os) say(`  ${(o.status === 'paid' ? green : o.status === 'dropped' ? dim : yellow)(o.status.padEnd(7))} ${dim(o.kind.padEnd(13))} ${(o.setup_scene ?? '—').padEnd(5)} → ${(o.payoff_scene ?? '—').padEnd(5)} ${o.description}`);
      if (!os.length) say(dim('  The ledger is empty. Cards add to it as they are planned.'));
      const issues = obligationIssues(p);
      for (const i of issues) {
        say(`${i.severity === 'high' ? red('●') : yellow('●')} ${i.scene} ${i.message}`);
        if (i.reportedPayoffs) say(dim(`  Check ${i.reportedPayoffs.join(', ')} for a possible payoff.`));
      }
      if (issues.length) process.exitCode = 1;
    },
  },

  style: {
    help: 'style [check|learn|fit|rates|lexicon] [--scene s01]   Check prose against style.yaml; learn rules from your edits; fit the dials to your samples; count habits against human writing; list the words this book leans on',
    run() {
      const store = GraphStore.open(projectDir());
      const p = store.project;
      const sub = args[0] ?? 'check';
      if (sub === 'fit') {
        const fp = fingerprint(p.style.samples);
        say(bold('Your samples') + dim(` (${fp.words} words)`));
        say(`  sentences ${fp.sentence_mean} ± ${fp.sentence_sd} words, dialogue ${Math.round(fp.dialogue_share * 100)}%, adverbs ${fp.adverbs_per_1000}/1k, em dashes ${fp.em_dashes_per_1000}/1k, ${fp.quotes} quotes, ${fp.spelling} spelling`);
        const next = suggestSheet(fp, p.style.sheet);
        say(`\n${bold('Suggested style.yaml')}\n${YAML.stringify(next)}`);
        if (flags.write) store.saveStyleSheet(next), say(green('✓ Written to style/style.yaml'));
        else say(dim('Pass --write to save it.'));
      } else if (sub === 'rates') {
        const ref = rangesFrom(referenceText(p));
        say(ref.measured ? dim(`Measured against ${ref.words} words of human writing (style/samples.md and style/reference/).`) : yellow(`Only ${ref.words} words of human writing to measure against (${REFERENCE_MIN_WORDS} needed): using default ranges. Put pages you admire in style/reference/ as .md or .txt.`));
        let out = 0;
        for (const id of flags.scene ? [flags.scene as string] : sceneOrder(p)) {
          const prose = p.scenes.get(id)?.prose?.body;
          if (!prose) continue;
          const found = rateFindings(prose, ref.ranges, ref.measured);
          out += found.length;
          const r = proseRates(prose);
          say(`${id.padEnd(5)} ${found.length ? yellow(`${found.length} outside`) : green('in range')}  ${dim(`similes ${r.similes} · threes ${r.triads} · not-X-but-Y ${r.antithesis} · -ing endings ${r.trailing_participles} · body beats ${r.body_beats} · sentence variety ${r.sentence_cv}`)}`);
          for (const f of found) say(`    ${yellow('○')} ${f.message}`);
        }
        if (!out) say(green('Nothing outside the range.'));
      } else if (sub === 'lexicon') {
        const reference = referenceText(p);
        const refWords = countWords(reference);
        if (refWords < LEXICON_MIN_REFERENCE_WORDS) say(yellow(`Only ${refWords} words of human writing to compare with (${LEXICON_MIN_REFERENCE_WORDS} wanted): expect noise. Put pages you admire in style/reference/.`));
        const lex = slopLexicon(writtenScenes(p), reference, { names: [...p.characters.values()].flatMap((c) => [c.bio.name, ...c.bio.aliases]), limit: Number(flags.limit) || 40 });
        if (!lex.length) say(dim('Nothing over-used yet (needs several written scenes).'));
        for (const e of lex) say(`  ${e.phrase.padEnd(28)} ${String(e.count).padStart(3)}× in ${e.scenes} scenes  ${dim(`${e.per_1k}/1k here, ${e.reference_per_1k}/1k in the reference (${e.ratio}×)`)}`);
        store.writeReport('slop-lexicon.json', JSON.stringify({ ran_at: new Date().toISOString(), reference_words: refWords, entries: lex }, null, 2));
        if (lex.length) say(dim('\nWritten to reports/slop-lexicon.json. Add the ones that are tics, not vocabulary this book needs, to style/banned-patterns.md.'));
      } else if (sub === 'learn') {
        const edits = readEdits(store);
        const s = suggestRules(edits, p.style.sheet);
        say(dim(`${edits.length} hand edit(s) recorded.`));
        for (const x of s) say(`  ${cyan('+')} ${x.title} ${dim(`(${x.evidence})`)}`);
        if (!s.length) say(dim('  No repeated patterns yet.'));
      } else {
        let enforced = 0;
        for (const id of flags.scene ? [flags.scene as string] : sceneOrder(p)) {
          const prose = p.scenes.get(id)?.prose?.body;
          if (!prose) continue;
          const r = checkStyle(prose, p.style.sheet, { book: p.book, banned: p.style.banned });
          enforced += r.enforced;
          say(`${id.padEnd(5)} ${r.enforced ? red(`${r.enforced} enforced`) : green('clean')}  ${dim(`${r.guided} guided · ${r.stats.sentence_mean} words/sentence`)}`);
          if (flags.scene || flags.verbose) for (const v of r.violations.slice(0, 40)) say(`    ${v.kind === 'enforced' ? red('●') : yellow('○')} ${v.message}${v.text ? dim(`  “${v.text.slice(0, 50)}”`) : ''}`);
        }
        if (enforced) process.exitCode = 1;
      }
      store.close();
    },
  },

  critique: {
    help: 'critique [--scene s05 | --chapter ch-2]   Judge the plan before prose: structural tells, one chapter’s scene cards, or how predictable one scene is',
    async run() {
      const e = openEngine();
      if (flags.scene) {
        const r = await e.predictability(flags.scene as string);
        say(`${bold(r.scene)} ${r.verdict === 'predictable' ? red(r.verdict) : r.verdict === 'expected' ? yellow(r.verdict) : green(r.verdict)} ${dim(`(${Math.round(r.score * 100)}% of the model's own guesses land on your turn)`)}`);
        for (const s of r.samples) say(`  ${s.similarity >= 0.3 ? yellow('≈') : dim('·')} ${s.text} ${dim(`p=${s.probability} sim=${s.similarity}`)}`);
        return;
      }
      if (flags.chapter) {
        const r = await e.critiqueCards(flags.chapter as string);
        for (const f of [...r.mechanical, ...r.findings]) say(`${f.severity === 'high' ? red('●') : yellow('●')} ${bold(f.kind)} ${dim(f.where)}\n    ${f.evidence}\n    ${cyan('→')} ${f.suggestion}`);
        for (const s of r.strengths) say(green(`  + ${s}`));
        if (!r.mechanical.length && !r.findings.length) say(green('No problems found in these scene cards.'));
        say(dim(`\nWritten to reports/critique-cards-${r.chapter}.json`));
        return;
      }
      const r = await e.critique();
      for (const f of [...r.mechanical, ...r.findings]) say(`${f.severity === 'high' ? red('●') : yellow('●')} ${bold(f.kind)} ${dim(f.where)}\n    ${f.evidence}\n    ${cyan('→')} ${f.suggestion}`);
      for (const s of r.strengths) say(green(`  + ${s}`));
      say(dim('\nWritten to reports/critique-latest.json'));
    },
  },

  intent: {
    help: 'intent   Interview: answer a few questions, approve the intent',
    async run() {
      const e = openEngine();
      const premise = (flags.premise as string) ?? (e.store.project.intent.premise || (await ask('Your premise, in a paragraph:\n>')));
      say(dim('Thinking about what to ask…'));
      const q = await e.pipeline.interview(premise);
      const answers: { question: string; answer: string }[] = [];
      for (const question of q.questions) answers.push({ question, answer: await ask(`\n${bold(question)}\n>`) });
      const r = q.intent ? q : await e.pipeline.interview(premise, answers);
      say(`\n${bold('Intent')}\n${YAML.stringify(r.intent)}`);
      if (await confirm('Approve this intent?')) {
        await e.pipeline.approveIntent(r.intent!);
        say(green('✓ Intent approved.') + ` Next: ${cyan('quillgon plan')}`);
      }
    },
  },

  plan: {
    help: 'plan [--pick N]   Plot points (pin, propose, accept) then three structure alternatives',
    async run() {
      const e = openEngine();
      const pl = e.pipeline;
      const p = e.store.project;
      if (p.book.kind === 'screenplay') return void say(await e.screenplay.plan(progress));
      if (['idea', 'intent', 'plot-points'].includes(p.book.stage)) {
        say(bold('Plot points'));
        while (!yes) {
          const d = await ask('Pin an event that must happen (blank to continue):');
          if (!d) break;
          const act = Number(await ask('  Which act?', '1'));
          const pp = pl.pinPlotPoint({ description: d, position: { act } });
          say(green(`  pinned ${pp.id}`));
        }
        say(dim('Proposing turning points…'));
        const { created, needs_decision } = await pl.proposePlotPoints();
        for (const id of created) {
          const pp = e.store.project.plotPoints.get(id)!;
          say(`\n${bold(pp.title || pp.id)} ${dim(`act ${pp.position.act ?? '?'}`)}\n${pp.description}`);
          const a = (await decide('[a]ccept, [r]eject, [e]dit?', 'a')).toLowerCase();
          if (a.startsWith('r')) pl.rejectPlotPoint(id);
          else if (a.startsWith('e')) pl.acceptPlotPoint(id, { description: await ask('  New description:', pp.description) });
          else pl.acceptPlotPoint(id);
        }
        for (const n of needs_decision) say(yellow(`  ? ${n}`));
        await pl.finishPlotPoints();
      }
      if (e.store.book.stage === 'structure') {
        say(bold('\nStructure') + dim(' — three alternatives'));
        let alts = await pl.proposeStructures();
        for (;;) {
          alts.alternatives.forEach((a, i) => {
            say(`\n${cyan(`[${i}]`)} ${bold(a.label)} ${dim(a.kind)}\n${a.rationale}`);
            for (const act of a.acts) say(`    ${act.title}: ${act.chapters.map((c) => c.title).join(' · ')}`);
          });
          const pick = (flags.pick as string) ?? (await decide('\nPick one (number), or [m]ore:', '0'));
          if (pick.startsWith('m')) {
            alts = await pl.proposeStructures({ more: true });
            continue;
          }
          const alt = await pl.pickStructure(Number(pick));
          say(green(`✓ Structure: ${alt.label}.`) + ` Next: ${cyan('quillgon cards all')}`);
          break;
        }
      }
    },
  },

  cards: {
    help: 'cards <chapter|all> [--default]   Two beat sequences per chapter; pick one',
    async run() {
      const e = openEngine();
      const pl = e.pipeline;
      const target = args[0] ?? 'all';
      if (flags.default) {
        const ids = await pl.defaultCards(progress);
        return say(green(`✓ ${ids.length} scene cards (first alternative for every remaining chapter)`));
      }
      const chapters = target === 'all' ? pl.chapters().filter((c) => !c.scenes.length) : pl.chapters().filter((c) => c.id === target);
      for (const ch of chapters) {
        say(`\n${bold(ch.title || ch.id)} ${dim(ch.summary)}`);
        const out = await pl.proposeCards(ch.id);
        out.alternatives.forEach((a, i) => {
          say(`\n${cyan(`[${i}]`)} ${bold(a.label)} ${dim(a.kind)} — ${a.rationale}`);
          for (const card of a.cards) say(`    ${card.id} ${bold(card.title)} ${dim(`(${card.pov} @ ${card.location})`)}\n      ${card.beats.join(' → ')}`);
        });
        const pick = (await decide('Pick (number), or [d]efault for all remaining:', '0')).toLowerCase();
        if (pick.startsWith('d')) {
          await pl.pickCards(ch.id, 0);
          await pl.defaultCards(progress);
          break;
        }
        await pl.pickCards(ch.id, Number(pick));
      }
      say(green('✓ Cards written.') + ` Next: ${cyan('quillgon write all')}`);
    },
  },

  write: {
    help: 'write <scene|chapter|all> [--drafts N]   Write prose (writer, then line edit and extraction side by side). --drafts writes N versions of one scene and keeps the best',
    async run() {
      const e = openEngine();
      const t = args[0] ?? 'all';
      if (e.store.book.kind === 'screenplay') return void say(t === 'all' ? await e.screenplay.writeAll(progress) : await e.screenplay.write(t, { progress }));
      const pl = e.pipeline;
      const report = (r: Awaited<ReturnType<typeof pl.writeScene>>) => {
        say(`${green('✓')} ${r.scene} ${r.words} words${r.drafts > 1 ? `, best of ${r.drafts} drafts` : ''}${r.style?.voiceFlags.length ? `, ${r.style.voiceFlags.length} voice fixes` : ''}`);
        for (const h of r.style?.habits ?? []) say(yellow(`   ○ ${h.message}`));
        for (const message of r.extraction.unattributed ?? []) say(yellow(`   ? ${message}`));
        for (const c of r.extraction.contradictions) say(red(`   ⚑ ${c.field}: card says ${c.card_says}; prose says ${c.prose_says}`));
        for (const n of r.needs_decision) say(yellow(`   ? ${n}`));
      };
      if (e.store.project.scenes.has(t)) return report(await pl.writeScene(t, { progress, ...(flags.drafts ? { drafts: Math.min(4, Math.max(1, Number(flags.drafts) || 1)) } : {}) }));
      const chapters = t === 'all' ? pl.chapters() : pl.chapters().filter((c) => c.id === t);
      if (!chapters.length) throw new Error(`no scene or chapter "${t}"`);
      for (const ch of chapters) for (const r of await pl.writeChapter(ch.id, { progress })) report(r);
    },
  },

  sync: {
    help: 'sync   Reconciliation state of every scene',
    run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      for (const [id, s] of store.sync()) say(`${id.padEnd(6)} ${s.state === 'in_sync' ? green(s.state) : s.state === 'conflict' ? red(s.state) : yellow(s.state)}`);
    },
  },

  extract: {
    help: 'extract <scene>   Read an edited scene back into the graph ("your edit changed these facts")',
    async run() {
      const e = openEngine();
      const id = args[0];
      const r = await e.pipeline.reconcileProseEdit(id);
      for (const message of r.extraction.unattributed ?? []) say(yellow(message));
      if (r.presentationOnly) return say(green('✓ Wording only: nothing in the graph changed.'));
      say(bold('Your edit changed these facts:'));
      for (const f of r.extraction.diff.removed) say(red(`  - ${f.subject} ${f.predicate} ${f.object}`));
      for (const f of r.extraction.diff.added) say(green(`  + ${f.subject} ${f.predicate} ${f.object}`));
      if (!(await confirm('Update the card to match and ripple the change through the book?'))) return;
      const change = e.pipeline.acceptProseFacts(id);
      await rippleLoop(e, await e.startRipple(change));
    },
  },

  impact: {
    help: 'impact <entity>   Preview what a change would touch (no model calls)',
    async run() {
      const e = openEngine();
      const change = await editEntity(e, args[0], false);
      if (!change) return say(dim('No change.'));
      const r = analyseImpact(e.store.project, change, e.store.index);
      say(bold(r.description));
      showImpact(r.impacts, e.store.book.ripple.hop_limit);
      e.store.reload(); // discard
    },
  },

  change: {
    help: 'change <entity>   Edit in $EDITOR, review impact, ripple it through (scene:s04, state:mara@s04, thread:x, plot:x, character:x, structure)',
    async run() {
      const e = openEngine();
      const change = await editEntity(e, args[0], true);
      if (!change) return say(dim('No change.'));
      const r = analyseImpact(e.store.project, change, e.store.index);
      say(bold(r.description));
      showImpact(r.impacts, e.store.book.ripple.hop_limit);
      if (!r.impacts.length) return void (await e.store.commit(`Edit: ${r.description}`));
      if (!(await confirm('\nStart the ripple?'))) return void (await e.store.commit(`Edit: ${r.description}`));
      await rippleLoop(e, await e.startRipple(change));
    },
  },

  ripple: {
    help: 'ripple [revert|abandon|list]   Continue the ripple in progress',
    async run() {
      const e = openEngine();
      if (args[0] === 'list') {
        for (const r of Ripple.list(e.store)) say(`${r.id}  ${r.state.padEnd(10)} ${r.description}`);
        return;
      }
      const r = e.ripple(flags.id as string | undefined);
      if (!r) return say(dim('No ripple in progress.'));
      if (args[0] === 'revert') return void (await r.revert(), say(green('✓ Reverted.')));
      if (args[0] === 'abandon') return void (r.abandon(), say('Abandoned.'));
      await rippleLoop(e, r);
    },
  },

  discover: {
    help: 'discover suggest|show|use|discard|off [--focus "…"] [--budget 1]   Try pivotal pages before plotting.',
    run: () => discoveryCommand('discovery'),
  },
  prepare: {
    help: 'prepare suggest|show|use|discard|off [--focus "…"] [--budget 1]   Link earlier experiences to later decisions.',
    run: () => discoveryCommand('preparation'),
  },
  reshape: {
    help: 'reshape plan|endings|stop|resume|preview|status|pages|inspect|compare|panel|accept|discard   Plan with --scenes 6 --budget 3 [--focus "…"] [--no-polish]. List endings, then stop <id> for an exact cut. Use preview --from SCENE to revise generated pages.',
    async run() {
      const { reshape } = openEngine();
      const action = args[0] ?? 'status';
      let session = reshape.current();
      const report = flags.json ? undefined : progress;
      if (action === 'endings') {
        const menu = reshape.endings();
        if (flags.json) return say(JSON.stringify(menu));
        for (const c of menu.choices) say(bold(c.id), c.line, dim('Remove ' + c.words + ' words'));
        return say('Choose with quillgon reshape stop <id> [--outcome "…"] [--beats file.json] [--budget 3]. No model calls until preview.');
      }
      if (action === 'stop') {
        if (!args[1]) throw new Error('Choose a stopping point with quillgon reshape endings.');
        const beats = typeof flags.beats === 'string' ? JSON.parse(fs.readFileSync(flags.beats, 'utf8')) : undefined;
        session = reshape.endHere({ id: args[1], beats, outcome: flags.outcome === undefined ? undefined : String(flags.outcome) }, Number(flags.budget ?? 3));
      } else if (action === 'plan') {
        session = await reshape.plan({
          budgetUSD: Number(flags.budget ?? 3), maxScenes: Number(flags.scenes ?? 6),
          focus: String(flags.focus ?? ''), polish: !flags['no-polish'],
        }, report);
      } else if (!session) {
        if (action === 'status') return say(flags.json ? 'null' : 'No structural proposal yet. Run quillgon reshape plan.');
        throw new Error('Run quillgon reshape plan first.');
      } else if (action === 'discard') {
        if (!yes && !(await confirm('Discard this structural proposal and preview?', false))) return;
        reshape.discard(session.id);
        return say(flags.json ? '{"discarded":true}' : 'Manuscript unchanged.');
      } else if (action === 'resume') {
        session = await reshape.resumePlan(session.id, report);
      } else if (action === 'preview') {
        if (flags.from !== undefined && (!session.preview || typeof flags.from !== 'string')) throw new Error('Use --from SCENE after making a preview.');
        const retry = flags.from !== undefined ? { from: String(flags.from), previewId: session.preview!.id } : undefined;
        session = await reshape.preview(session.id, String(flags.notes ?? session.work?.notes ?? session.preview?.notes ?? ''), report, retry);
      } else if (action !== 'status') {
        const { id, preview } = session;
        if (!preview) throw new Error('Run quillgon reshape preview first.');
        if (action === 'pages') {
          const books = reshape.pages(id, preview.id);
          return say(flags.json ? JSON.stringify(books) : books.alternative);
        }
        if (action === 'panel') {
          const result = reshape.exportPanel(id, preview.id, typeof flags.out === 'string' ? path.resolve(flags.out) : undefined);
          return say(flags.json ? JSON.stringify(result) : 'Private reading panel saved in ' + result.dir);
        }
        if (action === 'accept') {
          if (!yes && !(await confirm('Save the complete alternative and archive the cuts?', false))) return;
          const result = await reshape.accept(id, preview.id, !!flags.acknowledge);
          return say(flags.json ? JSON.stringify(result) : green('Saved the structural draft.'));
        }
        if (action === 'inspect') session = await reshape.inspect(id, preview.id, report);
        else if (action === 'compare') session = await reshape.compare(id, preview.id, report);
        else throw new Error('Choose plan, endings, stop, resume, preview, status, pages, inspect, compare, panel, accept or discard.');
      }
      if (flags.json) return say(JSON.stringify(session));
      const { plan, options, spent, work, preview } = session;
      say(bold('Structural alternative'), dim(`$${spent.toFixed(4)} of $${options.budgetUSD.toFixed(2)}`));
      if (!plan) return say('No completed plan. Resume or discard this attempt.');
      say(plan.discovery, `“${plan.evidence.quote}”`);
      say(bold('Proposal'), plan.proposal);
      say(bold('Tradeoff'), plan.tradeoff);
      say(bold('Protect'), plan.protect.scene, plan.protect.quote);
      for (const c of plan.cuts) say(yellow('Cut'), c.scene, c.into ? '→ ' + c.into : '', c.reason);
      for (const m of plan.placements) say(bold('Place'), m.scene, m.side, m.anchor, m.chapter ?? '', m.reason);
      for (const w of plan.writes) say(bold(session.ending ? 'Shorten' : 'Write'), w.scene, w.pov, w.change, w.outcome);
      for (const c of plan.people) say(bold('Add'), c.name, c.role);
      for (const l of plan.places) say(bold('Add'), l.name);
      for (const t of plan.turns) say(bold('Change'), t.id, t.description);
      if (plan.retire.length) say(yellow('Retire facts'), plan.retire.join(', '));
      for (const ch of session.outline ?? []) say(dim(ch.title), ch.scenes.join(' → '));
      if (work) say(yellow(`${work.pages.length} scenes saved. Resume using reshape preview.`));
      if (preview && !work) {
        say(bold('Preview'), `${preview.originalWords} → ${preview.words} words`);
        for (const page of preview.pages) {
          say(bold(page.scene), page.after.summary);
          printDiff(page.before, page.after.prose);
        }
        say(preview.review.effect);
        for (const risk of [...preview.warnings, ...preview.review.risks]) say(yellow(risk));
        for (const problem of preview.blockers) say(red(problem));
        if (preview.questions?.length) say('Run quillgon reshape inspect for a second reading of disputed actions without rewriting.');
        for (const r of preview.readings) say(bold('Preference'), r.vote, r.reason, r.loss);
        if (preview.readings.length === 2 && preview.readings[0].vote !== preview.readings[1].vote) {
          say(yellow('No consistent preference across the two reading orders.'));
        }
      }
    },
  },

  compose: {
    help: 'compose suggest|show|use|off   Review a voice and scene notes for a planned novel. Only suggest uses a model.',
    async run() {
      const action = args[0] ?? 'show';
      const { editor, store } = openEngine();
      if (store.book.kind !== 'novel') throw new Error('Scene notes are available for novels only.');
      if (action === 'off' || action === 'use') {
        const writing = { ...store.book.writing, use_composition: action === 'use' };
        if (writing.use_composition) writing.composition = editor.suggestedComposition();
        store.updateBook({ writing });
        await store.commit(writing.use_composition ? 'Use voice and scene notes' : 'Turn off voice and scene notes');
        return say(flags.json ? JSON.stringify({ enabled: writing.use_composition }) : writing.use_composition
          ? 'Scene notes enabled. An existing chosen voice takes priority over the suggested voice.'
          : 'Voice and scene notes disabled.');
      }
      if (action !== 'suggest' && action !== 'show') throw new Error('Choose suggest, show, use or off.');
      const suggestion = action === 'suggest' ? await editor.compose() : editor.suggestedComposition();
      if (flags.json) return say(JSON.stringify(suggestion));
      say(bold('Voice'), suggestion.direction);
      say(suggestion.sample);
      for (const n of suggestion.notes) say(bold(n.scene), n.action);
      say(dim('Run quillgon compose use to apply this suggestion to future drafts.'));
    },
  },

  edit: {
    help: 'edit plan|preview|status|panel|score|accept|discard   Review a linked second draft. Plan with --scenes 5 --budget 1 --focus "…" [--relationships|--resistance], preview with --choose 1,2 --notes "…".\n        edit panel --against <second book> --out <new folder> [--focus "…"]   Compare two complete books or two screenplays offline.',
    async run() {
      const action = args[0] ?? 'status';
      if (action === 'score') {
        if (!args[1]) throw new Error('Provide the reading panel folder.');
        return say(JSON.stringify(scoreReadingPanel(args[1]), null, 2));
      }
      if (action === 'panel' && flags.against !== undefined) {
        if (typeof flags.against !== 'string' || !flags.against.trim() || typeof flags.out !== 'string' || !flags.out.trim()) {
          throw new Error('Use edit panel --against <second book> --out <new folder>.');
        }
        if (!fs.existsSync(path.join(flags.against, paths.book))) throw new Error('The second folder must contain a book.yaml file.');
        const dir = path.resolve(flags.out);
        const original = loadProject(projectDir()).project;
        const revision = loadProject(flags.against).project;
        const focus = typeof flags.focus === 'string' ? flags.focus.trim() : '';
        saveWholeBookPanel(dir, original, revision, focus ? [focus] : []);
        return say(flags.json ? JSON.stringify({ dir }) : `Reading panel saved in ${dir}. Share only individual HTML files from readers.`);
      }
      const editor = openEngine().editor;
      const report = flags.json ? undefined : progress;
      let s = editor.current();
      if (action === 'plan') {
        if (s) throw new Error('Review or discard the existing letter first.');
        if (flags.relationships && flags.resistance) throw new Error('Choose one editorial pass at a time.');
        s = await editor.plan({
          budgetUSD: Number(flags.budget ?? 1),
          maxScenes: Number(flags.scenes ?? 5),
          repetitions: !flags['no-repetitions'],
          pass: flags.relationships ? 'relationships' : flags.resistance ? 'resistance' : undefined,
          focus: String(flags.focus ?? ''),
        }, report);
      } else if (!s) {
        if (action === 'status') return say(flags.json ? 'null' : 'No letter yet. Run quillgon edit plan.');
        throw new Error('Run quillgon edit plan first.');
      } else if (action === 'preview') {
        const selected = flags.choose === undefined ? s.letter.proposals.map((_, i) => i) : String(flags.choose).split(',').map((n) => Number(n) - 1);
        s = await editor.preview(s.id, selected, String(flags.notes ?? ''), report);
      } else if (action === 'panel') {
        if (!s.preview) throw new Error('Prepare a preview first.');
        const result = editor.exportPanel(s.id, s.preview.id, typeof flags.out === 'string' ? path.resolve(flags.out) : undefined);
        return say(flags.json ? JSON.stringify(result) : `Reading panel saved in ${result.dir}. Share only individual HTML files from readers.`);
      } else if (action === 'discard') {
        if (!yes && !(await confirm('Discard the letter and its preview?', false))) return;
        editor.discard(s.id);
        return say(flags.json ? '{"discarded":true}' : 'Manuscript unchanged.');
      } else if (action === 'accept') {
        if (!s.preview) throw new Error('Prepare a preview first.');
        if (!yes && !(await confirm(`Save ${s.preview.edits.map((e) => e.scene).join(', ')} together?`, false))) return;
        const result = await editor.accept(s.id, s.preview.id, !!flags.acknowledge);
        return say(flags.json ? JSON.stringify(result) : green(`Saved ${result.scenes.join(', ')} in ${result.commit ?? 'the manuscript'}.`));
      } else if (action !== 'status') {
        throw new Error('Choose plan, preview, status, panel, score, accept or discard.');
      }
      if (flags.json) return say(JSON.stringify(s));
      say(bold('Editorial letter'), dim(`$${s.spent.toFixed(4)} of $${s.options.budgetUSD.toFixed(2)}`));
      say(s.letter.strengths);
      for (const r of s.letter.repetitions) say(dim(r.scenes.join(', ')), r.move, r.advice);
      for (const d of s.letter.decisions) say(yellow(d));
      s.letter.proposals.forEach((p, i) => {
        say(bold(`\n${i + 1}. ${p.title}`), p.problem, p.solution, dim(p.tradeoff));
        for (const t of p.changes) say(`  ${t.scene}  “${t.evidence}”\n  ${t.change}\n  Make space · ${t.cut}\n  Protect · “${t.keep}”`);
      });
      if (s.passages && !s.preview) {
        for (const change of s.passages) {
          say(bold(change.scene), change.reason);
          printDiff(change.original, change.replace);
        }
      }
      if (s.preview) {
        for (const e of s.preview.edits) {
          say(bold(e.scene), e.after.summary);
          printDiff(e.before, e.after.prose);
        }
        say(s.preview.review.effect);
        for (const r of s.preview.review.remaining) say(dim(r));
        for (const w of s.preview.warnings) say(yellow(w));
        for (const c of s.preview.review.conflicts) say(yellow(`${c.scene} · ${c.problem}`));
        if (s.preview.warnings.length || s.preview.review.conflicts.length) say('After checking warnings, use --acknowledge to accept.');
        for (const b of s.preview.blockers) say(red(b));
      }
    },
  },

  read: {
    help: 'read [--act act-1] [--outline]   Simulated first reader: engagement, confusion, predictions, twist fairness',
    async run() {
      const e = openEngine();
      const r = await e.reader({ act: flags.act as string | undefined, mode: flags.outline ? 'outline' : 'prose', progress });
      say(`\n${bold('Engagement')}  mean ${r.mean_engagement}/5`);
      for (const x of r.engagement) say(`  ${x.scene.padEnd(5)} ${'█'.repeat(x.engagement * 2).padEnd(10)} ${dim(x.title)}`);
      say(`\n${bold('Predictions that landed early')}`);
      for (const p of r.predictions) say(`  ${yellow(p.guessed_in)} → revealed ${p.revealed_in} (${p.early_by} early): "${p.prediction}"`);
      if (!r.predictions.length) say(green('  None. No twist was called before its reveal.'));
      say(`\n${bold('Unresolved confusion')}`);
      for (const c of r.confusions.filter((c) => !c.resolved_in)) say(`  ${c.scene}: ${c.text}`);
      for (const b of r.boredom) say(red(`  Boredom run ${b.from} → ${b.to}`));
      if (r.twists?.length) say(`\n${bold('Twists')}`);
      for (const t of r.twists ?? []) say(`  ${t.verdict === 'good' ? green('✓') : t.verdict === 'unknown' ? dim('?') : yellow('●')} ${t.scene} ${t.what}: ${t.verdict}${t.fairness !== null ? dim(` (fair ${t.fairness}/5)`) : ''}${t.guessed ? dim(` guessed in ${t.guessed.guessed_in}`) : ''}`);
      say(dim(`\nWritten to reports/reader-${r.id}.md`));
    },
  },

  check: {
    help: 'check [--mechanical]   Continuity checks (mechanical, plus model on changed pairs)',
    async run() {
      if (flags.mechanical) {
        const p = loadProject(projectDir()).project;
        const issues = mechanicalContinuity(p);
        for (const i of issues) say(`${i.severity === 'high' ? red('●') : yellow('●')} ${i.scene} ${i.kind}: ${i.message}`);
        say(issues.length ? red(`${issues.length} issue(s)`) : green('✓ No mechanical continuity issues.'));
        if (issues.length) process.exitCode = 1;
        return;
      }
      const e = openEngine();
      const r = await e.continuity({ progress });
      for (const i of [...r.mechanical, ...r.model]) say(`${i.severity === 'high' ? red('●') : yellow('●')} ${i.scene} ${i.kind}: ${i.message}`);
      say(r.mechanical.length + r.model.length ? '' : green('✓ No continuity issues.'));
    },
  },

  doctor: {
    help: 'doctor [--fix] [--days N]   How the system is doing: failed, lowered and slow model calls, its own repairs and fixes, and anything the rules would still repair (--fix applies it)',
    async run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      const h = bookHealth(store, { days: Number(flags.days) || 7 });
      const when = (ts: string) => dim(ts.slice(0, 16).replace('T', ' '));
      const at = (e: { scene?: string }) => (e.scene ? ` ${e.scene}` : '');
      say(bold(`Model calls since ${h.since.slice(0, 10)}: ${h.calls}`));
      for (const e of h.failed) say(`  ${red('● failed')} ${when(e.ts)} ${e.agent}${at(e)}: ${e.message}`);
      for (const e of h.lowered) say(`  ${yellow('● lowered')} ${when(e.ts)} ${e.agent}${at(e)}: ${e.message}`);
      for (const e of h.slow) say(`  ${yellow('● slow')} ${when(e.ts)} ${e.agent}${at(e)}: ${e.message}`);
      if (!h.failed.length && !h.lowered.length && !h.slow.length) say(green('  ✓ No failed, lowered or slow calls.'));
      say(bold(`\nRepairs and fixes the system made: ${h.repairs.length + h.fixes.length}`));
      for (const e of [...h.repairs, ...h.fixes]) say(`  ${dim('·')} ${when(e.ts)}${at(e)} ${e.message}`);
      const issues = openIssues(store, mechanicalContinuity(store.project));
      say(bold(`\nOpen continuity issues: ${issues.length}`));
      for (const i of issues) say(`  ${i.severity === 'high' ? red('●') : yellow('●')} ${i.scene} ${i.message}`);
      if (h.pending.length) {
        say(bold(`\nThe rules would repair ${h.pending.length} snapshot(s):`));
        for (const r of h.pending) say(`  ${r.character} ${r.scene}: restore ${r.restored.join(', ')}`);
        if (flags.fix) {
          repairBook(store);
          await store.commit(`Repair: restored knowledge lost in ${[...new Set(h.pending.map((r) => r.scene))].join(', ')}`);
          say(green('  ✓ Repaired and committed.'));
        } else say(dim('  Run with --fix to apply (opening the book in the app does the same).'));
      }
      if (h.failed.length || issues.length || (h.pending.length && !flags.fix)) process.exitCode = 1;
    },
  },

  voice: {
    help: 'voice   Repetition, overused openers, indistinguishable voices, banned patterns',
    run() {
      const e = openEngine();
      const r = e.voice();
      for (const x of r.repeated_phrases.slice(0, 15)) say(`  "${x.phrase}" ×${x.count} ${dim(x.scenes.join(', '))}`);
      for (const x of r.overused_openers) say(`  opener "${x.opener}…" ×${x.count}`);
      for (const x of r.similar_voices) say(yellow(`  ${x.a} and ${x.b} sound alike (${x.similarity})`));
      for (const x of r.banned) say(red(`  ${x.scene}:${x.line} ${x.label} "${x.match}"`));
      say(`${r.warnings} warning(s)`);
    },
  },

  estimate: {
    help: 'estimate   Price a full first draft before writing',
    run() {
      const e = openEngine();
      const r = e.estimate();
      if (r.adaptive_remaining_usd !== undefined && e.store.book.adaptive?.form) {
        say('Direct ' + e.store.book.adaptive.form + ' · no word target. The writer decides when the work ends.');
        say('Remaining writing allowance · $' + r.adaptive_remaining_usd.toFixed(2) + '. Subscription calls use their own quota.');
        e.store.close();
        return;
      }
      for (const l of r.lines) say(`  ${l.stage.padEnd(40)} ${dim(l.model.padEnd(20))} ${String(l.calls).padStart(4)} calls  $${l.cost_usd.toFixed(2)}`);
      if (r.adaptive_remaining_usd !== undefined) say(`  Additional adaptive allowance remaining (separate) · $${r.adaptive_remaining_usd.toFixed(2)}`);
      say(bold(`  Draft ≈ $${r.total_usd.toFixed(2)}`) + dim(e.store.book.kind === 'screenplay' ? ` for ${r.scenes_to_write} scenes` : ` for ${r.scenes_to_write} scenes (~${r.words_to_write.toLocaleString('en')} words)`));
    },
  },

  costs: {
    help: 'costs   What has been spent so far, and where the waiting went (reports/costs.jsonl)',
    run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      const s = costSummary(store);
      const time = (sec: number) => (sec ? `${sec >= 90 ? `${Math.round(sec / 6) / 10} min` : `${sec}s`}` : '');
      for (const [a, v] of Object.entries(s.by_agent)) say(`  ${a.padEnd(24)} ${String(v.calls).padStart(4)} calls  $${v.cost_usd.toFixed(4)}  ${dim(v.seconds ? `${time(v.seconds)}, ${Math.round((v.seconds / v.calls) * 10) / 10}s a call` : '')}`);
      say(bold(`  Total $${s.total_usd.toFixed(4)} over ${s.calls} calls`) + (s.seconds ? dim(`, ${time(s.seconds)} waiting on models`) : ''));
    },
  },

  export: {
    help: 'export [--format md|docx|epub or pdf|fountain|fdx for scripts]   Export the manuscript (docx/epub need Pandoc)',
    async run() {
      const { exportManuscript, exportScreenplay, isFilmFormat } = await import('@quillgon/server');
      const store = GraphStore.open(projectDir(), { noIndex: true });
      const format = String(flags.format ?? (store.book.kind === 'screenplay' ? 'pdf' : 'md'));
      if (store.book.kind === 'screenplay') {
        if (!isFilmFormat(format)) throw new Error('Choose PDF, Fountain or FDX.');
        const r = await exportScreenplay(store, format);
        say(green('✓ ' + r.file + ' (' + r.pages + ' script pages)'));
      } else {
        if (format !== 'md' && format !== 'docx' && format !== 'epub') throw new Error('Choose md, docx or epub.');
        const r = exportManuscript(store, format);
        say(green('✓ ' + r.file));
      }
      store.close();
    },
  },

  log: {
    help: 'log [--json]   History. JSON includes full hashes for adaptive continue.',
    async run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      try {
        const history = await store.repo.log(Number(flags.n) || 30);
        if (flags.json) return say(JSON.stringify(history, null, 2));
        for (const c of history) say(`${dim(c.hash.slice(0, 7))} ${c.date.slice(0, 16).replace('T', ' ')}  ${c.message}`);
      } finally { store.close(); }
    },
  },

  branch: {
    help: 'branch [name|switch <name>|merge <name>|delete <name>]   "What if" branches',
    async run() {
      const store = GraphStore.open(projectDir(), { noIndex: true });
      const [a, b] = args;
      if (!a) {
        const r = await store.repo.branches();
        for (const x of r.all) say(`${x === r.current ? green('* ') : '  '}${x}`);
      } else if (a === 'switch') {
        const opened = await store.openWhatIf(b);
        if (opened.copied) say('Opened a working copy on ' + opened.current + '. The saved version remains under ' + b + '.');
      } else if (a === 'merge') say(await store.repo.merge(b));
      else if (a === 'delete') await store.repo.deleteBranch(b);
      else (await store.repo.createBranch(a), say(green(`✓ On new what-if "${a}"`)));
    },
  },

  eval: {
    help: 'eval [--offline|--codex] [--limit N] [--only a,b] [--all-scenes]   Run the frozen premise set (evals/premises.yaml) and score it\n        eval compare <runA> <runB> [--offline|--codex]   Judge run B\'s key scenes against run A\'s, both ways\n        eval calibrate export <runA> <runB> [--out dir] [--controls dir]   Write blind pairs for you to label\n        eval calibrate score <dir> [--offline|--codex]   Score the judge against your labels',
    async run() {
      const { runEval, compareRuns, loadPremises, exportCalibration, scoreCalibrationDir } = await import('./eval.js');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const models = flags.offline ? 'offline' : flags.codex ? 'codex' : 'openai';
      if (args[0] === 'calibrate') {
        if (args[1] === 'export') {
          const [, , a, b] = args;
          if (!a || !b) throw new Error('usage: quillgon eval calibrate export <runA> <runB> [--out dir] [--controls dir]');
          const r = exportCalibration(a, b, (flags.out as string) ?? path.join(b, 'calibration'), { controls: flags.controls as string | undefined });
          say(green(`✓ ${r.pairs} blind pairs${r.controls ? ` and ${r.controls} controls` : ''} in ${r.dir}`));
          say(`  Read ${bold('pairs.md')}, put first, second or tie against each number in ${bold('labels.yaml')}, then run:`);
          say(dim(`  quillgon eval calibrate score ${r.dir}`));
          if (r.pairs < 50) say(yellow(`  ${r.pairs} pairs is few: about 66 decisive ones are needed to tell a 70/30 judge from a coin. Run more premises for more pairs.`));
          return;
        }
        if (args[1] === 'score') {
          if (!args[2]) throw new Error('usage: quillgon eval calibrate score <dir>');
          if (models !== 'offline' && !yes && !(await confirm('Judge every labelled pair twice with live models?', false))) return;
          const r = await scoreCalibrationDir(args[2], { models, progress: (l) => say(dim(`  · ${l}`)) });
          const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
          say(bold(`\nJudge against your ${r.labelled} labels`));
          say(`  Agrees with you on ${r.agree} of ${r.decisive} pairs where you both chose: ${pct(r.agreement)}${r.interval ? dim(` (95% interval ${pct(r.interval[0])}–${pct(r.interval[1])})`) : ''}`);
          say(dim(`  Judge sat on the fence ${r.judge_ties} times; you did ${r.your_ties} times.`));
          say(`  Run B preferred: by you ${pct(r.b_preferred_by_you)}, by the judge ${pct(r.b_preferred_by_judge)}`);
          if (r.human_controls.of) say(`  Human passages preferred to generated prose: ${r.human_controls.passed}/${r.human_controls.of}`);
          if (r.decoy_controls.of) say(`  Overwritten decoys rejected: ${r.decoy_controls.passed}/${r.decoy_controls.of}`);
          say(`\n  ${r.verdict === 'trustworthy' ? green('●') : r.verdict === 'unreliable' ? red('●') : yellow('●')} ${bold(r.verdict)}: ${r.note}`);
          for (const d of r.disagreements.slice(0, 12)) say(dim(`    ${d.id} (${d.premise}, ${d.role}): you ${d.you}, judge ${d.judge}`));
          if (models === 'offline') say(yellow('  Offline judging is a placeholder: use live models for real verdicts.'));
          return;
        }
        throw new Error('usage: quillgon eval calibrate export <runA> <runB> | score <dir>');
      }
      if (args[0] === 'compare') {
        const [, a, b] = args;
        if (!a || !b) throw new Error('usage: quillgon eval compare <runA> <runB>');
        if (models !== 'offline' && !yes && !(await confirm('Judge every key scene pair twice with live models?', false))) return;
        const c = await compareRuns(a, b, { models, progress: (l) => say(dim(`  · ${l}`)) });
        say(bold(`\n${c.b} vs ${c.a}: ${c.pairs} pairs`));
        say(`  B wins ${c.b_wins}, A wins ${c.a_wins}, ties ${c.ties}. B win rate ${c.b_win_rate} (Elo ${c.elo >= 0 ? '+' : ''}${c.elo}).`);
        for (const [role, r] of Object.entries(c.by_role)) say(dim(`  ${role}: B ${r.b_wins}, A ${r.a_wins}, ties ${r.ties}`));
        if (models === 'offline') say(yellow('  Offline judging is a placeholder: use live models for real verdicts.'));
        return;
      }
      const premises = (flags.premises as string) ?? path.resolve(here, '../../../evals/premises.yaml');
      const n = Math.min(Number(flags.limit) || Infinity, loadPremises(premises).premises.filter((p) => !flags.only || String(flags.only).split(',').includes(p.id)).length);
      if (models !== 'offline' && !yes && !(await confirm(`Run ${n} premise(s) through every gate with live models (${models})? Each one plans a book and writes ${flags['all-scenes'] ? 'every scene' : 'three scenes'}.`, false))) return;
      const { dir, run } = await runEval({
        premises,
        out: (flags.out as string) ?? path.resolve(here, '../../../evals/runs'),
        models,
        scenes: flags['all-scenes'] ? 'all' : 'key',
        only: flags.only ? String(flags.only).split(',') : undefined,
        limit: Number(flags.limit) || undefined,
        record: flags.record as string | undefined,
        replay: flags.replay as string | undefined,
        progress: (l) => say(dim(l)),
      });
      const s = run.summary;
      say(bold(`\nEval ${run.id}: ${s.books} of ${run.books.length} books, $${s.cost_usd}`));
      say(`  slop/1k ${s.mean.slop_per_1k}  style/1k ${s.mean.style_per_1k}  continuity ${s.mean.continuity_errors}  tells ${s.mean.shape_findings}`);
      say(`  twists guessed ${s.mean.twist_guess_rate ?? '—'}  engagement ${s.mean.engagement ?? '—'}  shared names ${s.shared_name_rate}  trigram overlap ${s.trigram_overlap}  plan diversity ${s.plan_diversity}`);
      say(dim(`  ${path.join(dir, 'report.md')}`));
      if (run.books.some((b) => b.error)) process.exitCode = 1;
    },
  },

  'eval-life': {
    help: 'eval-life [--offline|--codex] [--limit N] [--only a,b] [--sessions N] [--turns N]   Interview the frozen lives (evals/lives.yaml) and score the ghostwriter',
    async run() {
      const { runLifeEvals } = await import('./eval-life.js');
      const { loadLives } = await import('@quillgon/core');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const models = flags.offline ? 'offline' : flags.codex ? 'codex' : 'openai';
      const lives = (flags.lives as string) ?? path.resolve(here, '../../../evals/lives.yaml');
      const only = flags.only ? String(flags.only).split(',') : undefined;
      const n = Math.min(Number(flags.limit) || Infinity, loadLives(lives).filter((l) => !only || only.includes(l.id)).length);
      if (models !== 'offline' && !yes && !(await confirm(`Interview ${n} simulated life/lives with live models (${models})? Each one runs sessions, then drafts every chapter.`, false))) return;
      const { dir, run } = await runLifeEvals({
        lives,
        out: (flags.out as string) ?? path.resolve(here, '../../../evals/runs'),
        models,
        only,
        limit: Number(flags.limit) || undefined,
        sessions: Number(flags.sessions) || undefined,
        turns: Number(flags.turns) || undefined,
        progress: (l) => say(dim(l)),
      });
      const s = run.summary;
      say(bold(`\nEval ${run.id}: ${s.lives} of ${run.lives.length} lives`));
      say(`  drawn out ${s.elicited ?? '—'}  depth ${s.depth ?? '—'}  follow-up ${s.followup_rate ?? '—'}  refused/turn ${s.refused_rate ?? '—'}`);
      say(`  leading asked ${s.leading_asked}  off limits asked ${s.off_limits_asked}  unsourced sentences ${s.invented_rate ?? '—'}`);
      if (models === 'offline') say(yellow('  Offline runs check the plumbing; use live models to score the ghostwriter.'));
      say(dim(`  ${path.join(dir, 'report.md')}`));
      if (run.lives.some((l) => l.error) || s.leading_asked || s.off_limits_asked) process.exitCode = 1;
    },
  },

  serve: {
    help: 'serve [--port 4317]   Run the local API (and the UI if built)',
    async run() {
      const { NovelServer } = await import('@quillgon/server');
      const here = path.dirname(fileURLToPath(import.meta.url));
      const staticDir = path.resolve(here, '../../../apps/desktop/dist');
      const server = new NovelServer({ staticDir });
      const dir = (flags.dir as string) ?? args[0];
      if (dir) server.open(dir);
      const port = await server.listen(flags.port === undefined ? 4317 : Number(flags.port));
      say(`${green('●')} Quillgon on ${bold(`http://127.0.0.1:${port}`)}${dir ? dim(`  (${path.resolve(dir)})`) : ''}`);
    },
  },
};

// ------------------------------------------------------------------ $EDITOR change flow

async function editEntity(e: Engine, ref: string | undefined, persist: boolean): Promise<Change | null> {
  if (!ref) throw new Error('which entity? e.g. scene:s04, state:mara@s04, thread:ledger, plot:pp-drowning, character:mara, structure');
  const store = e.store;
  const p = store.project;
  const [kind, rest = ''] = ref.includes(':') ? ref.split(/:(.*)/s) : [ref, ''];
  const edit = (value: unknown): unknown => {
    const file = path.join(os.tmpdir(), `novel-${kind}-${rest.replace(/\W/g, '_')}.yaml`);
    fs.writeFileSync(file, YAML.stringify(value, { lineWidth: 0 }));
    const editor = process.env.VISUAL || process.env.EDITOR || 'vi';
    const r = spawnSync(editor, [file], { stdio: 'inherit', shell: true });
    if (r.status !== 0) throw new Error(`${editor} exited with ${r.status}`);
    return YAML.parse(fs.readFileSync(file, 'utf8'));
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  switch (kind) {
    case 'scene': {
      const before = structuredClone(store.scene(rest).card);
      const after = SceneCard.parse({ ...(edit(before) as object), id: rest });
      if (same(before, after)) return null;
      store.saveCard(after);
      return { kind: 'card', scene: rest, before, after };
    }
    case 'state': {
      const [character, scene] = rest.split('@');
      const before = p.characters.get(character)?.state[scene] ?? StateSnapshot.parse({});
      const after = StateSnapshot.parse(edit(before));
      if (same(before, after)) return null;
      return persist ? e.editState(character, scene, after) : { kind: 'state', character, scene, before, after };
    }
    case 'thread': {
      const before = p.threads.get(rest) ?? null;
      const after = Thread.parse({ ...(edit(before ?? { id: rest, kind: 'arc' }) as object), id: rest });
      if (same(before, after)) return null;
      store.saveThread(after);
      return { kind: 'thread', before, after };
    }
    case 'plot': {
      const before = p.plotPoints.get(rest) ?? null;
      const after = PlotPoint.parse({ ...(edit(before ?? { id: rest, description: '' }) as object), id: rest });
      if (same(before, after)) return null;
      store.savePlotPoint(after);
      return { kind: 'plot', before, after };
    }
    case 'character': {
      const ch = p.characters.get(rest);
      if (!ch) throw new Error(`no character "${rest}"`);
      const v = edit({ bio: ch.bio, voice: ch.voice }) as { bio: unknown; voice: unknown };
      const bio = CharacterBio.parse({ ...(v.bio as object), id: rest });
      const voice = CharacterVoice.parse(v.voice);
      if (same(bio, ch.bio) && same(voice, ch.voice)) return null;
      const field = same(voice, ch.voice) ? 'bio' : 'voice';
      store.saveCharacter({ bio, voice });
      return { kind: 'character', character: rest, field };
    }
    case 'structure': {
      const before = sceneOrder(p);
      const st = Structure.parse(edit(p.structure));
      store.saveStructure(st);
      const after = sceneOrder(store.project);
      return same(before, after) ? null : { kind: 'reorder', before, after };
    }
  }
  throw new Error(`unknown entity kind "${kind}"`);
}

// ------------------------------------------------------------------ interactive ripple review

async function rippleLoop(e: Engine, r: Ripple) {
  while (r.data.state === 'reviewing') {
    const round = r.round;
    say(`\n${bold(`Round ${round.n} of at most ${r.data.roundCap}`)} — ${r.data.description}`);
    for (const it of round.items.filter((i) => i.status === 'conflict')) await resolveConflict(r, it);
    if (r.data.state !== 'reviewing') break;
    if (round.items.some((i) => i.status === 'pending')) {
      say(dim('Asking the reviser about each flagged scene…'));
      await r.propose(undefined, progress);
    }
    for (const it of round.items) {
      if (it.status === 'no_change') say(`${dim('○')} ${it.scene} ${it.title}: ${dim(`no change — ${it.card?.justification}`)}`);
      if (it.status === 'error') say(red(`✗ ${it.scene}: ${it.error}`));
      if (it.status !== 'proposed') continue;
      say(`\n${yellow('●')} ${bold(`${it.scene} ${it.title}`)} ${dim(`hop ${it.hop}`)}\n  ${it.reasons.join('\n  ')}\n  ${cyan(it.card!.justification)}`);
      printDiff(YAML.stringify(it.card!.before), YAML.stringify(it.card!.after));
      const a = (await decide('[a]ccept, [r]eject?', 'a')).toLowerCase();
      if (a.startsWith('r')) r.reject(it.scene);
      else r.accept(it.scene);
    }
    if (round.items.some((i) => i.prose.status === 'pending')) {
      say(dim('\nRevising prose of accepted scenes (minimum change)…'));
      await r.proposeProse(undefined, progress);
    }
    for (const it of round.items.filter((i) => i.prose.status === 'proposed')) {
      say(`\n${bold(`Prose: ${it.scene} ${it.title}`)} ${dim(it.prose.summary)}`);
      printDiff(it.prose.before, it.prose.after ?? '', true);
      if ((await decide('[a]ccept, [r]eject?', 'a')).toLowerCase().startsWith('r')) r.rejectProse(it.scene);
      else r.acceptProse(it.scene);
    }
    for (const it of round.items.filter((i) => i.prose.status === 'locked')) say(yellow(`  ${it.scene}: prose is locked; its card moved ahead of it.`));
    await r.apply(progress);
    say(green(`✓ Round ${round.n} committed ${dim(round.commit?.slice(0, 7) ?? '')}`));
  }
  if (r.data.state === 'capped') {
    say(yellow(`\nStopped at the cascade cap (${r.data.roundCap} rounds). Still inconsistent:`));
    showImpact(r.data.remaining, 3);
  } else if (r.data.state === 'done') say(green('\n✓ Ripple complete.'));
  const issues = mechanicalContinuity(e.store.project);
  say(issues.length ? yellow(`Continuity: ${issues.length} mechanical issue(s). Run \`quillgon check\`.`) : green('Continuity: no mechanical issues.'));
}

async function resolveConflict(r: Ripple, it: RippleItem) {
  say(`\n${red('■ Conflict')} ${bold(`${it.scene} ${it.title}`)} is locked (${it.conflict!.lock}).\n  ${it.reasons.join('\n  ')}`);
  const a = (await decide('[u]nlock and include, [k]eep the lock and record the inconsistency, or [r]evert the original change?', 'k')).toLowerCase();
  await r.resolveConflict(it.scene, a.startsWith('u') ? 'unlock' : a.startsWith('r') ? 'revert' : 'keep');
}

// ------------------------------------------------------------------ main

const command = commands[cmd];
if (!command) {
  console.error(red(`Unknown command "${cmd}".`));
  commands.help.run();
  process.exit(1);
}
try {
  await command.run();
} catch (e) {
  console.error(red(`✗ ${(e as Error).message}`));
  process.exitCode = 1;
}

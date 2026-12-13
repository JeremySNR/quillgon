/**
 * A tougher reader, as an experiment outside the app. The app's reader scores nearly every
 * competent scene 5 out of 5, so it cannot tell a good book from a very good one. This one:
 *
 *   1. finds faults first, then scores against a scale with fixed points (3 = a competent draft);
 *      (unguided scenes are asked for as mid-novel scenes of the same length, to keep it fair);
 *   2. makes the reader choose between the scene and a reference scene, unlabelled and in random
 *      order: published fiction on one side, the same model's unguided one-prompt scenes on the other;
 *   3. reads the whole book once for what no single scene shows: repetition, a sagging middle,
 *      an ending that does not pay off the opening.
 *
 * Reference scenes live outside the repo, in ~/.quillgon/anchors/{published,plain}/*.md. Add your
 * own published excerpts there; files whose names start with "control-" are not used as references
 * but are read as if they were books, to check the reader itself.
 *
 *   tsx scripts/tough-read.ts prepare <gutenberg-dir>        build the reference scenes
 *   tsx scripts/tough-read.ts read <book>... [--model gpt-6.3-astra] [--scenes 12] [--out file.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type * as Zod from 'zod';
import { DEFAULT_MODELS, mapLimit, type Book } from '@quillgon/core';
import { ModelAdapter, OpenAIBackend } from '@quillgon/agents';
import { loadSavedKeys } from '@quillgon/server/keys';

// zod belongs to the core package; scripts borrow its copy.
const { z } = createRequire(new URL('../packages/core/package.json', import.meta.url))('zod') as typeof Zod;

loadSavedKeys();
const ANCHORS = path.join(os.homedir(), '.quillgon', 'anchors');
// A whole scene's worth, so a scene is not cut off before its turn.
const EXCERPT_WORDS = 2000;
const argv = process.argv.slice(2);
const VALUED = new Set(['--model', '--scenes', '--out', '--writer', '--bouts']);
const positional = argv.filter((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1] ?? ''));
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? undefined : argv[i + 1];
};
const model = flag('model') ?? 'gpt-6.3-astra';

let spent = 0;
let calls = 0;
const book = { models: { ...DEFAULT_MODELS, reader: { ...DEFAULT_MODELS.reader, model, effort: 'medium' }, frontier: { ...DEFAULT_MODELS.frontier, model: flag('writer') ?? DEFAULT_MODELS.frontier.model } } } as unknown as Book;
const adapter = new ModelAdapter({ openai: new OpenAIBackend() }, () => book, (u) => ((spent += u.cost_usd), calls++));

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** The first ~n words, cut at the end of a paragraph. */
function excerpt(text: string, n = EXCERPT_WORDS): string {
  const out: string[] = [];
  let count = 0;
  for (const para of text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    if (count && count + words(para) > n * 1.15) break;
    out.push(para);
    count += words(para);
    if (count >= n) break;
  }
  return out.join('\n\n');
}
const stripFrontMatter = (s: string) => s.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
const readDir = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => ({ name: f.replace(/\.md$/, ''), text: fs.readFileSync(path.join(dir, f), 'utf8').trim() })) : []);

// ------------------------------------------------------------------ prepare

/** Published scenes from Project Gutenberg texts, and unguided one-prompt scenes from the writer's model. */
async function prepare(gutenberg: string) {
  fs.mkdirSync(path.join(ANCHORS, 'published'), { recursive: true });
  fs.mkdirSync(path.join(ANCHORS, 'plain'), { recursive: true });
  // [file, name, how far into the book to start (0..1)]
  const picks: [string, string, number][] = [
    ['64317', 'gatsby', 0.42],
    ['67138', 'sun-also-rises', 0.35],
    ['69087', 'roger-ackroyd', 0.3],
    ['541', 'age-of-innocence', 0.5],
    ['974', 'secret-agent', 0.4],
    ['64317', 'control-gatsby-later', 0.7],
    ['70114', 'control-big-four', 0.4],
  ];
  for (const [id, name, at] of picks) {
    const raw = fs.readFileSync(path.join(gutenberg, `${id}.txt`), 'utf8').replace(/\r/g, '');
    const body = raw.slice(raw.indexOf('\n', raw.search(/\*\*\* ?START OF/)) + 1, raw.search(/\*\*\* ?END OF/));
    const paras = body.split(/\n\s*\n/).map((p) => p.replace(/\n/g, ' ').replace(/_/g, '').trim()).filter(Boolean);
    let i = Math.floor(paras.length * at);
    // Start at a chapter or section opening where one is near, so the excerpt reads as a scene.
    for (let k = i; k < Math.min(paras.length, i + 400); k++)
      if (/^(chapter|book|part)\b|^[IVXLC]+\.?$|^\d+\.?$/i.test(paras[k])) {
        i = k + 1;
        break;
      }
    while (words(paras[i]) < 12) i++;
    fs.writeFileSync(path.join(ANCHORS, 'published', `${name}.md`), excerpt(paras.slice(i).join('\n\n')));
    console.log(`published/${name}: ${words(excerpt(paras.slice(i).join('\n\n')))} words`);
  }
  const premises: [string, string][] = [
    ['inheritance', 'A woman returns to her late father’s hardware shop and finds his accounts do not add up.'],
    ['committee', 'A junior aide has one evening to persuade a senator to change her vote on a water treaty.'],
    ['station', 'On an orbital station, an engineer discovers the air recycler logs have been edited.'],
    ['harbour', 'A harbour pilot is asked to guide in a ship that is not on any schedule.'],
    ['archive', 'An archivist is told to destroy a box of letters and reads one first.'],
    ['control-ferry', 'Two estranged brothers are the only passengers on the last ferry of the night.'],
  ];
  await mapLimit(premises, 3, async ([name, premise]) => {
    const text = await adapter.completeText({ agent: 'plain-anchor', tier: 'frontier', system: 'You write fiction.', messages: [{ role: 'user', content: `Write one scene of about ${EXCERPT_WORDS} words from the middle of a novel. The reader already knows these people and their situation, so do not introduce them or wrap the story up. ${premise} Give only the scene.` }], maxTokens: 9000 });
    fs.writeFileSync(path.join(ANCHORS, 'plain', `${name}.md`), excerpt(text));
    console.log(`plain/${name}: ${words(excerpt(text))} words`);
  });
  console.log(`Reference scenes are in ${ANCHORS}. Cost $${spent.toFixed(2)}.`);
}

// ------------------------------------------------------------------ read

const READER = `You are an experienced fiction editor at a publishing house, reading submissions. You have read thousands of manuscripts and you are not easily impressed: most competent writing is only competent. You judge what is on the page, as a reader would meet it, not the ambition behind it. You do not know or care who or what wrote anything you are shown.`;

const Faults = z.object({
  weakest_line: z.string().describe('The weakest sentence in the scene, quoted exactly.'),
  attention_dipped: z.string().describe('Where your attention dipped and why, in a sentence. Name the place.'),
  would_cut: z.string().describe('What you would cut or compress, in a sentence.'),
  best_moment: z.string().describe('The single best moment, in a sentence.'),
  score: z.number().int().min(1).max(5),
});
const SCALE = `Score the scene from 1 to 5 on this fixed scale. Find the faults first; the score comes last.

1: Not working. Unclear, inert or clumsy. A reader stops.
2: Readable but flat. Things happen; nothing makes a reader lean in. Typical unedited first draft.
3: A competent draft. Clear, shaped, with a real turn, but familiar: the reader has met this scene before, or the prose is serviceable and no more. MOST COMPETENT SCENES ARE A 3.
4: Good. A specific voice or an unexpected, earned turn. You would keep reading with pleasure. Would sit comfortably in a published novel.
5: Outstanding. As good as the best scenes in well-regarded published novels: lines you would quote, a turn you did not see coming and believe completely. Rare. Do not give a 5 unless you would say so to a colleague.`;

const Choice = z.object({
  reason: z.string().describe('One or two sentences on what decided it.'),
  better: z.enum(['A', 'B']),
  margin: z.enum(['slight', 'clear', 'wide']),
});
const CHOOSE = `Two scenes from two different novels follow, A and B. They are about different things; judge the writing and the storytelling, not which subject you prefer and not which period it was written in. Which is the better piece of fiction: the one you would rather keep reading, written with more skill? You must choose one.`;

const Whole = z.object({
  repetition: z.array(z.string()).describe('Moves, images, phrases or scene shapes the book repeats to its cost. Each names what repeats and roughly where. Empty if none.'),
  sag: z.string().describe('The stretch where the book sags, and why; or "none".'),
  ending: z.string().describe('Does the ending pay off the opening and the central question? One or two sentences.'),
  strongest: z.string(),
  weakest: z.string(),
  grade: z.number().int().min(1).max(10).describe('1 to 10, where 5 is a competent unpublished manuscript, 7 is publishable by a good house, 9 is a book people press on their friends.'),
});

interface Subject { name: string; scenes: { id: string; text: string }[]; full?: string }

function loadBook(dir: string, sample: number): Subject {
  const ids = fs.readdirSync(path.join(dir, 'scenes')).filter((s) => fs.existsSync(path.join(dir, 'scenes', s, 'prose.md'))).sort();
  const all = ids.map((id) => ({ id, text: stripFrontMatter(fs.readFileSync(path.join(dir, 'scenes', id, 'prose.md'), 'utf8')) })).filter((s) => words(s.text) > 200);
  // An even sample across the book, first and last scenes included.
  const pick = all.length <= sample ? all : Array.from({ length: sample }, (_, i) => all[Math.round((i * (all.length - 1)) / (sample - 1))]);
  return { name: path.basename(dir), scenes: pick.map((s) => ({ id: s.id, text: excerpt(s.text) })), full: all.map((s) => s.text).join('\n\n* * *\n\n') };
}

async function read(dirs: string[]) {
  const published = readDir(path.join(ANCHORS, 'published'));
  const plain = readDir(path.join(ANCHORS, 'plain'));
  const refs = { published: published.filter((a) => !a.name.startsWith('control-')), plain: plain.filter((a) => !a.name.startsWith('control-')) };
  if (refs.published.length < 2 || refs.plain.length < 2) throw new Error(`Need at least two reference scenes of each kind in ${ANCHORS}. Run "prepare" first.`);
  const sample = Number(flag('scenes') ?? 12);
  const per = Number(flag('bouts') ?? 99);
  const controls: Subject[] = [
    { name: 'CONTROL published', scenes: published.filter((a) => a.name.startsWith('control-')).map((a) => ({ id: a.name, text: a.text })) },
    { name: 'CONTROL unguided', scenes: plain.filter((a) => a.name.startsWith('control-')).map((a) => ({ id: a.name, text: a.text })) },
  ].filter((c) => c.scenes.length);
  const subjects = [...dirs.map((d) => loadBook(d, sample)), ...controls];
  const results = [];
  for (const s of subjects) {
    process.stdout.write(`${s.name}: ${s.scenes.length} scenes `);
    const scenes = await mapLimit(s.scenes, 4, async (scene, n) => {
      const faults = await adapter.complete({ agent: 'tough-reader', tier: 'reader', system: READER, schema: Faults, schemaName: 'faults', maxTokens: 3000, messages: [{ role: 'user', content: `${SCALE}\n\n## The scene\n\n${scene.text}` }] });
      // Each scene meets every reference of both kinds once; which side it sits on alternates.
      // --bouts N limits each scene to N references of each kind, rotating so every reference is used evenly.
      const take = <T,>(xs: T[]) => Array.from({ length: Math.min(per, xs.length) }, (_, k) => xs[(n + k) % xs.length]);
      const bouts = [...take(refs.published).map((r) => ({ kind: 'published' as const, ref: r })), ...take(refs.plain).map((r) => ({ kind: 'plain' as const, ref: r }))];
      const outcomes = await mapLimit(bouts, 3, async (b, k) => {
        const sceneIsA = (n + k) % 2 === 0;
        const c = await adapter.complete({ agent: 'tough-reader', tier: 'reader', system: READER, schema: Choice, schemaName: 'choice', maxTokens: 2000, messages: [{ role: 'user', content: `${CHOOSE}\n\n## Scene A\n\n${sceneIsA ? scene.text : b.ref.text}\n\n## Scene B\n\n${sceneIsA ? b.ref.text : scene.text}` }] });
        return { kind: b.kind, against: b.ref.name, won: (c.better === 'A') === sceneIsA, margin: c.margin, reason: c.reason };
      });
      process.stdout.write('.');
      return { id: scene.id, ...faults, outcomes };
    });
    let whole: Zod.infer<typeof Whole> | { error: string } | undefined;
    if (s.full) {
      try {
        whole = await adapter.complete({ agent: 'tough-reader', tier: 'reader', system: READER, schema: Whole, schemaName: 'whole', maxTokens: 6000, messages: [{ role: 'user', content: `The complete manuscript of a short novel follows (${words(s.full).toLocaleString('en')} words). Read all of it, then report on what only shows across the whole book.\n\n${s.full}` }] });
      } catch (e) {
        whole = { error: (e as Error).message.slice(0, 200) };
      }
    }
    const rate = (kind: string) => {
      const o = scenes.flatMap((x) => x.outcomes).filter((x) => x.kind === kind);
      return { won: o.filter((x) => x.won).length, of: o.length };
    };
    const scores = scenes.map((x) => x.score);
    const r = { book: s.name, scenes_read: scenes.length, mean: Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100, scores: [1, 2, 3, 4, 5].map((v) => scores.filter((x) => x === v).length), vs_published: rate('published'), vs_plain: rate('plain'), whole, scenes };
    results.push(r);
    const pct = (x: { won: number; of: number }) => `${x.won}/${x.of} (${Math.round((100 * x.won) / Math.max(1, x.of))}%)`;
    console.log(`\n  score ${r.mean}/5 [1–5: ${r.scores.join('/')}] · beats published ${pct(r.vs_published)} · beats unguided ${pct(r.vs_plain)}${whole && 'grade' in whole ? ` · whole book ${whole.grade}/10` : whole ? ` · whole-book read failed: ${whole.error}` : ''}`);
  }
  const out = flag('out') ?? path.join(os.tmpdir(), `tough-read-${Date.now()}.json`);
  fs.writeFileSync(out, JSON.stringify({ model, references: { published: refs.published.map((a) => a.name), plain: refs.plain.map((a) => a.name) }, results }, null, 1));
  console.log(`\n${calls} calls, about $${spent.toFixed(2)} at the reader tier's listed price. Full results: ${out}`);
}

if (positional[0] === 'prepare' && positional[1]) await prepare(positional[1]);
else if (positional[0] === 'read' && positional.length > 1) await read(positional.slice(1));
else throw new Error('usage: tsx scripts/tough-read.ts prepare <gutenberg-dir> | read <book>... [--model id] [--scenes 12] [--out file.json]');

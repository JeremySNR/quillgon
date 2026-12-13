/**
 * Which stage helps the writing and which hurts it? For a few scenes of a finished book, write
 * the same scene four ways and have the tough reader compare them blind:
 *
 *   unguided   the model gets the story so far and one line on what the scene is for
 *   plan       the scene plan and its context, with a bare "you write fiction" prompt and no style sheet
 *   writer     the writer exactly as the app runs it, before the line edit
 *   edited     that same draft after the app's line edit
 *
 * Works on a copy of the book (in --work, which must not exist yet), so the book is not touched.
 *
 *   tsx scripts/scene-ablation.ts <book> --work <new-dir> [--set stages|plan] [--scenes 6] [--model gpt-6.3-astra] [--out file.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type * as Zod from 'zod';
import { GraphStore, mapLimit, runStylePasses, sceneOrder, writerContext } from '@quillgon/core';
import { createSuite, intentBlock, ModelAdapter, OpenAIBackend, parseWriterText, writer } from '@quillgon/agents';
import { loadSavedKeys } from '@quillgon/server/keys';

const { z } = createRequire(new URL('../packages/core/package.json', import.meta.url))('zod') as typeof Zod;
loadSavedKeys();

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? undefined : argv[i + 1];
};
const source = argv[0];
const work = flag('work');
if (!source || source.startsWith('--') || !work) throw new Error('usage: tsx scripts/scene-ablation.ts <book> --work <new-dir> [--scenes 6] [--model id] [--out file.json]');
if (fs.existsSync(work)) throw new Error(`${work} already exists; give a new folder for the working copy`);
const model = flag('model') ?? 'gpt-6.3-astra';
const count = Number(flag('scenes') ?? 6);

fs.cpSync(source, work, { recursive: true });
const store = GraphStore.open(work);
const p = store.project;
let spent = 0;
const suite = createSuite(store, { onUsage: (u) => (spent += u.cost_usd) });
const book = { ...p.book, models: { ...p.book.models, reader: { ...p.book.models.reader, model, effort: 'medium' } } };
const adapter = new ModelAdapter({ openai: new OpenAIBackend() }, () => book as typeof p.book, (u) => (spent += u.cost_usd));

// --set stages (default): which stage of the app helps or hurts.
// --set plan: which part of the scene plan hurts. "outcome" is the unguided prompt held to the
// plan's outcome and reveals; "nobeats" is the whole plan and its context without the beats.
// --set brief: the app's writer finding its own way ("freely") against following the beats ("closely").
const SETS = { stages: ['unguided', 'plan', 'writer', 'edited'], plan: ['unguided', 'outcome', 'nobeats', 'plan'], brief: ['unguided', 'writer', 'closely'], trial: ['unguided', 'writer', 'trial'] } as const;
type Variant = (typeof SETS)[keyof typeof SETS][number];
const VARIANTS: readonly Variant[] = SETS[(flag('set') ?? 'stages') as keyof typeof SETS];
if (!VARIANTS) throw new Error('--set is "stages", "plan", "brief" or "trial"');
// --set trial --prompt <file>: the app's writer against the same brief under a different writer prompt, to try a wording before it goes in the app.
const trialPrompt = flag('prompt') ? fs.readFileSync(flag('prompt')!, 'utf8') : '';
if (VARIANTS.includes('trial' as Variant) && !trialPrompt) throw new Error('--set trial needs --prompt <file>');
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

const READER = `You are an experienced fiction editor at a publishing house, reading submissions. You have read thousands of manuscripts and you are not easily impressed: most competent writing is only competent. You judge what is on the page, as a reader would meet it, not the ambition behind it. You do not know or care who or what wrote anything you are shown.`;
const Faults = z.object({
  attention_dipped: z.string().describe('Where your attention dipped and why, in a sentence.'),
  would_cut: z.string().describe('What you would cut or compress, in a sentence.'),
  best_moment: z.string().describe('The single best moment, in a sentence.'),
  score: z.number().int().min(1).max(5),
});
const Clashes = z.object({ contradictions: z.array(z.string()).describe('Each one in a sentence. Empty if none.'), reaches_ending: z.boolean() });
const SCALE = `Score the scene from 1 to 5 on this fixed scale. Find the faults first; the score comes last.

1: Not working. Unclear, inert or clumsy. A reader stops.
2: Readable but flat. Things happen; nothing makes a reader lean in. Typical unedited first draft.
3: A competent draft. Clear, shaped, with a real turn, but familiar, or the prose is serviceable and no more. MOST COMPETENT SCENES ARE A 3.
4: Good. A specific voice or an unexpected, earned turn. Would sit comfortably in a published novel.
5: Outstanding. As good as the best scenes in well-regarded published novels. Rare.`;
const Choice = z.object({
  reason: z.string().describe('One or two sentences on what decided it.'),
  better: z.enum(['A', 'B']),
  margin: z.enum(['slight', 'clear', 'wide']),
});
const CHOOSE = `Two versions of the same scene from a novel follow, A and B, by different hands. They cover the same moment in the story and may differ in what happens. Which is the better piece of fiction: the one you would rather keep reading, written with more skill? You must choose one.`;

const order = sceneOrder(p).filter((id) => p.scenes.get(id)?.prose);
// Spread across the middle of the book: openings and endings are their own problem.
const picks = Array.from({ length: Math.min(count, order.length - 2) }, (_, i) => order[1 + Math.round((i * (order.length - 3)) / Math.max(1, count - 1))]);
console.log(`${p.book.title}: scenes ${picks.join(', ')}; reader ${model}`);

const results = await mapLimit(picks, 3, async (id) => {
  const ctx = writerContext(p, id, store.index ?? null, { variant: 0 });
  const c = ctx.card;
  const texts = {} as Record<Variant, string>;
  const bare = (agent: string, content: string) => adapter.completeText({ agent, tier: 'frontier', system: 'You write fiction. Give only the scene.', maxTokens: 12000, messages: [{ role: 'user', content }] }).then((t) => t.trim());
  const opening = `# ${ctx.book.title}\n\nPoint of view: ${ctx.book.pov_mode}, ${ctx.book.tense} tense.\n\n## The story so far\n${ctx.story_so_far || '(this is early in the book)'}\n\n${ctx.previous_tail ? `## How the previous scene ended\n${ctx.previous_tail}\n\n` : ''}Write the next scene of this novel, about ${ctx.target_words} words. It is from ${c.pov}'s point of view, at ${c.location}. What it is for: ${c.purpose}`;
  const make: Record<Variant, () => Promise<string>> = {
    unguided: () => bare('ablation.unguided', opening),
    outcome: () => bare('ablation.outcome', `${opening}\n\nBy the end of the scene: ${c.outcome}\nThe reader learns: ${c.reveals.map((r) => ctx.facts.find((f) => f.id === r)?.statement ?? r).join('; ') || 'nothing new'}. How the scene gets there is yours to decide.`),
    nobeats: () => bare('ablation.nobeats', writer.render({ ...ctx, card: { ...c, beats: [] }, style_rules: [], style_samples: '' }).replace('\nBeats, in order:', '')),
    plan: () => bare('ablation.plan', writer.render({ ...ctx, style_rules: [], style_samples: '' })),
    writer: async () => (await suite.write(ctx)).prose.trim(),
    closely: async () => (await suite.write({ ...ctx, plan_use: 'closely' })).prose.trim(),
    trial: async () => parseWriterText(await adapter.completeText({ agent: 'ablation.trial', tier: 'frontier', system: [trialPrompt, intentBlock(p.intent, p.book)].join('\n\n'), maxTokens: 32000, messages: [{ role: 'user', content: writer.render(ctx) }] })).prose.replace(/\s*—\s*/g, ', ').trim(),
    edited: async () => '',
  };
  await Promise.all(VARIANTS.filter((v) => v !== 'edited').map(async (v) => (texts[v] = await make[v]())));
  if (VARIANTS.includes('edited')) texts.edited = (await runStylePasses(store, suite, id, texts.writer)).prose.trim();

  // What a freer writer risks: a scene that contradicts the book. Count it.
  const established = `## The story so far\n${ctx.story_so_far}\n\n## Established facts\n${ctx.facts.map((f) => `- ${f.statement}`).join('\n')}\n\n## This scene must end with\n${c.outcome}\n\n## People present (nobody else important may appear in person)\n${ctx.states.map((s) => s.name).join(', ')}`;
  const clashes = Object.fromEntries(
    await mapLimit([...VARIANTS], 4, async (v) => {
      const r = await adapter.complete({ agent: 'ablation.check', tier: 'reader', system: 'You check a scene of a novel against what the book has established. Report only real contradictions: something the scene states or shows that cannot be true given the notes, an important named person present who is not listed, or a required ending the scene does not reach. New invented detail that contradicts nothing is not a problem.', schema: Clashes, schemaName: 'clashes', maxTokens: 3000, messages: [{ role: 'user', content: `${established}\n\n## The scene\n\n${texts[v]}` }] });
      return [v, r] as const;
    }),
  ) as Record<Variant, Zod.infer<typeof Clashes>>;

  const scores = Object.fromEntries(
    await mapLimit([...VARIANTS], 4, async (v) => {
      const f = await adapter.complete({ agent: 'ablation.reader', tier: 'reader', system: READER, schema: Faults, schemaName: 'faults', maxTokens: 3000, messages: [{ role: 'user', content: `${SCALE}\n\n## The scene\n\n${texts[v]}` }] });
      return [v, f] as const;
    }),
  ) as Record<Variant, Zod.infer<typeof Faults>>;
  // Every pair meets twice, once each way round.
  const pairs = VARIANTS.flatMap((a, i) => VARIANTS.slice(i + 1).flatMap((b): [Variant, Variant][] => [[a, b], [b, a]]));
  const bouts = await mapLimit(pairs, 4, async ([a, b]) => {
    const ch = await adapter.complete({ agent: 'ablation.reader', tier: 'reader', system: READER, schema: Choice, schemaName: 'choice', maxTokens: 2000, messages: [{ role: 'user', content: `${CHOOSE}\n\n## Scene A\n\n${texts[a]}\n\n## Scene B\n\n${texts[b]}` }] });
    return { a, b, winner: ch.better === 'A' ? a : b, margin: ch.margin, reason: ch.reason };
  });
  console.log(`  ${id}: ${VARIANTS.map((v) => `${v} ${scores[v].score} (${words(texts[v])}w, won ${bouts.filter((x) => x.winner === v).length}/${(VARIANTS.length - 1) * 2}, ${clashes[v].contradictions.length} clashes${clashes[v].reaches_ending ? '' : ', misses ending'})`).join(' · ')}`);
  return { id, title: c.title, clashes, words: Object.fromEntries(VARIANTS.map((v) => [v, words(texts[v])])), scores, bouts, texts };
});

console.log('\nOverall');
for (const v of VARIANTS) {
  const mean = results.reduce((a, r) => a + r.scores[v].score, 0) / results.length;
  const all = results.flatMap((r) => r.bouts).filter((b) => b.a === v || b.b === v);
  const vs = VARIANTS.filter((o) => o !== v).map((o) => {
    const m = all.filter((b) => b.a === o || b.b === o);
    return `${m.filter((b) => b.winner === v).length}/${m.length} vs ${o}`;
  });
  const cl = results.reduce((a, r) => a + r.clashes[v].contradictions.length, 0);
  const miss = results.filter((r) => !r.clashes[v].reaches_ending).length;
  console.log(`  ${v.padEnd(9)} score ${mean.toFixed(2)} · ${cl} contradictions, ${miss} missed endings · won ${all.filter((b) => b.winner === v).length}/${all.length} · ${vs.join(', ')}`);
}
const out = flag('out') ?? path.join(os.tmpdir(), `scene-ablation-${Date.now()}.json`);
fs.writeFileSync(out, JSON.stringify({ book: p.book.title, model, results }, null, 1));
console.log(`\nAbout $${spent.toFixed(2)}. Full results and every version of each scene: ${out}\nThe working copy is in ${work} and can be deleted.`);

/**
 * Rebuild a book from scratch from another book's intent, with the same models, style and
 * length, and no author in the loop: the A/B test for changes to the build.
 *
 *   tsx scripts/rebuild-from.ts <source-book> <new-book-dir> [--kind wildcard] [--no-prose] [--offline]
 *   tsx scripts/rebuild-from.ts <concept.md> <new-book-dir> [--title T] [--words 40000] ...
 *
 * A concept is an intent.md (front matter plus kept ideas, as the interview writes it): a
 * new book from scratch with the default models and style, for testing on a fresh premise.
 *
 * --offline uses placeholder models: a free check that the script runs.
 *
 * Every stage takes the default an author in a hurry would: all plot points accepted, the
 * structure alternative of the given kind (the source book's choice, for a fair comparison),
 * the first card alternative per chapter. Then the plan check, the plan critique, an outline
 * read, the prose, and a prose read. Results go to <new-book>/reports/rebuild-summary.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { cardProblems, Engine, GraphStore, initProject, mechanicalShape, sceneOrder, type ReaderReport } from '@quillgon/core';
import { createSuite } from '@quillgon/agents';
import { loadSavedKeys } from '@quillgon/server/keys';

loadSavedKeys();
// Positional arguments: everything that is not a flag or a flag's value.
const VALUED = new Set(['--kind', '--title', '--words']);
const [source, target] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !VALUED.has(all[i - 1]));
const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
if (!source || !target) throw new Error('usage: tsx scripts/rebuild-from.ts <source-book> <new-book-dir> [--kind wildcard] [--no-prose]');
if (fs.existsSync(target)) throw new Error(`${target} already exists; choose a new folder`);

const started = Date.now();
const log = (msg: string) => console.log(`[${new Date().toISOString().slice(11, 19)} +${Math.round((Date.now() - started) / 60000)}m] ${msg}`);
const progress = (stage: string, detail?: string) => log(`  · ${detail ?? stage}`);

const offline = process.argv.includes('--offline');
const concept = fs.statSync(source).isFile();
const src = concept ? null : GraphStore.open(source, { noIndex: true });
const from = src?.project;
const title = from ? `${from.book.title} (rebuild)` : (flag('title') ?? path.basename(source, '.md'));
const store = await initProject(target, { title, target_words: from?.book.target_words ?? Number(flag('words') ?? 40000), offline });
if (from) {
  // Same models, style and settings as the source book.
  for (const f of fs.readdirSync(path.join(source, 'style'))) fs.copyFileSync(path.join(source, 'style', f), path.join(target, 'style', f));
  store.saveBook({ ...store.book, ...(offline ? {} : { models: from.book.models }), agents: from.book.agents, efforts: from.book.efforts, writing: from.book.writing, pov_mode: from.book.pov_mode, tense: from.book.tense });
} else {
  fs.copyFileSync(source, path.join(target, 'intent.md'));
}
store.reload();
if (!from && !store.project.intent.premise) throw new Error(`${source} did not load as an intent (no premise): ${JSON.stringify(store.issues.filter((i) => i.file === 'intent.md'))}`);
const engine = new Engine(store, createSuite(store));
const pl = engine.pipeline;

log(`${from ? 'Rebuilding' : 'Building'} "${title}" into ${target}`);
await pl.approveIntent({ ...(from ?? store.project).intent });

log('Plot points');
const pp = await pl.proposePlotPoints();
for (const id of pp.created) pl.acceptPlotPoint(id);
await pl.finishPlotPoints();
log(`  ${pp.created.length} plot points`);

log('Structure: three alternatives');
const alts = await pl.proposeStructures();
const kind = flag('kind');
const pick = Math.max(0, kind ? alts.alternatives.findIndex((a) => a.kind === kind) : 0);
const alt = await pl.pickStructure(pick);
log(`  picked [${pick}] ${alt.kind}: ${alt.label}`);

log('Scene cards');
await pl.defaultCards(progress);
const p = store.project;
const chapters = p.structure.acts.flatMap((a) => a.chapters);
const planCheck = chapters.map((ch) => ({ chapter: ch.id, scenes: ch.scenes.length, problems: cardProblems(ch.scenes.map((s) => p.scenes.get(s)!.card)) }));
const shape = mechanicalShape(p);
log(`  ${sceneOrder(p).length} scenes in ${chapters.length} chapters; plan check: ${planCheck.flatMap((c) => c.problems).length} problems left; ${pl.openDecisions().length} questions for the author`);

log('Plan critique');
const firstCritique = await engine.critique();
log(`  ${firstCritique.findings.length} findings, ${firstCritique.mechanical.length} mechanical`);

log('Revising the cards the critique named');
const revised = await pl.revisePlan(firstCritique, () => engine.critique(), { progress });
const revisions = revised.revisions;
const critique = revised.critique;
log(`  ${revised.rounds} round${revised.rounds === 1 ? '' : 's'}; ${new Set(revisions.filter((r) => r.changed).map((r) => r.scene)).size} cards changed`);
if (critique !== firstCritique) log(`  after revision: ${critique.findings.length} findings, ${critique.mechanical.length} mechanical`);

log('Outline read');
const outline = await engine.reader({ mode: 'outline', progress });
log(`  outline engagement ${outline.mean_engagement}/5, slow stretches: ${outline.boredom.map((b) => `${b.from}–${b.to}`).join(', ') || 'none'}`);

let prose: ReaderReport | null = null;
if (!process.argv.includes('--no-prose')) {
  log('Writing every scene');
  for (const ch of chapters) {
    log(`  chapter ${ch.id}`);
    for (const r of await pl.writeChapter(ch.id, { progress })) log(`  ✓ ${r.scene} ${r.words} words${r.fixed.length ? `, fixed ${r.fixed.length}` : ''}`);
  }
  if (!process.argv.includes('--no-proof')) {
    log('Proofreading the whole book');
    try {
      const proof = await engine.proof({ progress });
      log(`  ${proof.slips.length} slips found (${proof.slips.filter((x) => x.kind === 'inconsistency').length} between scenes, ${proof.slips.filter((x) => x.kind === 'repeat').length} repeats), ${proof.fixed.length} scenes fixed${proof.failed.length ? `, ${proof.failed.length} failed` : ''}`);
    } catch (e) {
      log(`  proofread skipped: ${(e as Error).message}`);
    }
  }
  log('Prose read');
  prose = await engine.reader({ mode: 'prose', progress });
  log(`  prose engagement ${prose.mean_engagement}/5, slow stretches: ${prose.boredom.map((b) => `${b.from}–${b.to}`).join(', ') || 'none'}`);
}

const costs = (store.readReport('costs.jsonl') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { cost_usd: number });
const summary = {
  source,
  target,
  minutes: Math.round((Date.now() - started) / 60000),
  cost_usd: Math.round(costs.reduce((n, c) => n + c.cost_usd, 0) * 100) / 100,
  plot_points: pp.created.length,
  structure: { kind: alt.kind, label: alt.label, chapters: chapters.length, scenes: sceneOrder(p).length },
  plan_check: planCheck,
  shape,
  open_decisions: pl.openDecisions(),
  scene_words: Math.round(store.book.target_words / Math.max(1, sceneOrder(p).length)),
  critique_before: { findings: firstCritique.findings, mechanical: firstCritique.mechanical },
  plan_revisions: revisions,
  critique: { findings: critique.findings, mechanical: critique.mechanical },
  outline: { mean: outline.mean_engagement, engagement: outline.engagement, boredom: outline.boredom, predictions: outline.predictions.length, confusions: outline.confusions.length },
  twists: prose && {
    total: prose.twists.length,
    telegraphed: prose.twists.filter((t) => t.verdict === 'guessable' || t.verdict === 'guessable-and-unearned').length,
    unearned: prose.twists.filter((t) => t.verdict === 'unearned' || t.verdict === 'guessable-and-unearned').length,
  },
  prose: prose && { mean: prose.mean_engagement, engagement: prose.engagement, boredom: prose.boredom, predictions: prose.predictions.length, confusions: prose.confusions.length, unresolved: prose.confusions.filter((c) => !c.resolved_in).length, twists: prose.twists },
};
store.writeReport('rebuild-summary.json', JSON.stringify(summary, null, 2));
log(`Done: $${summary.cost_usd} in ${summary.minutes} minutes. Summary in ${path.join(target, 'reports', 'rebuild-summary.json')}`);
store.close();
src?.close();

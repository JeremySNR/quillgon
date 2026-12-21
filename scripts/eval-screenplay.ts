/**
 * Bounded, opt-in evaluation of the actual film workflow. Run once without
 * --live for an offline wiring check. See docs/screenplays.md for the protocol.
 */
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { createSuite, ModelAdapter, OpenAIBackend, type UsageRecord } from '@quillgon/agents';
import {
  type Book, BASE_MODELS, Engine, FILM_CRITERIA, GraphStore, initProject,
  judgeBothWays, layoutScreenplay, scriptChecks, SCRIPT_ROWS,
} from '@quillgon/core';
import { loadSavedKeys } from '@quillgon/server/keys';
import { exportScreenplay } from '@quillgon/server';

const { values: args } = parseArgs({ options: {
  dir: { type: 'string' }, title: { type: 'string' }, genre: { type: 'string' },
  brief: { type: 'string' }, pages: { type: 'string' }, live: { type: 'boolean' },
  'character-led': { type: 'boolean' },
  model: { type: 'string' }, compare: { type: 'string' }, resume: { type: 'boolean' },
  limit: { type: 'string' }, budget: { type: 'string' }, 'two-takes': { type: 'boolean' }, 'no-story-check': { type: 'boolean' }, 'match-control': { type: 'boolean' }, polish: { type: 'boolean' },
} });
const dir = args.dir && path.resolve(args.dir);
const limit = Number(args.limit ?? 500);
const budget = Number(args.budget ?? 10);
if (!dir || !args.resume && (!args.title || !args.brief)) {
  throw new Error('Provide --dir, --title and --brief, or --dir and --resume.');
}
if (!Number.isInteger(limit) || limit < 1 || !Number.isFinite(budget) || budget <= 0)
  throw new Error('Use a positive --limit in scenes and a positive --budget in USD.');
if (args.live) {
  loadSavedKeys();
  if (!process.env.OPENAI_API_KEY) throw new Error('Live evaluation requires OPENAI_API_KEY or an OpenAI key saved in Quillgon.');
  if (process.env.QUILLGON_OFFLINE === '1') throw new Error('Unset QUILLGON_OFFLINE for a live run.');
  if (process.env.OPENAI_BASE_URL && process.env.OPENAI_BASE_URL.replace(/\/$/, '') !== 'https://api.openai.com/v1')
    throw new Error('This evaluation uses the OpenAI API at api.openai.com.');
} else if (args.compare || args.model || args.polish) throw new Error('Use --live for a model comparison.');
if (!args.resume && fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error('Use a new output directory or --resume.');
const store = args.resume ? GraphStore.open(dir) : await initProject(dir, {
  title: args.title!, kind: 'screenplay', genre: args.genre ?? '', offline: !args.live,
  premise: fs.readFileSync(args.brief!, 'utf8').trim(), screenplay: {
    pages: Number(args.pages ?? 5), two_takes: args['two-takes'], story_check: !args['no-story-check'], character_led: args['character-led'],
  },
});
try {
  if (store.book.kind !== 'screenplay') throw new Error('Use a screenplay evaluation project.');
  if (args.live && args.model && !args.resume) {
    const known = Object.values(BASE_MODELS).find((c) => c.model === args.model);
    if (!known) throw new Error('For accurate estimates, use a model with configured rates in BASE_MODELS.');
    store.updateBook({ models: Object.fromEntries(Object.entries(BASE_MODELS).map(([tier, c]) => [tier, { ...known, effort: c.effort }])) as Book['models'] });
  }
  if (args.live) {
    // Never allow an imported book to redirect the evaluator's credentials.
    const configs = Object.values(store.book.models).filter((c) => !!c);
    if (configs.some((c) => c.provider !== 'openai' || c.base_url || c.api_key_env || !c.price_in || !c.price_out))
      throw new Error('Evaluation needs OpenAI tiers with prices and the default endpoint.');
  } else if (store.book.models.frontier?.provider !== 'offline') throw new Error('Use a separate directory for practice mode.');

  if (args.resume && args['character-led'] && !store.book.screenplay?.character_led)
    throw new Error('This run began without character-led writing. Use a fresh directory to compare the two modes.');
  if (args['two-takes'] && store.book.screenplay && !store.book.screenplay.two_takes) {
    store.updateBook({ screenplay: { ...store.book.screenplay, two_takes: true } });
  }
  const usage: UsageRecord[] = [];
  const agents = createSuite(store, { onUsage: (u) => usage.push(u) });
  const engine = new Engine(store, agents);
  const director = engine.screenplay;
  const spend = () => usage.reduce((sum, u) => sum + u.cost_usd, 0);
  const checkBudget = () => {
    if (spend() >= budget) throw new Error('Estimated spend threshold reached. Existing scenes are saved. Use --resume to continue.');
  };
  console.log(args.live ? 'Live OpenAI evaluation' : 'Practice run with placeholders');
  console.log('Remaining draft estimate $' + engine.estimate().total_usd.toFixed(2));
  const progress = (step: string, detail?: string) => {
    checkBudget();
    console.log(step, detail || '', '· $' + spend().toFixed(3));
  };
  if (!store.order().length) await director.plan(progress);
  let count = 0;
  for (const id of store.order()) {
    if (count >= limit) break;
    if (store.scene(id).prose?.body.trim()) continue;
    await director.write(id, { progress });
    count++;
    const { pages, target } = director.summary();
    console.log(id, pages + '/' + target + ' script pages');
  }
  const summary = director.summary();
  const files = [];
  for (const format of ['fountain', 'fdx', 'pdf'] as const) files.push(await exportScreenplay(store, format));
  if (args.live && summary.complete && (!summary.coverage || summary.coverage.stale)) {
    checkBudget();
    await director.read();
  }

  if (args.polish && summary.complete) {
    checkBudget();
    const result = await director.polish(progress);
    console.log('Revised', result.decisions.filter((d) => d.decision === 'revised').length, 'of', result.decisions.length, 'scenes considered');
    if (director.summary().coverage?.stale) {
      for (const format of ['fountain', 'fdx', 'pdf'] as const) await exportScreenplay(store, format);
      checkBudget();
      await director.read();
    }
  }

  // Optional control, same model and same dramatic task, without scene-specific
  // writing guidance, line repair or the dialogue review. Never change the book.
  if (args.live && args.compare) {
    const id = args.compare;
    const { card, prose } = store.scene(id);
    if (!prose?.body.trim() || !card.film) throw new Error('Choose a drafted scene to compare.');
    const heading = card.film.heading;
    const adapter = new ModelAdapter({ openai: new OpenAIBackend() }, () => store.book, (u) => {
      usage.push(u);
      store.appendReport('costs.jsonl', JSON.stringify(u));
    });
    const rows = director.notes(id)?.targetRows ?? layoutScreenplay([{ id, body: prose.body }]).rows;
    const cast = card.characters.map((c) => store.project.characters.get(c)?.bio.name).filter(Boolean);
    const task = [store.book.genre, store.project.intent.premise, 'Cast: ' + cast.join(', '), card.purpose, card.outcome].join('\n');
    checkBudget();
    const writeControl = (note = '') => adapter.completeText({
      agent: 'writer.film-control', tier: store.book.agents.writer ?? 'frontier', slot: 'writer',
      effort: store.book.efforts?.writer ?? 'medium', scene: id, maxTokens: 16000,
      system: 'Write an original movie scene in standard Fountain screenplay format. Return only script text.',
      messages: [{ role: 'user', content: task + '\nUse ' + heading + '. Aim for ' + rows + ' printed lines.' + note }],
    });
    let control = (await writeControl()).trim();
    const measure = (body: string) => layoutScreenplay([{ id, body }]).rows;
    const actual = measure(prose.body);
    const within = (n: number) => Math.abs(actual - n) <= Math.max(4, actual * 0.12)
      && (store.order().length > 1 || Math.ceil(n / SCRIPT_ROWS) === Math.ceil(actual / SCRIPT_ROWS));
    const controlRows = [measure(control)];
    for (let i = 0; args['match-control'] && i < 2 && !within(measure(control)); i++) {
      checkBudget();
      const next = (await writeControl('\nRevise the following scene. It printed at ' + measure(control) +
        ' lines. Aim at ' + actual + ' lines. Action wraps at 60 characters, dialogue at 35. Allow a blank line between elements. Return only the entire revised scene.\n\n' + control)).trim();
      controlRows.push(measure(next));
      if (within(measure(next)) || Math.abs(measure(next) - actual) < Math.abs(measure(control) - actual)) control = next;
    }
    checkBudget();
    const pair = Math.random() < 0.5 ? [control, prose.body] : [prose.body, control];
    const verdict = await judgeBothWays(agents, { task, criteria: FILM_CRITERIA, a: pair[0], b: pair[1], reference: '' });
    const metrics = pair.map((body) => ({ rows: layoutScreenplay([{ id, body }]).rows, ...scriptChecks([{ id, body }]) }));
    const out = path.join(store.dir, 'export');
    fs.writeFileSync(path.join(out, id + '-A.fountain'), pair[0]);
    fs.writeFileSync(path.join(out, id + '-B.fountain'), pair[1]);
    fs.writeFileSync(path.join(out, id + '-verdict.json'), JSON.stringify({
      ...verdict, control: pair[0] === control ? 'a' : 'b', controlRows, matched: within(measure(control)), metrics, identical: control === prose.body,
    }, null, 2));
  }
  const final = director.summary();
  const errors = final.checks.notes.filter((n) => n.kind === 'format');
  const actions = final.story.flatMap((q) => [q.setup, q.decision, ...(q.bridge ? [q.bridge] : [])]);
  const notes = store.order().map((id) => director.notes(id)).filter((note) => !!note);
  const corrections = notes.map((note) => note.storyReview).filter((r) => !!r);
  const storyChecks = {
    enabled: store.book.screenplay?.story_check !== false,
    questions: final.story.filter((link) => link.kind !== 'callback').length,
    actions: actions.length, located: actions.filter((b) => b.status === 'seen').length,
    notLocated: actions.filter((b) => b.status === 'missing').length,
    stale: actions.filter((b) => b.status === 'stale').length,
    ambiguous: actions.filter((b) => b.status === 'ambiguous').length,
    unchecked: actions.filter((b) => b.status === 'unchecked').length,
    planned: actions.filter((b) => b.status === 'planned').length,
    recoveredWithOtherTake: corrections.filter((r) => r.result === 'alternate').length,
    recoveredWithCorrection: corrections.filter((r) => r.result === 'corrected').length,
    retainedWithNotes: corrections.filter((r) => r.result === 'original').length,
  };
  const result = {
    storyChecks,
    characterLed: !!store.book.screenplay?.character_led,
    protectedMoments: notes.filter((note) => note.keep).length,
    inputTokensThisRun: usage.reduce((sum, u) => sum + u.input_tokens, 0),
    cachedTokensThisRun: usage.reduce((sum, u) => sum + (u.cache_read_tokens ?? 0), 0),
    outputTokensThisRun: usage.reduce((sum, u) => sum + u.output_tokens, 0),
    attemptsThisRun: usage.reduce((sum, u) => sum + u.attempts, 0),
    failedCallsThisRun: usage.filter((u) => !u.ok).length,
    run: args.live ? 'OpenAI' : 'practice', callsThisRun: usage.length, estimatedUsdThisRun: spend(),
    models: [...new Set(usage.map((u) => u.model))], files: files.map((f) => path.basename(f.file)),
    ...final, formatErrors: errors.length,
  };
  fs.writeFileSync(path.join(store.dir, 'export', 'measurements.json'), JSON.stringify(result, null, 2));
  console.log('Script pages', final.pages, 'Target', final.target, 'Scenes missing', final.missing, 'Format errors', errors.length);
  if (errors.length || (final.complete && final.delta)) process.exitCode = 1;
} finally {
  store.close();
}

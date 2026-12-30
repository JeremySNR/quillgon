import { z } from 'zod';
import { creativeBrief } from '../discovery.js';
import { isLifeBook } from '../schemas/index.js';
import { hashValue } from '../util.js';
import type { Engine } from './engine.js';
import type { Progress } from './style-passes.js';
import { draftFiction } from './fiction.js';

const runFile = 'adaptive-run.json';
const Run = z.object({ source: z.string(), reviewed: z.boolean(), structure: z.string().optional() });

/** An explicit delegation, separate from switching the feature on. For
 * fiction follow the same gates as a person taking the first suggested
 * plan. Never decide an outstanding manual choice or replace their cast.
 * A saved film plan already has its own resume checks. */
export async function draftFromBrief(engine: Engine, options: {
  progress?: Progress;
  onText?: (id: string, text: string | null) => void;
  premise?: string;
} = {}) {
  const { store, pipeline } = engine;
  const progress = options.progress ?? (() => undefined);
  if (!store.book.adaptive?.enabled) throw new Error('Turn on adaptive writing for this project first.');
  if (isLifeBook(store.book)) throw new Error('Use the interviews and approve a chapter before drafting life writing.');
  if (options.premise?.trim()) {
    if (store.project.intent.premise.trim() || store.project.intent.approved || store.project.structure.acts.length ||
        store.project.scenes.size || pipeline.proposals.get('interview')) throw new Error('Use the existing brief or edit it in the project.');
    store.saveIntent({ ...store.project.intent, premise: options.premise.trim() });
    await store.commit('Set the brief for this draft');
  }
  if (!store.project.intent.premise.trim()) throw new Error('Add a premise to the brief before drafting.');
  if (store.book.kind === 'screenplay') return engine.screenplay.writeAll(progress, options.onText);
  if (pipeline.proposals.get('interview') || pipeline.proposals.list().some((k) => k.startsWith('cards-')) ||
      [...store.project.plotPoints.values()].some((pp) => pp.proposed)) {
    throw new Error('Finish your pending choices in Story planning before continuing.');
  }
  if (store.book.adaptive.form) return draftFiction(engine, store.book.adaptive.form, progress, options.onText);
  if (store.readReport('fiction-draft.json')) throw new Error('Resume the direct draft in its original form.');
  const raw = store.readReport(runFile);
  const source = () => hashValue([creativeBrief(store.project), store.project.intent.notes,
    [...store.project.plotPoints.values()].filter((p) => p.locked).sort((a, b) => a.id.localeCompare(b.id)).map((p) => [p.id, p.description, p.position])]);
  const state = raw ? Run.parse(JSON.parse(raw)) : { source: source(), reviewed: false, structure: undefined };
  if (source() !== state.source) throw new Error('The brief or a pinned event changed. Continue with the individual steps in Story planning.');
  const save = async (why: string) => {
    store.writeReport(runFile, JSON.stringify(state, null, 2) + '\n');
    await store.commit(why);
  };
  if (!raw && (store.project.structure.acts.length || store.project.scenes.size || store.project.characters.size ||
      store.project.threads.size || [...store.project.plotPoints.values()].some((pp) => !pp.locked) || pipeline.proposals.get('structures'))) {
    throw new Error('There is already a plan in this book. Continue it in Story planning to keep your choices.');
  }
  if (!raw) await save('Start a first draft from the brief');
  if (!store.project.structure.acts.length) {
    if (store.project.scenes.size || store.project.characters.size || store.project.threads.size) {
      throw new Error('Resolve existing characters or scenes in Story planning before choosing a structure.');
    }
    if (!store.project.intent.approved || ['idea', 'intent'].includes(store.book.stage)) await pipeline.approveIntent({});
    if (store.book.stage === 'plot-points') {
      progress('plot-points', 'Finding the events that drive the story', { safe: true });
      const points = await pipeline.proposePlotPoints();
      for (const id of points.created) pipeline.acceptPlotPoint(id);
      await pipeline.finishPlotPoints();
    }
    progress('structures', 'Developing the structure and cast', { safe: true });
    const pending = pipeline.proposals.get('structures');
    if (pending && state.structure !== hashValue(pending)) throw new Error('Choose the pending structure in Story planning.');
    if (!pending) {
      state.structure = hashValue(await pipeline.proposeStructures());
      await save('Save the proposed structures before choosing');
    }
    await pipeline.pickStructure(0);
  }
  await pipeline.defaultCards(progress);
  if (!store.order().length || store.errors().length) throw new Error('Check the scene plan in Story planning before drafting.');
  if (!state.reviewed && !store.order().some((s) => store.scene(s).prose)) {
    progress('critique', 'Checking the plan across chapters', { safe: true });
    const review = await engine.critique();
    // The ordinary per-card revision path predates authorship tracking.
    // Never let it change a hand-edited card on an automatic run.
    if (store.book.adaptive?.sequences && engine.agents.adaptive) {
      await pipeline.revisePlan(review, () => engine.critique(), { progress });
    }
    state.reviewed = true;
    await save('Save the reviewed plan for drafting');
  }
  const results = await pipeline.writeAll({ progress, onText: options.onText });
  const order = store.order();
  const missing = order.filter((s) => !store.scene(s).prose?.body.trim()).length;
  if (!missing && store.book.stage !== 'complete') store.updateBook({ stage: 'complete' });
  await store.commit('Save first draft');
  return {
    written: results.length, missing, target: store.book.target_words,
    words: order.reduce((sum, id) => sum + (store.scene(id).prose?.meta.word_count ?? 0), 0),
  };
}

import { Route, type RouteInput } from '../agents/adaptive.js';
import type { AgentSuite } from '../agents/contracts.js';
import { currentComposition } from '../craft.js';
import { currentPreparation } from '../discovery.js';
import { loadProject, stateBefore } from '../project.js';
import { SceneCard } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { cardHash, sceneSync } from '../sync.js';
import { hashValue, uniq } from '../util.js';
import { ADAPTIVE_REPORT, adaptiveSpend, extra, logOf, markGenerated, mayAdapt, readBoth, record, skipped, summaryHash, type AdaptiveLog } from './adaptive-state.js';
import { editorialSource } from './editorial-source.js';
import { plannedDirection } from './film-memory.js';
import { cardProblems } from './plan-lint.js';
import type { Progress } from './style-passes.js';

/** Guard only the manuscript while the reader records a new reaction.
 * In-memory and external edits take precedence over a late model result. */
export function manuscriptCheck(store: GraphStore) {
  const stamp = editorialSource(store.project);
  return () => {
    if (stamp !== editorialSource(store.project) || stamp !== editorialSource(loadProject(store.dir).project)) {
      throw new Error('The manuscript changed while writing. Kept the newer work. Reload before resuming.');
    }
  };
}

export function sourceCheck(store: GraphStore) {
  const manuscript = manuscriptCheck(store);
  const reports = () => hashValue([ADAPTIVE_REPORT, 'fiction-draft.json', 'adaptive-run.json', 'film-scenes.json', 'film-development.json', 'style-latest.json', 'health.jsonl'].map((name) => store.readReport(name)));
  const original = reports();
  const check = () => {
    manuscript();
    if (original !== reports()) {
      throw new Error('The manuscript changed while comparing alternatives. Kept the newer work. Reload before resuming.');
    }
  };
  check();
  return check;
}

function allowed(store: GraphStore) {
  const b = store.book;
  return b.adaptive?.enabled && b.adaptive.sequences && b.adaptive.budget_usd > adaptiveSpend(store) &&
    (b.kind === 'screenplay' || (b.kind === 'novel' && b.writing.plan_use === 'freely' &&
      !currentComposition(store.project) && !currentPreparation(store.project))) && store.repo.isRepo();
}

/** Rank pairs by the *decision* under pressure. Work backwards one scene
 * where possible. A planned bridge is a question, never proof it worked. */
export function windows(store: GraphStore, options: { planning?: boolean; limit?: number } = {}) {
  if (!allowed(store)) return [];
  const log = logOf(store);
  const ids = store.order();
  const count = options.limit ?? Math.min(3, Math.ceil(ids.length / 16));
  const used = options.planning ? [] : log.decisions.filter((d) => d.step === 'sequence');
  if (count <= used.length) return [];
  const priority = (id: string, index: number) => {
    const c = store.scene(id).card;
    const pressure = log.questions.reduce((n, q) => n + (q.scenes.includes(id)
      ? (q.urgent ? 100 : 15) * (q.scenes.at(-1) === id ? 1 : .3) : 0), 0);
    return pressure + 4 * c.pays_off.length + 3 * c.plot_points.length + 2 * (c.film?.story?.length ?? 0) +
      (c.ending === 'reversal' ? 2 : 0) - Math.abs(index / ids.length - .65);
  };
  const selected: string[][] = [];
  const eligible = (id: string) => mayAdapt(store, id, log) &&
    !store.scene(id).card.plot_points.some((pp) => store.project.plotPoints.get(pp)?.locked);
  const centres = ids.map((id, i) => ({ id, i, score: priority(id, i) })).sort((a, b) => b.score - a.score);
  for (const { id, i } of centres) {
    if (options.planning && !log.questions.some((q) => q.scenes.includes(id))) continue;
    const group = ids.slice(Math.max(0, i - 1), Math.max(0, i - 1) + 2);
    if (group.length !== 2 || !group.every(eligible) || selected.some((pair) => pair.some((key) => group.includes(key)))) continue;
    if (!options.planning && used.some((u) => u.scenes.some((key) => group.includes(key)))) continue;
    selected.push(group);
    if (selected.length >= count - used.length) break;
  }
  return selected;
}

export function requirements(store: GraphStore, ids: string[]) {
  const p = store.project;
  const cards = ids.map((id) => store.scene(id).card);
  const order = store.order();
  const prior = order.slice(0, order.indexOf(ids[0]));
  const after = order.slice(order.indexOf(ids.at(-1)!) + 1);
  const before = prior.slice(-3).map((s) => store.scene(s).prose?.body || '').join('\n\n').slice(-5500);
  // The planner needs the actual adjoining actions to avoid asking someone
  // to repeat a decision, take possession twice or arrive from the wrong
  // place. Keep this apart from 'before', which the blind judge also sees.
  const adjacent = (card: SceneCard) => JSON.stringify({
    id: card.id, time: card.time, location: card.location, purpose: card.purpose,
    beats: card.beats, outcome: card.outcome, reveals: card.reveals, deltas: card.deltas,
  });
  const incoming = prior.at(-1);
  const next = after.slice(0, 3).map((id, i) => {
    const s = store.scene(id);
    if (s.prose) return 'Written opening ' + id + ' — ' + s.prose.body.slice(0, 1200);
    return i === 0 ? 'Next planned actions — ' + adjacent(s.card)
      : [s.card.time, s.card.purpose, s.card.outcome].join(' ');
  }).join('\n');
  const facts = new Set(cards.flatMap((c) => [...c.reveals, ...c.mentions.map((m) => m.fact), ...c.deltas.flatMap((d) => d.learns)]));
  const actors = new Set(cards.flatMap((c) => c.characters));
  const entry = p.book.kind === 'novel' ? [...actors].flatMap((actor) => {
    const state = stateBefore(p, actor, ids[0], order);
    if (!state) return [];
    const { alive, location, knows } = state.snapshot;
    return [{ actor, through: state.scene, alive, location, knows: knows.filter((f) => facts.has(f)) }];
  }) : [];
  const fixed = [
    ...p.intent.hard_rules,
    ...(incoming && !store.scene(incoming).prose ? ['Preceding plan — ' + adjacent(store.scene(incoming).card)] : []),
    ...(entry.length ? ['Recorded on entry. Knowledge limited to facts relevant here — ' + JSON.stringify(entry)] : []),
    ...(p.book.screenplay?.continuity ? [p.book.screenplay.continuity] : []),
    ...[...p.plotPoints.values()].filter((pp) => pp.locked || cards.some((c) => c.plot_points.includes(pp.id))).map((pp) => pp.description),
    ...[...p.obligations.values()].filter((o) => cards.some((c) => [...c.pays_off, ...c.sets_up].includes(o.id))).map((o) => o.description),
    ...p.factGlossary.facts.filter((f) => facts.has(f.id)).map((f) => f.id + ' = ' + f.statement),
    ...[...p.characters.values()].filter((c) => actors.has(c.id)).map((c) => c.id + ' = ' + c.bio.name),
    ...cards.map(({ id, time, location, pov, characters, reveals, mentions, deltas, film }) =>
      JSON.stringify({ id, time, location, pov, characters, reveals, mentions, deltas, film })),
  ];
  const questions = logOf(store).questions.filter((q) => q.scenes.some((s) => ids.includes(s))).map((q) => q.issue).slice(0, 4);
  return { kind: p.book.kind, before, cards, after: next, fixed, questions };
}

export function routeInput(store: GraphStore, ids: string[], original: string, retry?: string[]): RouteInput {
  const data = requirements(store, ids);
  data.fixed.push('Exit into the following pages: ' + data.cards.at(-1)!.outcome);
  return { ...data, original, retry };
}

/** An adopted change must not ask the next writer to follow two
 * different summaries. Update only generated material, within the preview.
 * Keep the wider film treatment as a record of what was originally tried. */
export function followPlan(copy: GraphStore, prior: SceneCard[]) {
  const log = logOf(copy);
  const ids = prior.map((card) => card.id);
  const structure = structuredClone(copy.project.structure);
  for (const chapter of structure.acts.flatMap((a) => a.chapters)) {
    if (!chapter.scenes.some((id) => ids.includes(id))) continue;
    if (log.chapters[chapter.id] !== summaryHash(chapter)) throw new Error('The author changed the chapter direction.');
    const cards = chapter.scenes.map((id) => copy.scene(id).card);
    const changes = cards.filter((c) => ids.includes(c.id));
    const points = [cards[0].purpose, ...changes.flatMap((c) => [c.purpose, c.outcome]), cards.at(-1)!.outcome];
    chapter.summary = uniq(points.filter(Boolean)).join(' ');
    log.chapters[chapter.id] = summaryHash(chapter);
  }
  copy.saveStructure(structure);
  copy.writeReport(ADAPTIVE_REPORT, JSON.stringify(log, null, 2) + '\n');
  if (copy.book.kind === 'screenplay' && copy.book.screenplay?.character_led) {
    const development = JSON.parse(copy.readReport('film-development.json') ?? 'null');
    const written = development?.plannedDirections;
    if (written) {
      for (const card of prior) if (written[card.id] === plannedDirection(card)) {
        written[card.id] = plannedDirection(copy.scene(card.id).card);
      }
      copy.writeReport('film-development.json', JSON.stringify(development, null, 2) + '\n');
    }
  }
  markGenerated(copy, ids);
}

/** Project a deliberately small, typed change onto a fresh copy of the
 * graph. A model response can never authorise itself or create new IDs. */
export function alternative(store: GraphStore, input: RouteInput, proposal: Route) {
  const { changes } = Route.parse(proposal);
  const { cards } = input;
  const ids = cards.map((c) => c.id);
  if (ids.length < 2 || changes.length !== ids.length || ids.length > 4 ||
      !ids.every((id, i) => changes[i].id === id && mayAdapt(store, id) &&
        store.order()[store.order().indexOf(ids[0]) + i] === id &&
        !cards[i].plot_points.some((pp) => store.project.plotPoints.get(pp)?.locked) &&
        cardHash(cards[i]) === cardHash(store.scene(id).card))) return;
  // The handoff into the rest of the manuscript is a fixed constraint.
  if (changes.at(-1)!.outcome !== cards.at(-1)!.outcome) return;
  const proposed = cards.map((c, i) => SceneCard.parse({
    ...c, purpose: changes[i].purpose, outcome: changes[i].outcome,
    unsaid: changes[i].unsaid || c.unsaid,
    beats: c.beats.length && changes[i].beats.length ? changes[i].beats : c.beats,
  }));
  if (!proposed.some((c, i) => c.outcome !== cards[i].outcome || c.purpose !== cards[i].purpose) ||
      cardProblems(proposed).length > cardProblems(cards).length) return;
  const scratch = store.preview();
  for (const c of proposed) scratch.saveCard(c);
  followPlan(scratch, cards);
  return scratch;
}

export function safeToDraftPair(store: GraphStore, first: string, permitted: string[]) {
  if (!store.book.adaptive?.enabled) return;
  const pair = windows(store).find((ids) => ids[0] === first && ids.every((s) => permitted.includes(s)));
  if (!pair) return;
  const order = store.order();
  // Don't use out-of-order or stale work to decide between two branches.
  if (order.slice(0, order.indexOf(first)).some((s) => sceneSync(store.scene(s)).state !== 'in_sync') ||
      order.slice(order.indexOf(first) + 2).some((s) => store.scene(s).prose)) return;
  return pair;
}

function planText(cards: SceneCard[]) {
  return cards.map((c) => [c.purpose, ...c.beats, c.outcome].join(' ')).join('\n\n');
}

export function rememberQuestions(store: GraphStore, questions: AdaptiveLog['questions']) {
  if (!store.book.adaptive?.enabled || !store.book.adaptive.sequences) return;
  record(store, { step: 'plan', scenes: uniq(questions.flatMap((q) => q.scenes)), result: 'questions', reasons: questions.map((q) => q.issue) },
    (log) => {
      // A plan rewrite alone supplies no evidence that the reader's
      // problem went away. Retain the earlier question until the pages exist.
      const all = new Map<string, AdaptiveLog['questions'][number]>();
      for (const question of [...questions, ...log.questions]) {
        const key = hashValue([question.scenes, question.issue]);
        if (!all.has(key) || question.urgent) all.set(key, question);
      }
      log.questions = [...all.values()];
    });
}

/** Replace simultaneous per-card fixes at the same pressure point with
 * one proposal. The ordinary, unmodified planner remains available. */
export async function reviseTogether(store: GraphStore, agents: AgentSuite, progress: Progress, maxScenes = 16) {
  const results: { scene: string; reasons: string[]; changed: boolean; justification: string }[] = [];
  const settings = store.book.adaptive;
  if (!settings?.enabled || !settings.sequences || !agents.adaptive || maxScenes < 2) return results;
  const groups = windows(store, { planning: true, limit: Math.min(3, Math.floor(maxScenes / 2)) });
  for (const ids of groups) {
    const check = sourceCheck(store);
    const original = planText(ids.map((id) => store.scene(id).card));
    const input = routeInput(store, ids, original);
    progress('adaptive-plan', 'Considering related scene plans together', { safe: true });
    try {
      const result = await extra(store, agents, async () => {
        const proposal = await agents.adaptive!.develop(input);
        const scratch = alternative(store, input, proposal);
        if (!scratch) return;
        const revised = planText(ids.map((id) => scratch.scene(id).card));
        const votes = await readBoth(agents, { kind: input.kind, before: input.before, a: original, b: revised, purpose: 'sequence' });
        const pass = votes.winner === 'b' && await agents.adaptive!.verify({
          kind: input.kind, before: input.before, after: input.after, fixed: input.fixed, pages: revised, questions: input.questions,
        });
        const adopt = pass && pass.safe && revised.includes(pass.passage);
        return { scratch: adopt ? scratch : undefined, reasons: [...votes.reasons, ...(pass ? [pass.reason] : [])], result: adopt ? 'changed' : votes.winner === 'b' ? 'blocked' : votes.winner };
      });
      check();
      const reasons = result?.reasons ?? ['No eligible change to the linked plans.'];
      record(result?.scratch ?? store, { step: 'plan', scenes: ids, result: result?.result ?? 'original', reasons });
      const changed = ids.map((scene) => !!result?.scratch && cardHash(result.scratch.scene(scene).card) !== cardHash(store.scene(scene).card));
      if (result?.scratch) await store.acceptPreview(result.scratch, 'Revise linked plans ' + ids.join(', '), check, 'Before revising linked plans');
      results.push(...ids.map((scene, i) => ({ scene, reasons: input.questions, changed: changed[i], justification: reasons.join(' ') })));
    } catch (error) {
      skipped(store, 'plan', ids, progress, error);
      break;
    }
  }
  store.writeReport('plan-revisions.json', JSON.stringify({ ran_at: new Date().toISOString(), results }, null, 2));
  await store.commit('Read related plans together');
  return results;
}

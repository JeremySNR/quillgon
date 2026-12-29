import { RouteCheck } from '../agents/adaptive.js';
import type { AgentSuite } from '../agents/contracts.js';
import { sceneBudgets } from '../craft.js';
import { mechanicalContinuity } from '../quality/continuity.js';
import { layoutScreenplay, scriptChecks } from '../screenplay.js';
import type { GraphStore } from '../store.js';
import { sceneSync } from '../sync.js';
import { hashValue } from '../util.js';
import { alternative, manuscriptCheck, routeInput, sourceCheck } from './adaptive-plan.js';
import { entering } from './adaptive-reader.js';
import { extra, isBudgetError, readBoth, record } from './adaptive-state.js';
import { filmScenes, type FilmReads } from './film-context.js';
import { filmCastErrors, filmFormatErrors } from './film-draft.js';
import { filmStory } from './film-story.js';
import type { Progress } from './style-passes.js';

function pages(store: GraphStore, ids: string[]) {
  return ids.map((id) => store.scene(id).prose!.body).join('\n\n');
}

function novelMiss(store: GraphStore, ids: string[]) {
  const budgets = sceneBudgets(store.project);
  const actual = ids.reduce((sum, id) => sum + store.scene(id).prose!.meta.word_count, 0);
  const target = ids.reduce((sum, id) => sum + (budgets.get(id) ?? 0), 0);
  return Math.abs(actual - target) / Math.max(1, target);
}

/** A preference can never override a broken reference, an authored page,
 * new continuity trouble, a missing setup or the printed length. */
export function unsafeChange(a: GraphStore, b: GraphStore, ids: string[]): string | undefined {
  const order = a.order();
  const errors = new Set(a.errors().map(hashValue));
  if (b.errors().some((e) => !errors.has(hashValue(e))) || hashValue(b.order()) !== hashValue(order)) return 'The alternate draft changed references.';
  for (const id of order) {
    const s = b.scene(id);
    if (!ids.includes(id)) {
      if (hashValue(a.scene(id)) !== hashValue(s)) return 'A change reached another scene.';
      continue;
    }
    if (s.card.lock !== 'none' || s.card.status !== 'draft' || !s.prose?.body || sceneSync(s).state !== 'in_sync') return 'The draft is incomplete or locked.';
  }
  if (a.book.kind === 'screenplay') {
    const scenes = filmScenes(b);
    const reads: FilmReads = JSON.parse(b.readReport('film-scenes.json') ?? '{}');
    for (const id of ids) {
      const body = b.scene(id).prose!.body;
      const r = reads[id];
      if (!r || r.continuityReview?.fixed === false || r.proofs?.some((p) => !p.quote) ||
          filmFormatErrors(id, body, b.scene(id).card.film!.heading).length || filmCastErrors(b, id, body).length) {
        return 'The new take did not pass the script checks.';
      }
    }
    if (b.book.screenplay?.dialogue_pass) {
      const links = filmStory(b, scenes, reads);
      if (links.story.some((q) =>
        [q.setup, q.bridge, q.decision].some((p) => p && ids.includes(p.scene) && p.status !== 'seen'))) return 'A linked action could not be verified.';
    }
    const flags = (s: GraphStore) => scriptChecks(filmScenes(s), { skipUnwritten: true }).notes.filter((n) => ids.includes(n.scene) && n.kind === 'continuity').length;
    if (flags(b) > flags(a)) return 'The change introduced a script continuity warning.';
    const target = b.book.screenplay!.pages;
    const before = layoutScreenplay(filmScenes(a));
    const after = layoutScreenplay(scenes);
    if (after.pages.length > target || (ids.at(-1) === order.at(-1) && Math.abs(target - after.pages.length) > Math.abs(target - before.pages.length))) return 'The new cut missed the page target.';
  } else {
    const known = new Set(mechanicalContinuity(a.project).map(hashValue));
    const problem = mechanicalContinuity(b.project).find((x) => x.severity !== 'low' && !known.has(hashValue(x)));
    if (problem) return 'The alternative introduced a continuity problem. ' + problem.message;
    for (const id of ids) {
      const issue = b.scene(id).facts?.contradictions.find((c) => !c.field.startsWith('deltas'));
      if (issue) return 'The new events conflict with the plan in ' + id + ' (' + issue.field + '). ' + issue.prose_says;
    }
    if (b.book.adaptive?.length && novelMiss(b, ids) > Math.max(.18, novelMiss(a, ids))) return 'The alternative missed its length allocation.';
  }
}

type Draft<T> = (copy: GraphStore, id: string, note: string | undefined, isAlternative: boolean) => Promise<T>;

/** Both routes use the production writer. Each gets the same preceding
 * manuscript and an isolated graph. Only the winning branch is published.
 * The planner sees the concern. The readers see actual uninterrupted pages. */
export async function draftTogether<T>(store: GraphStore, agents: AgentSuite, ids: string[], progress: Progress, draft: Draft<T>) {
  const beforeRead = manuscriptCheck(store);
  const audience = await entering(store, agents, ids[0], progress);
  beforeRead();
  const guard = sourceCheck(store);
  const write = async (copy: GraphStore, alternate: boolean) => {
    const results: T[] = [];
    let finished: GraphStore | undefined;
    for (const [index, id] of ids.entries()) {
      try {
        results.push(await draft(copy, id, index === 0 ? audience : undefined, alternate));
      } catch (error) {
        // If the second scene fails, retain only the clean first scene and
        // its matching facts. A later resume skips it, just like a solo draft.
        if (finished) {
          guard();
          const complete = ids.slice(0, index);
          record(finished, { step: 'sequence', scenes: complete, result: 'interrupted',
            reasons: ['Saved the completed first draft up to ' + complete.at(-1) + '. Resume to write ' + id + '.'] });
          await store.acceptPreview(finished, 'Save completed scenes ' + complete.join(', '), guard, 'Before writing linked scenes');
        }
        throw error;
      }
      if (!alternate && index + 1 < ids.length && sceneSync(copy.scene(id)).state === 'in_sync') {
        finished = copy.completedDraft();
      }
    }
    return { copy, results, body: pages(copy, ids) };
  };
  progress('adaptive-draft', 'Following one choice through its consequence');
  const original = await write(store.preview(), false);
  guard();
  let selected = original;
  const reasons: string[] = [];
  let result = 'original';
  let stop: unknown;
  try {
    await extra(store, agents, async () => {
      let retry: string[] | undefined;
      for (let n = 0; n < 2; n++) {
        const input = routeInput(store, ids, original.body, retry);
        progress('adaptive-plan', retry ? 'Both versions fell short. Trying one different cause' : 'Looking for a different way through both scenes');
        const plan = await agents.adaptive!.develop(input);
        const other = alternative(store, input, plan);
        if (!other) {
          reasons.push('No eligible alternate plan.');
          return;
        }
        const candidate = await write(other, true);
        const failure = unsafeChange(original.copy, candidate.copy, ids);
        if (failure || candidate.body === original.body) {
          reasons.push(failure || 'The pages were the same.');
          result = failure ? 'blocked' : 'tie';
          return;
        }
        progress('adaptive-judge', 'Reading both sequences in both orders');
        const { winner, reasons: votes } = await readBoth(agents, {
          kind: input.kind, before: input.before, a: original.body, b: candidate.body, purpose: 'sequence',
        });
        reasons.push(...votes);
        if (winner === 'neither') {
          result = 'neither';
          retry = votes;
          continue;
        }
        if (winner !== 'b') {
          result = winner === 'tie' ? 'tie' : 'original';
          return;
        }
        // Only after the blind read may the verifier see the actual plan.
        const review = RouteCheck.parse(await agents.adaptive!.verify({
          kind: input.kind, before: input.before, pages: candidate.body, after: input.after,
          fixed: input.fixed, questions: input.questions,
        }));
        reasons.push(review.reason);
        if (!review.safe || !candidate.body.includes(review.passage)) {
          result = 'blocked';
          return;
        }
        selected = candidate;
        result = retry ? 'reconsidered' : 'alternate';
        return;
      }
    });
  } catch (error) {
    // A completed primary branch remains useful when a later comparison
    // fails or is cancelled. Never retry a failed call outside the guard.
    const exhausted = isBudgetError(error);
    result = exhausted ? 'skipped' : 'interrupted';
    reasons.push(exhausted ? 'Allowance reached. The first sequence was kept.' : 'The comparison stopped. The completed first sequence was kept.');
    if (!exhausted) stop = error;
  }
  guard();
  const firstTake = selected !== original ? await store.keepFirstTake(original.copy, guard) : undefined;
  record(selected.copy, { step: 'sequence', scenes: ids, result, reasons, firstTake });
  await store.acceptPreview(selected.copy, 'Write linked scenes ' + ids.join(', '), guard, 'Before writing linked scenes');
  if (stop) throw stop;
  return selected.results;
}

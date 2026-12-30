import { sceneBudgets } from '../craft.js';
import type { GraphStore } from '../store.js';
import { proseHash } from '../sync.js';
import { hashValue, wordCount } from '../util.js';
import { ADAPTIVE_REPORT, logOf } from './adaptive-state.js';

function profile(store: GraphStore) {
  const { models, agents, efforts, writing, target_words } = store.book;
  return hashValue([models, agents, efforts, writing, target_words]);
}

/** Remember the amount asked for, only for the pages actually retained.
 * A discarded alternate or an author's later edit cannot train the forecast. */
export function measureScene(store: GraphStore, id: string, requested: number) {
  const { kind, adaptive } = store.book;
  if (kind !== 'novel' || !adaptive?.enabled || !adaptive.length || requested <= 0) return;
  const prose = store.scene(id).prose;
  if (!prose) return;
  const log = logOf(store);
  log.lengths[id] = { requested, body: proseHash(prose.body), profile: profile(store) };
  store.writeReport(ADAPTIVE_REPORT, JSON.stringify(log, null, 2) + '\n');
}

/** Learn a sustained tendency to underwrite or overwrite the request.
 * Dampen small samples and alternating errors. A single intentionally short
 * scene still changes the words left, without predicting the next scene. */
export function lengthBias(errors: number[]) {
  if (errors.length < 3) return 0;
  const recent = errors.slice(-8).map((e) => Math.min(.16, Math.max(-.16, e)));
  const net = recent.reduce((s, e) => s + e, 0);
  const magnitude = recent.reduce((s, e) => s + Math.abs(e), 0);
  if (!magnitude || net * (recent.at(-1)! + recent.at(-2)!) < 0) return 0;
  const agreement = Math.min(1, Math.max(0, (Math.abs(net) / magnitude - .35) * 2));
  const confidence = Math.min(1, (recent.length - 2) / 4) * agreement;
  const tendency = confidence * net / recent.length;
  return Math.abs(tendency) < .012 ? 0 : Math.min(.12, Math.max(-.12, tendency));
}

/** Distribute the remaining words by the original weights. Cap the
 * adjustment at 20% per scene, including the ending. Never pad the text. */
export function remainingWords(store: GraphStore, id: string, planned: number) {
  const p = store.project;
  if (!p.book.adaptive?.enabled || !p.book.adaptive.length || p.book.kind !== 'novel' || store.scene(id).prose) return planned;
  const chapters = p.structure.acts.flatMap((a) => a.chapters);
  if (chapters.some((c) => !c.scenes.length && c.planned_scenes)) return planned;
  const budgets = sceneBudgets(p);
  if (!budgets.has(id)) return planned;
  const key = profile(store);
  const { lengths } = logOf(store);
  const samples: number[] = [];
  let used = 0, pool = 0, before = true;
  for (const [scene, budget] of budgets) {
    if (scene === id) before = false;
    const prose = store.scene(scene).prose;
    if (!prose) {
      pool += budget;
      continue;
    }
    // The file's word_count can be stale after an external edit.
    const actual = wordCount(prose.body);
    used += actual;
    const saved = lengths[scene];
    if (before && saved?.profile === key && saved.body === proseHash(prose.body)) {
      samples.push(actual / saved.requested - 1);
    }
  }
  if (!used) return planned;
  const ratio = (p.book.target_words - used) / Math.max(1, pool) / (1 + lengthBias(samples));
  return Math.max(1, Math.ceil(planned * .8), Math.min(Math.floor(planned * 1.2), Math.round(planned * ratio)));
}

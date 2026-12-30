import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_AGENT_TIERS, modelForTier } from '../schemas/index.js';
import { saveWholeBookPanel, savedReading, wholeWorkPair } from '../quality/reading-panel.js';
import type { GraphStore } from '../store.js';
import { hashValue } from '../util.js';
import type { Engine } from './engine.js';
import type { Progress } from './style-passes.js';
import { manuscriptCheck } from './adaptive-plan.js';
import { compareReadings } from './adaptive-state.js';

/** The version the author has open is always A. Resolve B to a commit,
 * never a changing branch name, before preparing the two reading orders. */
async function prepare(store: GraphStore, branch: string) {
  const check = manuscriptCheck(store);
  const current = await store.repo.currentBranch();
  const saved = await savedReading(store, branch);
  const pair = wholeWorkPair(store.project, saved);
  check();
  const { models, agents, efforts } = store.book;
  const judge = modelForTier(models, agents.judge ?? DEFAULT_AGENT_TIERS.judge);
  const version = hashValue([current, branch, saved.hash, pair, judge, efforts.judge]);
  return { pair, check, details: { current, branch, version, provider: judge.provider, model: judge.model } };
}

function exportFolder(store: GraphStore) {
  const root = path.join(store.dir, 'export');
  fs.mkdirSync(root, { recursive: true });
  if (!fs.lstatSync(root).isDirectory()) throw new Error('Choose a project with a local export folder.');
  return root;
}

/** Identify both versions and the provider before approval. The texts
 * and any local provider overrides stay out of the response. */
export async function previewReading(store: GraphStore, branch: string) {
  return (await prepare(store, branch)).details;
}

export async function compareDrafts(engine: Engine, branch: string, version: string, limit: number, progress?: Progress) {
  const { store, agents } = engine;
  if (!Number.isFinite(limit) || limit <= 0 || limit > 100) throw new Error('Set a positive comparison budget of at most $100.');
  const { pair, check, details } = await prepare(store, branch);
  if (details.version !== version) throw new Error('The versions or judge changed. Check them before comparing.');
  if (!agents.withBudget || !agents.adaptive || details.provider === 'offline') {
    throw new Error('Choose a live judge or export blind reader copies.');
  }
  const folder = exportFolder(store);
  let done = 0, estimated = 0;
  const result = await agents.withBudget(limit, () => compareReadings(agents, pair, 'both', () => {
    check();
    progress?.('compare', done < 2 ? 'Reading for a recommendation' : 'Reading for the effect of the writing',
      { done, total: 4, safe: true });
    done++;
  }), (delta) => { estimated += delta; });
  check();
  const report = {
    ...details, result, completed: new Date().toISOString(),
    estimatedUSD: details.provider === 'codex' ? null : Math.max(0, estimated),
    order: 'A is the current draft. B is the saved version. The second reading of each question reverses A and B.',
  };
  const file = path.join(folder, 'comparison-' + randomUUID() + '.json');
  try {
    if (folder !== exportFolder(store)) throw new Error('The export folder changed.');
    fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    return { ...report, file };
  } catch {
    // The author already paid for the reading. Keep it visible even if
    // the disk is full. A save error must never trigger another reading.
    return { ...report, file: null };
  }
}

/** Panels are local files. The caller cannot choose an arbitrary export
 * path or replace an existing reader's response. */
export async function exportDraftPanel(store: GraphStore, branch: string) {
  const check = manuscriptCheck(store);
  const saved = await savedReading(store, branch);
  const current = await store.repo.currentBranch();
  check();
  const dir = path.join(exportFolder(store), 'readings-' + randomUUID());
  saveWholeBookPanel(dir, store.project, saved, []);
  fs.writeFileSync(path.join(dir, 'private', 'versions.json'), JSON.stringify({
    original: current, revision: branch, revisionCommit: saved.hash,
  }, null, 2), { mode: 0o600, flag: 'wx' });
  return { dir };
}

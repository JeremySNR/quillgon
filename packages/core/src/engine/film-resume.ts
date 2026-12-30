import fs from 'node:fs';
import path from 'node:path';
import type { AgentSuite } from '../agents/contracts.js';
import type { GraphStore } from '../store.js';
import { hashValue } from '../util.js';
import { Proposals } from './pipeline.js';
import type { Progress } from './style-passes.js';

/** Never mix a practice plan or an old custom prompt with a new production run. */
export function filmModelVersion(store: GraphStore) {
  const { models, agents, efforts } = store.book;
  const prompts = ['writer', 'reader', 'planner', 'judge'].map((role) => {
    const file = path.join(store.dir, 'prompts', role + '.md');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  });
  // Keep compatible recovery files for the standard writer. A change of
  // writing mode also changes planning prompts, before any cards exist.
  const adaptive = store.book.adaptive;
  return hashValue([models, agents, efforts, prompts, ...(adaptive?.enabled ? ['adaptive-1', adaptive] : []), ...(store.book.screenplay?.character_led ? ['character-led-2'] : [])]);
}

export type DraftAgents = Pick<AgentSuite, 'filmWrite' | 'filmRead' | 'filmEvidence' | 'judge'>;
type Reply = { key: string; value: unknown };
type Saved = { signature: string; replies: (Reply | null)[] };

/** A reader or judge can hit a quota limit after the writer has delivered.
 * Keep complete replies locally on provider failure. Run the same layout,
 * cast, evidence, comparison and version checks on resume. No partial streams,
 * errors, prompts or credentials are written into the recovery file. */
export async function resumableDraft<T>(
  store: GraphStore, id: string, agents: DraftAgents, progress: Progress, work: (a: DraftAgents) => Promise<T>,
) {
  const cache = new Proposals(store.dir);
  const name = 'film-draft-' + id;
  const { title, genre, screenplay } = store.book;
  const signature = hashValue(['film-draft-2', filmModelVersion(store), title, genre, screenplay,
    store.project.intent, store.scene(id).card, store.order()]);
  let saved: Saved | null = null;
  try { saved = cache.get<Saved>(name); } catch { /* Interrupted local cache write. Start fresh. */ }
  const previous = saved?.signature === signature && Array.isArray(saved.replies) ? saved.replies : [];
  const replies: (Reply | null)[] = [];
  let failed = false;
  // Two comparisons can be in flight together. Index them when requested.
  const call = async <V>(role: string, input: unknown, request: () => Promise<V>): Promise<V> => {
    const index = replies.push(null) - 1;
    const prior = previous[index];
    const key = (value: unknown) => hashValue([role, input, value]);
    if (prior && prior.key === key(prior.value)) {
      progress('film-resume', 'Reusing the completed ' + role + ' for ' + id);
      replies[index] = prior;
      return prior.value as V;
    }
    try {
      const value = await request();
      replies[index] = { key: key(value), value };
      return value;
    } catch (err) {
      failed = true;
      throw err;
    }
  };
  try {
    return await work({
      filmWrite: (i, opts) => call('take', i, () => agents.filmWrite(i, opts)),
      filmEvidence: (i) => call('story read', i, () => agents.filmEvidence(i)),
      filmRead: (i) => call('scene read', i, () => agents.filmRead(i)),
      judge: (i) => call('comparison', i, () => agents.judge(i)),
    });
  } finally {
    if (failed && replies.some(Boolean)) cache.set(name, { signature, replies });
    else if (saved) cache.delete(name);
  }
}

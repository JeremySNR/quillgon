import type { Project } from './project.js';
import { sceneOrder } from './project.js';
import type { CharacterState } from './schemas/index.js';
import type { GraphStore } from './store.js';

/**
 * Hard rules on the state the book derives from model output. A model proposes what changed
 * in a scene; these rules decide what the book records, so a literal or careless answer
 * cannot quietly corrupt it. Each repair is logged to reports/health.jsonl.
 */

export interface Repair {
  character: string;
  scene: string;
  /** Facts put back: known before this scene, and no card says the character forgets them. */
  restored: string[];
}

export const HEALTH_LOG = 'health.jsonl';

/**
 * Knowledge is never lost silently. A fact a character knows at the end of one scene is still
 * known at the end of their next snapshot, unless that scene's card says they forget it.
 * Returns the repaired state for each character that needed it.
 */
export function healKnowledge(p: Project, order = sceneOrder(p)): { states: Map<string, CharacterState>; repairs: Repair[] } {
  const states = new Map<string, CharacterState>();
  const repairs: Repair[] = [];
  for (const [id, ch] of p.characters) {
    let prev: string[] = [];
    let state: CharacterState | null = null;
    for (const sid of order) {
      const snap = (state ?? ch.state)[sid];
      if (!snap) continue;
      const forgets = new Set(p.scenes.get(sid)?.card.deltas.filter((d) => d.character === id).flatMap((d) => d.forgets) ?? []);
      const restored = prev.filter((f) => !snap.knows.includes(f) && !forgets.has(f));
      if (restored.length) {
        state ??= structuredClone(ch.state);
        state[sid] = { ...snap, knows: [...snap.knows, ...restored] };
        repairs.push({ character: id, scene: sid, restored });
      }
      prev = (state ?? ch.state)[sid].knows;
    }
    if (state) states.set(id, state);
  }
  return { states, repairs };
}

/** Apply every rule to the book, save what changed, and log each repair. */
export function repairBook(store: GraphStore): Repair[] {
  const { states, repairs } = healKnowledge(store.project);
  for (const [id, state] of states) store.saveCharacterState(id, state);
  // One line per character and set of facts, however many scenes it spans.
  const ts = new Date().toISOString();
  const groups = new Map<string, Repair[]>();
  // Carrying what a written scene established into the planned snapshots after it is routine
  // (the plan could not know what the prose would add): done silently. Only a written scene
  // that lost knowledge is a real repair, worth a line in the log.
  for (const r of repairs.filter((x) => store.project.scenes.get(x.scene)?.prose))
    groups.set(`${r.character}|${r.restored.join(',')}`, [...(groups.get(`${r.character}|${r.restored.join(',')}`) ?? []), r]);
  for (const group of groups.values()) {
    const { character, restored } = group[0];
    const name = store.project.characters.get(character)?.bio.name.split(' ')[0] ?? character;
    const what = restored.map((f) => store.project.factGlossary.facts.find((x) => x.id === f)?.statement ?? f);
    const scenes = group.length === 1 ? group[0].scene : `${group[0].scene} to ${group[group.length - 1].scene} (${group.length} scenes)`;
    store.appendReport(
      HEALTH_LOG,
      JSON.stringify({ ts, kind: 'repair', scene: group[0].scene, message: `${name} had lost what they knew at ${scenes}, with no card saying they forget it. Restored: ${what.join(' / ')}` }),
    );
  }
  return repairs;
}

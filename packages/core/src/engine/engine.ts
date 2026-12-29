import { NovelEditor } from './editor.js';
import { NovelDiscovery } from './discovery.js';
import { NovelReshaper } from './reshape.js';
import type { AgentSuite } from '../agents/contracts.js';
import type { GraphStore } from '../store.js';
import type { Change } from '../impact.js';
import { analyseImpact } from '../impact.js';
import { Pipeline } from './pipeline.js';
import { Ripple } from './ripple.js';
import { runContinuity } from '../quality/continuity.js';
import { runProof } from '../quality/proof.js';
import { runVoiceReport } from '../quality/voice.js';
import { runReader } from '../quality/reader.js';
import { estimate } from './estimate.js';
import { adaptiveSpend } from './adaptive-state.js';
import { Ideation } from './ideation.js';
import { Interviews } from './interview.js';
import { Screenplay } from './screenplay.js';
import { LifeBook } from './lifebook.js';
import { critiquePlan, critiqueAlternatives, critiqueCards, predictability } from './critics.js';
import { runStyleCheck } from '../style-report.js';
import type { StructureAlternative } from '../agents/contracts.js';
import { sceneOrder, stateBefore } from '../project.js';
import type { StateSnapshot } from '../schemas/index.js';
import { uniq } from '../util.js';
import { repairBook, type Repair } from '../invariants.js';

/** One object the CLI and server hold: the store, the agents, and every pipeline. */
export class Engine {
  readonly pipeline: Pipeline;
  readonly editor: NovelEditor;
  readonly discovery: NovelDiscovery;
  readonly reshape: NovelReshaper;
  readonly ideation: Ideation;
  readonly interviews: Interviews;
  readonly life: LifeBook;
  readonly screenplay: Screenplay;
  constructor(
    readonly store: GraphStore,
    readonly agents: AgentSuite,
  ) {
    this.pipeline = new Pipeline(store, agents);
    this.editor = new NovelEditor(store, agents);
    this.discovery = new NovelDiscovery(store, agents);
    this.reshape = new NovelReshaper(store, agents);
    this.ideation = new Ideation(store, agents);
    this.interviews = new Interviews(store, agents);
    this.life = new LifeBook(store, agents);
    this.screenplay = new Screenplay(store, agents);
  }

  critique() {
    return critiquePlan(this.store, this.agents);
  }

  /** One chapter's scene cards, beat by beat: the last cheap place to fix what line editing cannot. */
  critiqueCards(chapter: string) {
    return critiqueCards(this.store, this.agents, chapter);
  }

  critiqueAlternatives(alts: StructureAlternative[]) {
    return critiqueAlternatives(this.store, this.agents, alts);
  }

  predictability(scene: string) {
    return predictability(this.store, this.agents, scene);
  }

  styleCheck() {
    return runStyleCheck(this.store);
  }

  /**
   * Edit a character's state at the end of a scene. Knowledge carries forward, so a fact
   * removed (or added) here is removed from (or added to) later snapshots until a scene
   * whose card teaches (or makes them forget) it. Returns the change, ready for a ripple.
   */
  editState(character: string, scene: string, next: StateSnapshot): Change {
    const ch = this.store.project.characters.get(character);
    if (!ch) throw new Error(`unknown character "${character}"`);
    const before = ch.state[scene] ? structuredClone(ch.state[scene]) : null;
    const removed = (before?.knows ?? []).filter((f) => !next.knows.includes(f));
    const added = next.knows.filter((f) => !(before?.knows ?? []).includes(f));
    const state = { ...structuredClone(ch.state), [scene]: next };
    const order = sceneOrder(this.store.project);
    const teaches = (sid: string, f: string) => {
      const c = this.store.project.scenes.get(sid)?.card;
      return !!c && (c.deltas.some((d) => d.character === character && d.learns.includes(f)) || (c.reveals.includes(f) && c.characters.includes(character)));
    };
    const forgets = (sid: string, f: string) => !!this.store.project.scenes.get(sid)?.card.deltas.some((d) => d.character === character && d.forgets.includes(f));
    // Knowledge they had before this scene and lose in it is forgotten here: say so on the
    // card, or the knowledge rule would put it back.
    const priorly = new Set(stateBefore(this.store.project, character, scene)?.snapshot.knows ?? []);
    const forgotten = removed.filter((f) => priorly.has(f));
    const card = this.store.project.scenes.get(scene)?.card;
    if (card && forgotten.length) {
      const has = card.deltas.some((d) => d.character === character);
      const deltas = has
        ? card.deltas.map((d) => (d.character === character ? { ...d, forgets: uniq([...d.forgets, ...forgotten]), learns: d.learns.filter((f) => !forgotten.includes(f)) } : d))
        : [...card.deltas, { character, learns: [], forgets: forgotten }];
      this.store.saveCard({ ...card, deltas });
    }
    const open = { removed: new Set(removed), added: new Set(added) };
    for (const sid of order.slice(order.indexOf(scene) + 1)) {
      for (const f of [...open.removed]) if (teaches(sid, f)) open.removed.delete(f);
      for (const f of [...open.added]) if (forgets(sid, f)) open.added.delete(f);
      const snap = state[sid];
      if (!snap) continue;
      state[sid] = { ...snap, knows: uniq([...snap.knows.filter((f) => !open.removed.has(f)), ...open.added]) };
    }
    this.store.saveCharacterState(character, state);
    return { kind: 'state', character, scene, before, after: next };
  }

  /** Apply the book's hard rules (see invariants.ts) and commit any repairs. */
  async repair(): Promise<Repair[]> {
    const repairs = repairBook(this.store);
    const scenes = [...new Set(repairs.map((r) => r.scene))];
    if (repairs.length) await this.store.commit(`Repair: restored knowledge lost in ${scenes.length > 3 ? `${scenes.length} scenes (${scenes[0]} to ${scenes[scenes.length - 1]})` : scenes.join(', ')}`);
    return repairs;
  }

  impact(change: Change) {
    return analyseImpact(this.store.project, change, this.store.index);
  }

  startRipple(change: Change, opts?: { hopLimit?: number; roundCap?: number; instruction?: string }) {
    return Ripple.start(this.store, this.agents, change, opts);
  }

  ripple(id?: string) {
    return id ? Ripple.load(this.store, this.agents, id) : Ripple.current(this.store, this.agents);
  }

  continuity(opts?: Parameters<typeof runContinuity>[2]) {
    return runContinuity(this.store, this.agents, opts);
  }

  voice() {
    return runVoiceReport(this.store);
  }

  reader(opts?: Parameters<typeof runReader>[2]) {
    return runReader(this.store, this.agents, opts);
  }

  /** Read the whole written book for slips between scenes and fix them. */
  proof(opts?: Parameters<typeof runProof>[2]) {
    return runProof(this.store, this.agents, opts);
  }

  estimate() {
    const result = estimate(this.store.project);
    const options = this.store.book.adaptive;
    if (options?.enabled) result.adaptive_remaining_usd = Math.max(0, options.budget_usd - adaptiveSpend(this.store));
    return result;
  }
}

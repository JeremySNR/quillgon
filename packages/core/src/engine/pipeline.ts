import { editingReference } from '../craft.js';
import { closeReading, entering, explore, planningDirection } from './adaptive-reader.js';
import { measureScene, remainingWords } from './adaptive-length.js';
import { canReconsider, compareRepair } from './adaptive-departure.js';
import { checkTestimony } from './adaptive-testimony.js';
import { draftTogether } from './adaptive-draft.js';
import { manuscriptCheck, rememberQuestions, reviseTogether, safeToDraftPair, sourceCheck } from './adaptive-plan.js';
import { markGenerated, mayAdapt, record, registerStructure, voiceOf } from './adaptive-state.js';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  AgentSuite,
  CardsInput,
  CardsOutput,
  InterviewOutput,
  ShapeFinding,
  StructureAlternative,
  StructureOutput,
} from '../agents/contracts.js';
import { Intent, SceneCard, type PipelineStage, type StateSnapshot } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { paths, sceneOrder } from '../project.js';
import { canGenerate, cardHash, sceneSync } from '../sync.js';
import { writerContext } from '../context.js';
import { fitSceneCounts, relevantFacts, unrevealedFacts, wordsPerScene } from '../scope.js';
import { fromYaml, mapLimit, MODEL_CONCURRENCY, slugify, uniq } from '../util.js';
import { runStylePasses, type Progress, type StylePassReport } from './style-passes.js';
import { resolveObligationScenes } from '../obligations.js';
import { recordStyleReport } from '../style-report.js';
import { applyExtraction, runExtraction, type ExtractionResult } from './extraction.js';
import { mechanicalContinuity } from '../quality/continuity.js';
import { draftProblems, fixScene, issueKey } from './issues.js';
import { tournament } from './judge.js';
import { cardProblems, revisionNotes } from './plan-lint.js';
import { reviseCardInput as reviseCardInputFor } from './ripple.js';

/** Transient planner output awaiting the author's choice. Lives in .engine/ (not committed). */
export class Proposals {
  constructor(private dir: string) {}
  private file(name: string) {
    return path.join(this.dir, paths.engine, 'proposals', `${name}.json`);
  }
  get<T>(name: string): T | null {
    const f = this.file(name);
    return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as T) : null;
  }
  set(name: string, value: unknown) {
    const f = this.file(name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const temp = `${f}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
      fs.renameSync(temp, f);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  delete(name: string) {
    fs.rmSync(this.file(name), { force: true });
  }
  list(): string[] {
    const d = path.join(this.dir, paths.engine, 'proposals');
    return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')) : [];
  }
}

export interface InterviewState {
  premise: string;
  answers: { question: string; answer: string }[];
  questions: string[];
  intent: InterviewOutput['intent'] | null;
  needs_decision: string[];
}

export interface WriteResult {
  scene: string;
  words: number;
  style: StylePassReport | null;
  extraction: ExtractionResult;
  needs_decision: string[];
  /** Problems the first draft had that the writer was sent back to fix. */
  fixed: string[];
  /** Drafts written (more than one for a key scene, when the book asks for it). */
  drafts: number;
  /** True when the author changed the prose while it was being polished: their text was kept. */
  superseded: boolean;
}

const STAGES: PipelineStage[] = ['idea', 'intent', 'plot-points', 'structure', 'cards', 'prose', 'complete'];

/**
 * The generation pipeline. Five layers, top-down, each a gate the author passes:
 * intent → plot points → structure (3 alternatives) → scene cards (2 per chapter) → prose.
 * Nothing below a gate is generated until the gate is passed.
 */
export class Pipeline {
  readonly proposals: Proposals;
  constructor(
    readonly store: GraphStore,
    readonly agents: AgentSuite,
  ) {
    this.proposals = new Proposals(store.dir);
  }

  private get p() {
    return this.store.project;
  }

  private advance(stage: PipelineStage) {
    if (STAGES.indexOf(stage) > STAGES.indexOf(this.p.book.stage)) this.store.updateBook({ stage });
  }

  // ---------------------------------------------------------------- 1. intent

  async interview(premise: string, answers: { question: string; answer: string }[] = []): Promise<InterviewState> {
    // What the author already settled (talking the idea through, or an earlier intent) is
    // not asked again, and survives into the drafted intent if the interviewer leaves it out.
    const i = this.p.intent;
    const known = {
      ...(i.themes.length ? { themes: i.themes } : {}),
      ...(i.tone ? { tone: i.tone } : {}),
      ...(i.ending_type ? { ending_type: i.ending_type } : {}),
      ...(i.hard_rules.length ? { hard_rules: i.hard_rules } : {}),
    };
    const out = await this.agents.interview({ premise, answers, known });
    const drafted = out.done && out.intent ? { ...out.intent } : null;
    if (drafted) for (const k of Object.keys(known) as (keyof typeof known)[]) if (!drafted[k]?.length) Object.assign(drafted, { [k]: known[k] });
    // The notes carry the synopsis, kept ideas and open questions from the idea stage.
    if (drafted && i.notes && !drafted.notes?.includes(i.notes)) drafted.notes = [i.notes, drafted.notes].filter(Boolean).join('\n\n');
    const state: InterviewState = {
      premise,
      answers,
      questions: out.done ? [] : out.questions,
      intent: drafted,
      needs_decision: out.needs_decision,
    };
    this.proposals.set('interview', state);
    return state;
  }

  async approveIntent(intent: Partial<Intent>) {
    const saved = this.store.saveIntent({ ...Intent.parse({}), ...this.p.intent, ...intent, approved: true });
    this.proposals.delete('interview');
    this.advance('plot-points');
    await this.store.commit('Intent approved');
    return saved;
  }

  // ---------------------------------------------------------------- 2. plot points

  pinPlotPoint(pp: { id?: string; title?: string; description: string; position?: object; involves?: string[]; threads?: string[] }) {
    const id = pp.id ?? this.freeId('pp-' + slugify(pp.title || pp.description).slice(0, 30), (x) => this.p.plotPoints.has(x));
    return this.store.savePlotPoint({ ...pp, id, locked: true, proposed: false });
  }

  async proposePlotPoints(): Promise<{ created: string[]; needs_decision: string[] }> {
    await explore(this.store, this.agents);
    const pinned = [...this.p.plotPoints.values()].filter((x) => !x.proposed);
    const cast = [...this.p.characters.values()].map((c) => ({ id: c.id, name: c.bio.name, role: c.bio.role }));
    const out = await this.agents.plotPoints({ intent: this.p.intent, pinned, cast, target_words: this.p.book.target_words, discovery: planningDirection(this.store) });
    const created: string[] = [];
    const available = new Set([...this.p.plotPoints.keys(), ...out.plot_points.map((point) => point.id)]);
    const questions = [...out.needs_decision];
    for (const pp of out.plot_points) {
      if (pinned.some((x) => x.id === pp.id)) continue;
      const id = this.p.plotPoints.has(pp.id) ? this.freeId(pp.id, (x) => this.p.plotPoints.has(x)) : pp.id;
      // An invented ordering anchor can otherwise invalidate the whole book
      // long after its prose was drafted. Keep valid forward references.
      const position = { ...pp.position };
      for (const key of ['before', 'after'] as const) {
        const target = position[key];
        if (target && (!available.has(target) || id === target)) {
          questions.push(`Check the order of “${pp.title || id}”. The suggested link ${key} “${target}” has no separate event.`);
          delete position[key];
        }
      }
      this.store.savePlotPoint({ ...pp, id, position, threads: [], involves: pp.involves, locked: false, proposed: true });
      created.push(id);
    }
    const existingCast = this.proposals.get<typeof out.cast>('cast') ?? [];
    this.proposals.set('cast', uniqBy([...existingCast, ...out.cast], (c) => c.id));
    this.recordDecisions('plot points', questions);
    return { created, needs_decision: questions };
  }

  acceptPlotPoint(id: string, edits: object = {}) {
    const pp = this.p.plotPoints.get(id);
    if (!pp) throw new Error(`unknown plot point "${id}"`);
    return this.store.savePlotPoint({ ...pp, ...edits, proposed: false });
  }

  rejectPlotPoint(id: string) {
    this.store.deletePlotPoint(id);
  }

  async finishPlotPoints() {
    const pending = [...this.p.plotPoints.values()].filter((x) => x.proposed);
    if (pending.length) throw new Error(`accept or reject the ${pending.length} proposed plot point(s) first`);
    this.advance('structure');
    await this.store.commit('Plot points settled');
  }

  // ---------------------------------------------------------------- 3. structure

  async proposeStructures(opts: { more?: boolean } = {}): Promise<StructureOutput> {
    await explore(this.store, this.agents);
    const previous = opts.more ? (this.proposals.get<StructureOutput>('structures')?.alternatives ?? []) : [];
    const cast = uniqBy(
      [...[...this.p.characters.values()].map((c) => ({ id: c.id, name: c.bio.name, role: c.bio.role })), ...(this.proposals.get<{ id: string; name: string; role: string }[]>('cast') ?? [])],
      (c) => c.id,
    );
    const out = await this.agents.structures({
      discovery: planningDirection(this.store),
      intent: this.p.intent,
      plot_points: [...this.p.plotPoints.values()],
      cast,
      target_words: this.p.book.target_words,
      avoid: previous.map((a) => `${a.label}: ${a.rationale}`),
    });
    // Planners like to split a book into many small scenes; the budget is enforced here, in code.
    const fitted = out.alternatives.map((a) => fitAlternative(a, this.p.book.target_words));
    const merged: StructureOutput = { alternatives: [...previous, ...fitted], needs_decision: out.needs_decision };
    this.proposals.set('structures', merged);
    this.proposals.delete('structure-critiques');
    this.recordDecisions('structure', out.needs_decision);
    return merged;
  }

  async pickStructure(index: number): Promise<StructureAlternative> {
    const alts = this.proposals.get<StructureOutput>('structures');
    const alt = alts?.alternatives[index];
    if (!alt) throw new Error(`no structure alternative #${index}`);
    // Voice sheets are written now, for this cast only, not for all three alternatives up front.
    const silent = (v: { speech_patterns: string[]; sample_lines: string[] }) => !v.speech_patterns.length && !v.sample_lines.length;
    const need = alt.characters.filter((c) => silent(c.voice) && silent(this.p.characters.get(c.bio.id)?.voice ?? c.voice));
    const voices = need.length ? (await this.agents.castVoices({ intent: this.p.intent, characters: need.map((c) => c.bio) })).voices : [];
    for (const c of alt.characters) {
      const prev = this.p.characters.get(c.bio.id);
      const voice = voices.find((v) => v.character === c.bio.id)?.voice ?? (silent(c.voice) && prev ? prev.voice : c.voice);
      this.store.saveCharacter({ bio: c.bio, voice, state: prev?.state ?? {} });
    }
    for (const t of alt.threads) {
      this.store.saveThread({ ...t, setup_scene: null, payoff_scene: null, beats: [], status: 'planned' });
    }
    this.store.saveStructure({
      acts: alt.acts.map((a) => ({
        id: a.id,
        title: a.title,
        chapters: a.chapters.map((c) => ({ id: c.id, title: c.title, summary: c.summary, planned_scenes: c.scene_count, scenes: [] })),
      })),
    });
    registerStructure(this.store);
    // Plot points may name cast members that only now exist; drop dangling ids.
    for (const pp of this.p.plotPoints.values()) {
      const involves = pp.involves.filter((c) => this.p.characters.has(c));
      const threads = pp.threads.filter((t) => this.p.threads.has(t));
      if (involves.length !== pp.involves.length || threads.length !== pp.threads.length) this.store.savePlotPoint({ ...pp, involves, threads });
    }
    this.proposals.delete('structures');
    this.proposals.delete('structure-critiques');
    this.proposals.delete('cast');
    this.advance('cards');
    await this.store.commit(`Structure: ${alt.label}`);
    return alt;
  }

  // ---------------------------------------------------------------- 4. scene cards

  chapters() {
    return this.p.structure.acts.flatMap((a) => a.chapters.map((c) => ({ ...c, act: a.id })));
  }

  cardsInput(chapterId: string): CardsInput {
    const chapters = this.chapters();
    const ci = chapters.findIndex((c) => c.id === chapterId);
    if (ci < 0) throw new Error(`unknown chapter "${chapterId}"`);
    const ch = chapters[ci];
    const before = chapters.slice(0, ci).flatMap((c) => c.scenes);
    const lastBefore = before[before.length - 1];
    // Scene ids are s<number>, possibly with a suffix ("s04-2"): only the leading number counts.
    const maxNum = Math.max(0, ...[...this.p.scenes.keys()].map((id) => Number(/^s(\d+)/.exec(id)?.[1]) || 0));
    const previous = before.slice(-3).map((id) => this.store.scene(id).card);
    const plotPoints = [...this.p.plotPoints.values()];
    return {
      discovery: planningDirection(this.store),
      intent: this.p.intent,
      chapter: { id: ch.id, title: ch.title, summary: ch.summary, scene_count: ch.planned_scenes || 2 },
      first_scene_number: maxNum + 1,
      plot_points: [...this.p.plotPoints.values()],
      threads: [...this.p.threads.values()],
      characters: [...this.p.characters.values()]
        .sort((a, b) => Number(/protagonist/i.test(b.bio.role)) - Number(/protagonist/i.test(a.bio.role)))
        .map((c) => ({
        id: c.id,
        name: c.bio.name,
        role: c.bio.role,
        knows: lastBefore ? (this.store.stateAt(c.id, lastBefore)?.snapshot.knows ?? []) : [],
      })),
      locations: this.p.locations.locations.map((l) => ({ id: l.id, name: l.name })),
      facts: relevantFacts(this.p, {
        must: previous.flatMap((c) => [...c.reveals, ...c.mentions.map((m) => m.fact)]),
        query: `${ch.title} ${ch.summary} ${plotPoints.map((pp) => pp.description).join(' ')} ${previous.map((c) => c.outcome).join(' ')}`,
        prefer: unrevealedFacts(this.p),
      }),
      obligations: [...this.p.obligations.values()].filter((o) => o.status !== 'paid' && o.status !== 'dropped'),
      previous_cards: previous,
      words_per_scene: wordsPerScene(this.p),
      moves: this.moves(before),
      revise: [],
    };
  }

  /**
   * What the main characters have done in the scenes so far, one line a scene: the planner
   * sees a chapter at a time, so without this a character makes the same move every chapter
   * and the reader calls it thirty scenes ahead.
   */
  moves(sceneIds: string[], opts: { people?: number; perPerson?: number } = {}): CardsInput['moves'] {
    const cards = sceneIds.filter((s) => this.p.scenes.has(s)).map((s) => this.p.scenes.get(s)!.card);
    const count = new Map<string, number>();
    for (const c of cards) for (const ch of uniq([c.pov, ...c.characters])) count.set(ch, (count.get(ch) ?? 0) + 1);
    const main = [...count.entries()].filter(([id, n]) => n >= 2 && this.p.characters.has(id)).sort((a, b) => b[1] - a[1]).slice(0, opts.people ?? 5);
    const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
    return main.map(([id]) => ({
      character: id,
      name: this.p.characters.get(id)!.bio.name,
      so_far: cards
        .filter((c) => c.pov === id || c.characters.includes(id))
        .slice(-(opts.perPerson ?? 10))
        .map((c) => `${c.id} ${clip(c.title, 60)}: ${clip(c.outcome || c.purpose, 200)}`),
    }));
  }

  /**
   * Questions a planner raised for the author. Kept, not dropped: the planner has made its
   * best choice meanwhile, and the author can see and overrule it.
   */
  private recordDecisions(from: string, questions: string[]) {
    if (!questions.length) return;
    const all = this.openDecisions().filter((d) => d.from !== from);
    const ts = new Date().toISOString();
    this.store.writeReport('open-decisions.json', JSON.stringify([...all, ...questions.map((question) => ({ from, question, ts }))], null, 2));
  }

  /** Questions the planners asked the author, newest stage last. */
  openDecisions(): { from: string; question: string; ts: string }[] {
    try {
      return JSON.parse(this.store.readReport('open-decisions.json') ?? '[]');
    } catch {
      return [];
    }
  }

  async proposeCards(chapterId: string): Promise<CardsOutput> {
    const input = this.cardsInput(chapterId);
    let out = await this.agents.cards(input);
    // Cards that hand a choice back to the author, or stall, are sent back once with the
    // problems named. The better of the two attempts is kept; what is left is reported.
    const problems = (o: CardsOutput) => o.alternatives.flatMap((a) => cardProblems(a.cards));
    const first = problems(out);
    if (first.length) {
      const second = await this.agents.cards({ ...input, revise: revisionNotes(first) });
      if (problems(second).length < first.length) out = second;
    }
    this.proposals.set(`cards-${chapterId}`, out);
    this.recordDecisions(`cards ${chapterId}`, out.needs_decision);
    return out;
  }

  async pickCards(chapterId: string, index: number): Promise<string[]> {
    const out = this.proposals.get<CardsOutput>(`cards-${chapterId}`);
    const alt = out?.alternatives[index];
    if (!alt) throw new Error(`no card alternative #${index} for ${chapterId}`);
    this.store.addFacts(alt.new_facts);
    this.store.addLocations(alt.new_locations);
    for (const o of alt.new_obligations ?? []) {
      if (this.p.obligations.has(o.id)) continue;
      this.store.saveObligation({ id: o.id, kind: o.kind, description: o.description, notes: o.payoff_hint, status: 'planned' });
    }
    const ids: string[] = [];
    for (const card of alt.cards) {
      const id = this.p.scenes.has(card.id) ? this.freeId(card.id, (x) => this.p.scenes.has(x) || ids.includes(x)) : card.id;
      const clean = {
        ...card,
        id,
        characters: card.characters.filter((c) => this.p.characters.has(c)),
        threads_touched: card.threads_touched.filter((t) => this.p.threads.has(t)),
        plot_points: card.plot_points.filter((t) => this.p.plotPoints.has(t)),
        mentions: card.mentions.filter((m) => this.p.characters.has(m.character)),
        stories: card.stories?.filter((id) => this.p.stories.has(id)),
        sets_up: (card.sets_up ?? []).filter((o) => this.p.obligations.has(o)),
        pays_off: (card.pays_off ?? []).filter((o) => this.p.obligations.has(o)),
        deltas: card.deltas.filter((d) => this.p.characters.has(d.character)),
        status: 'draft',
        lock: 'none',
      };
      if (!this.p.characters.has(clean.pov)) clean.pov = clean.characters[0] ?? [...this.p.characters.keys()][0];
      this.store.saveCard(clean);
      ids.push(id);
    }
    const st = structuredClone(this.p.structure);
    for (const a of st.acts) for (const c of a.chapters) if (c.id === chapterId) c.scenes = ids;
    this.store.saveStructure(st);
    this.resolveThreadEnds(chapterId, ids);
    for (const o of resolveObligationScenes(this.p)) this.store.saveObligation(o);
    this.planStates(ids);
    markGenerated(this.store, ids);
    this.proposals.delete(`cards-${chapterId}`);
    if (this.chapters().every((c) => c.scenes.length > 0)) this.advance('prose');
    await this.store.commit(`Scene cards for ${chapterId}: ${alt.label}`);
    return ids;
  }

  /**
   * Act on a plan critique before any prose exists: every serious finding that points at
   * scenes is sent to the card reviser for those scenes, with the finding as the reason.
   * Changes are applied straight away (no author in the loop: this is the autopilot path; the
   * author's path is a ripple round they review). Returns what changed, also written to
   * reports/plan-revisions.json.
   */
  async reviseFromCritique(
    critique: { findings: ShapeFinding[]; mechanical?: ShapeFinding[] },
    opts: { progress?: Progress; maxScenes?: number } = {},
  ): Promise<{ scene: string; reasons: string[]; changed: boolean; justification: string }[]> {
    const progress = opts.progress ?? (() => undefined);
    const order = sceneOrder(this.p);
    const serious = [...critique.findings, ...(critique.mechanical ?? [])].filter((f) => f.severity === 'high' || f.severity === 'medium');
    if (this.p.book.adaptive?.enabled && this.p.book.adaptive.sequences && this.agents.adaptive) {
      this.rememberConcerns(serious);
      return reviseTogether(this.store, this.agents, progress, opts.maxScenes);
    }
    const reasons = new Map<string, string[]>();
    for (const f of serious) {
      const text = `${f.kind}: ${f.evidence}${f.suggestion ? ` Suggested: ${f.suggestion}` : ''}`;
      // Only unwritten scenes: a written one would need its prose rewritten too, which is the author's ripple.
      for (const s of scenesIn(f.where, order, this.chapters()).filter((x) => !this.store.scene(x).prose)) reasons.set(s, [...(reasons.get(s) ?? []), text]);
    }
    // The scenes named by the most findings first, in story order among equals.
    const targets = [...reasons.keys()]
      .sort((a, b) => reasons.get(b)!.length - reasons.get(a)!.length || order.indexOf(a) - order.indexOf(b))
      .slice(0, opts.maxScenes ?? 16)
      .sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (!targets.length) return [];
    const change = 'A developmental edit of the whole plan found the problems listed under reasons, and this scene is part of them. Revise this card so that, in this scene, the problem is fixed: change events, not wording. Keep what other scenes rely on (what is revealed, who learns what) unless a reason requires otherwise.';
    let done = 0;
    progress('revise', `Revising ${targets.length} scene plan${targets.length === 1 ? '' : 's'} the review named`);
    const results = await mapLimit(targets, MODEL_CONCURRENCY, async (sid) => {
      const card = this.store.scene(sid).card;
      const why = reasons.get(sid)!;
      try {
        const out = await this.agents.reviseCard(reviseCardInputFor(this.p, sid, change, why));
        const after = out.action === 'revise' && out.card ? SceneCard.parse({ ...out.card, id: sid, status: card.status, lock: card.lock }) : null;
        // A revision can coin glossary entries. It cannot create a cast member,
        // promise, plot point or story by merely putting a new ID on a card.
        if (after) {
          if (!this.p.characters.has(after.pov)) after.pov = card.pov;
          if (after.location && !this.p.locations.locations.some((l) => l.id === after.location)) after.location = card.location;
          after.characters = uniq([...after.characters.filter((id) => this.p.characters.has(id)), after.pov]);
          after.deltas = after.deltas.filter((d) => this.p.characters.has(d.character));
          after.mentions = after.mentions.filter((m) => this.p.characters.has(m.character));
          after.threads_touched = after.threads_touched.filter((id) => this.p.threads.has(id));
          after.plot_points = after.plot_points.filter((id) => this.p.plotPoints.has(id));
          after.stories = after.stories?.filter((id) => this.p.stories.has(id));
          after.sets_up = after.sets_up.filter((id) => this.p.obligations.has(id));
          after.pays_off = after.pays_off.filter((id) => this.p.obligations.has(id));
        }
        const changed = !!after && cardHash(after) !== cardHash(card) && card.lock === 'none' && card.status !== 'locked';
        if (changed) {
          // Fact ids the reviser coined need an entry in the glossary; the extractor refines them later.
          const known = new Set(this.p.factGlossary.facts.map((f) => f.id));
          const coined = uniq([...after!.reveals, ...after!.mentions.map((m) => m.fact), ...after!.deltas.flatMap((d) => d.learns)]).filter((f) => !known.has(f));
          if (coined.length) this.store.addFacts(coined.map((id) => ({ id, statement: id.replace(/-/g, ' ') })));
          this.store.saveCard(after);
        }
        return { scene: sid, reasons: why, changed, justification: out.justification };
      } catch (e) {
        return { scene: sid, reasons: why, changed: false, justification: `failed: ${(e as Error).message}` };
      } finally {
        progress('revise', `Revised ${++done} of ${targets.length}`);
      }
    });
    const changed = results.filter((r) => r.changed).map((r) => r.scene);
    if (changed.length) this.planStates(order.filter((s) => order.indexOf(s) >= order.indexOf(changed[0]) && !this.store.scene(s).prose));
    this.store.writeReport('plan-revisions.json', JSON.stringify({ ran_at: new Date().toISOString(), results }, null, 2));
    await this.store.commit(`Plan revised from the critique: ${changed.length ? changed.join(', ') : 'no changes'}`);
    return results;
  }

  rememberConcerns(findings: ShapeFinding[]) {
    if (!this.store.book.adaptive?.enabled || !this.store.book.adaptive.sequences) return;
    const order = this.store.order();
    const chapters = this.chapters();
    rememberQuestions(this.store, findings.filter((f) => f.severity !== 'low').map((f) => ({
      scenes: scenesIn(f.where, order, chapters), issue: f.evidence, urgent: f.severity === 'high',
    })).filter((q) => q.scenes.length));
  }

  /**
   * Revise the plan from a critique, check it again, and go round once more while the check
   * still finds serious problems and the last round changed something. One round is often not
   * enough: the first fixes what each scene does, the second what the fixes did to each other.
   */
  async revisePlan<C extends { findings: ShapeFinding[]; mechanical?: ShapeFinding[] }>(
    first: C,
    recheck: () => Promise<C>,
    opts: { rounds?: number; progress?: Progress } = {},
  ): Promise<{ critique: C; rounds: number; revisions: { scene: string; reasons: string[]; changed: boolean; justification: string }[] }> {
    const serious = (c: C) => [...c.findings, ...(c.mechanical ?? [])].some((f) => f.severity === 'high' || f.severity === 'medium');
    let critique = first;
    let rounds = 0;
    const revisions: { scene: string; reasons: string[]; changed: boolean; justification: string }[] = [];
    const linked = this.p.book.adaptive?.enabled && this.p.book.adaptive.sequences && this.agents.adaptive;
    while (rounds < (opts.rounds ?? (linked ? 1 : 2)) && serious(critique)) {
      const results = await this.reviseFromCritique(critique, { progress: opts.progress });
      rounds++;
      revisions.push(...results);
      if (!results.some((r) => r.changed)) break;
      opts.progress?.('critique', 'Checking the revised plan');
      critique = await recheck();
    }
    if (linked) this.rememberConcerns([...critique.findings, ...(critique.mechanical ?? [])]);
    return { critique, rounds, revisions };
  }

  /** "Skip ahead with a default": propose and take the first alternative for every chapter without cards. */
  async defaultCards(progress: Progress = () => undefined): Promise<string[]> {
    const done: string[] = [];
    const todo = this.chapters().filter((c) => !c.scenes.length);
    let k = 0;
    for (const ch of this.chapters()) {
      if (ch.scenes.length) continue;
      progress('cards', `Chapter ${k + 1} of ${todo.length}: “${ch.title || ch.id}”`, { done: k, total: todo.length, safe: true });
      k++;
      await this.proposeCards(ch.id);
      done.push(...(await this.pickCards(ch.id, 0)));
    }
    return done;
  }

  private resolveThreadEnds(chapterId: string, sceneIds: string[]) {
    for (const t of this.p.threads.values()) {
      const touching = sceneIds.filter((s) => this.store.scene(s).card.threads_touched.includes(t.id));
      let changed = false;
      const next = { ...t };
      if (t.setup_chapter === chapterId && !t.setup_scene) {
        next.setup_scene = touching[0] ?? sceneIds[0];
        next.status = 'open';
        changed = true;
      }
      if (t.payoff_chapter === chapterId && !t.payoff_scene) {
        next.payoff_scene = touching[touching.length - 1] ?? sceneIds[sceneIds.length - 1];
        changed = true;
      }
      const beats = touching.filter((s) => s !== next.setup_scene && s !== next.payoff_scene && !t.beats.some((b) => b.scene === s));
      if (beats.length) {
        next.beats = [...t.beats, ...beats.map((s) => ({ scene: s, note: this.store.scene(s).card.title }))];
        changed = true;
      }
      if (changed) this.store.saveThread(next);
    }
  }

  /**
   * Seed per-scene state snapshots from card deltas so knowledge checks work before prose
   * exists. Extraction replaces them with what the prose actually establishes.
   */
  planStates(sceneIds: string[]) {
    const order = sceneOrder(this.p);
    const updates = new Map<string, Record<string, StateSnapshot>>();
    for (const sid of order.filter((s) => sceneIds.includes(s))) {
      const card = this.store.scene(sid).card;
      for (const c of uniq([card.pov, ...card.characters])) {
        const ch = this.p.characters.get(c);
        if (!ch) continue;
        const state = updates.get(c) ?? { ...ch.state };
        const idx = order.indexOf(sid);
        let prev: StateSnapshot | null = null;
        for (let i = idx - 1; i >= 0; i--) if (state[order[i]]) (prev = state[order[i]]), (i = -1);
        const d = card.deltas.find((x) => x.character === c);
        const learns = [...(d?.learns ?? []), ...card.reveals];
        state[sid] = {
          knows: uniq([...(prev?.knows ?? []), ...learns]).filter((f) => !(d?.forgets ?? []).includes(f)),
          wants: d?.wants ?? prev?.wants ?? '',
          feels: prev?.feels ?? {},
          location: d?.location ?? card.location,
          alive: d?.dies ? false : (prev?.alive ?? true),
        };
        updates.set(c, state);
      }
    }
    for (const [c, state] of updates) this.store.saveCharacterState(c, state);
  }

  // ---------------------------------------------------------------- 5. prose

  /** The opening, the ending, a staged plot point or a payoff: where a second draft is worth its cost. */
  isKeyScene(sceneId: string): boolean {
    const order = sceneOrder(this.p);
    const card = this.store.scene(sceneId).card;
    return sceneId === order[0] || sceneId === order[order.length - 1] || card.plot_points.length > 0 || card.pays_off.length > 0;
  }

  /**
   * Write one scene. The draft is saved, and shown, the moment the writer finishes; the line
   * edit and the read-back into the graph then run side by side on that draft, so the wait
   * for words is one model call, not the whole pass.
   *  - `onText` receives the prose as it is written.
   *  - `drafts` overrides the book's number of drafts for key scenes.
   */
  async writeScene(sceneId: string, opts: { style?: boolean; progress?: Progress; commit?: boolean; onText?: (text: string) => void; drafts?: number; fix?: boolean; linked?: { audience?: string } } = {}): Promise<WriteResult> {
    const progress = opts.progress ?? (() => undefined);
    const scene = this.store.scene(sceneId);
    const ok = canGenerate(scene);
    if (!ok.ok) throw new Error(`cannot write ${sceneId}: ${ok.reason}`);
    if (this.p.book.adaptive?.enabled && (scene.card.status === 'locked' || scene.prose?.meta.status === 'locked')) {
      throw new Error('This scene is locked. Unlock it before drafting.');
    }
    const beforeWrite = !opts.linked && this.p.book.adaptive?.enabled ? manuscriptCheck(this.store) : undefined;
    const unwritten = !scene.prose;
    const openBefore = new Set(mechanicalContinuity(this.p).filter((i) => i.scene === sceneId).map(issueKey));
    const title = scene.card.title || sceneId;
    const n = Math.max(1, opts.drafts ?? (this.isKeyScene(sceneId) ? (this.p.book.writing?.key_scene_drafts ?? 1) : 1));
    const audience = opts.linked ? opts.linked.audience : await entering(this.store, this.agents, sceneId, progress);
    const voice = voiceOf(this.store);
    let requested = 0;
    const context = (variant: number) => {
      const input = writerContext(this.p, sceneId, this.store.index, { variant });
      if (voice && !input.artistic_voice && !input.direction) input.artistic_voice = voice;
      if (audience) input.audience = audience;
      if (input.completed?.length && this.p.book.adaptive?.enabled && input.plan_use === 'freely' &&
          !scene.card.plot_points.some((pp) => this.p.plotPoints.get(pp)?.locked) &&
          !input.preparation?.length && mayAdapt(this.store, sceneId)) input.continuing = true;
      requested ||= remainingWords(this.store, sceneId, input.target_words);
      input.target_words = requested;
      return input;
    };
    let out;
    if (n === 1) {
      progress('write', `Writing ${title}`);
      out = await this.agents.write(context(0), { onText: opts.onText });
    } else {
      // Drafts differ in the pages of the author's they are shown; the first one streams.
      progress('write', `Writing ${n} drafts of ${title}`);
      const drafts = await Promise.all(Array.from({ length: n }, (_, v) => this.agents.write(context(v), v === 0 ? { onText: opts.onText, variant: 0 } : { variant: v })));
      progress('judge', 'Choosing between the drafts');
      const t = await tournament(
        this.agents,
        {
          task: `Drafts of the same scene, "${title}", written from the same scene card. Which would a good editor keep?`,
          criteria: ['Follows the beats and lands the outcome', 'Closer to the reference voice', 'Plainer and more exact; nothing explained that the scene already shows', 'Dialogue that sounds like people talking, each in their own voice', 'Leaves the meaning to the reader'],
          reference: editingReference(this.p, 3000),
        },
        drafts.map((d) => d.prose),
      );
      // The first draft stays unless another clearly beats it: a near-tie is not a reason to switch.
      const best = t.scores[t.order[0]] > t.scores[0] ? t.order[0] : 0;
      out = drafts[best];
      if (best !== 0) opts.onText?.(out.prose);
    }
    const draft = out.prose.trim();
    beforeWrite?.();
    this.store.saveProse(sceneId, draft, 'generated', { status: 'draft' });
    const beforePolish = beforeWrite ? manuscriptCheck(this.store) : undefined;
    progress('polish', 'Draft saved. Line edit and read-back');
    const [styled, extraction] = await Promise.all([
      opts.style !== false ? runStylePasses(this.store, this.agents, sceneId, draft, progress) : null,
      // The line edit may not change events or facts, so what the draft establishes is what the scene establishes.
      runExtraction(this.store, this.agents, sceneId, draft),
    ]);
    // The author may have started editing the draft while it was polished: their text wins.
    const superseded = (this.store.scene(sceneId).prose?.body ?? '') !== draft;
    let finalExtraction = extraction;
    let fixed: string[] = [];
    if (!superseded) {
      beforePolish?.();
      if (styled && styled.prose !== draft) this.store.saveProse(sceneId, styled.prose, 'generated', { status: 'draft' });
      if (styled) recordStyleReport(this.store, sceneId, styled.report);
      if (styled?.report.protected) record(this.store, {
        step: 'preserve', scenes: [sceneId], result: 'line edit', protected: styled.report.protected, reasons: [],
      });
      applyExtraction(this.store, extraction);
      // The writer fixes what its draft got wrong before the author sees it: one pass, so a
      // problem it cannot fix is reported, not looped on.
      if (opts.fix !== false) {
        const issues = mechanicalContinuity(this.p);
        fixed = draftProblems(this.p, sceneId, openBefore, issues, extraction);
        if (fixed.length && beforeWrite && unwritten) {
          fixed = await checkTestimony(this.store, this.agents, extraction, openBefore, issues, fixed, progress);
        }
      }
      if (fixed.length && !opts.linked && unwritten && this.agents.adaptive && canReconsider(this.store, sceneId, extraction, fixed)) {
        const chosen = await compareRepair(this.store, this.agents, sceneId, extraction, fixed, progress);
        finalExtraction = chosen.extraction;
        fixed = chosen.fixed;
      } else if (fixed.length && beforeWrite && this.store.repo.isRepo()) {
        // A real continuity fix remains mandatory. Preserve the pre-fix
        // text and decline to install a correction over an intervening edit.
        const unchanged = sourceCheck(this.store);
        const repair = this.store.preview();
        finalExtraction = await fixScene(repair, this.agents, sceneId, fixed, progress);
        await this.store.acceptPreview(repair, 'Repair ' + sceneId, unchanged, 'Before correcting ' + sceneId);
      } else if (fixed.length) finalExtraction = await fixScene(this.store, this.agents, sceneId, fixed, progress);
    }
    if (unwritten && !superseded) measureScene(this.store, sceneId, requested);
    if (opts.commit !== false) await this.store.commit(`Write ${sceneId} "${scene.card.title}"`);
    return { scene: sceneId, words: this.store.scene(sceneId).prose!.meta.word_count, style: superseded ? null : (styled?.report ?? null), extraction: finalExtraction, needs_decision: out.needs_decision, fixed, drafts: n, superseded };
  }

  /**
   * Write the unwritten scenes of a chapter, in order. Progress says which scene of how many
   * (`count` continues a numbering across chapters); `onText` receives each scene's prose as
   * it is written. Whatever was written is committed even if a later scene fails or the run
   * is stopped.
   */
  async writeChapter(
    chapterId: string,
    opts: { progress?: Progress; onText?: (scene: string, text: string | null) => void; count?: { done: number; total: number } } = {},
  ): Promise<WriteResult[]> {
    const ch = this.chapters().find((c) => c.id === chapterId);
    if (!ch) throw new Error(`unknown chapter "${chapterId}"`);
    const results: WriteResult[] = [];
    const todo = ch.scenes.filter((s) => !this.store.scene(s).prose);
    const total = opts.count?.total ?? todo.length;
    let done = opts.count?.done ?? 0;
    try {
      for (const sid of todo) {
        if (this.store.scene(sid).prose) continue;
        const title = this.store.scene(sid).card.title || sid;
        const where = total > 1 ? `Scene ${done + 1} of ${total} · ` : '';
        const at = { scene: sid, done, total };
        opts.progress?.('write', `${where}Writing “${title}”`, { ...at, safe: true });
        const progress: Progress = (stage, detail) => opts.progress?.(stage, `${where}${stage === 'write' ? `Writing “${title}”` : (detail ?? '')}`, at);
        try {
          const pair = this.agents.adaptive && safeToDraftPair(this.store, sid, opts.count ? this.store.order() : todo);
          if (pair) {
            const chosen = await draftTogether(this.store, this.agents, pair, progress,
              (copy, id, audience) => new Pipeline(copy, this.agents).writeScene(id, { progress, commit: false, linked: { audience } }));
            results.push(...chosen);
            done += chosen.length;
            continue;
          }
          results.push(await this.writeScene(sid, { progress, commit: false, onText: opts.onText ? (t) => opts.onText!(sid, t) : undefined }));
        } catch (e) {
          // Say how far it got: the scenes before this one are written and kept.
          if (total > 1 && !(e as { stopped?: boolean }).stopped) (e as Error).message = `Wrote ${done} of ${total} scenes, then stopped at “${title}”: ${(e as Error).message}`;
          throw e;
        } finally {
          opts.onText?.(sid, null);
        }
        done++;
      }
    } finally {
      await this.store.commit(`Write chapter ${ch.title || chapterId}`);
    }
    if (sceneOrder(this.p).every((s) => this.store.scene(s).prose)) this.advance('complete');
    return results;
  }

  /** Write every unwritten scene in the book, chapter by chapter, counting across the whole run. */
  async writeAll(opts: { progress?: Progress; onText?: (scene: string, text: string | null) => void } = {}): Promise<WriteResult[]> {
    const total = sceneOrder(this.p).filter((s) => !this.store.scene(s).prose).length;
    const out: WriteResult[] = [];
    for (const ch of this.chapters()) {
      if (ch.scenes.every((s) => this.store.scene(s).prose)) continue;
      out.push(...(await this.writeChapter(ch.id, { ...opts, count: { done: out.length, total } })));
    }
    if (out.length) await closeReading(this.store, this.agents, opts.progress ?? (() => undefined));
    return out;
  }

  /** Regenerate prose: 'fresh' rewrites from the card; 'minimal' changes only what the card change needs. */
  async regenerate(
    sceneId: string,
    mode: 'fresh' | 'minimal',
    change = 'The scene card was edited.',
    opts: { progress?: Progress; onText?: (text: string) => void } = {},
  ): Promise<{ before: string; after: string }> {
    const s = this.store.scene(sceneId);
    const before = s.prose?.body ?? '';
    if (mode === 'fresh' || !s.prose) {
      await this.writeScene(sceneId, opts);
      return { before, after: this.store.scene(sceneId).prose!.body };
    }
    const ok = canGenerate(s);
    if (!ok.ok && sceneSync(s).state !== 'conflict') throw new Error(ok.reason);
    const oldCard = (await this.committedCard(sceneId)) ?? s.card;
    const voices = s.card.characters.filter((c) => this.p.characters.has(c)).map((c) => ({ character: c, name: this.p.characters.get(c)!.bio.name, voice: this.p.characters.get(c)!.voice }));
    opts.progress?.('rewrite', `Changing only what the new plan needs in “${s.card.title || sceneId}”`, { scene: sceneId });
    const out = await this.agents.reviseProse({ intent: this.p.intent, change, old_card: oldCard, new_card: s.card, old_prose: before, voices });
    return { before, after: out.prose };
  }

  /**
   * The card the current prose was written against: the version in history whose hash is
   * the prose's `generated_from`. HEAD is not reliable, because the edited card may already
   * have been committed (by a checkpoint, or any later commit) before regenerating.
   */
  private async committedCard(sceneId: string): Promise<SceneCard | null> {
    const rel = paths.card(sceneId);
    const want = this.store.scene(sceneId).prose?.meta.generated_from ?? null;
    let head: SceneCard | null = null;
    for (const hash of await this.store.repo.history(rel, 50)) {
      const text = await this.store.repo.readAt(hash, rel).catch(() => null);
      if (!text) continue;
      const r = SceneCard.safeParse(fromYaml(text));
      if (!r.success) continue;
      head ??= r.data;
      if (!want || cardHash(r.data) === want) return r.data;
    }
    return head;
  }

  async acceptProse(sceneId: string, prose: string) {
    this.store.saveProse(sceneId, prose, 'generated');
    const ex = await runExtraction(this.store, this.agents, sceneId);
    applyExtraction(this.store, ex);
    await this.store.commit(`Revise prose of ${sceneId}`);
    return ex;
  }

  approve(sceneIds: string[]) {
    for (const id of sceneIds) this.store.setSceneStatus(id, { status: 'approved' });
  }

  // ---------------------------------------------------------------- prose edits flowing back

  /**
   * After the author edits prose: extract, and report whether the edit changed graph-level
   * facts. Presentation-only edits are reconciled immediately. Graph-level ones are held
   * for the author ("your edit changed these facts") before a ripple runs.
   */
  async reconcileProseEdit(sceneId: string): Promise<{ presentationOnly: boolean; extraction: ExtractionResult }> {
    const ex = await runExtraction(this.store, this.agents, sceneId);
    if (!ex.diff.graphLevel) {
      applyExtraction(this.store, ex);
      // Only the prose side is reconciled. If the card had moved too, the scene stays
      // card_ahead: the prose still needs to follow the card.
      const s = this.store.scene(sceneId);
      if (sceneSync(s).state === 'prose_ahead') this.store.markInSync(sceneId);
      await this.store.commit(`Edit prose of ${sceneId} (wording only)`);
      return { presentationOnly: true, extraction: ex };
    }
    this.proposals.set(`extract-${sceneId}`, ex);
    return { presentationOnly: false, extraction: ex };
  }

  /** Accept the facts an edit established: the card is updated to match, and the card change is returned for a ripple. */
  acceptProseFacts(sceneId: string) {
    const ex = this.proposals.get<ExtractionResult>(`extract-${sceneId}`);
    if (!ex) throw new Error(`no pending extraction for ${sceneId}`);
    const before = structuredClone(this.store.scene(sceneId).card);
    applyExtraction(this.store, ex, { adoptCard: true });
    this.proposals.delete(`extract-${sceneId}`);
    return { kind: 'card' as const, scene: sceneId, before, after: this.store.scene(sceneId).card };
  }

  // ---------------------------------------------------------------- helpers

  private freeId(base: string, taken: (id: string) => boolean): string {
    if (!taken(base)) return base;
    for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
  }
}

function uniqBy<T>(xs: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)));
}

/** A structure alternative with its scene counts brought inside the book's scene budget. */
function fitAlternative(alt: StructureAlternative, targetWords: number): StructureAlternative {
  const counts = alt.acts.flatMap((a) => a.chapters.map((c) => c.scene_count));
  const fitted = fitSceneCounts(counts, targetWords);
  if (fitted === counts) return alt;
  let k = 0;
  return { ...alt, acts: alt.acts.map((a) => ({ ...a, chapters: a.chapters.map((c) => ({ ...c, scene_count: fitted[k++] })) })) };
}

/**
 * The scenes a finding points at: scene ids ("s012"), ranges ("s048–s056", "s048-s056",
 * "s048 to s056") and chapter ids, which stand for the chapter's scenes.
 */
export function scenesIn(where: string, order: string[], chapters: { id: string; scenes: string[] }[]): string[] {
  const out: string[] = [];
  const num = (id: string) => Number(/^s(\d+)/.exec(id)?.[1] ?? NaN);
  for (const m of where.matchAll(/\b(s\d{2,4})(?:\s*(?:[-–—]|to)\s*(s\d{2,4}))?\b/gi)) {
    const [a, b] = [m[1].toLowerCase(), m[2]?.toLowerCase()];
    if (!b) out.push(a);
    else out.push(...order.filter((s) => num(s) >= num(a) && num(s) <= num(b)));
  }
  for (const ch of chapters) if (new RegExp(`\\b${ch.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(where)) out.push(...ch.scenes);
  return uniq(out.filter((s) => order.includes(s)));
}

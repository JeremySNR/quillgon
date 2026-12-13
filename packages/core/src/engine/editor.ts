import path from 'node:path';
import fs from 'node:fs';
import { saveReadingPanel } from '../quality/reading-panel.js';
import { randomUUID } from 'node:crypto';
import type { AgentSuite } from '../agents/contracts.js';
import {
  DirectionsOutput, EditorialCheck, EditorialLetter, EditorOptions, PortraitOutput, Redraft,
  type Intervention,
} from '../agents/editor.js';
import { Composition } from '../schemas/index.js';
import { compositionInput, compositionSource, editingReference, pointOfView } from '../craft.js';
import { loadProject, sceneOrder, type Project, type SceneEntry } from '../project.js';
import { latestReaderReport, readerPagesHash } from '../quality/reader.js';
import { analyseImpact, type Impact } from '../impact.js';
import { obligationIssues } from '../obligations.js';
import { mechanicalContinuity } from '../quality/continuity.js';
import { PROOF_WORD_LIMIT } from '../quality/proof.js';
import type { GraphStore } from '../store.js';
import { sceneSync } from '../sync.js';
import { clip, tail } from '../scope.js';
import { styleRules } from '../style-sheet.js';
import { hashValue, wordCount } from '../util.js';
import { applyExtraction, runExtraction, type ExtractionResult } from './extraction.js';
import { checkKnowledge, knowledgeQuestions } from './knowledge.js';
import { applyPassages, planPassages, type PassageChange } from './passages.js';
import { Proposals } from './pipeline.js';
import { runStylePasses, type Progress } from './style-passes.js';

const KEY = 'second-draft';

interface DraftChange {
  scene: string;
  before: string;
  after: Redraft;
  extraction: ExtractionResult;
  impacts: Impact[];
}

export interface EditorialPreview {
  id: string;
  selected: number[];
  notes: string;
  edits: DraftChange[];
  warnings: string[];
  blockers: string[];
  review: EditorialCheck;
}

export interface EditorialSession {
  id: string;
  source: string;
  options: EditorOptions;
  letter: EditorialLetter;
  passages?: PassageChange[];
  preview?: EditorialPreview;
  spent: number;
}

// Include prose and locks, cast states, story links, author intent and writing settings.
// Cost logs and reader reports change during a review and are not manuscript content.
export function editorialSource(p: Project) {
  return hashValue({
    book: { ...p.book, health: undefined }, intent: p.intent, structure: p.structure, timeline: p.timeline, locations: p.locations,
    facts: p.factGlossary, style: [p.style.sheet, p.style.bannedRaw, p.style.samples, p.style.reference],
    scenes: Object.fromEntries(p.scenes), characters: Object.fromEntries(p.characters), threads: Object.fromEntries(p.threads),
    obligations: Object.fromEntries(p.obligations), plotPoints: Object.fromEntries(p.plotPoints),
  });
}

export function editable(s: SceneEntry) {
  return s.card.lock === 'none' && s.card.status !== 'locked' && s.prose?.meta.status !== 'locked' && sceneSync(s).state === 'in_sync';
}

const normal = (s: string) => s.normalize('NFC').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
export const contains = (body: string, quote: string) => !!normal(quote) && normal(body).includes(normal(quote));

/** Readers sometimes wrap narration in quotation marks. Resolve that once
 * against the source. Keep any marks that actually belong to the passage. */
export function sourceQuote(body: string, quote: string): string | undefined {
  if (contains(body, quote)) return quote;
  const pair = quote.slice(0, 1) + quote.slice(-1);
  if (!['“”', '‘’', '""', "''", '«»', '「」', '『』', '„“'].includes(pair)) return;
  const inner = quote.slice(1, -1).trim();
  if (contains(body, inner)) return inner;
}

/** A fabricated citation, duplicate target, forbidden change or bad scene ID cannot
 * silently turn part of an intervention into a different assignment. */
export function validateLetter(p: Project, options: EditorOptions, value: EditorialLetter) {
  const letter = EditorialLetter.parse(value);
  const order = new Set(sceneOrder(p));
  const used = new Set<string>();
  const decisions = [...letter.decisions];
  const proposals = letter.proposals.filter((proposal) => {
    const group = new Set<string>();
    for (const change of proposal.changes) {
      const s = p.scenes.get(change.scene);
      const problem = !s || !order.has(change.scene) || !editable(s) ? 'scene unavailable, locked or out of sync'
        : group.has(change.scene) || used.has(change.scene) ? 'scene assigned more than once'
        : !contains(s.prose!.body, change.evidence) || !contains(s.prose!.body, change.keep) ? 'quotation missing from source'
        : used.size + group.size >= options.maxScenes ? 'scene limit reached' : null;
      if (problem) {
        decisions.push(`Skipped “${proposal.title}” (${change.scene}): ${problem}.`);
        return false;
      }
      group.add(change.scene);
    }
    for (const id of group) used.add(id);
    return true;
  });
  const repetitions = options.repetitions ? letter.repetitions.filter((r) => new Set(r.scenes).size > 1 && r.scenes.every((id) => order.has(id))) : [];
  return { ...letter, decisions, proposals, repetitions };
}

function contextFor(p: Project, id: string, changes: DraftChange[]) {
  const ids = sceneOrder(p);
  const index = ids.indexOf(id);
  const scene = p.scenes.get(id)!;
  const prev = p.scenes.get(ids[index - 1])?.prose?.body;
  const next = p.scenes.get(ids[index + 1])?.prose?.body;
  const cast = scene.card.characters.map((c) => p.characters.get(c)).filter((c) => !!c);
  const involved = new Set([...scene.card.reveals, ...scene.card.mentions.map((m) => m.fact)]);
  const relevant = p.factGlossary.facts.filter((f) => involved.has(f.id)).map((f) => f.statement);
  return [
    '## Story in order (respect the actual pages if the outline is stale)',
    ...ids.map((sid) => `${sid} ${clip(p.scenes.get(sid)!.card.outcome, 350)}`),
    '## People and voices',
    ...cast.map((c) => `${c.bio.name}. ${c.bio.role} ${c.voice.speech_patterns.slice(0, 2).join(' ')}`),
    pointOfView(p, scene.card.pov),
    ...relevant,
    prev && `## Page before\n${tail(prev, 350)}`,
    next && `## Page after\n${clip(next, 1400)}`,
    ...changes.map((c) => `## Already revised in ${c.scene}\n${c.after.summary}\n${c.extraction.output.timeline.map((e) => e.description).join(' ')}`),
  ].filter(Boolean).join('\n');
}

function stage(store: GraphStore, scene: string, after: Redraft, session: EditorialSession) {
  const s = store.scene(scene);
  if (!editable(s)) throw new Error(`${scene} cannot be edited. Check its lock and sync state.`);
  // Keep graph identifiers, actors, world facts, author locks and obligations out of model control.
  if (session.options.pass) {
    const changes = session.passages ?? [];
    const source = { id: scene, title: s.card.title, prose: s.prose!.body.trim(), editable: true };
    if (!changes.some((e) => e.scene === scene) || applyPassages(source, changes) !== after.prose) {
      throw new Error('The preview does not match the proposed passages');
    }
  } else {
    store.saveCard({ ...s.card, purpose: after.purpose, beats: after.beats, outcome: after.outcome });
  }
  store.saveProse(scene, after.prose, 'generated');
}

function safetyChecks(before: GraphStore, draft: GraphStore, edits: DraftChange[], proposals: Intervention[], review: EditorialCheck) {
  const warnings = checkKnowledge(before.project, draft, edits, review);
  const blockers: string[] = [];
  const problems = new Set(before.errors().map((i) => hashValue(i)));
  for (const error of draft.errors()) if (!problems.has(hashValue(error))) blockers.push(`${error.file} ${error.message}`);
  const issues = (p: Project) => [...mechanicalContinuity(p), ...obligationIssues(p)];
  const existing = new Set(issues(before.project).map((i) => i.message));
  for (const issue of issues(draft.project)) {
    if (existing.has(issue.message)) continue;
    (issue.severity === 'high' ? blockers : warnings).push(issue.message);
  }
  for (const e of edits) {
    const task = proposals.flatMap((p) => p.changes).find((t) => t.scene === e.scene);
    if (!task || !contains(e.after.prose, task.keep)) blockers.push(`${e.scene} lost a protected line.`);
    const ratio = wordCount(e.after.prose) / Math.max(1, wordCount(e.before));
    if (ratio < .5 || ratio > 1.6) blockers.push(`${e.scene} changed length by more than the preview allows.`);
    if (normal(e.before) === normal(e.after.prose)) warnings.push(`${e.scene} was unchanged.`);
    for (const origin of e.extraction.origins ?? []) {
      const name = draft.project.characters.get(origin.character)?.bio.name ?? origin.character;
      const statement = draft.project.factGlossary.facts.find((f) => f.id === origin.fact)?.statement ?? origin.fact;
      warnings.push(`${e.scene} · Check that ${name} originates this information. ${statement}`);
    }
    for (const impact of e.impacts) {
      if (impact.hop === 1 && !edits.some((other) => other.scene === impact.scene)) {
        warnings.push(`${impact.scene} depends on ${e.scene}. ${impact.reasons.join(' ')}`);
      }
    }
    const old = before.scene(e.scene).facts?.obligations ?? [];
    for (const o of old) {
      if (o.action === 'paid' && !e.extraction.output.obligations.some((v) => v.id === o.id && v.action === 'paid')) {
        warnings.push(`${e.scene} may no longer pay off “${o.id}”.`);
      }
    }
    for (const message of e.extraction.unattributed ?? []) warnings.push(`${e.scene} · ${message}`);
    for (const c of e.extraction.output.contradictions) {
      if (!c.field.startsWith('deltas')) warnings.push(`${e.scene} (${c.field}) ${c.prose_says}`);
    }
  }
  return { warnings, blockers };
}

export class NovelEditor {
  private readonly proposals: Proposals;
  constructor(private store: GraphStore, private agents: AgentSuite) {
    this.proposals = new Proposals(store.dir);
  }

  private working = false;

  private async exclusively<T>(work: () => Promise<T>) {
    if (this.working) throw new Error('An editorial review is already running');
    this.working = true;
    try {
      return await work();
    } finally {
      this.working = false;
    }
  }

  private limited<T>(budget: number, work: () => Promise<T>, reserve: (delta: number) => void) {
    return this.exclusively(() => this.agents.withBudget ? this.agents.withBudget(budget, work, reserve) : work());
  }

  private get tasks() {
    if (this.store.book.kind !== 'novel') throw new Error('Developmental editing is available for novels only');
    if (!this.agents.editorial) throw new Error('These models do not provide a fiction editor');
    return this.agents.editorial;
  }

  private assertSource(stamp: string) {
    if (this.store.book.kind !== 'novel' || editorialSource(this.store.project) !== stamp || editorialSource(loadProject(this.store.dir).project) !== stamp)
      throw new Error('The manuscript or settings changed. Reload and plan a new second draft.');
  }

  current() {
    return this.proposals.get<EditorialSession>(KEY);
  }

  private session(id: string) {
    const session = this.current();
    if (!session || session.id !== id) throw new Error('This editorial letter is no longer current');
    return session;
  }

  discard(id: string) {
    if (this.working) throw new Error('Finish or stop the preview before discarding');
    this.session(id);
    this.proposals.delete(KEY);
  }

  async plan(settings: Partial<EditorOptions> = {}, progress?: Progress): Promise<EditorialSession> {
    const tasks = this.tasks;
    const options = EditorOptions.parse(settings);
    const p = this.store.project;
    const scenes = this.store.order().map((id) => {
      const s = this.store.scene(id);
      return { id, title: s.card.title, prose: s.prose?.body.trim() ?? '', editable: editable(s) };
    });
    if (!scenes.length || scenes.some((s) => !s.prose)) throw new Error('Finish drafting every scene before planning a second draft');
    if (!scenes.some((s) => s.editable)) throw new Error('All scenes are locked or out of sync');
    if (scenes.reduce((n, s) => n + wordCount(s.prose), 0) > PROOF_WORD_LIMIT) throw new Error('Manuscript exceeds the whole-book reading limit');
    const source = editorialSource(p);
    this.assertSource(source);
    if (this.current()) throw new Error('Review or discard the existing letter first.');
    progress?.('editor', 'Reading the complete manuscript and tracing missed opportunities');
    let spent = 0;
    const reader = latestReaderReport(this.store);
    const reactions = reader?.mode === 'prose' && reader.manuscriptHash === readerPagesHash(p)
      ? clip([
          reader.verdict?.strongest, reader.verdict?.weakest, reader.verdict?.ending,
          ...reader.log.filter((s) => s.dipped || s.would_cut).map((s) => `${s.scene} ${s.dipped ?? ''} ${s.would_cut ?? ''}`),
        ].filter(Boolean).join('\n'), 4500)
      : undefined;
    // An external reading is useful only if the pages it describes still match.
    if (options.pass === 'resistance' && !options.focus) {
      const objection = reader?.mode === 'prose' && reader.manuscriptHash === readerPagesHash(p) && reader.verdict?.weakest;
      if (!objection) throw new Error('Describe the decision you want to test or run a new manuscript reading first');
      options.focus = clip(objection, 2000);
    }
    const input = { options, scenes, reactions, voice: editingReference(p, 2000) };
    const result = await this.limited(options.budgetUSD, async () => options.pass
      ? planPassages(input, tasks, progress)
      : { letter: await tasks.letter(input), passages: undefined }, (delta) => { spent += delta; });
    const letter = validateLetter(p, options, result.letter);
    this.assertSource(source);
    if (this.current()) throw new Error('A newer editorial review has started');
    const session = { id: randomUUID(), source, options, letter, spent, ...(result.passages && { passages: result.passages }) };
    this.proposals.set(KEY, session);
    return session;
  }

  async preview(id: string, selected: number[], notes = '', progress?: Progress): Promise<EditorialSession> {
    const session = this.session(id);
    // Persist each reservation before dispatch so a cancelled, failed or interrupted
    // preview cannot reset this letter's allowance. An unmetered failure keeps its hold.
    return this.limited(session.options.budgetUSD - session.spent, () => this.build(session, selected, notes, progress), (delta) => {
      const latest = this.session(id);
      if (delta > 0 && latest.spent + delta > latest.options.budgetUSD) throw new Error('Editorial budget exhausted');
      latest.spent += delta;
      session.spent = latest.spent;
      this.proposals.set(KEY, latest);
    });
  }

  private async build(session: EditorialSession, selected: number[], notes: string, progress?: Progress) {
    const { id } = session;
    const tasks = this.tasks;
    this.assertSource(session.source);
    if (!Array.isArray(selected) || !selected.length || selected.some((i) => !Number.isInteger(i) || !session.letter.proposals[i]) || new Set(selected).size !== selected.length)
      throw new Error('Choose one or more interventions from this letter');
    if (typeof notes !== 'string' || notes.length > 3000) throw new Error('Editorial notes must fit in 3,000 characters');
    if (session.options.pass && notes.trim()) throw new Error('For passage edits, give instructions when planning the changes');
    const proposals = selected.map((i) => session.letter.proposals[i]);
    const targets = new Map(proposals.flatMap((v) => v.changes.map((c) => [c.scene, v] as const)));
    const ids = this.store.order().filter((sid) => targets.has(sid));
    if (ids.length > session.options.maxScenes || ids.length !== targets.size) throw new Error('Invalid scene selection');
    const scratch = this.store.preview();
    const edits: DraftChange[] = [];
    const instruction = [session.options.focus, notes].filter(Boolean).join('\n');
    for (const scene of ids) {
      const assignment = targets.get(scene)!;
      const task = assignment.changes.find((c) => c.scene === scene)!;
      const s = scratch.scene(scene);
      const before = s.prose!.body;
      const at = { scene, done: edits.length, total: ids.length };
      progress?.('editor', `${session.options.pass ? 'Checking passages in' : 'Rewriting'} ${scene} · ${s.card.title}`, { ...at, safe: true });
      let after: Redraft;
      if (session.options.pass) {
        const prose = applyPassages({ id: scene, title: s.card.title, prose: before.trim(), editable: editable(s) }, session.passages ?? []);
        // No prose generation, style repairs or changes to the scene card on this path.
        after = {
          prose, summary: task.change, purpose: s.card.purpose || s.card.title || scene,
          outcome: s.card.outcome || 'Unchanged', beats: s.card.beats.length ? s.card.beats.slice(0, 8) : ['Unchanged'],
        };
      } else {
        after = Redraft.parse(await tasks.redraft({
          card: s.card, prose: before, words: wordCount(before), assignment, notes: instruction,
          context: contextFor(scratch.project, scene, edits),
          style: [...styleRules(scratch.project, { forWriter: true }), editingReference(scratch.project, 2500)].join('\n'),
        }));
        // The line judge is only asked about wording within the new version.
        const polished = await runStylePasses(scratch, this.agents, scene, after.prose, (step, detail) => progress?.(step, detail, at));
        if (contains(polished.prose, task.keep)) after.prose = polished.prose;
      }
      stage(scratch, scene, after, session);
      progress?.('extract', `Checking what changed in ${scene}`, at);
      const extraction = await runExtraction(scratch, this.agents, scene);
      applyExtraction(scratch, extraction);
      // The original plan is preserved except for the approved story changes. Use the
      // extractor's reading of what was actually revealed to trace possible ripples.
      const impacts = analyseImpact(this.store.project, {
        kind: 'card', scene, before: this.store.scene(scene).card, after: extraction.proposedCard,
      }, null, { similarity: false }).impacts.filter((i) => i.scene !== scene);
      edits.push({ scene, before, after, extraction, impacts });
    }
    const knowledge = knowledgeQuestions(this.store.project, scratch.project, edits);
    const sources = new Set(knowledge.flatMap((q) => q.sources));
    progress?.('editor', 'Checking linked changes and their consequences', { done: edits.length, total: ids.length, safe: true });
    const manuscript = scratch.order().map((sid) => {
      const s = scratch.scene(sid);
      // Compare both versions in full for edited scenes. Check joins and downstream
      // consequences against the other scenes without resending the whole novel.
      const text = s.prose!.body;
      const context = [clip(text, 340), s.card.outcome, tail(text, 85)].join('\n');
      return `## ${sid}\n${targets.has(sid) || sources.has(sid) ? text : context}`;
    }).join('\n\n');
    const review = EditorialCheck.parse(await tasks.assess({ knowledge, proposals, notes: instruction, manuscript, originals: edits.map((e) => ({ scene: e.scene, prose: e.before })) }));
    this.assertSource(session.source);
    if (this.session(id).preview?.id !== session.preview?.id) throw new Error('A newer preview is already available');
    const { warnings, blockers } = safetyChecks(this.store, scratch, edits, proposals, review);
    session.preview = { id: randomUUID(), selected, notes, edits, warnings, blockers, review };
    this.proposals.set(KEY, session);
    return session;
  }

  exportPanel(id: string, previewId: string, destination?: string) {
    const session = this.session(id);
    this.assertSource(session.source);
    const preview = session.preview;
    if (!preview || preview.id !== previewId || preview.blockers.length) throw new Error('Review a complete, unblocked preview first');
    const order = this.store.order();
    const targets = new Set(preview.edits.map((e) => e.scene));
    const context = (sid: string) => sid && !targets.has(sid) ? this.store.scene(sid).prose?.body : undefined;
    const pages = preview.edits.map((e) => {
      const i = order.indexOf(e.scene);
      const before = context(order[i - 1]), after = context(order[i + 1]);
      return {
        heading: `Scene ${i + 1} · ${this.store.scene(e.scene).card.title}`, original: e.before, revision: e.after.prose,
        contextBefore: before ? tail(before, 180) : undefined,
        contextAfter: after ? clip(after, 900) : undefined,
      };
    });
    const dir = destination ?? path.join(this.store.dir, 'export', `reading-${preview.id}`);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const objectives = preview.selected.map((i) => session.letter.proposals[i].solution);
    saveReadingPanel(dir, pages, [...objectives, session.options.focus, preview.notes].filter(Boolean));
    return { dir };
  }

  async accept(id: string, previewId: string, acknowledge = false) {
    return this.exclusively(() => this.publish(id, previewId, acknowledge));
  }

  private async publish(id: string, previewId: string, acknowledge: boolean) {
    const session = this.session(id);
    const preview = session.preview;
    if (!preview || preview.id !== previewId) throw new Error('Review the latest preview first');
    const check = () => {
      this.assertSource(session.source);
      if (this.session(id).preview?.id !== previewId) throw new Error('This preview has been replaced');
    };
    check();
    const group = preview.selected.map((i) => session.letter.proposals[i]);
    const approved = new Set(group.flatMap((p) => p.changes.map((e) => e.scene)));
    const scratch = this.store.preview();
    for (const change of preview.edits) {
      if (!approved.delete(change.scene) || change.scene !== change.extraction.scene || change.before !== scratch.scene(change.scene).prose?.body)
        throw new Error('The preview no longer matches the selected scenes');
      stage(scratch, change.scene, Redraft.parse(change.after), session);
      applyExtraction(scratch, change.extraction);
    }
    if (approved.size) throw new Error('Incomplete linked edit');
    const { blockers, warnings } = safetyChecks(this.store, scratch, preview.edits, group, EditorialCheck.parse(preview.review));
    if (blockers.length) throw new Error(blockers.join('\n'));
    if ((warnings.length || preview.review.conflicts.length) && !acknowledge) throw new Error('Review and acknowledge the consistency warnings before accepting');
    const scenes = preview.edits.map((e) => e.scene);
    const commit = await this.store.acceptPreview(scratch, `Second draft: ${scenes.join(', ')}`, check);
    this.proposals.delete(KEY);
    return { scenes, commit };
  }

  /** One proposal only. The author chooses whether to enable it in writing settings. */
  async compose() {
    const tasks = this.tasks;
    const input = compositionInput(this.store.project);
    if (!input.scenes.length || this.store.project.structure.acts.some((a) => a.chapters.some((c) => !c.scenes.length && c.planned_scenes))) {
      throw new Error('Plan all the scenes before suggesting a narrative voice and scene notes');
    }
    const source = hashValue(input);
    const suggestion = Composition.parse(await this.exclusively(() => tasks.composition(input)));
    if (source !== compositionSource(this.store.project) || source !== compositionSource(loadProject(this.store.dir).project)) {
      throw new Error('The plan changed while the editor was reading it. Generate fresh notes.');
    }
    const ids = new Set(input.scenes.map((s) => s.id));
    if (!suggestion.notes.every((n) => ids.delete(n.scene)) || ids.size) throw new Error('The scene notes did not match the plan');
    const result = { ...suggestion, source };
    this.proposals.set('composition', result);
    return result;
  }

  suggestedComposition() {
    const suggestion = this.proposals.get<Awaited<ReturnType<NovelEditor['compose']>>>('composition');
    if (!suggestion) throw new Error('Suggest a narrative voice and scene notes first');
    if (this.store.book.kind !== 'novel' || suggestion.source !== compositionSource(this.store.project) ||
        suggestion.source !== compositionSource(loadProject(this.store.dir).project)) {
      throw new Error('The plan has changed. Generate fresh notes.');
    }
    return suggestion;
  }

  async portraits() {
    const tasks = this.tasks;
    const cast = [...this.store.project.characters.values()].map((c) => c.bio);
    if (!cast.length) throw new Error('Choose a cast before creating portraits');
    const { portraits } = PortraitOutput.parse(await tasks.portraits({ cast }));
    const ids = new Set(cast.map((c) => c.id));
    if (portraits.some((v) => !ids.delete(v.character)) || ids.size) throw new Error('Portraits did not match the cast');
    return portraits;
  }

  async directions() {
    const tasks = this.tasks;
    const p = this.store.project;
    const opening = p.scenes.get(this.store.order()[0])?.card;
    if (!opening) throw new Error('Plan an opening scene before trying voices');
    const out = await tasks.directions({
      opening,
      cast: [...p.characters.values()].map((c) => ({ name: c.bio.name, role: c.bio.role })),
      style: styleRules(p, { forWriter: true }).join('\n'),
      viewpoint: `${p.book.pov_mode} • ${p.book.tense} tense`,
    });
    return DirectionsOutput.parse(out).choices;
  }
}

import { randomInt, randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import type { AgentSuite } from '../agents/contracts.js';
import { Redraft } from '../agents/editor.js';
import { ActionReading, type ActionQuestion, BookChoice, ReshapeOptions, ReshapePlan, StructuralReading } from '../agents/novel.js';
import type { GraphStore } from '../store.js';
import { hashValue, wordCount } from '../util.js';
import { PROOF_WORD_LIMIT } from '../quality/proof.js';
import { saveWholeBookPanel } from '../quality/reading-panel.js';
import { contains, editable, editorialSource, sourceQuote } from './editor.js';
import { assertNovelSource } from './discovery.js';
import { type EndingSelection, finalPages, shorterEnding, stoppingPoints } from './ending.js';
import { extractInput } from './extraction.js';
import { knowledgeQuestions } from './knowledge.js';
import { Proposals } from './pipeline.js';
import { carryScene, reshapedScenes, stagePlan } from './reshape-plan.js';
import {
  assignment, readingCopy, safety, stageReading, stageText, structuralBrief, storyDuties, wordTotal, type StructuralPage,
} from './reshape-reading.js';
import { runStylePasses, type Progress } from './style-passes.js';

const KEY = 'structural-draft';
const ENDING_WARNING = 'Check that the closing scene plan and any promised answers still match the shorter ending.';

interface Reading extends BookChoice {
  first: 'original' | 'alternative';
  vote: 'original' | 'alternative' | 'tie';
}
interface Work {
  notes: string;
  pages: StructuralPage[];
  from?: string;
}
export interface StructuralPreview extends Work {
  id: string;
  review: StructuralReading;
  questions?: ActionQuestion[];
  inspection?: ActionReading;
  blockers: string[];
  warnings: string[];
  originalWords: number;
  words: number;
  readings: Reading[];
}
export interface StructuralSession {
  id: string;
  source: string;
  options: ReshapeOptions;
  spent: number;
  plan?: ReshapePlan;
  ending?: EndingSelection;
  outline?: { chapter: string; title: string; scenes: string[] }[];
  work?: Work;
  preview?: StructuralPreview;
}

function assertComplete(store: GraphStore) {
  if (store.book.kind !== 'novel') throw new Error('Structural revision is for novels only');
  const chapters = store.project.structure.acts.flatMap((a) => a.chapters);
  const order = store.order();
  if (store.errors().length) throw new Error('Resolve the book’s reference and file errors before structural editing');
  if (!order.length || chapters.some((c) => !c.scenes.length) || order.some((id) => !store.scene(id).prose?.body.trim())) {
    throw new Error('Finish drafting every chapter before requesting a structural alternative');
  }
  if (wordTotal(store.project) > PROOF_WORD_LIMIT) throw new Error('Manuscript exceeds the whole-book reading limit');
  if (order.some((id) => store.sceneSync(id).state !== 'in_sync')) throw new Error('Reconcile scene plans and prose before changing the order');
}

function previewId(s: StructuralSession, { notes, pages, review, inspection }: Omit<StructuralPreview, 'id'>) {
  return hashValue({ source: s.source, plan: s.plan, options: s.options, ending: s.ending, notes, pages, review, ...(inspection && { inspection }) });
}

/** One structural hypothesis at a time. A draft is never installed automatically. */
export class NovelReshaper {
  private proposals: Proposals;
  private busy = false;

  constructor(private store: GraphStore, private agents: AgentSuite) {
    this.proposals = new Proposals(store.dir);
  }

  private get tasks() {
    if (!this.agents.novel) throw new Error('These models do not support structural revision');
    return this.agents.novel;
  }

  current() {
    return this.proposals.get<StructuralSession>(KEY);
  }

  private get(id: string) {
    const s = this.current();
    if (!s || s.id !== id) throw new Error('This structural proposal is no longer current');
    return s;
  }

  private assert(s: StructuralSession) {
    assertNovelSource(this.store, s.source);
    if (hashValue(this.get(s.id)) !== hashValue(s)) throw new Error('The structural proposal has changed. Reload before continuing.');
  }

  discard(id: string) {
    if (this.busy) throw new Error('Stop the current run before discarding it');
    this.get(id);
    this.proposals.delete(KEY);
  }

  /** Hold the full estimated allowance before each attempt. A stopped or failed
   * request keeps its hold when usage is unknown, even across process restarts. */
  private async run(s: StructuralSession, fn: () => Promise<void>) {
    if (this.busy) throw new Error('A structural revision is already running');
    this.assert(s);
    const remaining = s.options.budgetUSD - s.spent;
    if (!Number.isFinite(remaining) || remaining <= 0) throw new Error('No structural budget remaining');
    this.busy = true;
    try {
      if (this.agents.withBudget) {
        await this.agents.withBudget(remaining, fn, (delta) => {
          const latest = this.get(s.id);
          if (latest.spent !== s.spent || !Number.isFinite(delta) || latest.spent + delta > s.options.budgetUSD + 1e-9) {
            throw new Error('Structural spending limit reached or changed');
          }
          s.spent = latest.spent = Math.max(0, latest.spent + delta);
          this.proposals.set(KEY, latest);
        });
      } else await fn();
      return s;
    } finally {
      this.busy = false;
    }
  }

  endings() {
    assertComplete(this.store);
    const source = editorialSource(this.store.project);
    assertNovelSource(this.store, source);
    return stoppingPoints(this.store, source);
  }

  /** The author can prepare an exact cut locally, then decide whether to
   * spend anything on extraction and a new reading. */
  endHere(choice: EndingSelection, budgetUSD = 3) {
    assertComplete(this.store);
    if (this.busy || this.current()) throw new Error('Finish or discard the existing structural proposal first');
    const source = editorialSource(this.store.project);
    assertNovelSource(this.store, source);
    const { plan, selection } = shorterEnding(this.store, source, choice);
    const options = ReshapeOptions.parse({ maxScenes: 1, polish: false, budgetUSD });
    const s: StructuralSession = { id: randomUUID(), source, plan, spent: 0, options, ending: selection };
    stagePlan(this.store, plan, options, s.id);
    this.proposals.set(KEY, s);
    return s;
  }

  private exactEnding(s: StructuralSession) {
    if (!s.ending) return;
    const { plan, after } = shorterEnding(this.store, s.source, s.ending);
    if (hashValue(plan) !== hashValue(s.plan) || s.options.polish) throw new Error('The ending proposal has changed');
    return after;
  }

  async plan(options: Partial<ReshapeOptions> = {}, progress?: Progress) {
    assertComplete(this.store);
    if (this.busy || this.current()) throw new Error('Finish or discard the existing structural proposal first');
    const s: StructuralSession = {
      id: randomUUID(), source: editorialSource(this.store.project), spent: 0, options: ReshapeOptions.parse(options),
    };
    assertNovelSource(this.store, s.source);
    this.proposals.set(KEY, s);
    return this.resumePlan(s.id, progress);
  }

  async resumePlan(id: string, progress?: Progress) {
    const s = this.get(id);
    if (s.plan) throw new Error('A structural plan is already available');
    return this.run(s, async () => {
      const p = this.store.project;
      const places = this.store.places();
      const scenes = this.store.order().map((sid) => {
        const entry = this.store.scene(sid);
        return { chapter: places.get(sid)!.chapter, card: entry.card, editable: editable(entry), prose: entry.prose!.body };
      });
      progress?.('editor', 'Reading the complete novel to find what could change its shape');
      const plan = ReshapePlan.parse(await this.tasks.reshape({
        brief: structuralBrief(p), focus: s.options.focus, maxScenes: s.options.maxScenes, scenes,
      }));
      this.assert(s);
      for (const q of [plan.evidence, plan.protect]) {
        q.quote = sourceQuote(p.scenes.get(q.scene)?.prose?.body ?? '', q.quote) ?? q.quote;
      }
      const alt = stagePlan(this.store, plan, s.options, s.id);
      s.plan = plan;
      s.outline = alt.draft.project.structure.acts.flatMap((a) => a.chapters.map((c) => ({ chapter: c.id, title: c.title, scenes: c.scenes })));
      this.proposals.set(KEY, s);
    });
  }

  async preview(id: string, notes = '', progress?: Progress, retry?: { from: string; previewId: string }) {
    const s = this.get(id);
    const plan = s.plan;
    if (!plan || !reshapedScenes(plan).size) throw new Error('No structural changes to preview');
    if (s.ending && (retry || notes)) throw new Error('An exact ending cannot be rewritten. Discard it to choose a different stopping point.');
    const exact = this.exactEnding(s);
    if (typeof notes !== 'string' || notes.length > 3000) throw new Error('Keep instructions within 3,000 characters');
    const saved = s.work?.notes === notes ? s.work : undefined;
    let partial = saved?.pages ?? [];
    const from = retry?.from ?? saved?.from;
    if (retry) {
      const { preview } = this.restore(id, retry.previewId, true);
      const n = preview.pages.findIndex((page) => page.scene === from);
      if (n < 0) throw new Error('Choose a rewritten scene from this preview');
      partial = preview.pages.slice(0, n);
    }
    return this.run(s, async () => {
      const alt = stagePlan(this.store, plan, s.options, s.id);
      const p = this.store.project;
      const focus = [s.options.focus, notes].filter(Boolean).join('\n');
      const warnings: string[] = [];
      const pages: StructuralPage[] = [];
      const total = plan.writes.length;
      for (const scene of alt.order.slice(alt.first)) {
        if (!plan.writes.some((w) => w.scene === scene)) {
          carryScene(p, alt, scene);
          continue;
        }
        const at = { scene, done: pages.length, total };
        let page = partial[pages.length];
        if (page) {
          if (page.scene !== scene) throw new Error('Incomplete structural draft. The saved order has changed.');
          stageText(alt, page);
        } else {
          progress?.('editor', exact ? 'Keeping the original pages up to the chosen line' : `Writing ${alt.draft.scene(scene).card.title}`, { ...at, safe: true });
          this.assert(s);
          let after = exact;
          if (!after) {
            const input = assignment(p, alt, scene, focus, pages);
            if (from && s.preview) {
              const earlierAttempt = s.preview.pages.find((page) => page.scene === scene);
              if (!earlierAttempt) throw new Error('Missing the earlier attempt at this scene');
              input.original = earlierAttempt.after.prose;
              input.context += '\n\nRevise the previous attempt below. Keep its strongest passages intact. Check these concerns from the last reading against the actual earlier pages. Repair any genuine conflict while preserving the assignment.\n' +
                [...s.preview.review.conflicts.map((c) => c.scene + ' · ' + c.problem), ...s.preview.review.risks].join('\n');
            }
            after = Redraft.parse(await this.tasks.rebuild(input));
            if (s.options.polish) {
              const edited = await runStylePasses(alt.draft, this.agents, scene, after.prose, (step, text) => progress?.(step, text, at));
              if (!input.keep || contains(edited.prose, input.keep)) after.prose = edited.prose;
            }
          }
          const text = { scene, after, before: alt.draft.scene(scene).prose?.body ?? '' };
          stageText(alt, text);
          progress?.('extract', `Reading back the events in ${scene}`, at);
          page = { ...text, reading: await this.agents.extract(extractInput(alt.draft, scene)) };
        }
        if (exact && hashValue(exact) !== hashValue(page.after)) throw new Error('The exact ending has changed');
        stageReading(alt, page, warnings);
        pages.push(page);
        if (pages.length > partial.length) {
          this.assert(s);
          s.work = { notes, pages: [...pages], from };
          this.proposals.set(KEY, s);
        }
      }
      if (pages.length !== total) throw new Error('An assigned scene is missing from the draft');
      if (wordTotal(alt.draft.project) > PROOF_WORD_LIMIT) throw new Error('The new draft exceeds the whole-book reading limit');
      this.assert(s);
      progress?.('editor', 'Reading the alternative from beginning to end', { done: total, total, safe: true });
      const review = StructuralReading.parse(await this.tasks.check({
        manuscript: readingCopy(alt.draft.project), obligations: storyDuties(alt.draft.project),
        knowledge: knowledgeQuestions(p, alt.draft.project, alt.changes, 'rewritten'),
        proposed: [focus, plan.proposal, ...plan.writes.map((t) => `${t.scene} · ${t.change}`)].filter(Boolean).join('\n'),
      }));
      this.assert(s);
      for (const item of review.evidence ?? []) {
        item.quote = sourceQuote(alt.draft.project.scenes.get(item.source)?.prose?.body ?? '', item.quote) ?? item.quote;
      }
      if (exact) warnings.push(ENDING_WARNING);
      const result = { notes, pages, review, from, readings: [], ...safety(p, alt, pages, review, warnings) };
      s.preview = { ...result, id: previewId(s, result) };
      delete s.work;
      this.proposals.set(KEY, s);
    });
  }

  private restore(id: string, previewIdToCheck: string, allowBlocked = false) {
    const s = this.get(id);
    this.assert(s);
    const { plan, preview } = s;
    if (s.work || !preview || !plan || preview.id !== previewIdToCheck || previewId(s, preview) !== preview.id) {
      throw new Error('Review the current complete structural preview first');
    }
    const { alt, checks } = this.reconstruct(s, preview, plan);
    if (!allowBlocked && checks.blockers.length) throw new Error(checks.blockers.join('\n'));
    return { s, preview, alt, checks };
  }

  private reconstruct(s: StructuralSession, preview: StructuralPreview, plan: ReshapePlan) {
    const alt = stagePlan(this.store, plan, s.options, s.id);
    const exact = this.exactEnding(s);
    if (exact && hashValue(exact) !== hashValue(preview.pages[0]?.after ?? null)) throw new Error('The exact ending has changed');
    const warnings: string[] = exact ? [ENDING_WARNING] : [];
    let n = 0;
    for (const scene of alt.order.slice(alt.first)) {
      if (!plan.writes.some((e) => e.scene === scene)) {
        carryScene(this.store.project, alt, scene);
        continue;
      }
      const page = preview.pages[n++];
      if (page?.scene !== scene) throw new Error('The structural preview is missing a scene');
      stageText(alt, page);
      stageReading(alt, page, warnings);
    }
    if (n !== preview.pages.length || n !== plan.writes.length) throw new Error('Unexpected pages in structural preview');
    const checks = safety(this.store.project, alt, preview.pages, StructuralReading.parse(preview.review), warnings, preview.inspection);
    return { alt, checks };
  }

  /** One independent look at the disputed actions. The full reading, the
   * source extractions and every word of both manuscripts remain unchanged. */
  async inspect(id: string, previewIdToCheck: string, progress?: Progress) {
    const { s, preview, alt, checks } = this.restore(id, previewIdToCheck, true);
    const { questions } = checks;
    if (!questions.length) throw new Error('No disputed actions are eligible for a second reading');
    const pages = [...new Set(questions.map((q) => q.scene))]
      .map((scene) => '## ' + scene + '\n' + alt.draft.scene(scene).prose!.body).join('\n\n');
    return this.run(s, async () => {
      progress?.('editor', 'Checking the disputed actions against the unchanged scenes');
      const inspection = ActionReading.parse(await this.tasks.inspect({ questions, pages }));
      this.assert(s);
      const result = { ...preview, inspection, readings: [] };
      const updated = this.reconstruct(s, result, s.plan!);
      s.preview = { ...result, ...updated.checks, id: previewId(s, result) };
      this.proposals.set(KEY, s);
    });
  }

  pages(id: string, previewId: string) {
    const { alt } = this.restore(id, previewId, true);
    return { original: readingCopy(this.store.project, true), alternative: readingCopy(alt.draft.project, true) };
  }

  exportPanel(id: string, previewId: string, destination?: string) {
    const { s, preview, alt } = this.restore(id, previewId);
    const dir = destination ?? path.join(this.store.dir, 'export', 'books-' + randomUUID());
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    saveWholeBookPanel(dir, this.store.project, alt.draft.project, [s.options.focus, s.plan!.proposal, preview.notes].filter(Boolean));
    return { dir };
  }

  async compare(id: string, previewId: string, progress?: Progress) {
    const { s, preview, alt } = this.restore(id, previewId);
    if (preview.readings.length >= 2) throw new Error('Both reading orders have already been checked');
    const books = { original: readingCopy(this.store.project, true), alternative: readingCopy(alt.draft.project, true) };
    const { original, alternative, shared } = s.ending ? finalPages(books) : { ...books, shared: undefined };
    const size = shared === undefined ? wordTotal(this.store.project) + wordTotal(alt.draft.project)
      : wordCount(shared) + wordCount(original) + wordCount(alternative);
    if (size > PROOF_WORD_LIMIT) {
      throw new Error('The pair exceeds the model reading limit. Export a private reading panel instead.');
    }
    return this.run(s, async () => {
      while (preview.readings.length < 2) {
        this.assert(s);
        const n = preview.readings.length;
        const reversed = n ? preview.readings[0].first === 'original' : !!randomInt(2);
        const a = reversed ? alternative : original, b = reversed ? original : alternative;
        progress?.('reader', `Comparing two anonymous manuscripts, order ${n + 1} of 2`, { done: n, total: 2, safe: true });
        const result = BookChoice.parse(await this.tasks.compare({ a, b, ...(shared !== undefined && { shared }) }));
        const quoteA = sourceQuote(a, result.a), quoteB = sourceQuote(b, result.b);
        if (!quoteA || !quoteB) throw new Error('The reader did not quote the correct books');
        this.assert(s);
        const first = reversed ? 'alternative' : 'original';
        const vote = result.prefer === 'tie' ? 'tie' : result.prefer === 'A' ? first : reversed ? 'original' : 'alternative';
        preview.readings.push({ ...result, a: quoteA, b: quoteB, first, vote });
        this.proposals.set(KEY, s);
      }
    });
  }

  async accept(id: string, previewId: string, acknowledge = false) {
    if (this.busy) throw new Error('Wait for the current structural run to finish');
    const { s, preview, alt, checks } = this.restore(id, previewId);
    if (!acknowledge && (checks.warnings.length || preview.review.risks.length)) throw new Error('Review and acknowledge the structural warnings first');
    this.busy = true;
    try {
      const commit = await this.store.acceptPreview(alt.draft, 'Structural draft: ' + s.plan!.proposal.slice(0, 90), () => this.assert(s));
      this.proposals.delete(KEY);
      return { commit, order: alt.order };
    } finally {
      this.busy = false;
    }
  }
}

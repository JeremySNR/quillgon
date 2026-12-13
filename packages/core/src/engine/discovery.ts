import { randomUUID } from 'node:crypto';
import type { AgentSuite } from '../agents/contracts.js';
import { Preparation, StudyOptions, TrialPages, TrialReading } from '../agents/novel.js';
import { creativeBrief, preparationBrief, preparationSource } from '../discovery.js';
import { loadProject, type Project } from '../project.js';
import { Discovery, type TurningLink } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { hashValue } from '../util.js';
import { editorialSource, sourceQuote } from './editor.js';
import { Proposals } from './pipeline.js';
import type { Progress } from './style-passes.js';

export type DiscoveryStep = 'discovery' | 'preparation';
export type DiscoverySuggestion = {
  id: string;
  source: string;
  spent: number;
  focus: string;
} & (
  | { step: 'discovery'; pages: TrialPages['pages']; reading: TrialReading }
  | { step: 'preparation'; reading: Preparation }
);

export function assertNovelSource(store: GraphStore, stamp: string) {
  const disk = loadProject(store.dir);
  if (store.book.kind !== 'novel' || editorialSource(store.project) !== stamp || editorialSource(disk.project) !== stamp) {
    throw new Error('The book or its settings changed. Reload and start a fresh proposal.');
  }
}

function key(step: DiscoveryStep) {
  if (step !== 'discovery' && step !== 'preparation') throw new Error('Choose discovery or preparation');
  return 'novel-' + step;
}

function checkLinks(p: Project, links: TurningLink[]) {
  const ids = p.structure.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));
  const seen = new Set<string>();
  for (const { earlier, later } of links) {
    if (ids.indexOf(earlier) < 0 || ids.indexOf(earlier) >= ids.indexOf(later) || seen.has(earlier + '/' + later)) {
      throw new Error(`Each link needs two different scenes in reading order. Check ${earlier} and ${later}.`);
    }
    seen.add(earlier + '/' + later);
  }
}

export class NovelDiscovery {
  private proposals: Proposals;
  private busy = false;

  constructor(private store: GraphStore, private agents: AgentSuite) {
    this.proposals = new Proposals(store.dir);
  }

  current(step: DiscoveryStep) {
    return this.proposals.get<DiscoverySuggestion>(key(step));
  }

  private checkReady(step: DiscoveryStep) {
    const p = this.store.project;
    if (p.book.kind !== 'novel') throw new Error('Trial pages and turning points are for novels only');
    if (step === 'discovery') {
      if (!p.intent.premise.trim()) throw new Error('Give the novel a premise first');
      if (p.structure.acts.length || this.proposals.get('structures')) throw new Error('Explore the premise before requesting chapter structures');
    } else if (this.store.order().length < 2 || p.structure.acts.some((a) => a.chapters.some((c) => !c.scenes.length))) {
      throw new Error('Finish planning at least two scenes before preparing the choices');
    }
  }

  async suggest(step: DiscoveryStep, settings: { focus?: string; budgetUSD?: number } = {}, progress?: Progress) {
    if (this.busy || this.current(step)) throw new Error('Finish or discard the current suggestion first');
    const tasks = this.agents.novel;
    if (!tasks) throw new Error('These models do not support discovery');
    this.checkReady(step);
    const p = this.store.project;
    const { focus, budgetUSD } = StudyOptions.parse(settings);
    const source = editorialSource(p);
    const check = () => {
      this.checkReady(step);
      assertNovelSource(this.store, source);
      if (this.current(step)) throw new Error('Another suggestion is waiting for review');
    };
    check();
    const data = { id: randomUUID(), source, focus, spent: 0 };
    const work = async (): Promise<DiscoverySuggestion> => {
      if (step === 'discovery') {
        const brief = JSON.stringify({
          ...creativeBrief(p), cast: [...p.characters.values()].map((c) => c.bio),
          settled: [...p.plotPoints.values()].filter((t) => !t.proposed),
        });
        progress?.('editor', 'Writing trial pages before choosing the plot');
        const { pages } = TrialPages.parse(await tasks.trials({ brief, focus }));
        if (new Set(pages.map((page) => page.prose)).size !== pages.length) throw new Error('The trial pages repeated one another');
        check();
        progress?.('editor', 'Reading for surprises that could change the novel', { safe: true });
        const reading = TrialReading.parse(await tasks.discover({ brief, focus, pages }));
        for (const item of reading.evidence) {
          const quote = sourceQuote(pages[item.page - 1]?.prose ?? '', item.quote);
          if (!quote) throw new Error('The discoveries need supporting quotations from two different trial pages.');
          item.quote = quote;
        }
        if (new Set(reading.evidence.map((e) => e.page)).size < 2) {
          throw new Error('The discoveries need supporting quotations from two different trial pages.');
        }
        return { ...data, step, pages, reading };
      }
      progress?.('editor', 'Tracing the choices back to what the reader needs to experience');
      const brief = JSON.stringify(preparationBrief(p));
      const scenes = this.store.order().map((id) => this.store.scene(id).card);
      const reading = Preparation.parse(await tasks.prepare({ brief, scenes, focus }));
      checkLinks(p, reading.links);
      return { ...data, step, reading };
    };
    this.busy = true;
    try {
      const result = await (this.agents.withBudget
        ? this.agents.withBudget(budgetUSD, work, (d) => { data.spent += d; }) : work());
      check();
      this.proposals.set(key(step), result);
      return result;
    } finally {
      this.busy = false;
    }
  }

  private find(step: DiscoveryStep, id: string) {
    const saved = this.current(step);
    if (!saved || saved.id !== id || saved.step !== step || this.busy) throw new Error('This suggestion is no longer current');
    return saved;
  }

  discard(step: DiscoveryStep, id: string) {
    this.find(step, id);
    this.proposals.delete(key(step));
  }

  async apply(step: DiscoveryStep, id: string, edits?: unknown) {
    const saved = this.find(step, id);
    this.checkReady(step);
    assertNovelSource(this.store, saved.source);
    const p = this.store.project;
    const writing = { ...p.book.writing };
    if (saved.step === 'discovery') {
      const direction = Discovery.parse(edits ?? saved.reading.direction);
      writing.discovery = { ...direction, source: hashValue(creativeBrief(p)) };
    } else {
      const { links } = Preparation.parse({ ...saved.reading, links: edits ?? saved.reading.links });
      checkLinks(p, links);
      if (!links.length) throw new Error('Select at least one link to prepare');
      writing.preparation = { links, source: preparationSource(p) };
    }
    await this.save(writing, saved.source, step === 'discovery' ? 'Use discoveries from trial pages' : 'Prepare turning points');
    this.proposals.delete(key(step));
    return writing[step];
  }

  async clear(step: DiscoveryStep) {
    key(step);
    const writing = { ...this.store.book.writing };
    delete writing[step];
    await this.save(writing, editorialSource(this.store.project), 'Remove ' + step + ' from future work');
  }

  private async save(writing: Project['book']['writing'], source: string, message: string) {
    if (this.busy) throw new Error('Wait for the current reading to finish');
    this.busy = true;
    try {
      const scratch = this.store.preview();
      scratch.updateBook({ writing });
      await this.store.acceptPreview(scratch, message, () => assertNovelSource(this.store, source));
    } finally {
      this.busy = false;
    }
  }
}

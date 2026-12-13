import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  Engine, HYBRID_E, currentDiscovery, currentPreparation, initProject, preparationFor, writerContext,
  type Discovery, type TurningLink,
} from '@quillgon/core';
import { ModelAdapter, ModelSuite, ScriptedSuite, writer, type Backend, type RawRequest } from '../src/index.js';
import { fixtureEngine } from './helpers.js';

async function beginning() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-discover-'));
  const store = await initProject(dir, { title: 'A regular shift', offline: true, target_words: 4200 });
  const agents = new ScriptedSuite();
  const engine = new Engine(store, agents);
  await engine.pipeline.approveIntent({ premise: 'A shift worker decides whether to report a mistake.', notes: 'Private notebook' });
  return { engine, store, agents };
}

const link: TurningLink = {
  earlier: 's01', later: 's11',
  prepare: 'Let her book her first advance ticket home now that her hours are predictable.',
  choice: 'Why risk all the savings when a holding deposit is enough?',
  trace: ['deposit', 'holding', 'savings'],
};

describe('discovery before outlining', () => {
  it('flags invented ordering links at proposal time while keeping real forward references and pinned events', async () => {
    const { engine, store, agents } = await beginning();
    try {
      const pl = engine.pipeline;
      pl.pinPlotPoint({ id: 'clock', description: 'The clock stops.' });
      agents.plotPoints = async () => ({
        cast: [], needs_decision: [], plot_points: [
          { id: 'clock', title: '', description: 'Discard this.', involves: [], threads: [], position: { after: 'missing' } },
          { id: 'start', title: 'Start', description: 'Everyone sits down.', involves: [], threads: [], position: { before: 'later', after: 'clock' } },
          { id: 'later', title: 'End', description: 'They leave.', involves: [], threads: [], position: { act: 1, before: 'missing', after: 'later' } },
        ],
      });
      const result = await pl.proposePlotPoints();
      expect(result.needs_decision).toHaveLength(2);
      expect(pl.openDecisions().map((d) => d.question)).toEqual(result.needs_decision);
      expect(store.project.plotPoints.get('clock')?.description).toBe('The clock stops.');
      expect(store.project.plotPoints.get('start')?.position).toEqual({ before: 'later', after: 'clock' });
      expect(store.project.plotPoints.get('later')?.position).toEqual({ act: 1 });
      expect(store.errors()).toEqual([]);
    } finally { store.close(); }
  });

  it('lets the author shape the outline and cards without admitting the trials as facts or giving away the ending', async () => {
    const { store, agents, engine } = await beginning();
    try {
      const { discovery, pipeline } = engine;
      const trials = vi.spyOn(agents.novel, 'trials');
      const read = vi.spyOn(agents.novel, 'discover');
      const suggested = await discovery.suggest('discovery');
      if (suggested.step !== 'discovery') throw Error();
      expect(trials.mock.calls[0][0].brief).not.toContain('Private notebook');
      expect(read.mock.calls[0][0].pages).toEqual(suggested.pages);
      expect(currentDiscovery(store.project)).toBeUndefined();
      const direction: Discovery = { vision: 'She has too much to lose.', shape: 'Let the auditor walk away.', voice: 'Measure distances in fares.' };
      await discovery.apply('discovery', suggested.id, direction);
      expect(discovery.current('discovery')).toBeNull();
      expect(store.order()).toHaveLength(0);
      expect(store.project.factGlossary.facts).toHaveLength(0);
      expect(fs.readFileSync(path.join(store.dir, 'book.yaml'), 'utf8')).not.toContain(suggested.pages[0].prose);
      const plot = await pipeline.proposePlotPoints();
      for (const id of plot.created) pipeline.acceptPlotPoint(id);
      await pipeline.finishPlotPoints();
      await pipeline.proposeStructures();
      await pipeline.pickStructure(0);
      const ch = pipeline.chapters()[0];
      await pipeline.proposeCards(ch.id);
      await pipeline.pickCards(ch.id, 0);
      for (const method of ['plotPoints', 'structures', 'cards']) {
        expect(agents.calls.find((entry) => entry.method === method)?.input).toMatchObject({ discovery: direction });
      }
      const rendered = writer.render(writerContext(store.project, store.order()[0], null));
      expect(rendered).toContain(direction.voice);
      expect(rendered).not.toContain(direction.shape);
      expect(rendered).not.toContain(suggested.pages[0].prose);
      store.saveIntent({ ...store.project.intent, hard_rules: ['No night shifts'] });
      expect(currentDiscovery(store.project)).toBeUndefined();
      await discovery.clear('discovery');
      expect(store.book.writing.discovery).toBeUndefined();
    } finally { store.close(); }
  });

  it('requires real evidence on two trial pages, a current proposal and an unchanged project', async () => {
    const { store, agents, engine } = await beginning();
    try {
      const original = agents.novel.discover;
      agents.novel.discover = async (input) => {
        const reading = await original(input);
        reading.evidence[1].quote = 'A completely different text';
        return reading;
      };
      await expect(engine.discovery.suggest('discovery')).rejects.toThrow(/quotations/);
      agents.novel.discover = original;
      const s = await engine.discovery.suggest('discovery');
      await expect(engine.discovery.apply('discovery', 'old')).rejects.toThrow(/current/);
      store.updateBook({ title: 'New title' });
      await expect(engine.discovery.apply('discovery', s.id)).rejects.toThrow(/changed/);
      engine.discovery.discard('discovery', s.id);
      expect(store.book.writing.discovery).toBeUndefined();
      store.updateBook({ kind: 'memoir' });
      await expect(engine.discovery.suggest('discovery')).rejects.toThrow(/novels only/);
    } finally { store.close(); }
  });
});

describe('the decision the reader sees coming', () => {
  it('keeps the same approved links when the planner created its records in a different order from disk', async () => {
    const { store, engine } = await fixtureEngine();
    try {
      const p = store.project;
      p.characters = new Map([...p.characters].reverse());
      p.plotPoints = new Map([...p.plotPoints].reverse());
      p.obligations = new Map([...p.obligations].reverse());
      const proposal = await engine.discovery.suggest('preparation');
      await engine.discovery.apply('preparation', proposal.id, [link]);
      store.reload();
      expect(preparationFor(store.project, link.earlier)[0]).toContain(link.prepare);
      expect(preparationFor(store.project, link.later)[0]).toContain(link.choice);
    } finally { store.close(); }
  });

  it('sends an early action without the dilemma and retrieves exact current evidence when the later scene arrives', async () => {
    const { store, agents, engine } = await fixtureEngine();
    try {
      const prep = vi.spyOn(agents.novel, 'prepare');
      const draft = (id: string) => writer.render(writerContext(store.project, id, null));
      const control = draft('s01');
      const s = await engine.discovery.suggest('preparation');
      expect(draft('s01')).toBe(control);
      expect(prep.mock.calls[0][0].scenes.map((c) => c.id)).toEqual(store.order());
      expect(prep.mock.calls[0][0].brief).toContain(store.project.factGlossary.facts.find((f) => store.scene('s04').card.reveals.includes(f.id))!.statement);
      await engine.discovery.apply('preparation', s.id, [link]);
      expect(draft('s01')).toContain(link.prepare);
      expect(draft('s01')).not.toContain(link.choice);
      expect(draft('s01')).not.toContain('holding deposit');
      expect(preparationFor(store.project, 's07')).toEqual([]);
      expect(draft('s11')).toContain(link.choice);
      expect(draft('s11')).toContain('No matching');
      store.saveProse('s01', 'A £200 holding deposit would reserve it.\n\nThe bolt slid into place.', 'generated');
      store.markExtracted('s01', {});
      store.addFacts([{ id: 'new-fact-from-extraction', statement: 'A discovery during the draft' }]);
      store.reload();
      expect(currentPreparation(store.project)).toBeDefined();
      expect(draft('s11')).toContain('A £200 holding deposit would reserve it.');
      store.saveProse('s01', 'A £300 holding deposit now.', 'author');
      expect(draft('s11')).not.toContain('£300');
      expect(draft('s11')).not.toContain('£200');
      store.markInSync('s01');
      expect(draft('s11')).toContain('£300');
      store.setSceneStatus('s01', { status: 'approved' });
      expect(currentPreparation(store.project)).toBeDefined();
      store.saveCard({ ...store.scene('s06').card, beats: ['Everything changes.'] });
      expect(currentPreparation(store.project)).toBeUndefined();
      expect(draft('s01')).toBe(control);
    } finally { store.close(); }
  });

  it('rejects a backwards link, a fabricated source, a duplicate or a mismatched story', async () => {
    const { store, engine } = await fixtureEngine();
    try {
      const s = await engine.discovery.suggest('preparation');
      for (const links of [[link, link], [{ ...link, earlier: 'missing' }], [{ ...link, later: link.earlier }], [{ ...link, later: 's03', earlier: 's07' }]]) {
        await expect(engine.discovery.apply('preparation', s.id, links)).rejects.toThrow(/reading order/);
      }
      await expect(engine.discovery.apply('preparation', s.id, [])).rejects.toThrow(/at least one/);
      expect(store.book.writing.preparation).toBeUndefined();
    } finally { store.close(); }
  });

  it('stops before saving an impossible decision and does not spend on polishing or extraction', async () => {
    const { store, engine } = await fixtureEngine();
    try {
      store.updateBook(HYBRID_E);
      const prep = await engine.discovery.suggest('preparation');
      await engine.discovery.apply('preparation', prep.id, [link]);
      const calls: RawRequest[] = [];
      const backend: Backend = { provider: 'openai', async call(q) {
        calls.push(q);
        return { model: q.config.model, text: '=== PLAN CONFLICT ===\nThe counteroffer is cheaper.', inputTokens: 50, outputTokens: 12 };
      } };
      const suite = new ModelSuite(new ModelAdapter({ openai: backend }, () => store.book), { book: () => store.book, intent: () => store.project.intent });
      const before = store.scene('s11').prose!.body;
      await expect(new Engine(store, suite).pipeline.writeScene('s11')).rejects.toThrow(/counteroffer/);
      expect(calls).toHaveLength(1);
      expect(calls[0].messages[0].content).toContain(link.choice);
      expect(store.scene('s11').prose!.body).toBe(before);
    } finally { store.close(); }
  });
});

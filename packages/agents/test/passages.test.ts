import { describe, expect, it, vi } from 'vitest';
import { EditorOptions, Engine, HYBRID_E, extractInput, type EditorialInput, type Passage } from '@quillgon/core';
import { applyPassages, selectPassages } from '../../core/src/engine/passages.js';
import { ModelAdapter, ModelSuite, type Backend, type RawRequest } from '../src/index.js';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

const passage = (scene: string, first: number, text: string, link = 'pair'): Passage => ({
  first, last: first, link, scene, reason: 'A private joke.',
  opens: text.split(/\s+/).slice(0, 4).join(' '), closes: text.split(/\s+/).slice(-4).join(' '),
  replace: 'It was his turn to wash up.',
});
const sample = 'Seven gulls slept on the overturned boat.';
const first = passage('s01', 2, sample);
const second = passage('s02', 2, sample);
const manuscript = (): EditorialInput => ({
  options: EditorOptions.parse({ pass: 'relationships' }), voice: '',
  scenes: ['s01', 's02'].map((id) => ({
    id, title: id, editable: true, prose: 'The bus had been late. '.repeat(40) + '\r\n \r\n' + sample + '\n\n\nThe sea was flat.',
  })),
});

describe('a relationship across the novel', () => {
  it('edits exactly the identified paragraphs, preserving surrounding whitespace and an independent change', () => {
    const input = manuscript();
    const extra = passage('s01', 3, 'The sea was flat.', 'independent');
    const edits = selectPassages(input, [{ ...first, closes: 'the overturned boat.' }, second, extra]);
    expect(edits).toHaveLength(3);
    const scene = input.scenes[0];
    expect(applyPassages(scene, edits)).toEqual(scene.prose.replace(sample, first.replace).replace('The sea was flat.', extra.replace));
    expect(() => applyPassages({ ...scene, prose: scene.prose.replace('gulls', 'men') }, edits)).toThrow(/no longer matches/);
    input.scenes[1].editable = false;
    expect(selectPassages(input, [first, second, extra]).map((e) => e.link)).toEqual(['independent']);
  });

  it('drops dependent passages together when a location, anchor, size or scene count is unsafe', () => {
    for (const invalid of [
      { scene: 'missing' }, { first: 0 }, { last: 5 }, { opens: 'Seven' }, { closes: 'on a different boat.' },
      { replace: 'Here we go. '.repeat(50) }, { replace: '## The coda' }, { replace: sample },
    ]) expect(selectPassages(manuscript(), [first, { ...second, ...invalid }])).toEqual([]);
    expect(selectPassages(manuscript(), [first, second, { ...first, link: 'different' }])).toEqual([]);
    const input = manuscript();
    input.options.maxScenes = 1;
    expect(selectPassages(input, [first, second])).toEqual([]);
    // Under the per-scene cap but above the book-wide cap.
    expect(selectPassages(manuscript(), [first, { ...second, replace: 'again '.repeat(42).trim() }])).toEqual([]);
  });

  it('restores the entire link when the second read catches a broken join', async () => {
    const { store, engine, agents } = await fixtureEngine();
    try {
      const patches = ['s01', 's02'].map((id) => passage(id, 2, store.scene(id).prose!.body.trim().split('\n\n')[1]));
      agents.editorial.passages = async () => ({ reading: 'The sisters.', patches });
      agents.editorial.joins = async ({ manuscript }) => {
        expect(manuscript).toContain('[[AFTER 2]]');
        return { restore: [{ id: 2, problem: 'An answer was lost.' }] };
      };
      const original = store.scene('s01').prose!.body;
      const s = await engine.editor.plan({ pass: 'relationships' });
      expect(s.passages).toEqual([]);
      expect(s.letter.proposals).toEqual([]);
      expect(s.letter.decisions.join()).toContain('An answer was lost.');
      expect(store.scene('s01').prose!.body).toBe(original);
    } finally { store.close(); }
  });

  it('uses a fresh report for a difficult choice, and requires a new objection when the pages change', async () => {
    const { engine, agents, store } = await fixtureEngine();
    try {
      const pass = 'resistance';
      const weakest = 'Why does Mara let the boat go?';
      const plan = vi.spyOn(agents.editorial, 'passages');
      await expect(engine.editor.plan({ pass })).rejects.toThrow(/describe the decision/i);
      expect(plan).not.toHaveBeenCalled();
      engine.agents.verdict = async () => ({ grade: 6, weakest, strongest: 'The harbour', repetition: [], sag: '', ending: 'Earned' });
      await engine.reader();
      const letter = await engine.editor.plan({ pass });
      expect(plan.mock.calls[0][0]).toMatchObject({ pass, focus: weakest });
      engine.editor.discard(letter.id);
      store.saveProse('s01', 'They would have to walk now.', 'generated');
      await expect(engine.editor.plan({ pass })).rejects.toThrow(/describe the decision/i);
      expect(plan).toHaveBeenCalledTimes(1);
      const focus = 'Could they have stayed at home?';
      const updated = await engine.editor.plan({ pass, focus });
      expect(plan.mock.calls[1][0]).toMatchObject({ pass, focus });
      expect(updated.letter.proposals).toEqual([]);
    } finally { store.close(); }
  });

  it('runs the production route with a single budget, reports every change and never rewrites the scene or card', async () => {
    const { store } = await fixtureEngine();
    try {
      store.updateBook(HYBRID_E);
      const s = store.scene('s02');
      const original = s.prose!.body.trim();
      const card = structuredClone(s.card);
      const old = original.split('\n\n')[1];
      const patch = { ...passage('s02', 2, old), replace: 'Mara sat in his chair. Her feet reached the floor now.' };
      const expected = original.replace(old, patch.replace);
      const calls: RawRequest[] = [];
      const backend: Backend = {
        provider: 'openai',
        async call(req) {
          calls.push(req);
          const result =
            req.schemaName === 'editor.passages' ? { reading: 'A father’s absence.', patches: [patch] }
            : req.schemaName === 'editor.joins' ? { restore: [] }
            : req.schemaName === 'extractor.extract' ? await fixtureExtractor(store)(extractInput(store, 's02', expected))
            : req.schemaName === 'editor.assess' ? { effect: 'Understated.', conflicts: [], remaining: [] }
            : null;
          if (!result) throw new Error('Unexpected call ' + req.schemaName);
          return { text: JSON.stringify(result), inputTokens: 1200, cacheReadTokens: 0, outputTokens: 100, model: req.config.model };
        },
      };
      const adapter = new ModelAdapter({ openai: backend }, () => store.book);
      const engine = new Engine(store, new ModelSuite(adapter, { book: () => store.book, intent: () => store.project.intent }));
      const letter = await engine.editor.plan({ pass: 'relationships', focus: 'How do they miss one another?' });
      expect(letter.passages?.[0].original).toEqual(old);
      expect(letter.spent).toBeGreaterThan(0);
      expect(calls[0].messages[0].content).toContain('How do they miss one another?');
      await expect(engine.editor.preview(letter.id, [0], 'Change other paragraphs.')).rejects.toThrow(/when planning/);
      const result = await engine.editor.preview(letter.id, [0]);
      expect(result.spent).toBeGreaterThan(letter.spent);
      expect(calls.map((c) => c.schemaName)).toEqual(['editor.passages', 'editor.joins', 'extractor.extract', 'editor.assess']);
      expect(calls.every((c) => c.metered)).toBe(true);
      expect(result.preview!.edits[0].after.prose).toEqual(expected);
      expect(store.scene('s02').prose!.body.trim()).toEqual(original);
      await engine.editor.accept(letter.id, result.preview!.id, true);
      store.reload();
      expect(store.scene('s02').prose!.body.trim()).toEqual(expected);
      expect(store.scene('s02').card).toEqual(card);
      expect(store.sceneSync('s02').state).toEqual('in_sync');
    } finally { store.close(); }
  });

  it('does not start a second read when all candidate changes miss the manuscript', async () => {
    const { engine, agents, store } = await fixtureEngine();
    try {
      agents.editorial.passages = async () => ({ reading: 'A private world.', patches: [first] });
      const joins = vi.spyOn(agents.editorial, 'joins');
      const s = await engine.editor.plan({ pass: 'relationships' });
      expect(s.letter.proposals).toEqual([]);
      expect(joins).not.toHaveBeenCalled();
    } finally { store.close(); }
  });
});

import { describe, expect, it, vi } from 'vitest';
import { compositionSource, currentComposition, editingReference, Engine, HYBRID_E, voiceDirection, writerContext } from '@quillgon/core';
import { ModelAdapter, ModelSuite, writer, type RawRequest, type Backend } from '../src/index.js';
import { fixtureEngine } from './helpers.js';

describe('one creative brief for all the scenes', () => {
  it('is opt-in and only the current note travels to the writer', async () => {
    const { store, engine, agents } = await fixtureEngine();
    try {
      const propose = vi.spyOn(agents.editorial, 'composition');
      const composition = await engine.editor.compose();
      expect(propose).toHaveBeenCalledOnce();
      expect(engine.editor.suggestedComposition()).toEqual(composition);
      expect(voiceDirection(store.project)).toBe('');
      expect(currentComposition(store.project)).toBeUndefined();
      composition.notes = composition.notes.map((n) => ({ ...n, action: 'Spend time on moment-' + n.scene }));
      store.updateBook({ writing: { ...store.book.writing, composition, use_composition: true } });
      store.reload();
      const read = () => writer.render(writerContext(store.project, 's02', null));
      expect(read()).toContain(composition.sample);
      expect(editingReference(store.project, 4000)).not.toContain(composition.sample);
      expect(read()).toContain('moment-s02');
      expect(read()).not.toContain('moment-s01');
      expect(read()).not.toContain('moment-s03');
      const voice = { title: 'Mine', direction: 'Write close to the ground.', sample: 'The tide ran low.' };
      store.updateBook({ writing: { ...store.book.writing, use_voice: true, voice_direction: voice } });
      expect(read()).toContain(voice.sample);
      expect(editingReference(store.project, 4000)).toContain(voice.sample);
      expect(read()).not.toContain(composition.sample);
      expect(read()).toContain('moment-s02');
      store.saveProse('s01', 'One sentence is enough.', 'generated');
      expect(currentComposition(store.project)).toBeDefined();
      store.saveCard({ ...store.scene('s03').card, outcome: 'A different outcome.' });
      expect(currentComposition(store.project)).toBeUndefined();
      expect(read()).not.toContain('moment-s02');
      expect(read()).toContain(voice.sample);
      expect(() => engine.editor.suggestedComposition()).toThrow(/plan has changed/);
    } finally { store.close(); }
  });

  it('reads the plan in order and sends no unpublished pages or free author notes', async () => {
    const { store } = await fixtureEngine();
    try {
      store.updateBook(HYBRID_E);
      store.saveIntent({ ...store.project.intent, notes: 'A private note to myself' });
      const calls: RawRequest[] = [];
      const backend: Backend = {
        provider: 'openai',
        async call(req) {
          calls.push(req);
          return {
            text: JSON.stringify({
              direction: 'Notice hands.', sample: 'The clock struck ten.',
              notes: store.order().map((scene) => ({ scene, action: 'Let the memory arrive late.' })),
            }),
            inputTokens: 60, cacheReadTokens: 0, outputTokens: 140, model: req.config.model,
          };
        },
      };
      const agent = new ModelSuite(new ModelAdapter({ openai: backend }, () => store.book), { book: () => store.book, intent: () => store.project.intent });
      const engine = new Engine(store, agent);
      const result = await engine.editor.compose();
      expect(result.source).toBe(compositionSource(store.project));
      expect(calls).toHaveLength(1);
      expect(calls[0].schemaName).toBe('editor.composition');
      expect(calls[0].config.model).toBe('gpt-6.1-sol');
      const sent = calls[0].system + JSON.stringify(calls[0].messages);
      expect(sent).toContain(store.scene('s02').card.outcome);
      expect(sent).not.toContain('A private note to myself');
      expect(sent).not.toContain(store.scene('s01').prose!.body.trim().slice(0, 70));
    } finally { store.close(); }
  });

  it('rejects a missing, duplicate or stale scene map, preserving the prior suggestion', async () => {
    const { store, engine, agents } = await fixtureEngine();
    try {
      const original = await engine.editor.compose();
      const notes = original.notes;
      for (const invalid of [notes.slice(1), [...notes, notes[0]], [{ ...notes[0], scene: 'unknown' }, ...notes.slice(1)]]) {
        agents.editorial.composition = async () => ({ ...original, notes: invalid });
        await expect(engine.editor.compose()).rejects.toThrow(/match the plan/);
        expect(engine.editor.suggestedComposition()).toEqual(original);
      }
      agents.editorial.composition = async () => {
        store.updateBook({ target_words: store.book.target_words + 500 });
        return original;
      };
      await expect(engine.editor.compose()).rejects.toThrow(/plan changed/);
    } finally { store.close(); }
  });
});

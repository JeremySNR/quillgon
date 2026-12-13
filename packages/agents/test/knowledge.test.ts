import { describe, expect, it } from 'vitest';
import { type EditorialCheck, type KnowledgeQuestion, mechanicalContinuity } from '@quillgon/core';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

const fact = 'ledger-storm-entry';
const quote = '*High water 21.40. Wind S.W., force 8, rising. Heavy sea. Boats warned. All in.*';
const claim = { scene: 's02', source: 's02', character: 'mara', fact, quote, reason: 'Mara reads the entry herself.' };

async function missedEntry(opts: { remove?: boolean; forget?: boolean; future?: boolean } = {}) {
  const { store, agents, engine } = await fixtureEngine();
  const card = store.scene('s02').card;
  store.saveCard({ ...card, mentions: [{ character: 'mara', fact }] }, { adoptIntoProse: true });
  if (opts.future) {
    const later = store.scene('s05').card;
    store.saveCard({ ...later, deltas: [...later.deltas.filter((d) => d.character !== 'mara'), { ...card.deltas[0] }] }, { adoptIntoProse: true });
  }
  // The first extraction knew this fact, the next one misses it.
  const extract = fixtureExtractor(store);
  agents.extract = async (input) => {
    const out = await extract(input);
    if (input.card.id === 's02') {
      out.facts = out.facts.filter((f) => f.object !== fact);
      const mara = out.states.find((s) => s.character === 'mara')!;
      mara.learns = mara.learns.filter((id) => id !== fact);
      if (opts.forget) mara.forgets = [fact];
    }
    return out;
  };
  const write = agents.editorial.redraft;
  agents.editorial.redraft = async (i) => {
    const result = await write(i);
    if (opts.remove) result.prose = result.prose.replace(quote, 'The entry had been torn out.');
    return result;
  };
  const questions: KnowledgeQuestion[] = [];
  const session = await engine.editor.plan({ maxScenes: 2 });
  const tryReview = async (changes: Partial<EditorialCheck> = {}) => {
    agents.editorial.assess = async (input) => {
      questions.push(...(input.knowledge ?? []));
      return { effect: 'Check the ledger.', remaining: [], conflicts: [], evidence: [claim], ...changes };
    };
    return (await engine.editor.preview(session.id, [0])).preview!;
  };
  return { store, engine, session, questions, tryReview };
}

describe('evidence for a fact lost on re-extraction', () => {
  it('shows the preserved lines and requires acknowledgment before saving the verified state', async () => {
    const { store, engine, session, questions, tryReview } = await missedEntry();
    try {
      const preview = await tryReview();
      expect(questions).toContainEqual(expect.objectContaining({ scene: 's02', character: 'mara', fact, sources: ['s02'] }));
      expect(preview.blockers).toEqual([]);
      expect(preview.warnings.some((w) => w.includes(quote))).toBe(true);
      expect(preview.edits[1].extraction.states.mara.knows).not.toContain(fact);
      await expect(engine.editor.accept(session.id, preview.id)).rejects.toThrow(/acknowledge/);
      await engine.editor.accept(session.id, preview.id, true);
      store.reload();
      expect(store.project.characters.get('mara')!.state.s02.knows).toContain(fact);
      expect(mechanicalContinuity(store.project).filter((i) => i.fact === fact)).toEqual([]);
    } finally { store.close(); }
  });

  it('cannot accept a lost passage, a remembered line from the future, or a fact explicitly forgotten', async () => {
    for (const opts of [{ remove: true }, { forget: true }, { future: true }]) {
      const { store, engine, session, questions, tryReview } = await missedEntry(opts);
      try {
        const preview = await tryReview();
        expect(preview.blockers.some((w) => w.includes(fact))).toBe(true);
        if (!opts.remove) expect(questions).toEqual([]);
        await expect(engine.editor.accept(session.id, preview.id, true)).rejects.toThrow(fact);
      } finally { store.close(); }
    }
  });

  it('keeps the block on fabricated citations, ambiguous evidence and contradictory assessments', async () => {
    const { store, tryReview } = await missedEntry();
    try {
      for (const changes of [
        { evidence: [] }, { evidence: [claim, claim] },
        { evidence: [{ ...claim, source: 's04' }] },
        { evidence: [{ ...claim, quote: 'She had seen the book already.' }] },
        { evidence: [{ ...claim, character: 'tom' }] },
        { conflicts: [{ scene: 's02', problem: 'She already knew before she read the ledger.' }] },
      ]) {
        expect((await tryReview(changes)).blockers.some((w) => w.includes(fact))).toBe(true);
      }
    } finally { store.close(); }
  });
});

import { describe, expect, it } from 'vitest';
import { applyExtraction, healKnowledge, mechanicalContinuity, runExtraction, sceneOrder, type AgentSuite, type GraphStore } from '@quillgon/core';
import { fixtureEngine } from './helpers.js';

/**
 * How the extractor behaved on a real book (12 October 2026), replayed over the fixture.
 * It is literal: a character "learns" only what is new to them in the scene, so knowledge
 * they had all along (from before the story, or planned on the card as learned here but
 * already theirs) is only "mentioned"; it rarely says "knows"; and it reports characters
 * the prose brings in who are not on the card. Each of these once produced false
 * "speaks about X without knowing it" issues, cascading through the book.
 */
function literalExtractor(store: GraphStore, opts: { walkIn?: { scene: string; character: string } } = {}): AgentSuite['extract'] {
  return async (input) => {
    const s = store.scene(input.card.id);
    const facts = (s.facts?.facts ?? []).filter((f) => f.predicate !== 'knows');
    const cast = [...input.card.characters, ...(opts.walkIn?.scene === input.card.id ? [opts.walkIn.character] : [])];
    return {
      facts,
      states: cast.map((c) => {
        const known = input.states_before.find((b) => b.character === c)?.snapshot?.knows ?? [];
        // Learned here: only what the original extraction said they know and they did not before.
        const learns = (s.facts?.facts ?? []).filter((f) => f.subject === c && f.predicate === 'knows' && !known.includes(f.object)).map((f) => f.object);
        return { character: c, learns: s.card.characters.includes(c) ? learns : [], forgets: [], location: null, wants: null, feels: {}, alive: true };
      }),
      timeline: [],
      new_facts: [],
      contradictions: [],
      obligations: s.facts?.obligations ?? [],
    };
  };
}

async function replay(walkIn?: { scene: string; character: string }) {
  const { store, engine } = await fixtureEngine();
  const extract = literalExtractor(store, { walkIn });
  for (const id of sceneOrder(store.project)) applyExtraction(store, await runExtraction(store, { ...engine.agents, extract } as AgentSuite, id));
  return store;
}

describe('regression: a literal extractor over a whole book', () => {
  it('raises no false knowledge issues and leaves nothing for the rules to repair', async () => {
    const store = await replay();
    expect(mechanicalContinuity(store.project).filter((i) => i.kind === 'unknown-fact')).toEqual([]);
    expect(healKnowledge(store.project).repairs).toEqual([]);
  });

  it('a character the prose brings in keeps what they knew', async () => {
    const order = sceneOrder((await fixtureEngine()).store.project);
    // Tom, who knows things from earlier scenes, walks into a late scene he is not carded for.
    const store = await replay({ scene: order[order.length - 2], character: 'tom' });
    expect(mechanicalContinuity(store.project).filter((i) => i.kind === 'unknown-fact')).toEqual([]);
    const tom = store.project.characters.get('tom')!;
    const earlier = order.slice(0, -2).reverse().map((s) => tom.state[s]).find(Boolean);
    expect(tom.state[order[order.length - 2]].knows).toEqual(expect.arrayContaining(earlier?.knows ?? []));
  });

  it('still catches a real early reveal', async () => {
    const store = await replay();
    const order = sceneOrder(store.project);
    // Mara speaks in the first scene about what the cards teach her much later.
    const late = order.slice(3).flatMap((s) => store.scene(s).card.deltas.filter((d) => d.character === 'mara').flatMap((d) => d.learns.map((f) => ({ s, f }))))[0];
    const card = store.scene(order[0]).card;
    store.saveCard({ ...card, mentions: [...card.mentions, { character: 'mara', fact: late.f }] });
    expect(mechanicalContinuity(store.project)).toEqual([expect.objectContaining({ kind: 'unknown-fact', scene: order[0], planned: late.s })]);
  });
});

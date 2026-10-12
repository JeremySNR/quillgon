import { describe, expect, it } from 'vitest';
import { healKnowledge, sceneOrder } from '@quillgon/core';
import { fixtureEngine } from './helpers.js';

describe('hard rules on derived state', () => {
  it('the fixture breaks no rule', async () => {
    const { store } = await fixtureEngine();
    expect(healKnowledge(store.project).repairs).toEqual([]);
  });

  it('knowledge lost with no card saying so is restored, and logged', async () => {
    const { store, engine } = await fixtureEngine();
    const order = sceneOrder(store.project);
    const [id, ch] = [...store.project.characters].find(([, c]) => order.filter((s) => c.state[s]?.knows.length).length >= 2)!;
    const [first, second] = order.filter((s) => ch.state[s]?.knows.length);
    const fact = ch.state[first].knows[0];
    // A careless extraction drops it at the next snapshot.
    store.saveCharacterState(id, { ...ch.state, [second]: { ...ch.state[second], knows: ch.state[second].knows.filter((f) => f !== fact) } });
    const repairs = await engine.repair();
    expect(repairs).toEqual([expect.objectContaining({ character: id, scene: second, restored: [fact] })]);
    expect(store.project.characters.get(id)!.state[second].knows).toContain(fact);
    expect(store.readReport('health.jsonl')).toContain(second);
    expect(await engine.repair()).toEqual([]);
  });

  it('a card that says they forget it is respected', async () => {
    const { store } = await fixtureEngine();
    const order = sceneOrder(store.project);
    const [id, ch] = [...store.project.characters].find(([, c]) => order.filter((s) => c.state[s]?.knows.length).length >= 2)!;
    const [first, second] = order.filter((s) => ch.state[s]?.knows.length);
    const fact = ch.state[first].knows[0];
    store.saveCharacterState(id, { ...ch.state, [second]: { ...ch.state[second], knows: ch.state[second].knows.filter((f) => f !== fact) } });
    const card = store.scene(second).card;
    const deltas = card.deltas.some((d) => d.character === id) ? card.deltas.map((d) => (d.character === id ? { ...d, forgets: [fact] } : d)) : [...card.deltas, { character: id, learns: [], forgets: [fact] }];
    store.saveCard({ ...card, deltas });
    expect(healKnowledge(store.project).repairs.filter((r) => r.scene === second)).toEqual([]);
  });

  it('an author who removes something a character knew makes them forget it on the card', async () => {
    const { store, engine } = await fixtureEngine();
    const order = sceneOrder(store.project);
    const [id, ch] = [...store.project.characters].find(([, c]) => order.filter((s) => c.state[s]?.knows.length).length >= 2)!;
    const [first, second] = order.filter((s) => ch.state[s]?.knows.length);
    const fact = ch.state[first].knows[0];
    engine.editState(id, second, { ...ch.state[second], knows: ch.state[second].knows.filter((f) => f !== fact) });
    expect(store.scene(second).card.deltas.find((d) => d.character === id)?.forgets).toContain(fact);
    expect(await engine.repair()).toEqual([]);
  });
});

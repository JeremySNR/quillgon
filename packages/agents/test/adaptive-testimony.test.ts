import { afterEach, describe, expect, it } from 'vitest';
import { AdaptiveSettings, adaptiveStatus, mechanicalContinuity, type GraphStore, type Testimony, type TestimonyInput } from '@quillgon/core';
import { markGenerated, registerStructure } from '../../core/src/engine/adaptive-state.js';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

const stores: GraphStore[] = [];
afterEach(() => stores.splice(0).forEach((s) => s.close()));

const id = 's02b';
const fact = 'the-price';
const passage = '“Four pounds,” said Mara.';
const basis = 'She had picked the first number that came to her.';
const heard = '“Four?” Jory looked up.';
const pages = [passage, basis, heard].join(' ');
const witness = { id: 'jory', passage: heard };
const reading: Testimony = { passage, basis, stance: 'bluff', listeners: [witness] };

async function draft(text = pages) {
  const { engine, agents, store } = await fixtureEngine();
  stores.push(store);
  const offline = { provider: 'offline' as const, model: 'offline', price_in: 0, price_out: 0 };
  store.updateBook({ adaptive: AdaptiveSettings.parse({ enabled: true, reader: false }), models: { frontier: offline } });
  const structure = structuredClone(store.project.structure);
  structure.acts[0].chapters[0].scenes.push(id);
  store.saveStructure(structure);
  store.addFacts([{ id: fact, statement: 'The price was four pounds.' }]);
  store.saveCard({
    ...store.scene('s05').card, id, status: 'draft', sets_up: [], mentions: [], reveals: [], deltas: [],
  });
  registerStructure(store);
  markGenerated(store, [id]);
  const changes: string[] = [];
  const inputs: TestimonyInput[] = [];
  const extract = fixtureExtractor(store);
  agents.write = async () => ({ prose: text, needs_decision: [] });
  agents.extract = async (input) => {
    const out = await extract(input);
    out.facts = [{ subject: 'mara', predicate: 'mentions', object: fact, confidence: .99 }];
    return out;
  };
  agents.reviseProse = async (i) => {
    changes.push(i.change);
    return { prose: i.old_prose, summary: 'No changes', needs_decision: [] };
  };
  const run = (result = reading) => {
    agents.adaptive.testimony = async (i) => (inputs.push(i), result);
    return engine.pipeline.writeScene(id, { style: false });
  };
  return { run, agents, engine, store, changes, inputs };
}

describe('checking a possible leak from the page alone', () => {
  it('gives the reviser both passages, keeps the warning and teaches nobody the fact', async () => {
    const { run, store, inputs, changes } = await draft();
    await run();
    expect(inputs).toEqual([{ pages, people: expect.any(Array), claim: 'The price was four pounds.', speaker: 'mara' }]);
    expect(inputs[0].people.map((c) => c.id)).toEqual(['mara', 'jory']);
    expect(changes).toHaveLength(1);
    for (const s of [passage, basis, 'possible bluff', 'Remove any reliance']) expect(changes[0]).toContain(s);
    expect(mechanicalContinuity(store.project)).toContainEqual(expect.objectContaining({ scene: id, fact, character: 'mara' }));
    for (const who of ['mara', 'jory']) expect(store.project.characters.get(who)!.state[id].knows).not.toContain(fact);
    expect(adaptiveStatus(store).decisions.at(-1)?.reasons).toContainEqual(expect.stringContaining(heard));
  });

  it.each([
    ['attribution is uncertain', { stance: 'unclear' }],
    ['a source is merely quoted', { stance: 'repeats' }],
    ['the basis is invented', { basis: 'The number was a guess.' }],
    ['the two spans overlap', { basis: passage.slice(7) }],
    ['the listener is absent', { listeners: [{ ...witness, id: 'other' }] }],
    ['the speaker is also the listener', { listeners: [{ ...witness, id: 'mara' }] }],
    ['nobody shows a response', { listeners: [{ ...witness, passage }] }],
    ['the evidence recurs', {}],
  ] as [string, Partial<Testimony>][])('keeps the ordinary correction when %s', async (label, patch) => {
    const { run, changes, inputs, store } = await draft(label === 'the evidence recurs' ? pages + ' ' + basis : pages);
    await run({ ...reading, ...patch });
    expect(inputs).toHaveLength(1);
    expect(changes).toEqual([expect.stringContaining('must not know')]);
    expect(adaptiveStatus(store).decisions.at(-1)?.result).toBe('ordinary repair');
  });

  it.each(['later reveal', 'edited card', 'no budget', 'no preservation', 'standard'])('skips the extra read for %s', async (reason) => {
    const { run, changes, store, inputs } = await draft();
    const card = store.scene(id).card;
    if (reason === 'later reveal') store.saveCard({ ...store.scene('s03').card, reveals: [fact] });
    if (reason === 'edited card') store.saveCard({ ...card, title: 'A manual title' });
    if (reason === 'no budget') store.updateBook({ adaptive: { ...store.book.adaptive!, budget_usd: 0 } });
    if (reason === 'no preservation') store.updateBook({ adaptive: { ...store.book.adaptive!, preserve: false } });
    if (reason === 'standard') store.updateBook({ adaptive: undefined });
    await run();
    expect(changes).toEqual([expect.stringContaining('must not know')]);
    expect(inputs).toEqual([]);
  });

  it('leaves newer author text alone while the observer is working', async () => {
    const { engine, agents, changes, store } = await draft();
    agents.adaptive.testimony = async () => {
      store.saveProse(id, 'I made my own choice.', 'author');
      return reading;
    };
    await expect(engine.pipeline.writeScene(id, { style: false })).rejects.toThrow(/manuscript changed/i);
    expect(store.scene(id).prose?.body).toBe('I made my own choice.');
    expect(changes).toEqual([]);
  });
});

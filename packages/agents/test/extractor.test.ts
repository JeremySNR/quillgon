import { describe, expect, it } from 'vitest';
import { applyExtraction, draftProblems, loadProject, runExtraction, scoreFacts, sceneOrder } from '@quillgon/core';
import { FIXTURE } from '../../core/test/helpers.js';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

describe('phase 3: extractor', () => {
  it('scores extraction against the fixture facts', () => {
    const p = loadProject(FIXTURE).project;
    const expected = p.scenes.get('s05')!.facts!.facts;
    expect(scoreFacts(expected, expected).f1).toBe(1);
    const lossy = expected.slice(1);
    const s = scoreFacts(expected, lossy);
    expect(s.precision).toBe(1);
    expect(s.recall).toBeCloseTo((expected.length - 1) / expected.length);
    expect(s.missing).toHaveLength(1);
  });

  it('a faithful extractor reproduces every fixture scene at 90%+ and leaves the book in sync', async () => {
    const { store, agents, engine } = await fixtureEngine();
    agents; // scripted below
    const extract = fixtureExtractor(store);
    const reference = new Map(sceneOrder(store.project).map((id) => [id, structuredClone(store.scene(id).facts!.facts)]));
    let total = 0;
    for (const id of sceneOrder(store.project)) {
      const r = await runExtraction(store, { ...engine.agents, extract } as any, id);
      total += scoreFacts(reference.get(id)!, r.facts).f1;
      expect(r.contradictions).toEqual([]);
      expect(r.diff.graphLevel).toBe(false);
    }
    expect(total / 12).toBeGreaterThanOrEqual(0.9);
  });

  it('counts what the prose shows a character already knew, not only what they learn', async () => {
    const { store, engine } = await fixtureEngine();
    const recalls = async () => ({
      facts: [{ subject: 'mara', predicate: 'knows' as const, object: 'ink-mismatch', confidence: 1 }],
      states: [{ character: 'mara', learns: [], forgets: [], location: null, wants: null, feels: {}, alive: true }],
      timeline: [],
      new_facts: [],
      contradictions: [],
    });
    const r = await runExtraction(store, { ...engine.agents, extract: recalls } as any, 's05');
    expect(r.states.mara.knows).toContain('ink-mismatch');
  });

  it('reports an invented speaker and keeps them out of the graph without asking for a prose rewrite', async () => {
    const { store, engine } = await fixtureEngine();
    try {
      const extract = fixtureExtractor(store);
      const id = 's02';
      const alien = 'penrose';
      const event = { subject: 'storm-entry', predicate: 'event' as const, object: 'ledger-storm-entry', confidence: .95 };
      engine.agents.extract = async (input) => {
        const original = await extract(input);
        return {
          ...original,
          facts: [
            ...original.facts, event,
            { ...event, predicate: 'mentions' },
            { ...event, subject: alien, predicate: 'knows' },
          ],
          states: [...original.states, { ...original.states[0], character: alien }],
        };
      };
      const ex = await runExtraction(store, engine.agents, id);
      expect(ex.unattributed).toHaveLength(3);
      expect(ex.unattributed!.join()).toContain('ledger-storm-entry');
      expect(ex.facts).toContainEqual(event);
      expect(ex.facts.some((f) => f.subject === alien || (f.subject === event.subject && f.predicate === 'mentions'))).toBe(false);
      expect(ex.states).not.toHaveProperty(alien);
      expect(ex.proposedCard.deltas.some((d) => d.character === alien)).toBe(false);
      expect(ex.proposedCard.mentions.some((m) => m.character === event.subject)).toBe(false);
      expect(draftProblems(store.project, id, new Set(), [], ex)).toEqual([]);
      applyExtraction(store, ex, { adoptCard: true });
      store.reload();
      expect(store.scene(id).facts?.unattributed).toEqual(ex.unattributed);
      expect(store.project.characters.has(alien)).toBe(false);
      engine.agents.extract = extract;
      applyExtraction(store, await runExtraction(store, engine.agents, id));
      store.reload();
      expect(store.scene(id).facts?.unattributed).toBeUndefined();
    } finally { store.close(); }
  });

  it('separates a reference to an open question from character knowledge without erasing genuine facts', async () => {
    const { store, engine } = await fixtureEngine();
    try {
      const id = 'storm-entry';
      const mention = { subject: 'mara', predicate: 'mentions' as const, object: id, confidence: 1 };
      const fact = { id, statement: 'The ledger records a storm.' };
      const extract = fixtureExtractor(store);
      let referenced = true, coined = false;
      engine.agents.extract = async (input) => ({
        ...await extract(input),
        new_facts: coined ? [fact] : [],
        obligations: referenced ? [{ id, action: 'referenced' }] : [],
        facts: [mention, { ...mention, predicate: 'knows' }, { ...mention, object: 'unrecorded' }],
      });
      const mentions = async () => (await runExtraction(store, engine.agents, 's02')).facts;
      expect(await mentions()).toEqual([{ ...mention, predicate: 'knows' }, { ...mention, object: 'unrecorded' }]);
      referenced = false;
      expect(await mentions()).toContainEqual(mention);
      referenced = true;
      coined = true;
      expect(await mentions()).toContainEqual(mention);
      coined = false;
      store.addFacts([fact]);
      expect(await mentions()).toContainEqual(mention);
    } finally { store.close(); }
  });

  it('distinguishes a duplicated action ID from actual knowledge, even with a second speaker', async () => {
    const { store, engine } = await fixtureEngine();
    try {
      const object = 'serve-soup';
      store.savePlotPoint({ id: object, description: 'Mara serves soup.' });
      const card = store.scene('s02').card;
      store.saveCard({ ...card, plot_points: [...card.plot_points, object] });
      const extract = fixtureExtractor(store);
      const event = { subject: 'mara', predicate: 'event' as const, object, confidence: 1 };
      const actor = { ...event, predicate: 'mentions' as const };
      const other = { ...actor, subject: [...store.project.characters.keys()].find((id) => id !== 'mara')! };
      engine.agents.extract = async (input) => ({ ...await extract(input), facts: [event, actor, other] });
      expect((await runExtraction(store, engine.agents, 's02')).facts).toEqual([event, other]);
      store.addFacts([{ id: object, statement: 'A real fact.' }]);
      expect((await runExtraction(store, engine.agents, 's02')).facts).toEqual([event, actor, other]);
    } finally { store.close(); }
  });

  it('requires a named originator and a listener who learns the fact, without overriding later reveals', async () => {
    const { store, engine } = await fixtureEngine();
    const fact = 'expedition-cancelled';
    store.addFacts([{ id: fact, statement: 'Mara cancels the expedition in front of Jory.' }]);
    const learner = (character: string, learns: string[]) => ({ character, learns, forgets: [], location: null, wants: null, feels: {}, alive: true });
    let learns = [fact];
    engine.agents.extract = async () => ({
      facts: [{ subject: 'mara', predicate: 'mentions', object: fact, confidence: 1 }],
      states: [learner('mara', []), learner('jory', learns)],
      timeline: [], new_facts: [], contradictions: [], obligations: [],
    });
    const extract = () => runExtraction(store, engine.agents, 's05');
    const r = await extract();
    expect(r.states.mara.knows).toContain(fact);
    expect(r.origins).toEqual([{ character: 'mara', fact }]);
    learns = [];
    expect((await extract()).states.mara.knows).not.toContain(fact);
    learns = [fact];
    store.scene('s07').card.reveals.push(fact);
    expect((await extract()).states.mara.knows).not.toContain(fact);
    store.scene('s07').card.reveals.pop();
    store.project.factGlossary.facts.find((f) => f.id === fact)!.statement = 'Jory cancels the expedition.';
    expect((await extract()).states.mara.knows).not.toContain(fact);
    store.close();
  });

  it('keeps what the card plans a character to know when the prose has them say it', async () => {
    const { store, engine } = await fixtureEngine();
    const card = store.scene('s05').card;
    const planned = card.deltas.find((d) => d.learns.length)!;
    const says = async () => ({
      facts: [{ subject: planned.character, predicate: 'mentions' as const, object: planned.learns[0], confidence: 1 }],
      states: [{ character: planned.character, learns: [], forgets: [], location: null, wants: null, feels: {}, alive: true }],
      timeline: [],
      new_facts: [],
      contradictions: [],
    });
    const r = await runExtraction(store, { ...engine.agents, extract: says } as any, 's05');
    expect(r.states[planned.character].knows).toContain(planned.learns[0]);
  });

  it('keeps the knowledge of a character the prose brings in who is not on the card', async () => {
    const { store, engine } = await fixtureEngine();
    const order = sceneOrder(store.project);
    const card = store.scene('s05').card;
    const [id, ch] = [...store.project.characters].find(([cid, c]) => !card.characters.includes(cid) && order.slice(0, order.indexOf('s05')).some((s) => c.state[s]?.knows.length))!;
    const known = order.slice(0, order.indexOf('s05')).reverse().map((s) => ch.state[s]).find(Boolean)!.knows;
    const walksIn = async () => ({
      facts: [],
      states: [{ character: id, learns: [], forgets: [], location: null, wants: null, feels: {}, alive: true }],
      timeline: [],
      new_facts: [],
      contradictions: [],
    });
    const r = await runExtraction(store, { ...engine.agents, extract: walksIn } as any, 's05');
    expect(r.states[id].knows).toEqual(expect.arrayContaining(known));
    expect(known.length).toBeGreaterThan(0);
  });

  it('a deliberately contradictory scene is flagged, not silently accepted', async () => {
    const { store, engine } = await fixtureEngine();
    // The prose of s05 now has Mara miss the ink entirely; the extractor reports it.
    const contradictory = async () => ({
      facts: [{ subject: 'mara', predicate: 'located_at' as const, object: 'harbour-office', confidence: 0.9 }],
      states: [{ character: 'mara', learns: [], forgets: [], location: 'harbour-office', wants: null, feels: {}, alive: true }],
      timeline: [],
      new_facts: [],
      contradictions: [],
    });
    const r = await runExtraction(store, { ...engine.agents, extract: contradictory } as any, 's05');
    expect(r.contradictions.map((c) => c.field)).toEqual(expect.arrayContaining(['deltas.mara.learns', 'reveals']));
    applyExtraction(store, r);
    expect(store.scene('s05').facts!.contradictions.length).toBeGreaterThan(0);
    // The card was not rewritten to match.
    expect(store.scene('s05').card.reveals).toEqual(['ink-mismatch']);
  });
});

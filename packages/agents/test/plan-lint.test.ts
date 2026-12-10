import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardProblems, deferral, Engine, initProject, stall, type CardsOutput } from '@quillgon/core';
import { OfflineSuite, ScriptedSuite } from '../src/index.js';

describe('plan check: deferral and stalls', () => {
  it('catches a plan that hands choices back to the author (phrases from a real book)', () => {
    expect(deferral('The visible rescue action requires author selection.')).toBeTruthy();
    expect(deferral("Its practical execution depends on the author's access decision; no retrieval is established.")).toBeTruthy();
    expect(deferral('Narrow the search toward the clause without inventing documentary findings.')).toBeTruthy();
    expect(deferral('Carry the search into the choice through an author-selected mechanism.')).toBeTruthy();
    expect(deferral('Turn the request into a search, while reserving the practical access action for the author.')).toBeTruthy();
  });

  it('leaves ordinary plans alone', () => {
    expect(deferral('Della pries the panel off with a scalpel and reads the clause aloud.')).toBeNull();
    expect(deferral('The author of the contract is long dead; his name is on the last page.')).toBeNull();
    expect(stall('The machines take her left hand. She keeps the scalpel.')).toBeNull();
  });

  it('flags two static scenes in a row, not one', () => {
    const card = (id: string, outcome: string) => ({ id, purpose: '', beats: [], outcome });
    expect(cardProblems([card('s1', 'The clause remains inconclusive.'), card('s2', 'She steals a cutter.')])).toEqual([]);
    const two = cardProblems([card('s1', 'The clause remains inconclusive.'), card('s2', 'Neither the machines nor the clause allow it.')]);
    expect(two.map((p) => p.kind)).toEqual(['stalled']);
  });

  it('sends deferring cards back once with the problems named, and keeps the better attempt', async () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'book-')), 'lint');
    const store = await initProject(dir, { title: 'Lint', offline: true });
    const base = new OfflineSuite();
    let attempt = 0;
    const agents = new ScriptedSuite({
      cards: async (i) => {
        const out: CardsOutput = await base.cards(i);
        if (attempt++ === 0) out.alternatives[0].cards[0].beats[0] = 'The rescue happens through an author-selected mechanism.';
        return out;
      },
    });
    const engine = new Engine(store, agents);
    await engine.pipeline.approveIntent({ premise: 'A test.' });
    await engine.pipeline.proposePlotPoints();
    for (const pp of store.project.plotPoints.values()) engine.pipeline.acceptPlotPoint(pp.id);
    await engine.pipeline.proposeStructures();
    await engine.pipeline.pickStructure(0);
    const ch = engine.pipeline.chapters()[0];
    const out = await engine.pipeline.proposeCards(ch.id);
    const cardCalls = agents.calls.filter((c) => c.method === 'cards');
    expect(cardCalls).toHaveLength(2);
    expect((cardCalls[1].input as { revise: string[] }).revise.join(' ')).toMatch(/leaves a choice to the author/);
    expect(cardProblems(out.alternatives[0].cards)).toEqual([]);
  });
});

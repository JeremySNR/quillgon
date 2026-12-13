import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { draftProblems, Engine, fitSceneCounts, initProject, sceneBudget, scenesIn, type ExtractionResult } from '@quillgon/core';
import { ScriptedSuite } from '../src/index.js';

async function plannedBook(agents = new ScriptedSuite({})) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'book-')), 'shape');
  const store = await initProject(dir, { title: 'Shape', offline: true });
  const engine = new Engine(store, agents);
  const pl = engine.pipeline;
  await pl.approveIntent({ premise: 'A test.' });
  await pl.proposePlotPoints();
  for (const pp of store.project.plotPoints.values()) pl.acceptPlotPoint(pp.id);
  await pl.proposeStructures();
  await pl.pickStructure(0);
  await pl.defaultCards();
  return { store, engine, pl, agents };
}

describe('scene budget', () => {
  it('sizes a 40,000-word book at about twenty scenes', () => {
    expect(sceneBudget(40000)).toEqual({ ideal: 20, min: 14, max: 30 });
  });

  it('brings seventy thin scenes down to the budget, keeping proportions', () => {
    const counts = [4, 4, 3, 4, 3, 4, 3, 4, 4, 4, 3, 4, 4, 4, 3, 4, 3, 4, 3, 3];
    const fitted = fitSceneCounts(counts, 40000);
    expect(fitted.reduce((n, c) => n + c, 0)).toBe(20);
    expect(fitted.every((c) => c >= 1)).toBe(true);
  });

  it('leaves a plan inside the budget alone, and never drops a chapter', () => {
    const ok = [2, 3, 2, 3, 2, 3, 2, 3];
    expect(fitSceneCounts(ok, 40000)).toBe(ok);
    expect(fitSceneCounts(Array(30).fill(3), 20000)).toEqual(Array(30).fill(1));
  });
});

describe('critique findings to scenes', () => {
  const order = ['s001', 's002', 's003', 's030', 's031', 's032', 's033', 's048', 's050', 's056', 's060'];
  const chapters = [{ id: 'ch02-the-return', scenes: ['s003'] }];
  it('reads ids, ranges in any dash and chapter ids', () => {
    expect(scenesIn('s030-s033; s048–s056', order, chapters)).toEqual(['s030', 's031', 's032', 's033', 's048', 's050', 's056']);
    expect(scenesIn('s001 to s002, and ch02-the-return', order, chapters)).toEqual(['s001', 's002', 's003']);
    expect(scenesIn('the middle', order, chapters)).toEqual([]);
  });
});

describe('the plan acts on its critique', () => {
  it('sends the named scenes to the card reviser with the finding as the reason, and applies the change', async () => {
    const agents = new ScriptedSuite({
      reviseCard: async (i) => ({
        action: 'revise',
        justification: 'Gave the scene a new event.',
        card: { ...i.card, outcome: 'The door is welded shut behind her.' },
        needs_decision: [],
      }),
    });
    const { store, pl } = await plannedBook(agents);
    const order = store.order();
    const target = order[1];
    const results = await pl.reviseFromCritique({
      findings: [
        { kind: 'sagging-middle', where: target, evidence: 'Nothing changes.', suggestion: 'Weld a door.', severity: 'high' },
        { kind: 'archetype', where: order[0], evidence: 'Minor.', suggestion: '', severity: 'low' },
      ],
    });
    expect(results.map((r) => r.scene)).toEqual([target]);
    expect(results[0].changed).toBe(true);
    const call = agents.calls.find((c) => c.method === 'reviseCard')!;
    expect((call.input as { reasons: string[] }).reasons.join(' ')).toMatch(/sagging-middle: Nothing changes/);
    expect(store.scene(target).card.outcome).toBe('The door is welded shut behind her.');
    expect(store.readReport('plan-revisions.json')).toContain(target);
  });

  it('prevents a critique pass from leaving dangling story, character and promise references', async () => {
    const { store, pl } = await plannedBook(new ScriptedSuite({
      reviseCard: async ({ card }) => ({
        action: 'revise', justification: 'A cost.', needs_decision: [],
        card: { ...card, outcome: 'A choice.', pov: 'missing', stories: ['missing'], sets_up: ['missing'], pays_off: ['missing'], plot_points: ['missing'], threads_touched: ['missing'] },
      }),
    }));
    const target = store.order()[1];
    const pov = store.scene(target).card.pov;
    await pl.reviseFromCritique({ findings: [{ kind: 'sagging-middle', where: target, evidence: 'A stall.', suggestion: 'Show a cost.', severity: 'high' }] });
    expect(store.scene(target).card).toMatchObject({ pov, outcome: 'A choice.', sets_up: [], pays_off: [], stories: [] });
    expect(store.issues.filter((v) => v.message.includes('missing'))).toEqual([]);
    store.close();
  });

  it('shows the card planner what each main character has already done', async () => {
    const { store, pl } = await plannedBook();
    const order = store.order();
    const moves = pl.moves(order);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves[0].so_far.length).toBeGreaterThanOrEqual(2);
    expect(moves[0].so_far[0]).toMatch(/^s\d{3} /);
  });
});

describe('the fix pass only fixes what prose can fix', () => {
  it('ignores the timeline file order and card times', () => {
    const ex = { output: { contradictions: [] } } as unknown as ExtractionResult;
    const issues = [
      { kind: 'time-backwards' as const, scene: 's005', severity: 'low' as const, message: 'timeline event "e-s005-1" is listed after a later event' },
      { kind: 'dead-acts' as const, scene: 's005', severity: 'high' as const, message: 'Ruth appears in s005 but died in s004' },
    ];
    const p = { characters: new Map(), factGlossary: { facts: [] } } as never;
    expect(draftProblems(p, 's005', new Set(), issues, ex)).toEqual(['Ruth appears in s005 but died in s004']);
  });
});

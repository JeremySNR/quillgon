import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  adaptiveStatus, draftFromBrief, Engine, GraphStore, initProject, setAdaptive, type BookKind,
} from '@quillgon/core';
import { ScriptedSuite } from '../src/index.js';

const opened: GraphStore[] = [];
const premise = 'A mosaic maker is hired to remove someone from her own work.';
async function start(kind: BookKind = 'novel') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'from-brief-'));
  const store = await initProject(dir, { title: 'The Wrong Saint', offline: true, kind, target_words: 9500, screenplay: { pages: 5 } });
  opened.push(store);
  const agents = new ScriptedSuite();
  return { store, agents, engine: new Engine(store, agents) };
}
afterEach(() => {
  for (const s of opened.splice(0)) {
    s.close();
    fs.rmSync(s.dir, { recursive: true, force: true });
  }
});

describe('explicit first draft', () => {
  it('saves an edition before enabling, preserves all model choices and does not start work by itself', async () => {
    const { engine, store, agents } = await start();
    const before = store.book;
    const initial = engine.estimate();
    expect(initial.words_to_write).toBeGreaterThan(9000);
    expect(initial.lines.some((line) => line.stage === 'prose')).toBe(true);
    expect(initial.adaptive_remaining_usd).toBeUndefined();
    await expect(draftFromBrief(engine, { premise })).rejects.toThrow('Turn on');
    const status = await setAdaptive(store, { enabled: true, budget_usd: 1.75 });
    expect(store.book).toMatchObject({ models: before.models, agents: before.agents, efforts: before.efforts });
    expect(store.project.intent.premise).toBe('');
    expect(engine.estimate().adaptive_remaining_usd).toBe(1.75);
    expect((await store.repo.branches()).all).toContain(status.checkpoint);
    expect(agents.calls).toHaveLength(0);
    await expect(draftFromBrief(engine)).rejects.toThrow(/premise/);
    await expect(setAdaptive(store, { budget_usd: -1 })).rejects.toThrow();
    await expect(store.continueFrom('HEAD~1')).rejects.toThrow(/saved version/);
    expect(await store.repo.currentBranch()).toBe('main');
  });

  it('saves a hand-edited brief before the switch without adding unrelated private files', async () => {
    const { store } = await start();
    const second = GraphStore.open(store.dir, { noIndex: true });
    second.saveIntent({ premise: 'The change made in another editor.' });
    second.close();
    fs.writeFileSync(path.join(store.dir, 'private-diary.txt'), 'This file is outside the book.');
    const status = await setAdaptive(store, { enabled: true });
    expect(store.project.intent.premise).toBe('The change made in another editor.');
    expect(await store.repo.git.raw(['show', status.checkpoint + ':intent.md'])).toContain('another editor');
    expect(await store.repo.git.raw(['ls-tree', '-r', '--name-only', status.checkpoint!])).not.toContain('private-diary');
    expect(await store.repo.git.raw(['ls-files', 'private-diary.txt'])).toBe('');
  });

  it('resumes after a safe stop without another outline or overwriting the first scene', async () => {
    const { store, engine, agents } = await start();
    await setAdaptive(store, { enabled: true });
    const pinned = engine.pipeline.pinPlotPoint({ description: 'She returns the blue stones.' });
    await expect(draftFromBrief(engine, { premise, progress: (stage, _, at) => {
      if (stage === 'write' && at?.safe && at.done! > 0) throw new Error('Stop here');
    } })).rejects.toThrow('Stop here');
    const first = store.order()[0];
    const old = store.scene(first).prose!.body;
    const before = agents.calls.filter((c) => ['structures', 'plotPoints', 'critique'].includes(c.method)).length;
    store.reload();
    expect(adaptiveStatus(store).started).toBe(true);
    const again = new Engine(store, agents);
    const answer = await draftFromBrief(again);
    expect(answer).toMatchObject({ missing: 0 });
    expect(agents.calls.filter((c) => ['structures', 'plotPoints', 'critique'].includes(c.method))).toHaveLength(before);
    expect(store.scene(first).prose?.body).toBe(old);
    expect(store.project.plotPoints.get(pinned.id)).toMatchObject({ locked: true, description: pinned.description });
    const calls = agents.calls.length;
    const hash = await store.repo.head();
    expect(await draftFromBrief(again)).toMatchObject({ written: 0, missing: 0 });
    expect(await store.repo.head()).toBe(hash);
    expect(agents.calls).toHaveLength(calls);
    await setAdaptive(store, { enabled: false });
    expect(store.scene(first).prose?.body).toBe(old);
    expect(store.book.stage).toBe('complete');
  }, 60000);

  it('leaves outstanding author choices alone', async () => {
    const { store, engine, agents } = await start();
    await setAdaptive(store, { enabled: true });
    await engine.pipeline.approveIntent({ premise });
    await expect(draftFromBrief(engine, { premise: 'Replacement idea' })).rejects.toThrow(/existing brief/);
    await engine.pipeline.proposePlotPoints();
    const calls = agents.calls.length;
    await expect(draftFromBrief(engine)).rejects.toThrow(/pending/);
    expect(agents.calls).toHaveLength(calls);
    expect(store.project.intent.premise).toBe(premise);
    expect(store.order()).toEqual([]);
  });

  it('pauses when an author changes the brief midway', async () => {
    const { store, engine, agents } = await start();
    await setAdaptive(store, { enabled: true });
    await expect(draftFromBrief(engine, { premise, progress: (stage) => {
      if (stage === 'structures') throw new Error('Stop');
    } })).rejects.toThrow('Stop');
    store.saveIntent({ ...store.project.intent, ending_type: 'A circular ending.' });
    const calls = agents.calls.length;
    await expect(draftFromBrief(engine)).rejects.toThrow(/changed/);
    expect(agents.calls).toHaveLength(calls);
  });

  it.each(['memoir', 'life-story'] as const)('never invents a %s from a brief', async (kind) => {
    const { store, engine, agents } = await start(kind);
    await setAdaptive(store, { enabled: true });
    await expect(draftFromBrief(engine, { premise })).rejects.toThrow(/interviews/);
    expect(agents.calls).toHaveLength(0);
    expect(store.project.intent.premise).toBe('');
  });
});

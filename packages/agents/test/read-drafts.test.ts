import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Engine, GraphStore, adaptiveStatus, compareDrafts, exportDraftPanel, initProject, previewReading, savedReading,
  scoreReadingPanel, setAdaptive, type PairInput,
} from '@quillgon/core';
import { ModelAdapter, ModelSuite, type RawRequest } from '../src/index.js';

const stores: GraphStore[] = [];
afterEach(() => { for (const s of stores.splice(0)) s.close(); });

const first = 'She paid for the coffee. “Keep the change.”';
const second = 'She paid for the coffee. “Save me a place.”';
async function editions() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-readings-'));
  const store = await initProject(dir, { title: 'Secret title', premise: 'Secret brief' });
  stores.push(store);
  await setAdaptive(store, { enabled: true, form: 'story', story_note: 'Secret note' });
  store.saveCharacter({ bio: { id: 'ana', name: 'Ana' } });
  store.saveStructure({ acts: [{ id: 'a1', title: 'Secret act', chapters: [
    { id: 'c1', title: 'Secret chapter', scenes: ['s1'], summary: '', planned_scenes: 1 },
  ] }] });
  store.saveCard({ id: 's1', title: 'Secret scene', pov: 'ana', characters: ['ana'], location: 'cafe' });
  store.saveProse('s1', first, 'author');
  store.updateBook({ stage: 'complete' });
  await store.commit('First story');
  await store.repo.createBranch('alternative');
  store.saveProse('s1', second, 'author');
  await store.commit('Another story');
  const requests: RawRequest[] = [];
  const mock = { altered: false, intervene: () => {} };
  const adapter = new ModelAdapter({ openai: { provider: 'openai', async call(req) {
    requests.push(req);
    const last = req.messages[0].content.split('\n\n').at(-1)!;
    const data: PairInput = JSON.parse(last);
    const a = data.a.includes(first);
    mock.intervene();
    return {
      text: JSON.stringify({ winner: a ? 'b' : 'a', a: mock.altered ? 'Invented quotation.' : a ? first : second,
        b: a ? second : first, reason: 'An invitation survives the scene.', risk: '', voice: '' }),
      inputTokens: 340, outputTokens: 116, model: req.config.model,
    };
  } } }, () => store.book, (v) => store.appendReport('costs.jsonl', JSON.stringify(v)));
  const suite = new ModelSuite(adapter, { book: () => store.book, intent: () => store.project.intent });
  return { store, engine: new Engine(store, suite), requests, mock };
}

describe('reading other versions without switching branches', () => {
  it('keeps both versions and the writing allowance intact while reading in both orders', async () => {
    const { store, engine, requests } = await editions();
    const original = await store.repo.head();
    const plan = await previewReading(store, 'main');
    expect(plan).toMatchObject({ current: 'alternative', branch: 'main', provider: 'openai' });
    expect(JSON.stringify(plan)).not.toContain('Secret');
    expect(requests).toHaveLength(0);
    const steps: number[] = [];
    const r = await compareDrafts(engine, 'main', plan.version, 1, (_stage, _detail, at) => steps.push(at!.done!));
    expect(steps).toEqual([0, 1, 2, 3]);
    expect(r.result).toMatchObject({ winner: 'a', agreement: 'consistent', method: 'both' });
    expect(r.estimatedUSD).toBeGreaterThan(0);
    expect(r.file).toBeTruthy();
    expect(JSON.parse(fs.readFileSync(r.file!, 'utf8')).version).toBe(plan.version);
    expect(fs.readFileSync(r.file!, 'utf8')).not.toMatch(/Secret|api_key_env|base_url/);
    expect(requests).toHaveLength(4);
    for (const req of requests) {
      const input = req.messages[0].content;
      expect(input).toContain(first);
      expect(input).toContain(second);
      expect(input).not.toMatch(/Secret|alternative|main|story_note|book\.yaml/);
    }
    expect(adaptiveStatus(store).spent).toBe(0);
    expect(store.readReport('costs.jsonl')!.trim().split('\n')).toHaveLength(4);
    expect(await store.repo.head()).toEqual(original);
    expect(store.scene('s1').prose?.body).toBe(second);
  });

  it('guards the branch, metered budget, source pages and literal citations', async () => {
    const { store, engine, requests, mock } = await editions();
    for (const bad of ['alternative', 'other', 'HEAD~2', 'main:book.yaml', '--help']) {
      await expect(savedReading(store, bad)).rejects.toThrow();
    }
    const plan = await previewReading(store, 'main');
    for (const n of [NaN, 0, 101, .00001]) await expect(compareDrafts(engine, 'main', plan.version, n)).rejects.toThrow(/budget/);
    store.saveProse('s1', second + ' She waited.', 'author');
    await expect(compareDrafts(engine, 'main', plan.version, 1)).rejects.toThrow(/changed/);
    expect(requests).toHaveLength(0);
    store.saveProse('s1', second, 'author');
    mock.altered = true;
    const r = await compareDrafts(engine, 'main', plan.version, 1);
    expect(r.result).toMatchObject({ winner: 'tie', agreement: 'unverified', open: { votes: [] }, craft: { votes: [] } });
    expect(requests).toHaveLength(4);
    mock.intervene = () => store.saveProse('s1', first, 'author');
    await expect(compareDrafts(engine, 'main', plan.version, 1)).rejects.toThrow(/changed/);
    expect(requests).toHaveLength(5);
    expect(store.scene('s1').prose?.body).toBe(first);
  });

  it('exports only reading copies and a private key, even with notes on both versions', async () => {
    const { store, requests } = await editions();
    const { dir } = await exportDraftPanel(store, 'main');
    expect(scoreReadingPanel(dir).responses).toBe(0);
    const file = fs.readFileSync(path.join(dir, 'readers', 'reader-1.html'), 'utf8');
    expect(file).toContain(first);
    expect(file).toContain(second);
    expect(file).not.toMatch(/Secret|alternative|story_note|book\.yaml/);
    const versions = JSON.parse(fs.readFileSync(path.join(dir, 'private', 'versions.json'), 'utf8'));
    expect(versions).toMatchObject({ original: 'alternative', revision: 'main' });
    expect(requests).toHaveLength(0);
    await store.openWhatIf('main');
    store.updateBook({ stage: 'prose' });
    await store.openWhatIf('alternative');
    await expect(exportDraftPanel(store, 'main')).rejects.toThrow(/unfinished/);
  });
});

/** Reproducible scale checks for length and recovery. These use practice
 * pages and controlled word-count errors. They say nothing about taste.
 * pnpm check:adaptive-lengths [--film|--prose] [--quick]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { OfflineSuite } from '@quillgon/agents';
import { Engine, initProject, setAdaptive, draftFromBrief, sceneBudgets, type GraphStore } from '@quillgon/core';
import { screenplayFile } from '../packages/server/src/screenplay-export.js';

const { PDFDocument } = createRequire(new URL('../packages/server/package.json', import.meta.url))('pdf-lib');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-lengths-'));
const quick = process.argv.includes('--quick');
const results: object[] = [];
const log = (data: object) => { results.push(data); console.log(JSON.stringify(data)); };
const premise = 'A dry cleaner has mislaid a borrowed wedding dress. The bride returns a day early.';
function check(store: GraphStore) {
  store.reload();
  assert.deepEqual(store.errors(), []);
  for (const id of store.order()) {
    assert.ok(store.scene(id).prose?.body.trim());
    assert.equal(store.sceneSync(id).state, 'in_sync');
  }
}

async function film(pages: number) {
  const settings = { pages, character_led: true, two_takes: true };
  const store = await initProject(path.join(root, 'film-' + pages), {
    kind: 'screenplay', title: 'The Dress', premise, offline: true, screenplay: settings,
  });
  try {
    await setAdaptive(store, { enabled: true });
    const e = new Engine(store, new OfflineSuite());
    await draftFromBrief(e);
    check(store);
    const actual = e.screenplay.summary();
    const scripts = await Promise.all((['pdf', 'fountain', 'fdx'] as const).map((f) => screenplayFile(store, f)));
    const pdf = await PDFDocument.load(scripts[0].data);
    const printed = pdf.getPageCount() - 1;
    assert.equal(printed, actual.pages);
    assert.equal(actual.missing, 0);
    assert.ok(scripts.every((s) => s.pages === printed));
    for (const page of pdf.getPages()) assert.deepEqual(page.getSize(), { width: 612, height: 792 });
    const headings = scripts[2].data.toString().match(/Type="Scene Heading"/g)?.length;
    assert.equal(headings, store.order().length);
    const reloaded = await initProject(path.join(root, 'reopen-' + pages), {
      kind: 'screenplay', title: store.book.title, offline: true, screenplay: settings,
    });
    try {
      const imported = new Engine(reloaded, new OfflineSuite()).screenplay;
      await imported.import(scripts[1].data.toString());
      const roundTrip = imported.summary();
      // A dropped line or a changed character cue can leave the number of pages unchanged.
      const editable = ['fountain', 'fdx'] as const;
      for (const [i, format] of editable.entries()) {
        const again = await screenplayFile(reloaded, format);
        assert.ok(again.data.equals(scripts[i + 1].data), format + ' changed after importing the ' + pages + '-page script');
      }
      log({ mode: 'screenplay', target: pages, printed, imported: roundTrip.pages, headings, identicalFormats: editable });
      assert.equal(printed, pages);
      assert.equal(roundTrip.pages, printed);
      assert.equal(reloaded.order().length, headings);
    } finally { reloaded.close(); }
  } finally { store.close(); }
}

async function prose(target: number, variation: 'short' | 'long' | 'mixed') {
  const store = await initProject(path.join(root, variation), {
    title: 'Scale', kind: 'novel', premise, target_words: target, offline: true,
  });
  try {
    store.updateBook({ writing: { ...store.book.writing, variable_lengths: true } });
    // Only the forecast varies. All the requested chapter sizes and the
    // same simulated writer error are available for the comparison below.
    await setAdaptive(store, { enabled: true, length: true, sequences: false, reader: false, explore: false, preserve: false });
    const agents = new OfflineSuite();
    const calls: { id: string; words: number; factor: number }[] = [];
    agents.write = async (input) => {
      const i = calls.length;
      const factor = variation === 'mixed' ? [1.08, .97, .94, .89, 1.04][i % 5] : variation === 'short' ? .91 : 1.09;
      const count = Math.round(input.target_words * factor);
      calls.push({ id: input.card.id, words: input.target_words, factor });
      return { prose: ('test '.repeat(count)).trim() + '.', needs_decision: [] };
    };
    const engine = new Engine(store, agents);
    await draftFromBrief(engine);
    check(store);
    const budgets = sceneBudgets(store.project);
    const ids = store.order();
    assert.deepEqual(calls.map(({ id }) => id), ids);
    const base = calls.reduce((n, c) => n + Math.round(budgets.get(c.id)! * c.factor), 0);
    const written = ids.reduce((n, id) => n + store.scene(id).prose!.meta.word_count, 0);
    const moves = calls.map(({ id, words }) => Math.abs(words / budgets.get(id)! - 1));
    const max = Math.max(...moves);
    const first = store.scene(ids[0]).prose!.body;
    await draftFromBrief(engine);
    assert.equal(calls.length, ids.length);
    assert.equal(first, store.scene(ids[0]).prose!.body);
    log({ mode: 'simulated prose', target, variation, scenes: ids.length, fixed: base, adaptive: written,
      largestChangePct: +(100 * max).toFixed(2), lastChangePct: +(100 * moves.at(-1)!).toFixed(2) });
    assert.ok(max <= .201, 'the adjustment exceeded the rounding allowance');
    assert.ok(Math.abs(written - target) < Math.abs(base - target), 'the forecast failed to reduce drift');
  } finally { store.close(); }
}

try {
  if (!process.argv.includes('--prose')) {
    for (const n of quick ? [1, 6, 14] : [1, 5, 6, 10, 14, 90, 100, 105, 120, 180]) await film(n);
  }
  if (!process.argv.includes('--film')) {
    for (const profile of ['short', 'long', 'mixed'] as const) await prose(quick ? 12000 : 80000, profile);
  }
  assert.ok(results.length, 'Use --film or --prose individually, or neither for the full run.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

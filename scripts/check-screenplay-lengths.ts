/**
 * Offline PDF and pagination regression. No provider, keys or existing project.
 * Send --out to an empty folder. Set --from and --to to test a smaller range.
 * With --vary the simulated writer intentionally over/undershoots its brief.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { OfflineSuite, ScriptedSuite } from '@quillgon/agents';
import { Engine, filmScenes, GraphStore, initProject, layoutScreenplay, scriptChecks, SCRIPT_ROWS } from '@quillgon/core';
import { screenplayFile } from '@quillgon/server';

const { values } = parseArgs({ options: {
  'character-led': { type: 'boolean' },
  out: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, stride: { type: 'string' }, vary: { type: 'boolean' },
} });
const first = Number(values.from ?? 1);
const last = Number(values.to ?? 180);
const stride = Number(values.stride ?? 1);
if (!values.out || ![first, last, stride].every(Number.isInteger) || first < 1 || last > 180 || first > last || stride < 1)
  throw new Error('Choose --out PATH, a page range within 1–180 and a positive stride.');
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
// The projects live only for this run. On recent Git versions auto
// maintenance would detach a background process after each test commit.
const configIndex = Number(process.env.GIT_CONFIG_COUNT ?? 0);
process.env['GIT_CONFIG_KEY_' + configIndex] = 'maintenance.auto';
process.env['GIT_CONFIG_VALUE_' + configIndex] = 'false';
process.env.GIT_CONFIG_COUNT = String(configIndex + 1);
const offline = new OfflineSuite();

async function run(pages: number) {
  const start = Date.now();
  const file = path.join(out, pages + '.pdf');
  if (fs.existsSync(file)) throw new Error('Choose a new folder. Already exists: ' + file);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-length-'));
  let store: GraphStore | undefined;
  try {
    store = await initProject(dir, {
      offline: true, kind: 'screenplay', title: 'The Last Bus', screenplay: { pages, character_led: values['character-led'] },
      premise: 'A storm grounds the last bus. The driver has a private reason for wanting to get it through.',
    });
    const attempts = new Map<string, number>();
    const agents = new ScriptedSuite({
      filmOutline: async (input) => {
        const film = await offline.filmOutline(input);
        const spans = ['compact', 'expansive', 'regular'] as const;
        if (values['character-led'] && input.sequences > 1)
          film.sequences.forEach((s, i) => { s.span = spans[i % spans.length]; });
        return film;
      },
      filmChallenge: async ({ scenes }) => ({
        risks: [{ kind: 'motive', question: 'What makes them stay for another delivery?', quote: scenes.at(-1)!.turn,
          setup: scenes[0].id, decision: scenes.at(-1)!.id }],
        pace: pages < 8 ? [] : [{ from: scenes[1].id, to: scenes.at(-2)!.id, cut: 'Shorten the route checks.', develop: 'Let the choice take time.' }],
      }),
      filmDevelop: async ({ scenes }) => ({ facts: [], revisions: [
        { id: scenes[0].id, pressure: 'A parcel slides to the end of the belt.', turn: scenes[0].turn, unsaid: '', reason: 'Place the arrival.' },
      ], resolutions: [
        { id: 'q1', show: 'A parcel slides to the end of the belt.', consequence: 'They carry it home together.' },
      ] }),
      filmWrite: async (input) => {
        const attempt = attempts.get(input.id) ?? 0;
        attempts.set(input.id, attempt + 1);
        // Deterministic errors in both directions, with a smaller error on
        // a second attempt. Only the normal engine can ask for another try.
        const n = Number(input.id.slice(1)) + pages;
        const factor = !values.vary ? 1 : attempt === 0 ? [0.55, 1.16, 1.51, 0.8, 1.32, 0.94][n % 6]
          : attempt === 1 ? (n % 2 ? 1.07 : 0.93) : 1;
        return offline.filmWrite({ ...input, rows: Math.max(5, Math.round(input.rows * factor)) });
      },
      filmRead: async ({ scene }) => ({ continuity: scene.turn, edits: [] }),
      filmEvidence: async ({ checks }) => checks.map(({ id }) => ({
        id, verdict: 'shown', quote: id.endsWith('-setup') ? 'A parcel slides to the end of the belt.' : 'They carry it home together.',
        reason: 'Visible.',
      })),
    });
    const draft = await new Engine(store, agents).screenplay.writeAll();
    store.close();
    store = GraphStore.open(dir);
    const summary = new Engine(store, offline).screenplay.summary();
    const scenes = filmScenes(store);
    const lines = layoutScreenplay(scenes);
    const q = summary.story[0];
    const pacing = store.order().some((id) => store!.scene(id).card.film?.pace);
    const evidence = [q.setup, q.decision].filter((b) => b.status === 'seen').length;
    assert.equal(evidence, 2);
    assert.equal(pacing, pages >= 8);
    assert.equal(store.book.stage, 'complete');
    assert.equal(draft.missing, 0);
    assert.equal(summary.pages, draft.pages);
    assert.equal(summary.pages, lines.pages.length);
    assert.deepEqual(store.errors(), []);
    assert.deepEqual(scriptChecks(scenes).notes.filter((n) => n.kind === 'format'), []);
    for (const sheet of lines.pages) {
      assert(sheet.length && sheet[0].row === 0 && sheet.at(-1)!.row < SCRIPT_ROWS);
      assert(!['character', 'heading', 'parenthetical'].includes(sheet.at(-1)!.kind));
    }
    fs.writeFileSync(file, (await screenplayFile(store, 'pdf')).data, { flag: 'wx' });
    const calls = [...attempts.values()];
    return {
      target: pages, pacing, evidence, scenes: scenes.length, pages: lines.pages.length, lastRow: lines.pages.at(-1)!.at(-1)!.row + 1,
      varied: !!values.vary, secondAttempts: calls.filter((n) => n > 1).length, thirdAttempts: calls.filter((n) => n > 2).length,
      ms: Date.now() - start, pass: draft.delta === 0,
    };
  } finally {
    store?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
for (let pages = first; pages <= last; pages += stride) {
  try {
    const result = await run(pages);
    console.log(JSON.stringify(result));
    if (!result.pass) process.exitCode = 1;
  } catch (err) {
    console.log(JSON.stringify({ target: pages, pass: false, error: String(err) }));
    process.exitCode = 1;
  }
}

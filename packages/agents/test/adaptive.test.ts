import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  adaptiveStatus, setAdaptive, initProject, Engine, GraphStore, readBoth, compareReadings, applySpanEdits,
  type AdaptiveAgents, type PairInput, type PageVote, type BookKind, type SpanEdit,
} from '@quillgon/core';
import { plannedDirection } from '../../core/src/engine/film-memory.js';
import { alternative, rememberQuestions, routeInput, windows } from '../../core/src/engine/adaptive-plan.js';
import { lengthBias, remainingWords, measureScene } from '../../core/src/engine/adaptive-length.js';
import { closeReading, entering, explore, lifeDirection } from '../../core/src/engine/adaptive-reader.js';
import { extra, logOf, markGenerated, mayAdapt } from '../../core/src/engine/adaptive-state.js';
import { ModelAdapter, ModelSuite, OfflineSuite, ScriptedSuite, type Backend, type RawRequest } from '../src/index.js';

const stores: GraphStore[] = [];
const brief = 'A pilot needs to rescue a stranger in one afternoon.';
const marker = 'two tickets on the counter';
const silent = () => undefined;
const pair: PairInput = { purpose: 'sequence', kind: 'novel', before: '', a: 'He asked for silence.', b: 'She turned down the lamp.' };
const vote = (p: PairInput, winner: PageVote['winner']): PageVote => ({
  winner, a: p.a.slice(0, 31).trim(), b: p.b.slice(0, 31).trim(), reason: 'An answer changes the listener.', voice: 'Take time over an ordinary task.', risk: '',
});
async function setup(kind: BookKind = 'novel', enable = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adaptive-'));
  const store = await initProject(dir, { title: 'Last Call', kind, premise: brief, offline: true, target_words: 9600, screenplay: { pages: 7, story_check: false } });
  stores.push(store);
  const agents = new ScriptedSuite();
  const engine = new Engine(store, agents);
  if (enable) await setAdaptive(store, { enabled: true });
  return { dir, engine, store, agents };
}
async function plan(engine: Engine) {
  const p = engine.pipeline;
  await p.approveIntent({});
  for (const id of (await p.proposePlotPoints()).created) p.acceptPlotPoint(id);
  await p.finishPlotPoints();
  await p.proposeStructures();
  await p.pickStructure(0);
  await p.defaultCards();
}
afterEach(() => { for (const store of stores.splice(0)) store.close(); });
const preferChange: AdaptiveAgents['compare'] = async (p) => vote(p, p.purpose === 'sequence' ? (p.a.includes(marker) ? 'a' : 'b') : 'tie');

describe('independent reading', () => {
  it('uses neither only for consistent shared failure, separates ties and rejects invented evidence', async () => {
    const agents = new OfflineSuite();
    for (const [first, next, result] of [['a', 'b', 'a'], ['b', 'a', 'b'], ['a', 'a', 'tie'], ['tie', 'tie', 'tie'], ['neither', 'neither', 'neither'], ['neither', 'tie', 'tie']] as const) {
      agents.adaptive.compare = async (p) => vote(p, p.a === pair.a ? first : next);
      const verdict = await readBoth(agents, pair);
      expect(verdict.winner).toBe(result);
      if (first === 'a' && next === 'a') {
        expect(verdict.reasons[0]).toContain('disagreed');
        expect(verdict.reasons[2]).toContain('A = alternative');
      }
    }
    agents.adaptive.compare = async (p) => ({ ...vote(p, p.a === pair.a ? 'b' : 'a'), a: 'Invented quotation.' });
    expect((await readBoth(agents, pair)).winner).toBe('tie');
  });

  it('completes both benchmark reads even if the first vote fails its evidence check', async () => {
    const agents = new OfflineSuite();
    const calls: string[] = [];
    agents.adaptive.compare = async (p) => {
      calls.push(p.a);
      return { ...vote(p, 'a'), a: calls.length === 1 ? 'Missing quote' : p.a };
    };
    expect(await readBoth(agents, { ...pair, purpose: 'benchmark' })).toMatchObject({
      winner: 'tie', votes: [], agreement: 'unverified',
      unmatched: [{ order: 1, letter: 'a', project: 'first', claimed: 'Missing quote' }],
    });
    expect(calls).toEqual([pair.a, pair.b]);
  });

  it('identifies both sources on a reversed misquotation without letting the draft learn the invented material', async () => {
    const agents = new OfflineSuite();
    agents.adaptive.compare = async (p) => p.a === pair.a ? vote(p, 'a') : {
      ...vote(p, 'b'), a: 'Then she turned down the lamp.', b: 'He liked the quiet.',
    };
    const result = await readBoth(agents, { ...pair, purpose: 'benchmark' });
    expect(result).toMatchObject({
      winner: 'tie', votes: [], agreement: 'unverified',
      unmatched: [
        { order: 2, letter: 'a', project: 'second', claimed: 'Then she turned down the lamp.' },
        { order: 2, letter: 'b', project: 'first', claimed: 'He liked the quiet.' },
      ],
    });
    const inDraft = await readBoth(agents, pair);
    expect(inDraft).not.toHaveProperty('unmatched');
    expect(JSON.stringify(inDraft)).not.toContain('liked the quiet');
    expect(inDraft.votes).toEqual([]);
  });

  it('separates a split vote from a shared tie or a change of preference under an open question', async () => {
    const agents = new OfflineSuite();
    const work: PairInput = { ...pair, purpose: 'benchmark' };
    const calls: PairInput[] = [];
    agents.adaptive.compare = async (p) => {
      calls.push(p);
      return vote(p, (p.question === 'open') === (p.a === pair.a) ? 'a' : 'b');
    };
    await expect(compareReadings(agents, work, 'both')).resolves.toMatchObject({
      winner: 'tie', agreement: 'different preferences', open: { winner: 'a' }, craft: { winner: 'b' },
    });
    expect(calls.map((p) => [p.question, p.a])).toEqual([
      ['open', pair.a], ['open', pair.b], ['craft', pair.a], ['craft', pair.b],
    ]);
    agents.adaptive.compare = async (p) => vote(p, 'a');
    expect(await compareReadings(agents, work, 'both')).toMatchObject({ winner: 'tie', agreement: 'split' });
    agents.adaptive.compare = async (p) => vote(p, 'tie');
    expect(await compareReadings(agents, work, 'open')).toMatchObject({ winner: 'tie', agreement: 'consistent' });
    agents.adaptive.compare = async (p) => ({ ...vote(p, 'tie'), a: 'This text never appeared.' });
    expect(await compareReadings(agents, work, 'both')).toMatchObject({ winner: 'tie', agreement: 'unverified' });
    await expect(compareReadings(agents, { ...work, before: 'The brief' })).rejects.toThrow(/anonymous/);
    await expect(compareReadings(agents, pair)).rejects.toThrow(/anonymous/);
  });

  it('sends neither brief nor plan nor model instructions to the reader or blind judge', async () => {
    const { store } = await setup();
    const sent: RawRequest[] = [];
    const backend: Backend = { provider: 'openai', async call(req) {
      sent.push(req);
      const out = sent.length === 1 ? { passage: pair.a, strength: '', impression: '', expectation: '', drift: '' } : vote(pair, 'tie');
      return { text: JSON.stringify(out), inputTokens: 1, outputTokens: 1, model: req.config.model };
    } };
    const book = () => ({ ...store.book, models: {} });
    const agents = new ModelSuite(new ModelAdapter({ openai: backend }, book), { book, intent: () => store.project.intent });
    await agents.adaptive.observe({ kind: 'novel', pages: pair.a, memory: '' });
    await agents.adaptive.compare(pair);
    await agents.adaptive.compare({ ...pair, purpose: 'benchmark', question: 'open' });
    expect(JSON.stringify(sent[1])).toContain('first consequence');
    expect(JSON.stringify(sent[2])).toContain('put into another reader');
    expect(JSON.stringify(sent[2])).not.toContain('first consequence');
    expect(JSON.stringify(sent)).not.toContain(brief);
    expect(JSON.stringify(sent[0])).not.toContain(pair.b);
    expect(sent.map((r) => r.config.effort)).toEqual(['medium', 'low', 'low']);
    expect(sent.every((r) => r.config.model === 'gpt-6.1-sol')).toBe(true);
  });

  it('auditions once per brief and keeps the losing events out of writing and the graph', async () => {
    const { engine, store, agents } = await setup();
    let count = 0;
    agents.adaptive.trial = async (i) => (++count, i.approach === 'close' ? 'Forgotten sesame biscuits.' : 'The sea of grass.');
    agents.adaptive.compare = async (p) => vote(p, p.a.includes('grass') ? 'a' : 'b');
    await plan(engine);
    expect(count).toBe(2);
    const notes = agents.calls.filter((c) => ['plotPoints', 'structures', 'cards'].includes(c.method));
    expect(JSON.stringify(notes)).toContain('ordinary task');
    expect(JSON.stringify(notes)).not.toMatch(/sesame biscuits|sea of grass/);
    expect(adaptiveStatus(store).voice).toMatch(/ordinary task/);
    expect(adaptiveStatus(store).examples).toEqual(['The sea of grass.']);
    store.saveIntent({ ...store.project.intent, tone: 'an elegy' });
    expect(adaptiveStatus(store).voice).toBeUndefined();
    expect(adaptiveStatus(store).examples).toBeUndefined();
  });

  it('invalidates the earlier read after a hand edit and omits later prose', async () => {
    const { store, agents, engine } = await setup('screenplay');
    await engine.screenplay.plan();
    const ids = store.order();
    for (const [i, id] of ids.entries()) store.saveProse(id, i < 2 ? pair.a : pair.b, 'generated');
    const seen: string[] = [];
    const observe = agents.adaptive.observe;
    agents.adaptive.observe = async (input) => { seen.push(input.pages); return observe(input); };
    await entering(store, agents, ids[2], silent);
    await entering(store, agents, ids[2], silent);
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toContain(pair.b);
    expect(adaptiveStatus(store).readings).toHaveLength(1);
    store.saveProse(ids[0], 'A different beginning.', 'author');
    expect(adaptiveStatus(store).readings).toHaveLength(0);
    await entering(store, agents, ids[2], silent);
    expect(seen[1]).toContain('different beginning');
    expect(adaptiveStatus(store).readings).toHaveLength(1);
  });

  it('keeps the planner out of a spontaneous reaction and gives the next writer only evidence and anticipation', async () => {
    const { engine, store, agents } = await setup('screenplay');
    await engine.screenplay.plan();
    const ids = store.order();
    const issue = 'Private prediction about the ending';
    rememberQuestions(store, [{ scenes: [ids[0]], urgent: true, issue }]);
    const passage = 'He sets the cup down on a folded note.';
    store.saveProse(ids[0], passage, 'generated');
    let visits = 0;
    agents.adaptive.observe = async (input) => {
      visits++;
      expect(input.pages).toBe(passage);
      expect(JSON.stringify(input)).not.toContain(issue);
      return { passage, strength: 'Reader analysis', expectation: 'I wonder if she saw it.',
        drift: 'Reader criticism', impression: 'Reader explanation' };
    };
    const hint = await entering(store, agents, ids[1], silent);
    expect(visits).toBe(1);
    expect(hint).toContain(passage);
    expect(hint).toContain('I wonder if she saw it.');
    expect(hint).not.toMatch(/Reader |Private prediction/);
    const [observed] = adaptiveStatus(store).readings;
    expect(observed.anchor).toBe(ids[0]);
    expect(observed.questions).toContain(issue);
    expect(store.scene(ids[0]).facts).toBeFalsy();
    expect(store.scene(ids[1]).prose).toBeFalsy();
  });

  it('reads a serious final question once without treating a repeated line as proof or reopening the ending', async () => {
    const { engine, agents, store } = await setup();
    await plan(engine);
    const ids = store.order(), end = ids.at(-1)!;
    const secret = 'Someone should learn to say goodbye';
    rememberQuestions(store, [{ scenes: [end], issue: secret, urgent: true }]);
    for (const id of ids) store.saveProse(id, pair.a, 'generated');
    let visits = 0;
    agents.adaptive.observe = async (input) => {
      visits++;
      expect(JSON.stringify(input)).not.toContain(secret);
      return { passage: pair.a, impression: 'Uncertain', expectation: '', drift: '', strength: 'Repetition' };
    };
    await closeReading(store, agents, silent);
    await closeReading(store, agents, silent);
    expect(visits).toBe(1);
    expect(adaptiveStatus(store).readings[0]).toMatchObject({ through: end, questions: [] });
    expect(adaptiveStatus(store).readings[0].anchor).toBeUndefined();
    expect(ids.every((id) => store.scene(id).prose?.body === pair.a)).toBe(true);
  });

  it('ignores a reader’s fabricated passage', async () => {
    const { store, agents, engine } = await setup('screenplay');
    await engine.screenplay.plan();
    const ids = store.order();
    for (const id of ids.slice(0, 2)) store.saveProse(id, pair.a, 'generated');
    agents.adaptive.observe = async () => ({ passage: pair.b, strength: 'fiction', expectation: 'invented', drift: '', impression: '' });
    expect(await entering(store, agents, ids[2], silent)).toBeUndefined();
    expect(adaptiveStatus(store).readings).toHaveLength(0);
  });
});

describe('testing a creative departure against its correction', () => {
  it.each(['safe', 'no-proof', 'new-conflict', 'editor-refuses'] as const)('keeps only a supported change to an invented outcome (%s)', async (condition) => {
    const { engine, agents, store } = await setup();
    await plan(engine);
    const id = store.order()[0];
    const planned = 'She returns the key.';
    const discovered = 'She keeps the key.';
    const changed = { ...store.scene(id).card, plot_points: [], sets_up: [], pays_off: [], reveals: [], mentions: [], deltas: [], outcome: planned };
    store.saveCard(changed);
    markGenerated(store, [id]);
    await store.commit('Generated scene directions');
    const names = changed.characters.map((k) => store.project.characters.get(k)!.bio.name).join(' and ');
    const prose = names + ' are alone. ' + discovered;
    const extract = agents.extract;
    agents.write = async () => ({ prose, needs_decision: [] });
    agents.extract = async (input) => {
      const out = await extract(input);
      out.contradictions = input.prose === prose && (input.card.outcome === planned || condition === 'new-conflict')
        ? [{ field: 'outcome', card_says: planned, prose_says: discovered }] : [];
      return out;
    };
    agents.reviseProse = async () => ({ prose: names + ' are alone. ' + planned, summary: 'She returns it.', needs_decision: [] });
    agents.adaptive.compare = async (p) => vote(p, p.a.includes(discovered) ? 'a' : 'b');
    agents.adaptive.reconcile = async () => ({ safe: condition !== 'editor-refuses', passage: condition === 'no-proof' ? 'A different passage.' : discovered,
      reason: 'No later outcome depends on this key.', outcome: discovered, time: '', ending: '' });
    const result = await engine.pipeline.writeScene(id, { style: false });
    const adopt = condition === 'safe';
    expect(adaptiveStatus(store).decisions.at(-1)?.result).toBe(adopt ? 'adapted' : 'repair');
    expect(store.scene(id).card.outcome).toBe(adopt ? discovered : planned);
    expect(store.scene(id).prose!.body).toContain(adopt ? discovered : planned);
    expect(result.fixed.length === 0).toBe(adopt);
    expect((store.readReport('health.jsonl') ?? '').includes('Rewrote ' + id)).toBe(!adopt);
    expect(store.sceneSync(id).state).toBe('in_sync');
  }, 30000);

  it('keeps an author edit saved as the writer returns', async () => {
    const { engine, store, agents } = await setup();
    await plan(engine);
    const id = store.order()[0];
    agents.write = async () => {
      const editor = GraphStore.open(store.dir, { noIndex: true });
      try { editor.saveProse(id, 'The words I wrote.', 'author'); }
      finally { editor.close(); }
      return { prose: 'Old generated draft.', needs_decision: [] };
    };
    await expect(engine.pipeline.writeScene(id)).rejects.toThrow(/manuscript changed/);
    store.reload();
    expect(store.scene(id).prose!.body).toBe('The words I wrote.');
  });

  it('preserves a manual edit made during a mandatory correction', async () => {
    const { engine, store, agents } = await setup();
    await plan(engine);
    const id = store.order()[0];
    const extract = agents.extract;
    agents.extract = async (i) => ({ ...(await extract(i)), contradictions: [{ field: 'characters', card_says: 'Both present.', prose_says: 'One present.' }] });
    agents.reviseProse = async () => {
      store.saveProse(id, 'The replacement by the author.', 'author');
      return { prose: 'A late correction.', summary: 'Correction', needs_decision: [] };
    };
    await expect(engine.pipeline.writeScene(id, { style: false })).rejects.toThrow(/manuscript changed/);
    store.reload();
    expect(store.scene(id).prose!.body).toBe('The replacement by the author.');
    expect(store.readReport('health.jsonl')).toBeNull();
  });
  it('prevents a new automatic draft of a scene with locked status', async () => {
    const { engine, store, agents } = await setup();
    await plan(engine);
    const id = store.order()[0];
    store.setSceneStatus(id, { status: 'locked' });
    await expect(engine.pipeline.writeScene(id)).rejects.toThrow(/locked/);
    expect(agents.count('write')).toBe(0);
  });
});

describe('reversible sequence selection', () => {
  it('lets completed events change an untouched machine plan while keeping author directions firm', async () => {
    const { store, agents, engine } = await setup();
    await plan(engine);
    const [first, next] = store.order();
    const event = 'Rei returned the borrowed coat to the porter.';
    store.saveProse(first, event, 'generated');
    store.markExtracted(first, { events: [event] });
    const original = store.scene(next).card;
    const prompts: Parameters<typeof agents.write>[0][] = [];
    agents.write = async (input) => {
      prompts.push(input);
      throw new Error('Stop after reading the prompt');
    };
    const inspect = async () => {
      await expect(engine.pipeline.writeScene(next, { style: false, drafts: 1 })).rejects.toThrow('Stop after reading the prompt');
      return prompts.at(-1)!;
    };
    store.reload();
    expect(await inspect()).toMatchObject({ continuing: true, completed: [first + ': ' + event] });
    store.saveCard({ ...original, purpose: 'My own directions' });
    expect((await inspect()).continuing).toBeUndefined();
    store.saveCard(original);
    store.updateBook({ writing: { ...store.book.writing, plan_use: 'closely' } });
    expect((await inspect()).continuing).toBeUndefined();
    store.updateBook({ writing: { ...store.book.writing, plan_use: 'freely' } });
    const pin = engine.pipeline.pinPlotPoint({ description: 'The porter must return the coat.' });
    store.saveCard({ ...original, plot_points: [pin.id] });
    markGenerated(store, [next]);
    expect((await inspect()).continuing).toBeUndefined();
    store.saveCard(original);
    markGenerated(store, [next]);
    expect((await inspect()).continuing).toBe(true);
    const log = logOf(store);
    delete log.placement[next];
    store.writeReport('adaptive.json', JSON.stringify(log));
    expect((await inspect()).continuing).toBeUndefined();
    markGenerated(store, [next]);
    store.saveProse(first, 'Rei kept the coat.', 'author');
    expect(await inspect()).toMatchObject({ completed: [] });
    expect(prompts.at(-1)!.continuing).toBeUndefined();
    expect(store.scene(next).prose).toBeFalsy();
  });

  it('keeps handoff actions and entry knowledge with the planner and out of the blind reading', async () => {
    const { engine, store } = await setup();
    await plan(engine);
    const [a, b, c, d] = store.order();
    const first = store.scene(a).card;
    const middle = store.scene(b).card;
    const last = store.scene(d).card;
    const actor = middle.pov;
    store.saveCard({ ...first, beats: ['He puts the parcel on the scale.'] });
    store.saveCard({ ...middle, mentions: [{ character: actor, fact: 'the-weight' }] });
    store.saveCard({ ...last, beats: ['He takes the parcel off the scale.'] });
    store.saveCharacterState(actor, { [a]: { knows: ['the-weight', 'some-other-secret'], location: first.location } });
    const input = routeInput(store, [b, c], 'A first try');
    expect(input.fixed.join(' ')).toContain('He puts the parcel on the scale.');
    expect(input.fixed.join(' ')).toContain('"knows":["the-weight"]');
    expect(input.fixed.join(' ')).not.toContain('some-other-secret');
    expect(input.after).toContain('He takes the parcel off the scale.');
    expect(input.before).toBe('');
    store.saveProse(a, 'Already written. The scale gives way.', 'author');
    store.saveProse(d, 'She tears off the label.', 'author');
    const revised = routeInput(store, [b, c], 'A second try');
    expect(revised.before).toBe('Already written. The scale gives way.');
    expect(revised.fixed.join(' ')).not.toContain('He puts the parcel');
    expect(revised.after).toContain('She tears off the label.');
    expect(revised.after).not.toContain('He takes the parcel');
  });

  it.each(['novel', 'screenplay'] as const)('drafts both paths in %s and recovers the version before a linked choice without losing later work', async (kind) => {
    const { store, engine, agents } = await setup(kind);
    if (kind === 'novel') await plan(engine);
    else await engine.screenplay.plan();
    const ids = windows(store)[0];
    const original = store.scene(ids[0]).card;
    const seen: PairInput[] = [];
    agents.adaptive.compare = async (p) => { seen.push(p); return preferChange(p); };
    if (kind === 'novel') {
      const results = await engine.pipeline.writeAll();
      expect(results.map((r) => r.scene)).toEqual(store.order());
    } else expect(await engine.screenplay.writeAll()).toMatchObject({ delta: 0, missing: 0 });
    store.reload();
    expect(seen).toHaveLength(2);
    expect(seen[0].a).toBe(seen[1].b);
    expect(seen[0].b).toContain(store.scene(ids[1]).prose!.body);
    expect(adaptiveStatus(store).decisions.find((d) => d.step === 'sequence')).toMatchObject({ result: 'alternate', scenes: ids });
    expect(store.scene(ids[0]).prose?.body).toContain(marker);
    expect(store.scene(ids[0]).card.outcome).toContain(marker);
    expect(store.errors()).toEqual([]);
    expect([...store.sync().values()].every((s) => s.state === 'in_sync')).toBe(true);
    const entry = (await store.repo.log()).find((c) => c.message.startsWith('Write linked scenes'))!;
    expect((await store.repo.show(entry.hash)).files).toEqual(expect.arrayContaining(ids.map((id) => 'scenes/' + id + '/prose.md')));
    const firstTake = adaptiveStatus(store).decisions.find((d) => d.step === 'sequence')!.firstTake!;
    expect(firstTake).toMatch(/^first-take-/);
    const opened = await store.openWhatIf(firstTake);
    expect(opened.copied).toBe(true);
    expect(opened.current).toMatch(/^version-/);
    expect(store.scene(ids[0]).card).toEqual(original);
    expect(ids.map((id) => store.scene(id).prose!.body).join('\n\n')).toBe(seen[0].a);
    expect(store.errors()).toEqual([]);
    expect(store.order().slice(0, store.order().indexOf(ids[0])).every((id) => !!store.scene(id).prose?.body)).toBe(true);
    const sibling = await store.repo.head();
    await store.repo.switchBranch('main');
    store.reload();
    await expect(store.continueFrom(sibling!)).rejects.toThrow(/history/);
    expect(await store.repo.currentBranch()).toBe('main');
    const history = await store.repo.log();
    const previous = history[history.findIndex((c) => c.hash === entry.hash) + 1];
    const { name, from } = await store.continueFrom(previous.hash);
    expect(name).not.toBe(from);
    expect(store.scene(ids[0]).card).toEqual(original);
    expect(ids.every((id) => !store.scene(id).prose)).toBe(true);
    await store.repo.switchBranch(from);
    store.reload();
    expect(store.scene(ids[0]).prose?.body).toContain(marker);
    expect(store.order().every((id) => store.scene(id).prose?.body)).toBe(true);
  }, 60000);

  it('reconsiders once on shared failure and retains the first viable pages if both still fail', async () => {
    const { store, agents, engine } = await setup('screenplay');
    const retries: boolean[] = [];
    const task = agents.adaptive.develop;
    agents.adaptive.develop = async (p) => { retries.push(!!p.retry); return task(p); };
    agents.adaptive.compare = async (p) => vote(p, p.purpose === 'sequence' ? 'neither' : 'tie');
    await engine.screenplay.writeAll();
    expect(retries).toEqual([false, true]);
    expect(adaptiveStatus(store).decisions.at(-1)?.result).toBe('neither');
    expect(store.order().every((id) => !store.scene(id).prose?.body.includes(marker))).toBe(true);
  });

  it('keeps the first pages if an otherwise winning alternative breaks a commitment', async () => {
    const { store, agents, engine } = await setup('screenplay');
    agents.adaptive.compare = preferChange;
    agents.adaptive.verify = async ({ pages }) => ({ safe: false, passage: pages.slice(0, 50), reason: 'A named act was lost.' });
    await engine.screenplay.writeAll();
    expect(adaptiveStatus(store).decisions.at(-1)?.result).toBe('blocked');
    expect(store.order().every((id) => !store.scene(id).prose?.body.includes(marker))).toBe(true);
  });

  it('keeps an external edit that lands while the judge is running', async () => {
    const { store, agents, engine, dir } = await setup('screenplay');
    await engine.screenplay.plan();
    const ids = windows(store)[0];
    const before = store.scene(ids[0]).card.purpose;
    agents.adaptive.compare = async (p) => {
      const other = GraphStore.open(dir, { noIndex: true });
      try { other.saveCard({ ...other.scene(ids[0]).card, purpose: 'Manual edit' }); } finally { other.close(); }
      return preferChange(p);
    };
    await expect(engine.screenplay.writeAll()).rejects.toThrow(/manuscript changed/);
    store.reload();
    expect(before).not.toBe('Manual edit');
    expect(store.scene(ids[0]).card.purpose).toBe('Manual edit');
    expect(ids.every((id) => !store.scene(id).prose)).toBe(true);
  });

  it.each(['novel', 'screenplay'] as const)('keeps a new %s direction consistent without revising an author’s summary', async (kind) => {
    const { store, agents, engine } = await setup(kind);
    if (kind === 'screenplay') {
      store.updateBook({ screenplay: { ...store.book.screenplay!, character_led: true } });
      await engine.screenplay.plan();
    } else await plan(engine);
    const ids = windows(store)[0];
    const input = routeInput(store, ids, '');
    const proposal = await agents.adaptive.develop(input);
    const other = alternative(store, input, proposal)!;
    const summary = other.project.structure.acts.flatMap((a) => a.chapters).find((c) => c.scenes.includes(ids[0]))!;
    expect(summary.summary).toContain(marker);
    expect(mayAdapt(other, ids[0])).toBe(true);
    if (kind === 'screenplay') {
      const directions = JSON.parse(other.readReport('film-development.json')!).plannedDirections;
      expect(directions[ids[0]]).toBe(plannedDirection(other.scene(ids[0]).card));
      expect(directions[ids[0]]).not.toBe(plannedDirection(store.scene(ids[0]).card));
    }
    const st = structuredClone(store.project.structure);
    const ch = st.acts.flatMap((a) => a.chapters).find((c) => c.scenes.includes(ids[0]))!;
    ch.summary = 'The ending was changed by hand.';
    store.saveStructure(st);
    expect(mayAdapt(store, ids[0])).toBe(false);
    expect(alternative(store, input, proposal)).toBeUndefined();
  });

  it('rejects a changed exit, invented ID, author revision, pin and lock', async () => {
    const { store, engine, agents } = await setup();
    await plan(engine);
    const ids = windows(store)[0];
    const input = routeInput(store, ids, '');
    const proposal = await agents.adaptive.develop(input);
    expect(alternative(store, input, proposal)).toBeDefined();
    const bad = structuredClone(proposal);
    bad.changes[1].outcome = 'An incompatible exit.';
    expect(alternative(store, input, bad)).toBeUndefined();
    bad.changes[1] = { ...proposal.changes[1], id: 'unplanned' };
    expect(alternative(store, input, bad)).toBeUndefined();
    const card = store.scene(ids[0]).card;
    store.saveCard({ ...card, purpose: 'an author revision' });
    expect(mayAdapt(store, card.id)).toBe(false);
    store.saveCard({ ...card, lock: 'card' });
    expect(mayAdapt(store, card.id)).toBe(false);
    store.saveCard({ ...card, status: 'approved' });
    expect(mayAdapt(store, card.id)).toBe(false);
    const pinned = engine.pipeline.pinPlotPoint({ description: 'The plane lands.' });
    store.saveCard({ ...card, plot_points: [pinned.id] });
    markGenerated(store, ids);
    expect(alternative(store, routeInput(store, ids, ''), proposal)).toBeUndefined();
  });

  it('uses the default workflow when disabled and restores the earlier project without erasing either version', async () => {
    const { store, agents, engine } = await setup('screenplay', false);
    const before = fs.readFileSync(path.join(store.dir, 'book.yaml'), 'utf8');
    await explore(store, agents);
    expect(store.readReport('adaptive.json')).toBeNull();
    const { checkpoint } = await setAdaptive(store, { enabled: true });
    expect(checkpoint).toMatch(/^before-adaptive-/);
    await engine.screenplay.plan();
    await setAdaptive(store, { enabled: false });
    expect(windows(store)).toEqual([]);
    const privateFile = path.join(store.dir, 'unrelated.txt');
    fs.writeFileSync(privateFile, 'personal');
    fs.writeFileSync(path.join(store.dir, 'reports', 'personal.json'), '{}');
    const opened = await store.openWhatIf(checkpoint!);
    expect(opened.current).toMatch(/^version-/);
    expect(opened.copied).toBe(true);
    expect(store.order()).toEqual([]);
    expect(fs.readFileSync(path.join(store.dir, 'book.yaml'), 'utf8')).toBe(before);
    store.saveIntent({ ...store.project.intent, premise: 'A new working idea.' });
    const main = await store.openWhatIf('main');
    expect(main).toEqual({ current: 'main', copied: false });
    expect(store.order().length).toBeGreaterThan(0);
    expect(await store.repo.git.raw(['ls-files', 'unrelated.txt', 'reports/personal.json'])).toBe('');
    expect(fs.readFileSync(privateFile, 'utf8')).toBe('personal');
    const next = await store.openWhatIf(checkpoint!);
    expect(next.current).not.toBe(opened.current);
    expect(store.project.intent.premise).toBe(brief);
    await store.openWhatIf(opened.current);
    expect(store.project.intent.premise).toBe('A new working idea.');
    await store.openWhatIf('main');
    expect(store.book.adaptive?.enabled).toBe(false);
  });
});

describe('guardrails', () => {
  it('keeps the distinctive span while editing a neighbouring sentence', () => {
    const line = 'I have a separate laugh for each bus.';
    const change = (find: string, replace: string): SpanEdit => ({ find, replace, category: 'voice', reason: '' });
    const out = applySpanEdits(line + ' She sat down.', [change('separate laugh', 'ticket'), change('sat down.', 'sat.')], line);
    expect(out.text).toBe(line + ' She sat.');
    expect(out.applied).toHaveLength(1);
  });

  it('charges each nested allowance, declines an unaffordable dispatch and releases a failed reservation', async () => {
    const { store } = await setup();
    let calls = 0;
    const backend: Backend = { provider: 'openai', async call(req) {
      calls++;
      return { text: 'ok', inputTokens: 1000, outputTokens: 200, model: req.config.model };
    } };
    const adapter = new ModelAdapter({ openai: backend }, () => ({ ...store.book, models: {} }));
    const work = () => adapter.completeText({ agent: 'writer.trial', tier: 'frontier', system: 'test', messages: [], maxTokens: 500 });
    const balances = [0, 0];
    const budget = (limit: number) => adapter.withBudget(limit, () => adapter.withBudget(1, work, (n) => { balances[1] += n; }), (n) => { balances[0] += n; });
    await expect(budget(.001)).rejects.toThrow(/budget/);
    expect(calls).toBe(0);
    await budget(.1);
    expect(calls).toBe(1);
    expect(balances[0]).toBeCloseTo(.004, 8);
    expect(balances[1]).toBeCloseTo(.004, 8);
    await expect(adapter.withBudget(1, () => adapter.withBudget(1, work, () => { throw new Error('Busy'); }), (n) => { balances[0] += n; })).rejects.toThrow('Busy');
    expect(calls).toBe(1);
    expect(balances[0]).toBeCloseTo(.004, 8);
  });

  it('persists conservative spend across reopening and refuses a new request above the allowance', async () => {
    const { store, agents } = await setup();
    const metered = Object.assign(agents, {
      withBudget: async <T>(limit: number, work: () => Promise<T>, reserve?: (d: number) => void) => {
        reserve!(.7);
        return work();
      },
    });
    await extra(store, metered, async () => true);
    store.reload();
    expect(adaptiveStatus(store).spent).toBeCloseTo(.7);
    await expect(extra(store, metered, async () => true)).rejects.toThrow(/budget/i);
    await setAdaptive(store, { enabled: false });
    await setAdaptive(store, { enabled: true });
    expect(adaptiveStatus(store).remaining).toBeCloseTo(.3);
  });

  it.each(['novel', 'screenplay'] as const)('keeps completed %s pages when the next linked scene fails, then resumes once', async (kind) => {
    const { store, agents, engine } = await setup(kind);
    if (kind === 'novel') await plan(engine);
    else await engine.screenplay.plan();
    const ids = windows(store)[0];
    const story = agents.write.bind(agents);
    const film = agents.filmWrite.bind(agents);
    let stop = true, started = 0;
    const entering = (id: string) => {
      if (id === ids[0]) started++;
      if (stop && id === ids[1]) throw new Error('Provider interrupted');
    };
    agents.write = async (input, opts) => { entering(input.card.id); return story(input, opts); };
    agents.filmWrite = async (input, opts) => { entering(input.id); return film(input, opts); };
    const draft = () => kind === 'novel' ? engine.pipeline.writeAll() : engine.screenplay.writeAll();
    await expect(draft()).rejects.toThrow('Provider interrupted');
    store.reload();
    expect(store.sceneSync(ids[0]).state).toBe('in_sync');
    const first = store.scene(ids[0]).prose?.body;
    expect(first).toBeTruthy();
    expect(store.scene(ids[1]).prose).toBeFalsy();
    expect(logOf(store).decisions.find((d) => d.step === 'sequence')).toMatchObject({ result: 'interrupted', scenes: [ids[0]] });
    const prior = started;
    expect(prior).toBeGreaterThan(0);
    stop = false;
    await draft();
    expect(started).toBe(prior);
    expect(store.scene(ids[0]).prose?.body).toBe(first);
    expect(store.order().every((id) => store.sceneSync(id).state === 'in_sync')).toBe(true);
  }, 60000);

  it('never resets unreadable spending or history and still allows switching back', async () => {
    const { store, dir, agents, engine } = await setup();
    const file = path.join(dir, '.engine', 'adaptive-spent.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{corrupted');
    expect(adaptiveStatus(store)).toMatchObject({ spent: null, remaining: 0 });
    expect(engine.estimate().adaptive_remaining_usd).toBe(0);
    let calls = 0;
    await expect(extra(store, agents, async () => calls++)).rejects.toThrow(/budget/i);
    store.writeReport('adaptive.json', '{broken');
    const disabled = await setAdaptive(store, { enabled: false });
    expect(disabled.settings.enabled).toBe(false);
    expect(disabled.historyWarning).toContain('unreadable');
    expect(fs.readFileSync(file, 'utf8')).toBe('{corrupted');
    await expect(setAdaptive(store, { enabled: true })).rejects.toThrow(/unreadable/i);
    expect(calls).toBe(0);
  });

  it('does not spend twice if the other app is already reserving the same budget', async () => {
    const { store, dir, agents } = await setup();
    const file = path.join(dir, '.engine', 'adaptive-spent.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '0.5');
    fs.writeFileSync(file + '.lock', '');
    const metered = Object.assign(agents, {
      withBudget: async <T>(limit: number, work: () => Promise<T>, reserve?: (d: number) => void) => {
        reserve!(.2);
        return work();
      },
    });
    let calls = 0;
    await expect(extra(store, metered, async () => calls++)).rejects.toThrow(/busy/);
    expect(calls).toBe(0);
    expect(adaptiveStatus(store).remaining).toBe(.5);
    expect(fs.existsSync(file + '.lock')).toBe(true);
  });

  it('keeps primary pages if the second branch hits a cost limit', async () => {
    const { store, agents, engine } = await setup('screenplay');
    agents.adaptive.develop = async () => { throw new Error('The next request could exceed the editorial budget.'); };
    await engine.screenplay.writeAll();
    expect(store.book.stage).toBe('complete');
    expect(logOf(store).decisions.find((d) => d.step === 'sequence')?.result).toBe('skipped');
    expect(store.order().every((id) => store.scene(id).prose?.body)).toBe(true);
  });

  it('learns sustained bias while ignoring alternating and isolated departures', () => {
    expect(lengthBias([-.4])).toBe(0);
    expect(lengthBias([-.08, -.08])).toBe(0);
    expect(lengthBias([-.09, -.09, -.09])).toBeCloseTo(-.0225);
    expect(lengthBias(Array(8).fill(-.09))).toBeCloseTo(-.09);
    expect(lengthBias(Array(8).fill(.4))).toBe(.12);
    expect(lengthBias([-.15, .15, .15, -.15, -.15, .15])).toBe(0);
    expect(lengthBias([.1, .1, .1, .1, .1, -.03, -.03])).toBe(0);
  });

  it('learns only from matching requests, counts author edits and honours the individual switch', async () => {
    const { store, engine } = await setup();
    await setAdaptive(store, { length: true });
    await plan(engine);
    const ids = store.order();
    for (const id of ids.slice(0, 3)) {
      store.saveProse(id, 'word '.repeat(1440), 'generated');
      measureScene(store, id, 1600);
    }
    const target = () => remainingWords(store, ids[3], 1600);
    // Three 10% undershoots. 5280 words remain for the last three.
    expect(target()).toBe(Math.round(1760 / .975));
    store.saveProse(ids[1], 'hand '.repeat(1440), 'author');
    expect(target()).toBe(1760);
    store.saveProse(ids[1], 'hand '.repeat(1740), 'author');
    expect(target()).toBe(1660);
    await setAdaptive(store, { length: false });
    expect(target()).toBe(1600);
  });

  it('retargets remaining space without loading an entire deficit onto the ending', async () => {
    const { store, engine } = await setup();
    await setAdaptive(store, { length: true });
    await plan(engine);
    const ids = store.order();
    const id = ids.at(-1)!;
    expect(remainingWords(store, id, 1600)).toBe(1600);
    store.saveProse(ids[0], 'one '.repeat(800), 'generated');
    expect(remainingWords(store, id, 1600)).toBe(1760);
    for (const s of ids.slice(1, -1)) store.saveProse(s, 'two', 'generated');
    expect(remainingWords(store, id, 1600)).toBe(1920);
    store.saveProse(ids[0], 'one '.repeat(11000), 'generated');
    expect(remainingWords(store, id, 1600)).toBe(1280);
    await setAdaptive(store, { enabled: false });
    expect(remainingWords(store, id, 1600)).toBe(1600);
  });

  it.each(['life-story', 'memoir'] as const)('uses only attested speech for %s, leaving off-record, sensitive and cut memories out', async (kind) => {
    const { store, agents } = await setup(kind);
    const lines = ['They boiled the sheets.', 'Her hands were always cold.', 'Unwanted revelation.', 'Private remark.', 'Discarded quotation.', 'Retracted memory.', 'Parked for later.', 'Still gathering.', 'No valid reference.'];
    store.saveSession({ id: 'talk', started: new Date().toISOString(), turns: lines.map((text, i) => ({ role: 'author', text, off_record: i === 2, undone: i === 5 })) });
    const stories = lines.map((text, i) => store.saveStory({
      id: 's' + i, title: text, quotes: [{ text, from: { session: 'talk', turn: i } }],
      sensitive: i === 3, status: i === 4 ? 'cut' : i === 6 ? 'parked' : i === 7 ? 'gathering' : 'enough',
      details: i === 8 ? [{ text: 'Unattributed note.', from: null }] : [],
    }));
    const seen: PairInput[] = [];
    agents.adaptive.trial = async () => { throw new Error('Fiction trial should not run'); };
    agents.adaptive.compare = async (p) => { seen.push(p); return vote(p, p.a.startsWith('Her') ? 'a' : 'b'); };
    await explore(store, agents);
    const advice = await lifeDirection(store, agents, stories, [], silent);
    expect(seen).toHaveLength(2);
    expect(seen[0].a).toBe(lines.slice(0, 2).join('\n\n'));
    expect(advice[0]).toContain(lines[1]);
    expect(store.order()).toEqual([]);
  });
});


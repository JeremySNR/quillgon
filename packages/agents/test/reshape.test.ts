import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Engine, GraphStore, HYBRID_E, initProject, loadProject, mechanicalContinuity, type NovelAgents,
  type ReshapePlan, type SceneTask, type StructuralSession,
} from '@quillgon/core';
import { OfflineSuite, ModelAdapter, ModelSuite, type Backend, type RawRequest, type UsageRecord } from '../src/index.js';
import { fixtureEngine } from './helpers.js';

const page = (scene: string): SceneTask => ({
  scene, title: 'Through the gate', purpose: 'Give the other side a say', outcome: 'Sol refuses the job.',
  characters: ['sol'], pov: 'sol', location: 'gate', time: 'Spring', words: 80, change: 'Let Sol refuse to sign.',
});
function plan(patch: Partial<ReshapePlan> = {}): ReshapePlan {
  return {
    discovery: 'The key matters.', evidence: { scene: 'one', quote: 'Sol left the key' },
    protect: { scene: 'one', quote: 'left the key on the step' }, proposal: 'Give Sol the final decision.', tradeoff: 'Less speed.',
    people: [], places: [], turns: [], retire: [], placements: [], cuts: [], writes: [], ...patch,
  };
}

async function novel(proposal: ReshapePlan) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reshape-'));
  const store = await initProject(dir, { title: 'A key', offline: true });
  store.saveIntent({ premise: 'Sol makes a choice', hard_rules: ['There is no boat.'], notes: 'Private diary entry' });
  store.saveCharacter({ bio: { id: 'sol', name: 'Sol' }, state: {
    one: { knows: ['old'] }, two: { knows: ['old', 'offer'] }, three: { knows: ['old', 'offer'] }, four: { knows: ['old', 'offer'] },
  } });
  store.saveLocations({ locations: [{ id: 'gate', name: 'The gate' }] });
  store.addFacts([{ id: 'old', statement: 'The gate is safe.' }, { id: 'offer', statement: 'The job is available.' }]);
  store.savePlotPoint({ id: 'offer-made', description: 'Sol receives an offer.' });
  store.saveThread({ id: 'work', kind: 'arc', title: 'The choice', setup_scene: 'two', payoff_scene: 'four', beats: [{ scene: 'two', note: 'Offer' }] });
  store.saveObligation({ id: 'decision', description: 'Sol chooses work', setup_scene: 'two', eligible_from: 'three', payoff_scene: 'four', status: 'paid' });
  const pages = { one: 'Sol left the key on the step.', two: 'Sol chooses work tomorrow.', three: 'Sol stared at the gate.', four: 'Sol chooses work today.' };
  for (const [id, body] of Object.entries(pages)) {
    store.saveCard({ id, title: id, location: 'gate', pov: 'sol', characters: ['sol'], outcome: body,
      ...(id === 'two' && { plot_points: ['offer-made'], threads_touched: ['work'], sets_up: ['decision'], reveals: ['offer'],
        deltas: [{ character: 'sol', learns: ['offer'] }] }),
      ...(id === 'four' && { pays_off: ['decision'], mentions: [{ character: 'sol', fact: 'offer' }] }),
    });
    store.saveProse(id, body, 'generated');
    store.markExtracted(id, { facts: [], events: id === 'two' ? ['A temporary event'] : [], obligations:
      ['two', 'four'].includes(id) ? [{ id: 'decision', action: id === 'two' ? 'planted' : 'paid' }] : [] });
  }
  store.saveStructure({ acts: [{ id: 'main', chapters: [
    { id: 'opening', title: 'Opening', scenes: ['one', 'two'] }, { id: 'hill', title: 'Hill', scenes: ['three'] },
    { id: 'end', title: 'A decision', scenes: ['four'] },
  ] }] });
  store.saveTimeline({ events: [
    { id: 'e-two-1', scenes: ['two'], description: 'A temporary event', when: 'May' },
    { id: 'authored', scenes: ['two'], description: 'The fair', when: 'May' },
    { id: 'shared', scenes: ['two', 'three'], description: 'The keys', when: 'June' },
  ] });
  await store.commit('Story');
  const agents = new OfflineSuite();
  agents.novel.reshape = async () => structuredClone(proposal);
  agents.novel.rebuild = async ({ task, original, keep }) => ({
    prose: [keep, 'Sol chooses work in her own time. The offer is on the step.', task.scene === 'four' && 'She tore the letter in half.'].filter(Boolean).join(' '),
    beats: [task.change], purpose: task.purpose, outcome: task.outcome, summary: 'New consequence in ' + task.scene + ' from ' + original.length + ' characters.',
  });
  return { dir, store, agents, engine: new Engine(store, agents) };
}

const replacement = () => plan({
  cuts: [{ scene: 'two', into: 'new-offer', reason: 'Lose the repeated negotiation' }],
  writes: [page('four'), page('new-offer')],
  placements: [{ scene: 'new-offer', anchor: 'one', side: 'after', chapter: 'A hand', reason: 'Change the point of view' }],
  turns: [{ id: 'offer-made', description: 'The offer arrives in writing.' }],
});

describe('a structural alternative', () => {
  it('lets the author stop at an existing line, with no generated or polished words and a reversible save', async () => {
    const { engine, agents, store } = await novel(plan());
    try {
      const body = 'Sol chooses work today.\n\nShe rolled the letter into a tube. She looked through it. A bell rang.';
      store.saveProse('four', body, 'generated');
      store.markExtracted('four', { facts: [], events: [], obligations: [{ id: 'decision', action: 'paid' }] });
      await store.commit('A longer ending');
      const writer = vi.spyOn(agents.novel, 'rebuild');
      const planner = vi.spyOn(agents.novel, 'reshape');
      const reading = vi.spyOn(agents.novel, 'check');
      const { choices } = engine.reshape.endings();
      expect(choices[0]).toMatchObject({ words: 3, line: 'She looked through it.' });
      expect(() => engine.reshape.endHere({ id: 'other' })).toThrow(/stopping point/);
      const choice = choices[0];
      const kept = body.slice(0, choice.stop);
      const s = engine.reshape.endHere({ id: choice.id, outcome: 'Sol takes the job.', beats: ['She accepts', 'She rolls up the letter'] });
      expect(s.spent).toBe(0);
      expect(s.options.polish).toBe(false);
      expect(reading).not.toHaveBeenCalled();
      await expect(engine.reshape.preview(s.id, 'Write an extra line')).rejects.toThrow(/cannot be rewritten/);
      const v = (await engine.reshape.preview(s.id)).preview!;
      expect(planner).not.toHaveBeenCalled();
      expect(writer).not.toHaveBeenCalled();
      expect(reading.mock.calls[0][0].manuscript).toContain(kept);
      expect(reading.mock.calls[0][0].manuscript).not.toContain('A bell rang.');
      const copies = engine.reshape.pages(s.id, v.id);
      expect(copies.alternative).toBe(copies.original.slice(0, -' A bell rang.'.length));
      expect(store.scene('four').prose!.body).toBe(body);
      expect(v.pages[0].after.prose).toBe(kept);
      await expect(engine.reshape.preview(s.id, '', undefined, { from: 'four', previewId: v.id })).rejects.toThrow(/cannot be rewritten/);
      await expect(engine.reshape.accept(s.id, v.id)).rejects.toThrow(/acknowledge/);
      const result = await new Engine(store, agents).reshape.accept(s.id, v.id, true);
      expect(store.scene('four').card.outcome).toBe('Sol takes the job.');
      expect(store.scene('four').prose!.body).toBe(kept);
      expect(store.sceneSync('four').state).toBe('in_sync');
      await store.revertCommits([result.commit!], 'Restore the longer ending');
      store.reload();
      expect(store.scene('four').prose!.body).toBe(body);
    } finally { store.close(); }
  });

  it('rejects stale closing lines, the only sentence, locked pages and a cut that breaks a commitment', async () => {
    const { engine, agents, store } = await novel(plan());
    try {
      expect(() => engine.reshape.endings()).toThrow(/at least two/);
      const body = 'Sol chooses work today. He signed the agreement.';
      store.saveProse('four', body, 'generated');
      store.markExtracted('four', { facts: [], events: [], obligations: [{ id: 'decision', action: 'paid' }] });
      const item = engine.reshape.endings().choices[0];
      store.saveProse('four', body + ' They shook hands.', 'generated');
      store.markExtracted('four', { facts: [], events: [], obligations: [{ id: 'decision', action: 'paid' }] });
      expect(() => engine.reshape.endHere({ id: item.id })).toThrow(/current book/);
      agents.novel.check = async () => ({ effect: 'A gap', risks: [], conflicts: [{ scene: 'four', problem: 'The agreement was never signed.' }] });
      const s = engine.reshape.endHere({ id: engine.reshape.endings().choices[1].id });
      const v = (await engine.reshape.preview(s.id)).preview!;
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/never signed/);
      engine.reshape.discard(s.id);
      store.setSceneStatus('four', { lock: 'card' });
      expect(() => engine.reshape.endings()).toThrow(/locked|Reconcile/);
    } finally { store.close(); }
  });

  it('shows the identical opening once per reading, reverses the final pages and checks quotes against those pages', async () => {
    const { engine, agents, store } = await novel(plan());
    try {
      const opening = 'Sol hid the key inside a stocking.';
      const end = 'Sol chooses work today. She let go of the gate. A bell rang.';
      const body = opening + '\n\n' + 'The gate was still wet.\n\n'.repeat(70) + end;
      store.saveProse('four', body, 'generated');
      store.markExtracted('four', { facts: [], events: [], obligations: [{ id: 'decision', action: 'paid' }] });
      const s = engine.reshape.endHere({ id: engine.reshape.endings().choices[0].id });
      const v = (await engine.reshape.preview(s.id)).preview!;
      const books = engine.reshape.pages(s.id, v.id);
      const read = vi.fn<NovelAgents['compare']>(async () => ({ prefer: 'tie', reason: 'Equal', loss: 'None',
        a: 'Sol chooses work today.', b: 'Sol chooses work today.' }));
      agents.novel.compare = read;
      read.mockResolvedValueOnce({ prefer: 'B', reason: 'The key', loss: 'None', a: opening, b: opening });
      await expect(engine.reshape.compare(s.id, v.id)).rejects.toThrow(/quote/);
      const checked = await engine.reshape.compare(s.id, v.id);
      expect(checked.preview?.readings.map((r) => r.vote)).toEqual(['tie', 'tie']);
      const { a, b, shared } = read.mock.calls[1][0];
      expect(shared).toContain(opening);
      expect(a + b).not.toContain(opening);
      expect(new Set([shared + a, shared + b])).toEqual(new Set([books.original, books.alternative]));
      expect(read.mock.calls[2][0]).toEqual({ shared, a: b, b: a });
    } finally { store.close(); }
  });

  it('transfers story obligations, rewrites in reading order and archives a cut with a single reversible commit', async () => {
    const { store, agents, engine, dir } = await novel(replacement());
    try {
      store.updateBook({ writing: { ...store.book.writing, scene_weights: { two: 1.75, three: .7 } } });
      await store.commit('Set relative scene lengths');
      const before = await store.repo.head();
      const rewrite = vi.spyOn(agents.novel, 'rebuild');
      const review = vi.spyOn(agents.novel, 'check');
      const s = await engine.reshape.plan({ maxScenes: 3 });
      expect(s.outline?.map((o) => o.scenes)).toEqual([['one'], ['new-offer'], ['three'], ['four']]);
      const v = (await engine.reshape.preview(s.id, 'Listen to Sol.')).preview!;
      expect(v.pages.map((w) => w.scene)).toEqual(['new-offer', 'four']);
      expect(rewrite.mock.calls[0][0].original).toContain('Sol chooses work tomorrow.');
      expect(rewrite.mock.calls[1][0].context).toContain('New consequence in new-offer');
      expect(rewrite.mock.calls[1][0].focus).toContain('Listen to Sol.');
      expect(review.mock.calls[0][0].manuscript).toContain('Sol stared at the gate.');
      expect(review.mock.calls[0][0].manuscript).not.toContain('work tomorrow');
      expect(v.blockers).toEqual([]);
      expect(store.order()).toEqual(['one', 'two', 'three', 'four']);
      expect(fs.existsSync(path.join(dir, 'cuts'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'scenes/new-offer'))).toBe(false);
      expect(await store.repo.head()).toBe(before);
      const reopened = GraphStore.open(dir, { noIndex: true });
      const r = new Engine(reopened, agents).reshape;
      expect(r.pages(s.id, v.id).alternative).toContain('She tore the letter');
      const { dir: panel } = r.exportPanel(s.id, v.id);
      const files = fs.readdirSync(path.join(panel, 'readers'));
      expect(files).toHaveLength(5);
      const html = fs.readFileSync(path.join(panel, 'readers', files[0]), 'utf8');
      expect(html).toContain('Chapter 4');
      expect(html).toContain('work tomorrow');
      expect(html).toContain('She tore the letter');
      expect(html).not.toContain('new-offer');
      expect(html).not.toContain('Listen to Sol.');
      const saved = await r.accept(s.id, v.id, true);
      expect(saved.commit).toBeTruthy();
      expect(saved.order).toEqual(['one', 'new-offer', 'three', 'four']);
      expect(reopened.errors()).toEqual([]);
      expect(reopened.project.scenes.has('two')).toBe(false);
      expect(reopened.sceneSync('new-offer').state).toBe('in_sync');
      expect(reopened.scene('new-offer').card.sets_up).toEqual(['decision']);
      expect(reopened.scene('new-offer').card.plot_points).toEqual(['offer-made']);
      expect(reopened.book.writing.scene_weights).toEqual({ 'new-offer': 1.75, three: .7 });
      expect(reopened.project.threads.get('work')!.payoff_chapter).toBeNull();
      expect(reopened.project.plotPoints.get('offer-made')?.description).toContain('writing');
      expect(reopened.project.threads.get('work')).toMatchObject({ setup_scene: 'new-offer', setup_chapter: 'ch-new-offer', beats: [{ scene: 'new-offer' }] });
      expect(reopened.project.obligations.get('decision')?.setup_scene).toEqual('new-offer');
      expect(reopened.project.timeline.events.map((e) => [e.id, e.scenes])).toEqual([['shared', ['three']], ['authored', ['new-offer']]]);
      expect(reopened.project.characters.get('sol')!.state.two).toBeUndefined();
      expect(reopened.project.characters.get('sol')!.state.three.knows).toContain('offer');
      expect(fs.readFileSync(path.join(dir, 'cuts', s.id, 'two/prose.md'), 'utf8')).toContain('work tomorrow');
      expect(mechanicalContinuity(reopened.project)).toEqual([]);
      await reopened.revertCommits([saved.commit!], 'Undo structural draft');
      reopened.reload();
      expect(reopened.errors()).toEqual([]);
      expect(reopened.order()).toEqual(store.order());
      expect(reopened.scene('two').prose!.body).toBe(store.scene('two').prose!.body);
      expect(reopened.project.threads.get('work')!.setup_scene).toBe('two');
      expect(reopened.project.scenes.has('new-offer')).toBe(false);
      expect(reopened.book.writing.scene_weights).toEqual({ two: 1.75, three: .7 });
      reopened.close();
    } finally { store.close(); }
  });

  it('brings back earlier unchanged evidence and setups without using superseded or later pages as history', async () => {
    const { store, agents, engine } = await novel(plan({ writes: [page('four')] }));
    try {
      const original = 'Sol left the key on the step. Their dog brought it straight back.';
      store.saveProse('one', original, 'generated');
      store.markExtracted('one', { facts: [], events: [], obligations: [] });
      const setup = 'Sol chooses work tomorrow. She paid for the last bus out of town.';
      store.saveProse('two', setup, 'generated');
      store.markExtracted('two', { facts: [], events: [], obligations: [{ id: 'decision', action: 'planted' }] });
      const writer = vi.spyOn(agents.novel, 'rebuild');
      const first = await engine.reshape.plan();
      await engine.reshape.preview(first.id);
      expect(writer.mock.calls[0][0].context).toContain(original);
      expect(writer.mock.calls[0][0].context).toContain(setup);
      engine.reshape.discard(first.id);
      agents.novel.reshape = async () => plan({ writes: [page('two'), page('four')] });
      const rewrite = await engine.reshape.plan();
      await engine.reshape.preview(rewrite.id);
      expect(writer.mock.calls[2][0].context).not.toContain('last bus out of town');
      expect(writer.mock.calls[2][0].context).toContain('The offer is on the step.');
      engine.reshape.discard(rewrite.id);
      agents.novel.reshape = async () => plan({ writes: [page('two')], placements: [
        { scene: 'one', side: 'after', anchor: 'four', chapter: null, reason: 'Withhold the key.' },
      ] });
      const moved = await engine.reshape.plan();
      await engine.reshape.preview(moved.id);
      expect(writer.mock.calls[3][0].context).not.toContain('Their dog brought it');
    } finally { store.close(); }
  });

  it('repairs from a specified point, quotes earlier revised pages and retires stale comparisons on a restart', async () => {
    const { store, engine, agents } = await novel(replacement());
    try {
      const s = await engine.reshape.plan();
      const writer = vi.spyOn(agents.novel, 'rebuild');
      const v = (await engine.reshape.preview(s.id)).preview!;
      expect(writer.mock.calls[1][0].context).toContain(v.pages[0].after.prose);
      await engine.reshape.compare(s.id, v.id);
      const retry = { from: 'four', previewId: v.id };
      await expect(engine.reshape.preview(s.id, '', undefined, { ...retry, from: 'one' })).rejects.toThrow(/rewritten/);
      await expect(engine.reshape.preview(s.id, 'Try it quietly.', (_, __, at) => {
        if (at?.done === 2) throw Error('Reading interrupted');
      }, retry)).rejects.toThrow(/interrupted/);
      expect(writer.mock.calls[2][0].original).toEqual(v.pages[1].after.prose);
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/current complete/);
      const repaired = (await new Engine(store, agents).reshape.preview(s.id, 'Try it quietly.')).preview!;
      expect(writer.mock.calls.map(([x]) => x.task.scene)).toEqual(['new-offer', 'four', 'four']);
      expect(repaired.pages[0]).toEqual(v.pages[0]);
      expect(repaired.from).toBe('four');
      expect(repaired.readings).toEqual([]);
      expect(repaired.id).not.toEqual(v.id);
      expect(() => engine.reshape.pages(s.id, v.id)).toThrow(/current complete/);
    } finally { store.close(); }
  });

  it('requires reviewable evidence on the new pages for a previously learned fact lost during extraction', async () => {
    const { store, engine, agents } = await novel(plan({ writes: [page('two')] }));
    try {
      const quote = 'Sol read the offer and folded it twice.';
      const rebuild = agents.novel.rebuild;
      agents.novel.rebuild = async (input) => ({ ...await rebuild(input), prose: quote + ' Sol chooses work.' });
      const extract = agents.extract.bind(agents);
      agents.extract = async (input) => {
        const output = await extract(input);
        output.states[0].learns = [];
        output.facts.push({ subject: 'sol', predicate: 'mentions', object: 'offer', confidence: 1 });
        return output;
      };
      const evidence = { scene: 'two', source: 'two', character: 'sol', fact: 'offer', quote, reason: 'Sol reads the paper.' };
      const read = vi.fn<NovelAgents['check']>(async () => ({ effect: 'A refusal', risks: [], conflicts: [], evidence: [evidence] }));
      agents.novel.check = read;
      const s = await engine.reshape.plan();
      for (const wrong of [{ quote: 'I invent a new sentence here.' }, { source: 'four' }, { character: 'nobody' }]) {
        read.mockResolvedValueOnce({ effect: 'Nice', risks: [], conflicts: [], evidence: [{ ...evidence, ...wrong }] });
        const bad = (await engine.reshape.preview(s.id)).preview!;
        expect(bad.blockers.join(' ')).toContain('offer');
      }
      const v = (await engine.reshape.preview(s.id)).preview!;
      expect(read.mock.calls[0][0].knowledge).toMatchObject([{ sources: ['two'], fact: 'offer', character: 'sol' }]);
      expect(v.blockers).toEqual([]);
      expect(v.warnings.join(' ')).toContain(quote);
      await expect(engine.reshape.accept(s.id, v.id)).rejects.toThrow(/acknowledge/);
      await engine.reshape.accept(s.id, v.id, true);
      expect(store.project.characters.get('sol')!.state.four.knows).toContain('offer');
      expect(mechanicalContinuity(store.project)).toEqual([]);
    } finally { store.close(); }
  });

  it('distinguishes an action from a reference without granting knowledge or changing the text', async () => {
    const { store, engine, agents } = await novel(plan({ writes: [page('three')] }));
    try {
      const quote = 'Sol kicks the spare wheel under the gate.';
      const wrong = 'Sol jumped down from the horse.';
      const noActor = 'Her heel hit the wheel a second time.';
      const description = 'Sol kicks the spare wheel.';
      store.addFacts([{ id: 'wheel', statement: description }]);
      const rewrite = agents.novel.rebuild;
      agents.novel.rebuild = vi.fn(async (input) => ({ ...await rewrite(input), prose: [wrong, quote, noActor].join(' ') }));
      const extract = agents.extract.bind(agents);
      agents.extract = async (input) => {
        const output = await extract(input);
        output.facts.push({ subject: 'sol', predicate: 'mentions', object: 'wheel', confidence: 1 });
        output.timeline.push({ when: 'May', description });
        return output;
      };
      const action = { scene: 'three', character: 'sol', fact: 'wheel', quote, event: 1, reason: 'Sol kicks the wheel.' };
      agents.novel.inspect = vi.fn<NovelAgents['inspect']>(async () => ({ actions: [action] }));
      const s = await engine.reshape.plan();
      for (const change of [{ quote: wrong }, { quote: noActor }, { character: 'kay' }, { event: 2 }, { quote: 'Sol picks up the wheel and leaves.' }]) {
        const v = (await engine.reshape.preview(s.id)).preview!;
        vi.mocked(agents.novel.inspect).mockResolvedValueOnce({ actions: [{ ...action, ...change }] });
        const invalid = (await engine.reshape.inspect(s.id, v.id)).preview!;
        expect(invalid.blockers.join(' ')).toContain('wheel');
        await expect(engine.reshape.inspect(s.id, invalid.id)).rejects.toThrow(/eligible/);
        await expect(engine.reshape.accept(s.id, invalid.id, true)).rejects.toThrow(/wheel/);
      }
      const v = (await engine.reshape.preview(s.id)).preview!;
      expect(v.questions).toMatchObject([{ character: 'sol', fact: 'wheel', events: [description] }]);
      const before = engine.reshape.pages(s.id, v.id);
      vi.mocked(agents.novel.rebuild).mockClear();
      const checked = (await engine.reshape.inspect(s.id, v.id)).preview!;
      expect(agents.novel.rebuild).not.toHaveBeenCalled();
      expect(checked.blockers).toEqual([]);
      expect(checked.warnings.join(' ')).toContain(quote);
      expect(checked.pages).toEqual(v.pages);
      expect(engine.reshape.pages(s.id, checked.id)).toEqual(before);
      await expect(engine.reshape.accept(s.id, checked.id)).rejects.toThrow(/acknowledge/);
      await new Engine(store, agents).reshape.accept(s.id, checked.id, true);
      store.reload();
      expect(store.project.characters.get('sol')!.state.three.knows).not.toContain('wheel');
      expect(store.scene('three').card.mentions).toEqual([]);
      expect(store.scene('three').facts!.events).toContain(description);
      expect(store.sceneSync('three').state).toBe('in_sync');
      expect(mechanicalContinuity(store.project)).toEqual([]);
    } finally { store.close(); }
  });

  it('keeps later knowledge and whole-book conflicts out of the second reading', async () => {
    const { store, engine, agents } = await novel(plan({ writes: [page('one')] }));
    try {
      const extract = agents.extract.bind(agents);
      store.addFacts([{ id: 'letter', statement: 'Sol receives a letter.' }]);
      store.saveCard({ ...store.scene('three').card, reveals: ['letter'] }, { adoptIntoProse: true });
      agents.extract = async (input) => {
        const output = await extract(input);
        output.facts.push({ subject: 'sol', predicate: 'mentions', object: 'letter', confidence: 1 });
        output.timeline.push({ when: 'May', description: 'Sol receives a letter.' });
        return output;
      };
      const s = await engine.reshape.plan();
      const blocked = (await engine.reshape.preview(s.id)).preview!;
      expect(blocked.blockers.join(' ')).toContain('letter');
      expect(blocked.questions).toEqual([]);
      await expect(engine.reshape.inspect(s.id, blocked.id)).rejects.toThrow(/eligible/);
      engine.reshape.discard(s.id);
      store.saveCard({ ...store.scene('three').card, reveals: [] }, { adoptIntoProse: true });
      agents.novel.check = async () => ({ effect: 'Unease', conflicts: [{ scene: 'one', problem: 'The letter will be delivered tomorrow.' }], risks: [] });
      const t = await engine.reshape.plan();
      const conflict = (await engine.reshape.preview(t.id)).preview!;
      expect(conflict.blockers.join(' ')).toContain('tomorrow');
      await expect(engine.reshape.inspect(t.id, conflict.id)).rejects.toThrow(/eligible/);
    } finally { store.close(); }
  });

  it('blocks a reordered revelation, even when the old later snapshot contained the missing information', async () => {
    const { store, engine } = await novel(plan({
      placements: [{ scene: 'four', anchor: 'one', side: 'after', chapter: null, reason: 'Start with a refusal' }],
    }));
    try {
      const s = await engine.reshape.plan();
      const v = (await engine.reshape.preview(s.id)).preview!;
      expect(v.blockers.some((b) => b.includes('offer'))).toBe(true);
      expect(v.blockers.some((b) => b.includes('before'))).toBe(true);
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/offer/);
      expect(() => engine.reshape.exportPanel(s.id, v.id)).toThrow(/offer/);
      expect(store.scene('four').prose!.body).toContain('today');
    } finally { store.close(); }
  });

  it('keeps the original intact on interrupted work, continues only unwritten tasks, and rechecks disk changes', async () => {
    const { store, dir, engine, agents } = await novel(replacement());
    try {
      const s = await engine.reshape.plan();
      const writer = vi.spyOn(agents.novel, 'rebuild');
      await expect(engine.reshape.preview(s.id, '', (_, __, at) => {
        if (at?.safe && at.done === 1) throw Error('Stopped');
      })).rejects.toThrow(/Stopped/);
      expect(engine.reshape.current()?.work?.pages).toHaveLength(1);
      expect(engine.reshape.current()?.preview).toBeUndefined();
      expect(await store.repo.head()).toBeTruthy();
      const v = (await new Engine(store, agents).reshape.preview(s.id)).preview!;
      expect(writer.mock.calls.map(([i]) => i.task.scene)).toEqual(['new-offer', 'four']);
      fs.appendFileSync(path.join(dir, 'scenes/four/prose.md'), '\nHandwritten line.\n');
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/changed/);
      expect(loadProject(dir).project.scenes.get('four')?.prose?.body).toContain('Handwritten');
    } finally { store.close(); }
  });

  it('replays both reading orders without leaking metadata and resumes a partial comparison', async () => {
    const { store, engine, agents } = await novel(replacement());
    try {
      const compare = vi.fn<NovelAgents['compare']>(async ({ a, b }) => {
        const isNew = (book: string) => book.includes('tore the letter');
        const quote = (book: string) => isNew(book) ? 'She tore the letter' : 'Sol chooses work tomorrow';
        return { prefer: isNew(a) ? 'A' : 'B', reason: 'Refusal', loss: 'Ambiguity', a: '“' + quote(a) + '”', b: quote(b) };
      });
      agents.novel.compare = compare;
      const s = await engine.reshape.plan();
      const v = (await engine.reshape.preview(s.id)).preview!;
      await expect(engine.reshape.compare(s.id, v.id, (_, __, at) => {
        if (at?.done === 1) throw Error('Stop');
      })).rejects.toThrow(/Stop/);
      const result = await engine.reshape.compare(s.id, v.id);
      expect(result.preview?.readings.map((r) => r.vote)).toEqual(['alternative', 'alternative']);
      expect(result.preview?.readings[0].a).not.toContain('“');
      expect(compare.mock.calls[0][0].a).toBe(compare.mock.calls[1][0].b);
      expect(compare.mock.calls[0][0].b).toBe(compare.mock.calls[1][0].a);
      expect(JSON.stringify(compare.mock.calls)).not.toMatch(/new-offer|Private diary|original|alternative|A decision/);
      await expect(engine.reshape.compare(s.id, v.id)).rejects.toThrow(/already/);
      expect(store.scene('four').prose!.body).toContain('today');
    } finally { store.close(); }
  });
});

describe('protection and accounting', () => {
  it('validates every operation, citation and identifier before spending on any pages', async () => {
    const { store, engine, agents } = await novel(replacement());
    try {
      const p = replacement();
      const bad: [Partial<ReshapePlan>, RegExp][] = [
        [{ protect: { scene: 'one', quote: 'the chair' } }, /quotation/],
        [{ evidence: { scene: 'missing', quote: 'the key' } }, /quotation/],
        [{ cuts: [{ scene: 'one', into: null, reason: 'shorten' }] }, /protected/],
        [{ cuts: [{ scene: 'two', into: null, reason: 'shorten' }] }, /duties/],
        [{ cuts: [{ scene: 'two', into: 'three', reason: 'shorten' }] }, /cut or transfer/],
        [{ writes: [page('new-unplaced')] }, /placement/],
        [{ writes: [page('two'), page('two')] }, /Repeated/],
        [{ writes: [page('two')], placements: [{ ...p.placements[0], scene: 'two', anchor: 'two' }] }, /circular/],
        [{ placements: [
          { scene: 'three', side: 'before', anchor: 'four', reason: 'Earlier', chapter: null },
          { scene: 'four', side: 'before', anchor: 'three', reason: 'Even earlier', chapter: null },
        ] }, /Conflicting placements/],
        [{ writes: [{ ...page('two'), pov: 'stranger' }] }, /cast/],
        [{ writes: [{ ...page('two'), location: 'strange' }] }, /setting/],
        [{ writes: [page('../outside')] }, /slug/],
        [{ writes: [page('two')], retire: ['offer'] }, /still belongs/],
        [{ writes: [page('two')], people: [{ id: 'new-person', name: 'Al', role: 'Guard', want: 'Keys', speech: 'Slow' }] }, /Unused/],
      ];
      for (const [override, reason] of bad) {
        agents.novel.reshape = async () => plan(override);
        await expect(engine.reshape.plan()).rejects.toThrow(reason);
        engine.reshape.discard(engine.reshape.current()!.id);
      }
      agents.novel.reshape = async () => p;
      await expect(engine.reshape.plan({ maxScenes: 2 })).rejects.toThrow(/limit/);
      engine.reshape.discard(engine.reshape.current()!.id);
      store.savePlotPoint({ ...store.project.plotPoints.get('offer-made'), locked: true });
      await expect(engine.reshape.plan()).rejects.toThrow(/pinned/);
      engine.reshape.discard(engine.reshape.current()!.id);
      store.setSceneStatus('two', { lock: 'card' });
      await expect(engine.reshape.plan()).rejects.toThrow(/locked/);
      engine.reshape.discard(engine.reshape.current()!.id);
      store.updateBook({ kind: 'memoir' });
      await expect(engine.reshape.plan()).rejects.toThrow(/novels/);
      expect(store.order()).toHaveLength(4);
    } finally { store.close(); }
  });

  it('requires a complete and untampered preview, including the protected line and the last reading', async () => {
    const { store, engine, agents, dir } = await novel(plan({ writes: [page('one')] }));
    try {
      const s = await engine.reshape.plan();
      agents.novel.check = async () => ({ effect: 'An interesting gain', conflicts: [{ scene: 'one', problem: 'The key is already gone' }], risks: [] });
      agents.novel.rebuild = async () => ({ prose: 'Sol carries a basket.', summary: 'No key', purpose: 'Leave', beats: ['Go'], outcome: 'Gone' });
      const v = (await engine.reshape.preview(s.id)).preview!;
      expect(v.blockers).toContain('The protected passage was lost.');
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/key is already gone/);
      const proposal = path.join(dir, '.engine/proposals/structural-draft.json');
      const tampered: StructuralSession = JSON.parse(fs.readFileSync(proposal, 'utf8'));
      tampered.preview!.blockers = [];
      tampered.preview!.pages[0].after.prose = 'Someone replaced these pages.';
      fs.writeFileSync(proposal, JSON.stringify(tampered));
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/current complete/);
      expect(store.scene('one').prose?.body).toContain('Sol left');
    } finally { store.close(); }
  });

  it('restores the cut and cleans up a new character and scene on a failed final commit', async () => {
    const p = replacement();
    p.people = [{ id: 'new-dan', name: 'Dan', role: 'Courier', want: 'His letter', speech: 'Distant' }];
    p.places = [{ id: 'new-office', name: 'Post office' }];
    p.writes[1] = { ...p.writes[1], pov: 'new-dan', characters: ['new-dan', 'sol'], location: 'new-office' };
    const { store, engine, dir } = await novel(p);
    try {
      const s = await engine.reshape.plan();
      const v = (await engine.reshape.preview(s.id)).preview!;
      expect(v.blockers).toEqual([]);
      const real = store.repo.commit.bind(store.repo);
      const mock = vi.spyOn(store.repo, 'commit').mockImplementationOnce(real).mockRejectedValueOnce(Error('Git is busy'));
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/Git is busy/);
      mock.mockRestore();
      expect(store.order()).toEqual(['one', 'two', 'three', 'four']);
      expect(store.errors()).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'characters/new-dan'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'scenes/new-offer'))).toBe(false);
      expect(store.scene('two').prose!.body).toContain('tomorrow');
      expect(store.project.locations.locations).toHaveLength(1);
      expect(engine.reshape.current()?.preview?.id).toEqual(v.id);
      await engine.reshape.accept(s.id, v.id, true);
      expect(store.scene('new-offer').card.pov).toBe('new-dan');
      expect(store.project.characters.get('new-dan')?.bio.name).toBe('Dan');
    } finally { store.close(); }
  });

  it('checks linked destinations before checkpointing or archiving anything', async () => {
    const { store, engine, dir } = await novel(replacement());
    try {
      const s = await engine.reshape.plan();
      const v = (await engine.reshape.preview(s.id)).preview!;
      const target = path.join(dir, 'scenes/four/prose.md');
      const alias = path.join(dir, 'personal-copy.md');
      fs.linkSync(target, alias);
      const commit = vi.spyOn(store.repo, 'commit');
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/safely write/);
      expect(commit).not.toHaveBeenCalled();
      expect(fs.readFileSync(alias, 'utf8')).toContain('work today');
      expect(fs.existsSync(path.join(dir, 'cuts'))).toBe(false);
      expect(store.order()).toContain('two');
    } finally { store.close(); }
  });

  it('preserves a concurrent author save if committing a replacement fails', async () => {
    const { store, engine } = await novel(replacement());
    try {
      const s = await engine.reshape.plan();
      const v = (await engine.reshape.preview(s.id)).preview!;
      const commit = store.repo.commit.bind(store.repo);
      vi.spyOn(store.repo, 'commit').mockImplementationOnce(commit).mockImplementationOnce(async () => {
        store.saveProse('four', 'The author kept this line.', 'author');
        throw Error('Git is busy');
      });
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/Git is busy/);
      store.reload();
      expect(store.order()).toEqual(['one', 'two', 'three', 'four']);
      expect(store.scene('four').prose!.body).toBe('The author kept this line.');
    } finally { store.close(); }
  });

  it('never moves personal attachments or overwrites an untracked destination', async () => {
    const { store, engine, dir } = await novel(replacement());
    try {
      const s = await engine.reshape.plan();
      const v = (await engine.reshape.preview(s.id)).preview!;
      fs.writeFileSync(path.join(dir, 'scenes/two/notes.txt'), 'Ordinary notes');
      await expect(engine.reshape.accept(s.id, v.id, true)).rejects.toThrow(/archive/);
      expect(fs.readFileSync(path.join(dir, 'scenes/two/notes.txt'), 'utf8')).toBe('Ordinary notes');
      expect(store.order()).toContain('two');
    } finally { store.close(); }
  });

  it('meters structural work across restarts and isolates blind readings from the premise, settings and agent prompts', async () => {
    const { store } = await fixtureEngine();
    try {
      store.updateBook({ ...HYBRID_E, models: { ...HYBRID_E.models, reader: { ...HYBRID_E.models.small } } });
      store.saveIntent({ ...store.project.intent, notes: 'Secret-notebook-text', hard_rules: ['Secret constraint 9317'] });
      const holder = new OfflineSuite();
      const calls: RawRequest[] = [];
      const log: UsageRecord[] = [];
      const backend: Backend = {
        provider: 'openai',
        async call(req) {
          calls.push(req);
          const last = store.scene('s12');
          const proposed = await holder.novel.reshape({ brief: '', scenes: [{ card: last.card, chapter: 'ch-6', editable: true, prose: last.prose!.body }], focus: '', maxScenes: 1 });
          const answers: Record<string, unknown> = {
            'editor.reshape': proposed,
            'editor.rebuild': { prose: 'Mara waited on the narrow step.', purpose: 'Listen.', outcome: 'An arrival.', beats: ['Pause'], summary: 'A new chapter.' },
            'humaniser.line-edit': { edits: [] },
            'extractor.extract': { facts: [], states: [] },
            'editor.check': { effect: 'A pause.', conflicts: [], risks: [] },
            'reader.compare': { a: 'Chapter 1', b: 'Chapter 1', prefer: 'A', reason: 'The first.', loss: 'Nothing.' },
          };
          if (!answers[req.schemaName]) throw new Error(req.schemaName);
          return { text: JSON.stringify(answers[req.schemaName]), inputTokens: 200, outputTokens: 100, model: req.config.model };
        },
      };
      const start = () => new Engine(store, new ModelSuite(new ModelAdapter({ openai: backend }, () => store.book, (usage) => log.push(usage)),
        { book: () => store.book, intent: () => store.project.intent })).reshape;
      await expect(start().plan({ budgetUSD: .01 })).rejects.toThrow(/budget/);
      expect(calls).toHaveLength(0);
      start().discard(start().current()!.id);
      const s = await start().plan({ budgetUSD: 3 });
      const v = (await start().preview(s.id)).preview!;
      const compared = await start().compare(s.id, v.id);
      expect(calls.map((c) => c.schemaName)).toEqual(['editor.reshape', 'editor.rebuild', 'humaniser.line-edit', 'extractor.extract', 'editor.check', 'reader.compare', 'reader.compare']);
      expect(calls.every((q) => q.metered)).toBe(true);
      expect(calls[0].system).toContain('Secret constraint');
      expect(calls[0].messages[0].content).toContain(store.scene('s12').prose!.body);
      expect(calls[2].config.model).toContain('terra');
      expect(calls[3].config.model).toContain('luna');
      expect(calls[5].config.model).toContain('luna');
      expect(JSON.stringify(calls)).not.toContain('Secret-notebook-text');
      expect(JSON.stringify(calls.slice(-2))).not.toMatch(/Secret constraint|new-afterword|The Tidekeeper|s12/);
      expect(compared.preview?.readings.map((r) => r.vote).sort()).toEqual(['alternative', 'original']);
      expect(compared.spent).toBeCloseTo(log.reduce((n, u) => n + u.cost_usd, 0), 6);
    } finally { store.close(); }
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHARACTER_NOTE, Engine, GraphStore, adaptiveStatus, anotherFictionDraft, draftFromBrief, fictionBrief, initProject, setAdaptive, wholeWorkPair, writeFictionPart,
  type FictionForm, type FictionInput,
} from '@quillgon/core';
import { ModelAdapter, ModelSuite, ScriptedSuite, type Backend, type RawRequest } from '../src/index.js';

const opened: GraphStore[] = [];
const premise = 'A metalworker finds a key she made as an apprentice in her daughter’s coat.';
const first = 'I had put the little file away thirty years ago.\n\nI went straight to the right drawer.';
const second = 'The girl stood at my shoulder. “You kept it.”';
async function setup(form: FictionForm = 'story') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiction-'));
  const store = await initProject(dir, { title: 'Copper', premise, offline: true, target_words: 94321 });
  opened.push(store);
  const agents = new ScriptedSuite();
  const engine = new Engine(store, agents);
  const status = await setAdaptive(store, { enabled: true, form });
  return { store, agents, engine, status };
}
afterEach(() => { for (const s of opened.splice(0)) s.close(); });

describe('direct fiction', () => {
  it('uses the existing writer, sends no plan or target, preserves punctuation and never calls an editor', async () => {
    const { store, status } = await setup();
    const sent: RawRequest[] = [];
    const backend: Backend = { provider: 'openai', async call(r) {
      sent.push(r);
      return { text: first, inputTokens: 60, outputTokens: 39, model: r.config.model };
    } };
    const book = () => ({ ...store.book, models: { writer: { provider: 'openai' as const, model: 'chosen-writer', effort: 'medium' as const, price_in: 2, price_out: 10 } } });
    const metered = new ModelAdapter({ openai: backend }, book, (call) => store.appendReport('costs.jsonl', JSON.stringify(call)));
    const agents = new ModelSuite(metered, { book, intent: () => store.project.intent });
    const engine = new Engine(store, agents);
    const result = await draftFromBrief(engine);
    expect(result).toMatchObject({ form: 'story', complete: true, written: 1, chapters: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].config).toMatchObject({ model: 'chosen-writer', effort: 'medium' });
    expect(JSON.stringify(sent[0].messages)).toContain(premise);
    expect(JSON.stringify(sent[0].messages)).not.toMatch(/94321|target_words|card|plot points|word count|enforced|outline|judge/i);
    expect(adaptiveStatus(store).spent).toBeCloseTo(.00051);
    expect(store.uncommitted()).toEqual([]);
    const costs = store.readReport('costs.jsonl')!;
    expect(JSON.parse(costs)).toMatchObject({ agent: 'writer.fiction', cost_usd: .00051 });
    store.reload();
    expect(store.scene('s001').prose?.body).toBe(first);
    expect(store.scene('s001').facts).toBeNull();
    expect(store.sceneSync('s001').state).toBe('in_sync');
    expect(store.errors()).toEqual([]);
    expect(store.book.stage).toBe('complete');
    await expect(draftFromBrief(engine)).resolves.toMatchObject({ written: 0, complete: true });
    expect(sent).toHaveLength(1);
    await store.openWhatIf(status.checkpoint!);
    expect(store.order()).toEqual([]);
    expect(adaptiveStatus(store).spent).toBeCloseTo(.00051);
    await store.openWhatIf('main');
    expect(store.scene('s001').prose?.body).toBe(first);
    expect(store.readReport('costs.jsonl')).toBe(costs);
  });

  it('can add an editable character note to a short story without replacing the brief or choosing a length', async () => {
    const { store, engine, agents, status } = await setup();
    const original = fictionBrief(store.project);
    expect(status.characterNote).toBe(CHARACTER_NOTE);
    expect(original).not.toContain(CHARACTER_NOTE);
    const initial = structuredClone(store.project.intent);
    await setAdaptive(store, { story_note: CHARACTER_NOTE });
    store.reload();
    const note = fictionBrief(store.project);
    const withAuthorNote = structuredClone(store.project);
    delete withAuthorNote.book.adaptive!.story_note;
    withAuthorNote.intent.notes = CHARACTER_NOTE;
    expect(note).toBe(fictionBrief(withAuthorNote));
    expect(note).not.toContain('94321');
    expect(store.project.intent).toEqual(initial);
    await setAdaptive(store, { story_note: '   ' });
    expect(fictionBrief(store.project)).toBe(original);
    await setAdaptive(store, { story_note: 'Only one person knows about the fire.' });
    store.saveIntent({ ...initial, notes: 'Let the family speak in dialect.' });
    const calls: FictionInput[] = [];
    agents.adaptive.fiction = async (i) => { calls.push(i); return first; };
    await draftFromBrief(engine);
    expect(calls).toHaveLength(1);
    expect(calls[0].brief).toContain('Only one person knows about the fire.');
    expect(calls[0].brief).toContain('Let the family speak in dialect.');
    expect(store.project.intent.notes).toBe('Let the family speak in dialect.');
    await expect(setAdaptive(store, { story_note: 'Something else.' })).rejects.toThrow(/before drafting/);
    expect((await setAdaptive(store, { budget_usd: 2 })).settings.budget_usd).toBe(2);
    await expect(draftFromBrief(engine)).resolves.toMatchObject({ written: 0 });
  });

  it('keeps the story note out of standard, planned, novella and novel requests', async () => {
    const { store } = await setup();
    const original = fictionBrief(store.project);
    await setAdaptive(store, { story_note: CHARACTER_NOTE });
    await setAdaptive(store, { enabled: false });
    expect(fictionBrief(store.project)).toBe(original);
    for (const form of ['novella', 'novel', null] as const) {
      await setAdaptive(store, { enabled: true, form });
      expect(fictionBrief(store.project)).toBe(original);
      await expect(setAdaptive(store, { story_note: 'An accidental note.' })).rejects.toThrow(/Only short stories/);
    }
    await setAdaptive(store, { form: 'story' });
    expect(fictionBrief(store.project)).toContain(CHARACTER_NOTE);
  });

  it.each(['novella', 'novel'] as const)('lets the %s continue after interruption using only the brief and the actual edited pages', async (form) => {
    const { store, agents, engine } = await setup(form);
    const calls: FictionInput[] = [];
    agents.adaptive.fiction = async (i) => {
      calls.push(i);
      if (calls.length === 2) throw new Error('Network interrupted');
      return i.chapters.length ? second + '\n\n[[END OF BOOK]]' : first + '\n[[CONTINUE]]';
    };
    await expect(draftFromBrief(engine)).rejects.toThrow('Network interrupted');
    store.reload();
    expect(store.order()).toEqual(['s001']);
    expect(store.scene('s001').prose?.body).toBe(first);
    const paused = structuredClone(store.project);
    const edited = first + '\n\nThe drawer was empty.';
    store.saveProse('s001', edited, 'author');
    const result = await draftFromBrief(engine);
    expect(result).toMatchObject({ complete: true, written: 1, chapters: 2 });
    expect(calls[2]).toEqual({ form, brief: fictionBrief(store.project), chapters: [edited] });
    store.reload();
    expect(store.scene('s001').prose?.body).toBe(edited);
    expect(store.scene('s002').prose?.body).toBe(second);
    expect(() => wholeWorkPair(paused, store.project)).toThrow(/original direct draft is unfinished/);
    expect(() => wholeWorkPair(store.project, paused)).toThrow(/second direct draft is unfinished/);
    const other = structuredClone(store.project);
    other.scenes.get('s001')!.prose!.body = first;
    expect(wholeWorkPair(store.project, other).a).toContain(second);
    expect(agents.calls).toHaveLength(0);
    expect(store.errors()).toEqual([]);
    expect(store.uncommitted()).toEqual([]);
    await expect(setAdaptive(store, { form: 'story' })).rejects.toThrow(/already has a form/);
    await expect(setAdaptive(store, { enabled: false, form: null })).rejects.toThrow(/already has a form/);
    await setAdaptive(store, { enabled: false });
    await expect(setAdaptive(store, { enabled: true })).resolves.toMatchObject({ settings: { form, length: false } });
  });

  it('starts another draft at the actual typed brief, keeping pins, later edits and both versions', async () => {
    const { store, engine, agents } = await setup();
    store.saveIntent({ ...store.project.intent, premise: '' });
    engine.pipeline.pinPlotPoint({ description: 'The bus leaves without its usual driver.' });
    engine.pipeline.pinPlotPoint({ description: 'At the last stop the driver lets everyone board.' });
    await setAdaptive(store, { story_note: CHARACTER_NOTE });
    await expect(anotherFictionDraft(store)).rejects.toThrow(/saved chapters/);
    agents.adaptive.fiction = async () => first;
    await draftFromBrief(engine, { premise });
    const previous = fictionBrief(store.project);
    expect(previous).toContain('last stop');
    expect(previous).toContain('usual driver');
    const edition = await store.repo.head();
    store.saveProse('s001', first + ' My edit.', 'author');
    store.saveIntent({ ...store.project.intent, premise: 'This is a later change.' });
    const { from, name } = await anotherFictionDraft(store);
    expect(from).toBe('main');
    expect(name).toMatch(/^version-/);
    expect(fictionBrief(store.project)).toBe(previous);
    expect(store.order()).toEqual([]);
    expect(await store.repo.head()).not.toBe(edition);
    expect(adaptiveStatus(store).started).toBe(false);
    await setAdaptive(store, { story_note: '' });
    agents.adaptive.fiction = async () => second;
    await draftFromBrief(engine);
    expect(store.scene('s001').prose?.body).toBe(second);
    await store.openWhatIf(from);
    expect(store.scene('s001').prose?.body).toBe(first + ' My edit.');
    expect(store.project.intent.premise).toBe('This is a later change.');
    await store.openWhatIf(name);
    expect(store.scene('s001').prose?.body).toBe(second);
    expect(store.book.adaptive?.story_note).toBeUndefined();
  });

  it('refuses an altered record of the brief before changing branches', async () => {
    const { store, engine } = await setup();
    await draftFromBrief(engine);
    const report = 'fiction-draft.json';
    const before = JSON.parse(store.readReport(report)!);
    store.writeReport(report, JSON.stringify({ ...before, source: 'no match' }));
    await expect(anotherFictionDraft(store)).rejects.toThrow(/verify the original brief/);
    expect(await store.repo.currentBranch()).toBe('main');
    expect(store.order()).toEqual(['s001']);
  });

  it('never invents an ending just because the allowance ran out', async () => {
    const { store, agents, engine } = await setup('novel');
    await setAdaptive(store, { budget_usd: 0 });
    let n = 0;
    agents.adaptive.fiction = async () => (++n, first + '\n[[END OF BOOK]]');
    await expect(draftFromBrief(engine)).resolves.toMatchObject({ complete: false, pause: 'budget', chapters: 0 });
    expect(n).toBe(0);
    expect(store.order()).toEqual([]);
    expect(store.book.stage).not.toBe('complete');
    await setAdaptive(store, { budget_usd: 1 });
    await expect(draftFromBrief(engine)).resolves.toMatchObject({ complete: true, chapters: 1 });
    expect(n).toBe(1);
  });

  it('respects the user’s voice, fixed events and own rules while leaving the stock style sheet out', async () => {
    const { engine, store } = await setup();
    engine.pipeline.pinPlotPoint({ description: 'The lock goes into the sea.' });
    store.saveIntent({ ...store.project.intent, hard_rules: ['No one speaks.'] });
    store.updateBook({ writing: { ...store.book.writing, use_voice: true, voice_direction: {
      title: 'My direction', direction: 'Only things the girl can touch.', sample: 'The old latch had my thumb in it.',
    } } });
    const brief = fictionBrief(store.project);
    expect(brief).toContain('The lock goes into the sea.');
    expect(brief).toContain('No one speaks.');
    expect(brief).toContain('Only things the girl can touch.');
    expect(brief).not.toContain('No em dashes');
  });

  it('leaves existing work and an intervening edit alone', async () => {
    const { store, engine, agents } = await setup('novel');
    agents.adaptive.fiction = async () => {
      store.saveIntent({ ...store.project.intent, tone: 'Bleak' });
      return first + '\n[[END OF BOOK]]';
    };
    await expect(draftFromBrief(engine)).rejects.toThrow(/manuscript changed/);
    expect(store.order()).toEqual([]);
    store.saveCharacter({ bio: { id: 'reader', name: 'A reader' } });
    await expect(draftFromBrief(engine)).rejects.toThrow(/empty fiction project/);
    expect(store.project.intent.tone).toBe('Bleak');
  });

  it('does not mark truncated, ambiguous or duplicated chapters complete', async () => {
    const { agents } = await setup('novel');
    for (const body of ['No signal', '[[END OF BOOK]]', first + '\n[[END OF BOOK]]', 'One\n[[CONTINUE]]\nTwo\n[[END OF BOOK]]']) {
      agents.adaptive.fiction = async () => body;
      await expect(writeFictionPart(agents, 'novel', premise, [first])).rejects.toThrow();
    }
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AdaptiveSettings, applyExtraction, authorSamples, Book, DEFAULT_SAMPLES, EditorOptions, Engine, extractInput, GraphStore, HYBRID_E, readerPageStatus,
  pointOfView, proseMemory, runExtraction, sceneBudgets, validateLetter, voiceDirection, writerContext,
} from '@quillgon/core';
import { BackendError, ModelAdapter, ModelSuite, OfflineSuite, type RawRequest, type UsageRecord, undashAll, writer, type Backend } from '../src/index.js';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

describe('a second draft', () => {
  it('works on a copy, resumes from disk, and saves and reverts a linked revision together', async () => {
    const { store, dir, engine } = await fixtureEngine();
    const first = store.scene('s01').prose!.body;
    const second = store.scene('s02').prose!.body;
    const original = await store.repo.head();
    const s = await engine.editor.plan({ maxScenes: 2 });
    const preview = (await engine.editor.preview(s.id, [0], 'Keep the first paragraph.')).preview!;
    expect(preview.edits.map((e) => e.scene)).toEqual(['s01', 's02']);
    expect(preview.blockers).toEqual([]);
    expect(store.scene('s01').prose!.body).toBe(first);
    expect(await store.repo.head()).toBe(original);
    const reopened = GraphStore.open(dir, { memoryIndex: true });
    const other = new Engine(reopened, new OfflineSuite());
    expect(reopened.scene('s02').prose!.body).toBe(second);
    expect(other.editor.current()?.preview?.notes).toContain('first paragraph');
    const saved = await other.editor.accept(s.id, preview.id);
    expect(saved.commit).toBeTruthy();
    expect(other.editor.current()).toBeNull();
    for (const e of preview.edits) {
      expect(reopened.scene(e.scene).prose!.body.trim()).toBe(e.after.prose.trim());
      expect(reopened.sceneSync(e.scene).state).toBe('in_sync');
    }
    await reopened.revertCommits([saved.commit!], 'Undo both scenes');
    reopened.reload();
    expect(reopened.scene('s01').prose!.body).toBe(first);
    expect(reopened.scene('s02').prose!.body).toBe(second);
    reopened.close();
    store.close();
  });

  it('uses the production Hybrid E route, book constraints and total metered spend with a simulated backend', async () => {
    const { store } = await fixtureEngine();
    store.updateBook(HYBRID_E);
    const s = store.scene('s01');
    const original = s.prose!.body.trim();
    const revised = original + '\n\nThe gull went on eating.';
    const evidence = original.slice(0, 50);
    const log: UsageRecord[] = [];
    const calls: RawRequest[] = [];
    const responses: Record<string, unknown> = {
      'editor.letter': {
        strengths: 'The harbour.', decisions: [], repetitions: [],
        proposals: [{ title: 'Silence', problem: 'Explanation', solution: 'A pause', tradeoff: 'Slower',
          changes: [{ scene: 's01', evidence, keep: evidence, change: 'A gull eats.', cut: 'A sentence.' }] }],
      },
      'editor.redraft': { prose: revised, purpose: 'A pause', outcome: s.card.outcome, beats: ['A gull eats.'], summary: 'Added a pause' },
      'humaniser.line-edit': { edits: [] },
      'extractor.extract': await fixtureExtractor(store)(extractInput(store, 's01', revised)),
      'editor.assess': { effect: 'A longer silence.', conflicts: [], remaining: [] },
    };
    const backend: Backend = {
      provider: 'openai',
      async call(request) {
        calls.push(request);
        if (!responses[request.schemaName]) throw new Error(request.schemaName);
        return { text: JSON.stringify(responses[request.schemaName]), inputTokens: 1000, cacheReadTokens: 100, outputTokens: 100, model: request.config.model };
      },
    };
    const adapter = new ModelAdapter({ openai: backend }, () => store.book, (u) => log.push(u));
    const engine = new Engine(store, new ModelSuite(adapter, { book: () => store.book, intent: () => store.project.intent }));
    const letter = await engine.editor.plan({ maxScenes: 1, focus: 'Watch the weather.' });
    const session = await engine.editor.preview(letter.id, [0], 'Leave her alone.');
    expect(calls.map((q) => q.schemaName)).toEqual(Object.keys(responses));
    expect(calls.map((q) => q.config.model)).toEqual(['gpt-6.1-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.1-sol']);
    expect(calls.every((q) => q.metered)).toBe(true);
    expect(calls[0].system).toContain(store.project.intent.hard_rules[0]);
    expect(calls[0].messages[0].content).toContain(store.scene(store.order().at(-1)!).prose!.body.trim());
    expect(calls[0].messages[0].content).toContain('Watch the weather.');
    expect(calls[1].messages[0].content).toContain('Leave her alone.');
    expect(calls[4].messages[0].content).toContain('The gull went on eating.');
    expect(session.spent).toBeCloseTo(log.reduce((n, u) => n + u.cost_usd, 0), 6);
    expect(session.preview?.blockers).toEqual([]);
    expect(store.scene('s01').prose!.body.trim()).toBe(original);
    store.close();
  });

  it('uses reactions for the same pages, flags stale reports, and allows a new read without discarding a letter', async () => {
    const offline = new OfflineSuite();
    const { store, agents, engine } = await fixtureEngine({
      read: async (i) => ({ ...await offline.read(i), would_cut: 'The sentence about the gull.' }),
    });
    const report = await engine.reader();
    expect(readerPageStatus(store.project, report)).toBe('current');
    expect(readerPageStatus(store.project, { ...report, manuscriptHash: undefined })).toBe('unverified');
    const letter = vi.spyOn(agents.editorial, 'letter');
    const s = await engine.editor.plan();
    expect(letter.mock.calls[0][0].reactions).toContain('sentence about the gull');
    await engine.reader();
    const preview = (await engine.editor.preview(s.id, [0])).preview!;
    await engine.editor.accept(s.id, preview.id);
    expect(readerPageStatus(store.project, report)).toBe('changed');
    await engine.editor.plan();
    expect(letter.mock.calls[1][0].reactions).toBeUndefined();
    store.close();
  });

  it('skips an entire proposal if one target is unavailable or evidence fails', async () => {
    const { engine, store } = await fixtureEngine();
    const { letter } = await engine.editor.plan();
    const check = (limit = 2) => validateLetter(store.project, EditorOptions.parse({ maxScenes: limit }), letter);
    expect(check(1).proposals).toEqual([]);
    expect(check().proposals).toHaveLength(1);
    const target = letter.proposals[0].changes[1];
    const saved = target.evidence;
    target.evidence = 'An invention missing from the source';
    expect(check().proposals).toEqual([]);
    target.evidence = saved;
    store.scene(target.scene).card.lock = 'card';
    expect(check().proposals).toEqual([]);
    expect(undashAll({ keep: '“I—”', evidence: 'a — b' })).toEqual({ keep: '“I—”', evidence: 'a — b' });
    store.close();
  });

  it('refuses a stale letter, an old preview, a duplicate proposal or edits outside the app', async () => {
    const { store, engine, dir } = await fixtureEngine();
    const s = await engine.editor.plan();
    await expect(engine.editor.preview('other', [0])).rejects.toThrow('no longer current');
    await expect(engine.editor.preview(s.id, [0, 0])).rejects.toThrow('Choose');
    const one = (await engine.editor.preview(s.id, [0])).preview!;
    const two = (await engine.editor.preview(s.id, [0])).preview!;
    await expect(engine.editor.accept(s.id, one.id)).rejects.toThrow('latest');
    const file = path.join(dir, 'scenes/s03/prose.md');
    fs.appendFileSync(file, '\n\nOutside change.\n');
    await expect(engine.editor.accept(s.id, two.id, true)).rejects.toThrow('changed');
    expect(fs.readFileSync(file, 'utf8')).toContain('Outside change.');
    expect(store.scene('s01').prose!.body).toBe(two.edits[0].before);
    store.close();
  });

  it('rejects a late preview if the author edits during generation', async () => {
    const { store, engine, agents } = await fixtureEngine();
    const original = agents.editorial.redraft;
    agents.editorial.redraft = async (input) => {
      store.saveProse('s03', 'The author wrote this.', 'author');
      return original(input);
    };
    const s = await engine.editor.plan();
    await expect(engine.editor.preview(s.id, [0])).rejects.toThrow('changed');
    expect(store.scene('s03').prose!.body).toContain('The author wrote this.');
    expect(engine.editor.current()?.preview).toBeUndefined();
    store.close();
  });

  it('never writes half a group after a stop or a lost quotation, even with acknowledgement', async () => {
    const { store, engine, agents } = await fixtureEngine();
    const baseline = store.scene('s01').prose!.body;
    const s = await engine.editor.plan();
    await expect(engine.editor.preview(s.id, [0], '', (_, _detail, at) => {
      if (at?.safe && at.scene === 's02') throw new Error('Stop');
    })).rejects.toThrow('Stop');
    expect(engine.editor.current()?.preview).toBeUndefined();
    const original = agents.editorial.redraft;
    agents.editorial.redraft = async (i) => {
      const r = await original(i);
      r.prose = r.prose.slice(50);
      return r;
    };
    const preview = (await engine.editor.preview(s.id, [0])).preview!;
    expect(preview.blockers.join()).toMatch(/protected/);
    await expect(engine.editor.accept(s.id, preview.id, true)).rejects.toThrow('protected');
    engine.editor.discard(s.id);
    expect(engine.editor.current()).toBeNull();
    expect(store.scene('s01').prose!.body).toBe(baseline);
    store.close();
  });

  it('rolls back the whole group if the history write fails', async () => {
    const { store, engine } = await fixtureEngine();
    const s = await engine.editor.plan();
    const preview = (await engine.editor.preview(s.id, [0])).preview!;
    vi.spyOn(store.repo, 'commit').mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('Disk full'));
    await expect(engine.editor.accept(s.id, preview.id)).rejects.toThrow('Disk full');
    store.reload();
    for (const change of preview.edits) expect(store.scene(change.scene).prose!.body).toEqual(change.before);
    expect(engine.editor.current()?.id).toBe(s.id);
    store.close();
  });

  it('flags editorial warnings for review and excludes life stories', async () => {
    const { store, engine, agents } = await fixtureEngine();
    agents.editorial.assess = async () => ({ effect: 'Read in context.', conflicts: [{ scene: 's02', problem: 'Check the time' }], remaining: [] });
    const s = await engine.editor.plan();
    const preview = (await engine.editor.preview(s.id, [0])).preview!;
    await expect(engine.editor.accept(s.id, preview.id)).rejects.toThrow('acknowledge');
    expect((await engine.editor.accept(s.id, preview.id, true)).scenes).toHaveLength(2);
    store.updateBook({ kind: 'memoir' });
    await expect(engine.editor.plan()).rejects.toThrow('novels only');
    await expect(engine.editor.directions()).rejects.toThrow('novels only');
    store.close();
  });
});

describe('optional drafting tools', () => {
  it('removes old help text but preserves real author pages, varied targets and only the chosen voice and viewpoint', async () => {
    const { engine, store } = await fixtureEngine();
    const p = store.project;
    const [a, b] = store.order();
    const brief = () => writerContext(p, a, null);
    p.style.samples = DEFAULT_SAMPLES;
    expect(authorSamples(DEFAULT_SAMPLES.replace(/\n/g, '\r\n'))).toBe('');
    expect(brief().style_samples).toBe('');
    p.style.samples += '\nThe river had eaten the steps.';
    expect(brief().style_samples).toContain('river');
    expect(brief().style_samples).not.toContain('Paste a few');
    const portraits = await engine.editor.portraits();
    const choices = await engine.editor.directions();
    expect(choices).toHaveLength(2);
    expect(voiceDirection(p)).toBe('');
    expect(pointOfView(p, store.scene(a).card.pov)).toBe('');
    expect(new Set(sceneBudgets(p).values()).size).toBe(1);
    store.updateBook({ target_words: 40123, writing: {
      ...store.book.writing, variable_lengths: true, scene_weights: { [a]: 2, [b]: 1 },
      portraits, use_portraits: true, voice_direction: choices[1], use_voice: true,
    } });
    const targets = sceneBudgets(p);
    expect([...targets.values()].reduce((x, y) => x + y, 0)).toBe(40123);
    expect(targets.get(a)! / targets.get(b)!).toBeCloseTo(2, 2);
    expect(brief().target_words).toBe(targets.get(a));
    const prompt = writer.render(brief() as never);
    expect(prompt).toContain(choices[1].direction);
    expect(prompt).not.toContain(choices[0].direction);
    expect(brief().perspective).toContain(portraits.find((v) => v.character === store.scene(a).card.pov)!.memory);
    p.book.writing.observations = { [store.scene(a).card.pov]: 'Check the labels first.' };
    p.book.writing.voice_avoid = 'Counting every step.';
    expect(brief().perspective).toContain('Check the labels first.');
    expect(brief().direction).toContain('Counting every step.');
    p.book.writing.use_portraits = p.book.writing.use_voice = false;
    expect(brief().perspective).toBe('');
    expect(brief().direction).toBe('');
    store.close();
  });

  it('can recall an earlier action across viewpoints when a planned reveal asks for it again', async () => {
    const { store } = await fixtureEngine();
    const p = store.project;
    const [a, , , , prev, here, later] = store.order();
    const event = 'The visitor took a slow walk around the building. '.repeat(7) +
      'Uma surrendered her orchestra seat in writing and collected her violin.';
    store.updateBook({ adaptive: AdaptiveSettings.parse({ enabled: true }) });
    store.saveCard({ ...store.scene(a).card, characters: ['other'] });
    store.saveProse(a, 'Uma surrendered her seat.', 'generated');
    store.markExtracted(a, { events: [event, event] });
    store.saveProse(prev, 'The house lights went up.', 'generated');
    store.markExtracted(prev, { events: ['The house lights went up.'] });
    store.saveProse(later, 'Uma takes the orchestra seat back.', 'generated');
    store.markExtracted(later, { events: ['Uma takes the orchestra seat back.'] });
    store.saveCard({ ...store.scene(here).card, purpose: 'Competition', outcome: 'A place opens.',
      beats: [], reveals: ['resignation'] });
    store.saveFactGlossary({ facts: [{ id: 'resignation', statement: 'Uma gives up her orchestra seat and collects her violin.' }] });
    expect(proseMemory(p, here)).toEqual([a + ': ' + event, prev + ': The house lights went up.']);
    const input = writerContext(p, here, null);
    const prompt = writer.render({ ...input, continuing: true });
    expect(prompt).toContain('Original intentions');
    expect(prompt).toContain('collected her violin.');
    expect(prompt).not.toContain('takes the orchestra seat back');
    expect(writer.render(input)).toContain('What comes out in it');
    store.saveProse(a, 'Uma kept her place.', 'author');
    expect(proseMemory(p, here).join(' ')).not.toContain('violin');
    store.updateBook({ writing: { ...store.book.writing, remember_prose: false } });
    expect(proseMemory(p, here)).toEqual([]);
    store.close();
  });

  it('remembers only prior, current extractions and replaces superseded events while preserving shared and manual events', async () => {
    const { store, engine } = await fixtureEngine();
    const [a, b, c] = store.order();
    const p = store.project;
    engine.agents.extract = fixtureExtractor(store);
    const r = await runExtraction(store, engine.agents, a);
    r.output.timeline = [{ when: '1', description: 'The petition was withdrawn.' }];
    applyExtraction(store, r);
    expect(proseMemory(p, b)).toEqual([]);
    store.updateBook({ writing: { ...store.book.writing, remember_prose: true } });
    store.markExtracted(c, { ...store.scene(c).facts, events: ['The future petition was withdrawn.'] });
    expect(proseMemory(p, b)).toEqual([`${a}: The petition was withdrawn.`]);
    expect(proseMemory(p, a)).toEqual([]);
    store.saveTimeline({ events: [
      ...p.timeline.events, { id: 'manual', when: '1', description: 'Author note', scenes: [a] },
      { id: `e-${a}-765`, when: '1', description: 'Two scenes', scenes: [a, b] },
    ] });
    r.output.timeline = [{ when: '2', description: 'The petition was filed.' }];
    applyExtraction(store, r);
    expect(p.timeline.events.map((e) => e.description)).not.toContain('The petition was withdrawn.');
    expect(p.timeline.events.map((e) => e.description)).toEqual(expect.arrayContaining(['The petition was filed.', 'Author note', 'Two scenes']));
    expect(proseMemory(p, b)).toEqual([`${a}: The petition was filed.`]);
    store.saveProse(a, 'A new event.', 'author');
    expect(proseMemory(p, b)).toEqual([]);
    store.close();
  });
});

describe('editorial spending guard', () => {
  it('remembers an unsettled reservation on the same letter after an interrupted preview', async () => {
    const { store, engine } = await fixtureEngine();
    let held = 0;
    engine.agents.withBudget = async (limit, work, reserve) => {
      if (held > 0) {
        expect(limit).toBeCloseTo(.2);
        throw new Error('Insufficient budget for another preview');
      }
      held = .8;
      reserve?.(held);
      return work();
    };
    // The offline letter is free. Only the failed preview simulates an outstanding hold.
    const withBudget = engine.agents.withBudget;
    engine.agents.withBudget = undefined;
    const s = await engine.editor.plan();
    engine.agents.withBudget = withBudget;
    await expect(engine.editor.preview(s.id, [0], '', () => { throw new Error('Lost connection'); })).rejects.toThrow('Lost connection');
    const reopened = new Engine(store, engine.agents).editor;
    expect(reopened.current()?.spent).toBeCloseTo(.8);
    await expect(reopened.preview(s.id, [0])).rejects.toThrow('Insufficient');
    store.close();
  });

  it('reserves before dispatch across concurrent calls, accounts for failures and leaves other requests alone', async () => {
    const book = Book.parse({ title: 'Test' });
    let calls = 0;
    const backend: Backend = {
      provider: 'openai',
      async call(req) {
        calls++;
        if (req.system === 'fail') throw new BackendError('timeout', true);
        return { text: 'done', model: req.config.model, inputTokens: 100, outputTokens: 100 };
      },
    };
    const a = new ModelAdapter({ openai: backend }, () => book, undefined, { networkRetries: 1, sleep: async () => {} });
    const ask = (system = 'S') => a.completeText({ agent: 'writer', tier: 'frontier', maxTokens: 1000, system, messages: [] });
    await expect(a.withBudget(.01, () => ask())).rejects.toThrow('budget');
    expect(calls).toBe(0);
    const result = await a.withBudget(.02, () => Promise.allSettled([ask(), ask()]));
    expect(result.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(calls).toBe(1);
    await expect(a.withBudget(.02, () => ask('fail'))).rejects.toThrow('budget');
    expect(calls).toBe(2);
    expect(await ask()).toBe('done');
  });
});

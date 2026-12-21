import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, GraphStore, filmBrief, filmScenes, initProject, layoutScreenplay, loadProject, scriptChecks, type AgentSuite } from '@quillgon/core';
import { OfflineSuite, ScriptedSuite } from '../src/index.js';

const active: GraphStore[] = [];
afterEach(() => { for (const store of active.splice(0)) store.close(); });

async function film(pages = 4, overrides: Partial<AgentSuite> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-film-'));
  const store = await initProject(dir, {
    title: 'West Window', kind: 'screenplay', screenplay: { pages }, offline: true,
    premise: 'A ferry dispatcher delays the final departure to get her brother out of town.',
  });
  active.push(store);
  const agents = new ScriptedSuite(overrides);
  const engine = new Engine(store, agents);
  return { director: engine.screenplay, store, agents, dir, engine };
}

describe('film workflow', () => {
  it.each([1, 5, 15, 100])('drafts %i pages from the brief, reopens them and skips all written scenes on resume', async (pages) => {
    const { director, store, dir, agents, engine } = await film(pages);
    expect(store.project.sessions.size).toBe(0);
    expect(store.order()).toEqual([]);
    expect(store.ignoredExtra()).toEqual([]);
    expect(engine.estimate().lines[0].stage).toMatch(/film/);
    const report = await director.writeAll();
    expect(report).toMatchObject({ pages, delta: 0, missing: 0 });
    expect(agents.count('write')).toBe(0);
    expect(agents.count('humanise')).toBe(0);
    expect(agents.count('ghostDraft')).toBe(0);
    expect(agents.count('filmRead')).toBe(store.order().length);
    expect(agents.count('judge')).toBe(0);
    expect(store.book.stage).toBe('complete');
    expect(store.errors()).toEqual([]);
    const drafted = agents.count('filmWrite');
    const onDisk = loadProject(dir);
    expect(onDisk.project.book.screenplay?.pages).toBe(pages);
    expect(onDisk.issues).toEqual([]);
    store.reload();
    expect(director.summary().pages).toBe(pages);
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(drafted);
    await expect(director.plan()).rejects.toThrow(/unchanged/);
    await expect(engine.interviews.start()).rejects.toThrow(/life stories/);
  }, 80_000);

  it('varies sequence pace and carries the setup into its payoff after reopening', async () => {
    const base = new OfflineSuite();
    const { director, store, agents } = await film(24, {
      filmOutline: async (i) => {
        const outline = await base.filmOutline(i);
        outline.sequences[0].scene_count = 2;
        outline.sequences[1].scene_count = 13;
        outline.callbacks = [{ id: 'key', setup: 'Leave the key in a boot.', payoff: 'The thief arrives barefoot.', plant_in: 1, return_in: 2 }];
        return outline;
      },
      filmSequence: async (i) => {
        const seq = await base.filmSequence(i);
        seq.scenes[i.index ? i.count - 1 : 0].callbacks = ['key'];
        return seq;
      },
    });
    await director.plan();
    store.reload();
    expect(store.order()).toHaveLength(15);
    expect(director.summary().callbacks[0]).toMatchObject({ setup: { index: 0 }, payoff: { index: 14 }, warning: null });
    await director.write('s015');
    const request = agents.calls.find((c) => c.method === 'filmWrite');
    expect(request?.input).toMatchObject({
      callbacks: ['No verified setup. Do not assume prior knowledge: The thief arrives barefoot.'],
      checks: [{ id: 'callback-key-bridge', task: expect.stringContaining('Leave the key in a boot.') },
        { id: 'callback-key-decision', after: 'callback-key-bridge', task: 'The thief arrives barefoot.' }],
    });
    expect(director.summary().story[0].setup.status).toBe('planned');
    const st = structuredClone(store.project.structure);
    st.acts[0].chapters.reverse();
    store.saveStructure(st);
    expect(director.summary().callbacks[0].warning).toMatch(/before setup/);
    store.deleteScene('s001');
    expect(director.summary().callbacks[0].warning).toMatch(/Missing setup/);
  });

  it('checks the assembled story, preserves page-independent titles and uses shared facts across cuts', async () => {
    const base = new OfflineSuite();
    const { director, agents, store } = await film(22, {
      filmSequence: async (i) => {
        const seq = await base.filmSequence(i);
        seq.scenes[0].title = 'Transfer — pages 2–3 (2 pages)';
        seq.scenes[1].title = 'Pages 76–78: Still going';
        seq.scenes[2].title = 'Page 81 — The receiving end';
        return seq;
      },
      filmDevelop: async ({ scenes }) => ({
        facts: ['Only the driver has the key.'],
        revisions: [{ id: scenes[0].id, reason: 'Keeps the keys with Pat.', pressure: 'The dispatcher needs the key.', turn: 'Pat returns alone.', unsaid: 'She is avoiding her boss.' }],
      }),
    });
    await director.plan();
    expect(store.scene('s001').card).toMatchObject({ title: 'Transfer', purpose: 'The dispatcher needs the key.', outcome: 'Pat returns alone.' });
    expect(store.scene('s002').card.title).toBe('Still going');
    expect(store.scene('s003').card.title).toBe('The receiving end');
    await director.write('s002');
    expect(agents.calls.find((c) => c.method === 'filmWrite')?.input).toMatchObject({
      continuity: 'Only the driver has the key.', sequence: expect.stringContaining('The dispatcher needs the key.'),
    });
  });

  it('reserves later prop transfers without sending the rest of a long film', async () => {
    const { director, store, agents } = await film(24);
    await director.plan();
    store.saveCard({ ...store.scene('s004').card, outcome: 'She hands him the key.' });
    store.saveCard({ ...store.scene('s008').card, outcome: 'He loses it.' });
    await director.write('s001');
    const input = agents.calls.find((c) => c.method === 'filmWrite')!.input;
    expect(input).toMatchObject({ next: expect.stringContaining('She hands him the key.') });
    expect(input).toMatchObject({ next: expect.not.stringContaining('He loses it.') });
  });

  it('recovers exact printed details after a hand edit, with a bounded window and no future values', async () => {
    const { director, store } = await film(48);
    await director.plan();
    const id = store.order().at(-2)!;
    const build = () => filmBrief(store, id, filmScenes(store), {}, 100).details ?? [];
    store.saveProse('s001', "EXT. LANDING - NIGHT\n\nTESS, 34, holds the rail.\n\nTESS\n52 Harlow. That's her house.\n\nA ticket for €42.50.", 'author');
    store.saveProse(store.order().at(-1)!, 'INT. HALL - DAY\n\nThe ticket now says €50.', 'author');
    for (const [index, key] of store.order().slice(1, -2).entries()) {
      store.saveProse(key, 'INT. HALL - DAY\n\n12:58 PM.\n\nShe reads ' + (index + 1) + ' slips.', 'author');
    }
    expect(build().length).toBeLessThanOrEqual(10);
    expect(build().join(' ')).toContain('€42.50');
    expect(build().join(' ')).toContain('52 Harlow');
    expect(build().join(' ')).not.toMatch(/12:58|TESS, 34|€50/);
    store.saveProse('s001', 'INT. HALL - DAY\n\nA receipt for €39.', 'author');
    expect(build().join(' ')).toContain('€39');
    expect(build().join(' ')).not.toMatch(/€42|52 Harlow/);
  });

  it('shares private constraints with both takes and both judges without revealing future secrets', async () => {
    const base = new OfflineSuite();
    const { director, store, agents } = await film(12, {
      filmWrite: async (i) => (await base.filmWrite(i)).replace('Which one?', i.alternate ? 'Whose one?' : 'Which one?'),
    });
    await director.plan();
    store.updateBook({ screenplay: { ...store.book.screenplay!, continuity: 'Only Pat has the radar code.', two_takes: true } });
    const cards = store.order().slice(0, 6);
    const secrets = ['Long forgotten.', 'Kit told the captain alone.', 'An old debt.', 'An uneasy truce.', 'Pat suspects Kit.', 'A future discovery.'];
    cards.forEach((id, i) => store.saveCard({ ...store.scene(id).card, unsaid: secrets[i] }));
    await director.write(cards[4]);
    const writers = agents.calls.filter((c) => c.method === 'filmWrite');
    expect(writers).toHaveLength(2);
    for (const { input } of writers) {
      expect(input).toMatchObject({ privateContext: expect.arrayContaining([expect.stringContaining(secrets[1])]) });
    }
    const judges = agents.calls.filter((c) => c.method === 'judge');
    expect(judges).toHaveLength(2);
    for (const { input } of judges) {
      for (const constraint of ['Only Pat has the radar code.', secrets[1], secrets[4]])
        expect(input).toMatchObject({ reference: expect.stringContaining(constraint) });
      expect(input).toMatchObject({ reference: expect.not.stringMatching(/Long forgotten|future discovery/) });
    }
  });

  it('links a supporting player across a parallel story without sending the whole film', async () => {
    const { director, store, agents } = await film(30);
    await director.plan();
    store.saveCharacter({ bio: { id: 'vendor', name: 'VENDOR' } });
    const middle = store.order().at(-7)!;
    const last = store.order().at(-1)!;
    for (const id of ['s002', middle, last]) {
      const card = store.scene(id).card;
      store.saveCard({ ...card, characters: [...card.characters, 'vendor'],
        outcome: id === 's002' ? 'The vendor takes the watch.' : 'The vendor opens up.' });
    }
    await director.write(middle);
    const input = agents.calls.find((c) => c.method === 'filmWrite')!.input;
    expect(input).toMatchObject({ next: expect.stringContaining('Next appearance of VENDOR in ' + last),
      story: expect.arrayContaining([expect.stringContaining('The vendor takes the watch.')]) });
  });

  it('holds a distant entrance and keeps a voice on the radio until the first appearance', async () => {
    const { director, store, agents } = await film(24, {
      filmSequence: async (i) => {
        const seq = await new OfflineSuite().filmSequence(i);
        if (i.index === 0) seq.scenes[0].heard_only = ['kit'];
        return seq;
      },
      filmWrite: async (i) => {
        const tryNumber = agents.count('filmWrite');
        const reply = tryNumber === 1 ? 'PAX\nNo.' : tryNumber === 2 ? 'KIT\nWait.' : 'KIT (V.O.)\nWait.';
        return i.heading + '\n\nThe ferry horn sounds.\n\n' + reply;
      },
    });
    await director.plan();
    store.saveCharacter({ bio: { id: 'pax', name: 'PAX' } });
    expect(store.scene('s001').card.film?.heard_only).toEqual(['kit']);
    await director.write('s001');
    const drafts = agents.calls.filter((r) => r.method === 'filmWrite');
    expect(drafts[1].input).toMatchObject({ direction: expect.stringContaining('PAX is not in this scene.') });
    expect(drafts[2].input).toMatchObject({ direction: expect.stringContaining('KIT is only heard.') });
    expect(store.scene('s001').prose?.body).toContain('KIT (V.O.)');
    await director.write('s002');
    const returning = agents.calls.filter((r) => r.method === 'filmWrite')[3].input;
    expect(returning).toMatchObject({ cast: expect.arrayContaining([expect.objectContaining({ name: 'Kit', entrance: true })]) });
  });

  it.each([
    ['The cargo stays on the pier.', true],
    ['The boat never moves.', true],
    ['She misses her departure.', true],
    ['Perhaps put it on a train.', false],
    ['never moves. The sea', false],
    ['She misses a departure.', false],
  ] as const)('checks an editor citation against the original author instructions (%s)', async (evidence, valid) => {
    const { director, store, agents } = await film(1, {
      filmRead: async ({ body }) => ({ continuity: 'The last departure.', edits: [],
        conflicts: body.includes('A parcel slides') ? [{ quote: 'A parcel slides', evidence, correction: 'Keep the cargo ashore.' }] : [] }),
      filmWrite: async (i) => i.draft ? i.draft.replace('A parcel slides to', 'A parcel sits at') : new OfflineSuite().filmWrite(i),
      judge: async (i) => ({ winner: i.a.includes('A parcel sits') ? 'a' : 'b', reason: 'The cargo stays.' }),
    });
    store.saveIntent({ ...store.project.intent, premise: 'The cargo stays on the pier.',
      hard_rules: ['The boat never moves.', 'The sea is calm.'], ending_type: 'She misses her departure.',
      notes: 'Perhaps put it on a train.' });
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(valid ? 2 : 1);
    expect(agents.count('judge')).toBe(valid ? 2 : 0);
    expect(store.scene('s001').prose?.body).toContain(valid ? 'A parcel sits' : 'A parcel slides');
  });

  it.each(['corrected', 'invented', 'unsupported', 'unresolved', 'split', 'too long'])('requires evidence for a continuity correction and verifies the result (%s)', async (mode) => {
    const issue = { quote: mode === 'invented' ? 'He leaves.' : 'A parcel slides', evidence: mode === 'unsupported' ? 'A missed bus.' : 'No parcel can move.', correction: 'Keep the parcel still.' };
    const { director, store, agents } = await film(1, {
      filmRead: async ({ body }) => ({ continuity: 'No arrivals.', edits: [],
        conflicts: body.includes('A parcel slides') ? [issue] : mode === 'unresolved' ? [{ ...issue, quote: 'A parcel sits' }] : [] }),
      filmWrite: async (i) => {
        if (!i.draft) return new OfflineSuite().filmWrite(i);
        expect(i.direction).toContain('Keep the parcel still.');
        return i.draft.replace('A parcel slides to', 'A parcel sits at') + (mode === 'too long' ? '\n\n' + 'Lights. '.repeat(400) : '');
      },
      judge: async (i) => ({ winner: mode === 'split' || i.a.includes('A parcel sits') ? 'a' : 'b', reason: 'Check movement.' }),
    });
    store.updateBook({ screenplay: { ...store.book.screenplay!, continuity: 'No parcel can move.' } });
    const unverified = ['invented', 'unsupported'].includes(mode);
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(unverified ? 1 : 2);
    expect(agents.count('filmRead')).toBe(unverified || mode === 'too long' ? 1 : 2);
    expect(agents.count('judge')).toBe(['split', 'corrected'].includes(mode) ? 2 : 0);
    expect(store.scene('s001').prose?.body).toContain(mode === 'corrected' ? 'A parcel sits' : 'A parcel slides');
    expect(director.summary().checks.notes.filter((n) => n.kind === 'continuity')).toHaveLength(unverified || mode === 'corrected' ? 0 : 1);
    expect(director.summary().pages).toBe(1);
  });

  it('rejects a cross-sequence revision to an unknown scene before touching the manuscript', async () => {
    const { director, store } = await film(24, {
      filmDevelop: async () => ({ facts: [], revisions: [{ id: 'missing', reason: 'Absent', pressure: 'Empty', turn: 'Leaves', unsaid: '' }] }),
    });
    await expect(director.plan()).rejects.toThrow(/scene ID/);
    expect(store.project.scenes.size).toBe(0);
    expect(store.project.characters.size).toBe(0);
  });

  it('resumes a failed plan without paying again for successful sequences', async () => {
    let fail = true;
    const { director, agents, store } = await film(24, {
      filmSequence: async (input) => {
        if (input.index === 1 && fail) throw new Error('overloaded');
        return new OfflineSuite().filmSequence(input);
      },
    });
    await expect(director.plan()).rejects.toThrow('overloaded');
    expect(store.project.characters.size).toBe(0);
    fail = false;
    await director.plan();
    expect(agents.count('filmOutline')).toBe(1);
    expect(agents.count('filmSequence')).toBe(3);
    expect(store.order().length).toBeGreaterThan(10);
  });

  it('stops at a scene boundary, preserves previous pages and honours locks', async () => {
    const { director, store } = await film(6);
    await expect(director.writeAll((_stage, _label, at) => {
      if (at?.safe && at.scene && at.done === 1) throw new Error('stop here');
    })).rejects.toThrow('stop here');
    const [first, second] = store.order();
    const before = store.scene(first).prose?.body;
    expect(before).toBeTruthy();
    store.setSceneStatus(second, { lock: 'prose' });
    await expect(director.writeAll()).rejects.toThrow(/locked/);
    store.setSceneStatus(second, { lock: 'none' });
    await director.writeAll();
    expect(store.scene(first).prose?.body).toBe(before);
    expect(director.summary().pages).toEqual(6);
    await expect(director.write(first)).rejects.toThrow(/already written/);
  });

  it('requests a measured repair for an underwritten and a malformed response', async () => {
    let n = 0;
    const { director, agents, store } = await film(2, {
      filmWrite: async (i) => {
        if (++n === 1) return 'I will write a great story about this.';
        if (n === 2) return i.heading + '\n\nSnow.';
        return new OfflineSuite().filmWrite(i);
      },
    });
    await director.writeAll();
    const calls = agents.calls.filter((c) => c.method === 'filmWrite');
    expect(calls[1].input).toMatchObject({ direction: expect.stringMatching(/heading/) });
    expect(calls[2].input).toMatchObject({ direction: expect.stringMatching(/complication/) });
    expect(store.scene(store.order()[0]).prose?.body).not.toContain('Snow.');
    expect(director.summary().pages).toBe(2);
  });

  it('ties the length feedback to the retained draft when a retry fails', async () => {
    let call = 0;
    const { director, agents } = await film(2, {
      filmWrite: async (i) => {
        if (++call === 1) return i.heading + '\n\nThe ferry is late.';
        if (call === 2) return 'A bad heading.\n\n' + 'The ferry is late. '.repeat(500);
        return new OfflineSuite().filmWrite(i);
      },
    });
    await director.writeAll();
    const [first, , last] = agents.calls.filter((c) => c.method === 'filmWrite');
    const draft = (first.input as { heading: string }).heading + '\n\nThe ferry is late.';
    const actual = layoutScreenplay([{ id: 's001', body: draft }]).rows;
    expect(last.input).toMatchObject({ draft, direction: expect.stringContaining('printed at ' + actual + ' lines') });
    expect(last.input).toMatchObject({ direction: expect.stringContaining('complication') });
    expect(last.input).toMatchObject({ direction: expect.not.stringMatching(/heading/) });
    expect(director.summary().pages).toBe(2);
  });

  it('asks for dramatic development when a one-page request returns a heading and one line', async () => {
    let first = true;
    const { director, agents } = await film(1, {
      filmWrite: async (i) => {
        if (first) { first = false; return i.heading + '\n\nThe boat goes.'; }
        return new OfflineSuite().filmWrite(i);
      },
    });
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(2);
    expect(director.pages().rows).toBeGreaterThan(32);
  });

  it('uses a measured fresh take within the existing limit after two long drafts', async () => {
    const { director, agents } = await film(1, {
      filmWrite: async (b) => {
        if (b.direction && !b.draft) return new OfflineSuite().filmWrite(b);
        return b.heading + '\n\n' + Array(35).fill('PAT\nComing?').join('\n\n');
      },
    });
    await director.writeAll();
    const inputs = agents.calls.filter((c) => c.method === 'filmWrite').map((c) => c.input as { direction?: string; draft?: string });
    expect(inputs).toHaveLength(3);
    expect(inputs[1].draft).toContain('Coming?');
    expect(inputs[2].draft).toBeUndefined();
    expect(inputs[2].direction).toContain('speaking turns');
    expect(director.summary().pages).toBe(1);
  });

  it('breaks a repeated format failure without paying for a fourth draft or repeating the error', async () => {
    const { director, agents } = await film(1, {
      filmWrite: async (i) => i.direction && !i.draft ? new OfflineSuite().filmWrite(i)
        : i.heading + '\n\n(quietly)\n\n(again)\n\nShe puts the receiver down.',
    });
    await director.writeAll();
    const inputs = agents.calls.filter((c) => c.method === 'filmWrite').map((c) => c.input as { direction?: string; draft?: string });
    expect(inputs).toHaveLength(3);
    expect(inputs[1].draft).toContain('(quietly)');
    expect(inputs[1].direction?.match(/Attach the parenthetical/g)).toHaveLength(1);
    expect(inputs[2].draft).toBeUndefined();
    expect(inputs[2].direction).toContain('speaker in capitals');
    expect(inputs[2].direction).toContain('speaking turns');
    expect(director.summary().pages).toBe(1);
  });

  it('rejects an unusable model response after bounded attempts without saving it', async () => {
    const { store, director, agents } = await film(2, { filmWrite: async () => 'An essay.' });
    await expect(director.writeAll()).rejects.toThrow(/three attempts/);
    expect(agents.count('filmWrite')).toBe(3);
    expect(store.scene(store.order()[0]).prose).toBeNull();
  });

  it('keeps a concurrent hand edit when an in-flight model returns', async () => {
    const { store, director } = await film(1, {
      filmWrite: async (i) => {
        store.saveProse(i.id, 'My new pages', 'author');
        return new OfflineSuite().filmWrite(i);
      },
    });
    await expect(director.writeAll()).rejects.toThrow(/changed during/);
    expect(store.scene(store.order()[0]).prose!.body).toBe('My new pages');
  });

  it.each([true, false])('requires blind agreement before changing a unique line (agreement = %s)', async (agreement) => {
    const { director, store, agents } = await film(1, {
      filmWrite: async (i) => i.heading + '\n\nA float rises.\n\nPAT\nShould I wait?\n\nKIT\nNo.',
      filmRead: async () => ({ continuity: 'The float rose.', edits: [
        { quote: 'Should I wait?', replacement: 'I can wait.', reason: 'An offer.' },
        { quote: 'A float rises.', replacement: 'A boat sinks.', reason: 'Wrong target.' },
        { quote: 'No.', replacement: 'No.\n\nPAT\nYes.', reason: 'Adds a cue.' },
      ] }),
      judge: async (i) => ({ winner: agreement && i.a.includes('I can wait.') ? 'a' : 'b', reason: 'The offer.' }),
    });
    await director.writeAll();
    const body = store.scene('s001').prose!.body;
    expect(agents.count('judge')).toBe(2);
    expect(body).toContain(agreement ? 'I can wait.' : 'Should I wait?');
    expect(body).toContain('A float rises.');
    expect(body).not.toContain('Yes.');
  });

  it.each(['pick', 'split', 'length', 'format'])('tests a second take without exposing take one (%s)', async (mode) => {
    const { director, store, agents } = await film(1, {
      filmWrite: async (i) => {
        if (!i.alternate) return new OfflineSuite().filmWrite(i);
        if (mode === 'format') return 'Essay.';
        const scene = await new OfflineSuite().filmWrite(i);
        return scene.replace('Which one?', 'Too late?') + (mode === 'length' ? '\n\n' + 'A tide turns. '.repeat(350) : '');
      },
      judge: async (i) => ({ winner: mode === 'pick' && i.a.includes('Too late?') ? 'a' : 'b', reason: 'A turn.' }),
    });
    store.updateBook({ screenplay: { ...store.book.screenplay!, two_takes: true } });
    expect(director.summary().written).toBe(0);
    await director.writeAll();
    const requests = agents.calls.filter((c) => c.method === 'filmWrite');
    expect(requests[1].input).toMatchObject({ alternate: true });
    expect(requests[1].input).not.toHaveProperty('draft');
    expect(director.notes('s001')?.takes?.kept).toBe(mode === 'pick' ? 2 : 1);
    expect(store.scene('s001').prose?.body).toContain(mode === 'pick' ? 'Too late?' : 'Which one?');
    expect(agents.count('judge')).toBe(['format', 'length'].includes(mode) ? 0 : 2);
    expect(agents.count('filmRead')).toBe(1);
    expect(director.summary().pages).toBe(1);
  });

  it('previews the exact whole-film page effect of a length change without applying it', async () => {
    const { director, store } = await film(1);
    await director.writeAll();
    const original = store.scene('s001').prose!.body;
    const preview = await director.revision('s001', 'Make her wait before she answers.', false, 54);
    expect(preview.length).toMatchObject({ before: 1, after: 2, target: 1 });
    expect(preview.length.originalRows).toEqual(director.pages().rows);
    expect(preview.length.revisedRows).toBeGreaterThan(54);
    expect(store.scene('s001').prose?.body).toEqual(original);
    for (const delta of [-54, 55, 0.5, NaN]) {
      await expect(director.revision('s001', 'Cut.', false, delta)).rejects.toThrow(/printed page/);
    }
    await director.applyRevision('s001', preview.version, preview.body);
    expect(director.summary().pages).toEqual(preview.length.after);
  });

  it('gives the reader a target only for the complete draft and retires the read after a target change', async () => {
    const { director, store, agents } = await film(8);
    await director.plan();
    await director.write('s001');
    await director.read();
    expect(agents.calls.find((c) => c.method === 'filmCoverage')?.input).toMatchObject({ target: undefined });
    await director.writeAll();
    await director.read();
    expect(agents.calls.findLast((c) => c.method === 'filmCoverage')?.input).toMatchObject({ target: 8, pages: 8 });
    store.updateBook({ screenplay: { ...store.book.screenplay!, pages: 9 } });
    expect(director.summary().coverage?.stale).toBe(true);
    await expect(director.polish()).rejects.toThrow(/fresh table read/);
  });

  it('uses a pacing note to recover printed space only if the new scene wins both readings', async () => {
    const { director, agents, store } = await film(2, {
      filmCoverage: async () => ({ strongest: 'The box.', arc: 'A delay.', ending: 'Delivery.', priorities: [
        { category: 'pacing', quote: 'Which one?', scene: 's001', problem: 'Repetition.', direction: 'Start later.' },
      ] }),
      judge: async (i) => ({ winner: i.a.length < i.b.length ? 'a' : 'b', reason: 'The second pass through the same story can go.' }),
    });
    await director.writeAll();
    const excess = await director.revision('s001', 'One more attempt.', false, 27);
    await director.applyRevision('s001', excess.version, excess.body);
    expect(director.summary().pages).toBe(3);
    await director.read();
    await director.polish();
    expect(agents.calls.findLast((c) => c.method === 'filmWrite')?.input).toMatchObject({
      direction: expect.stringContaining('3 pages for a 2-page brief'),
    });
    expect(director.summary().pages).toBe(2);
    expect(store.scene('s001').prose!.body).not.toEqual(excess.body);
  });

  it('filters invented evidence and marks a table read stale after an author edit', async () => {
    const note = { category: 'pacing' as const, quote: 'Which one?', scene: 's001', problem: 'Treads water', direction: 'Cut to the next beat' };
    const { director, store } = await film(1, {
      filmCoverage: async () => ({ strongest: 'Open', arc: 'An offer', ending: 'Image', priorities: [note, { ...note, quote: 'No such line' }, { ...note, scene: 's000' }] }),
    });
    await director.writeAll();
    await director.read();
    expect(director.summary().coverage).toMatchObject({ stale: false, coverage: { priorities: [note] } });
    const revision = await director.revision('s001', 'Make it shorter.');
    store.saveProse('s001', 'EXT. RIVER - DAY\n\nA buoy sinks.', 'author');
    expect(director.notes('s001')).toBeNull();
    expect(director.summary().coverage?.stale).toBe(true);
    await expect(director.applyRevision('s001', revision.version, revision.body)).rejects.toThrow(/changed/);
  });

  it.each(['new', 'tie', 'long', 'locked', 'race'])('applies the table read only with a current, unlocked, winning revision (%s)', async (mode) => {
    const note = { scene: 's001', category: 'voice' as const, quote: 'Which one?', problem: 'Too general', direction: 'Try a name.' };
    const { director, store, agents } = await film(1, {
      filmCoverage: async () => ({ strongest: 'Image', arc: 'Loss', ending: 'A promise', priorities: [note, { ...note, direction: 'Keep the pause.' }] }),
      filmWrite: async (i) => {
        if (!i.draft) return new OfflineSuite().filmWrite(i);
        expect(i.direction).toContain('Try a name.');
        expect(i.direction).toContain('Keep the pause.');
        if (mode === 'race') store.saveProse(i.id, 'Author version', 'author');
        return i.draft.replace('Which one?', 'John?') + (mode === 'long' ? '\n\n' + 'A ship sails. '.repeat(110) : '');
      },
      judge: async (i) => ({ winner: mode === 'tie' ? 'a' : i.a.includes('John?') ? 'a' : 'b', reason: 'Specific.' }),
    });
    await director.writeAll();
    await expect(director.polish()).rejects.toThrow(/fresh table read/);
    await director.read();
    if (mode === 'locked') store.saveCard({ ...store.scene('s001').card, lock: 'both' });
    if (mode === 'race') {
      await expect(director.polish()).rejects.toThrow(/changed/);
      expect(store.scene('s001').prose?.body).toBe('Author version');
      return;
    }
    const { decisions } = await director.polish();
    expect(decisions).toHaveLength(1);
    expect(decisions[0].decision).toBe(mode === 'new' ? 'revised' : mode === 'locked' ? 'skipped' : 'original');
    expect(agents.count('judge')).toBe(['new', 'tie'].includes(mode) ? 2 : 0);
    expect(agents.count('filmWrite')).toBe(mode === 'locked' ? 1 : mode === 'long' ? 3 : 2);
    store.reload();
    expect(store.scene('s001').prose?.body).toContain(mode === 'new' ? 'John?' : 'Which one?');
    expect(director.summary().coverage?.stale).toBe(mode === 'new');
    expect(director.summary().polish?.decisions).toEqual(decisions);
    expect(director.summary().pages).toBe(1);
    if (mode === 'new') await expect(director.polish()).rejects.toThrow(/fresh table read/);
  });

  it.each([true, false])('finishes with at most one revision cycle, rereading only a changed film (%s)', async (change) => {
    const { director, agents } = await film(1, {
      filmCoverage: async () => ({ strongest: 'First', arc: 'Discovery', ending: 'A face', priorities: [
        { category: 'voice', scene: 's001', quote: 'Which one?', problem: 'Generic', direction: 'Try a name.' },
      ] }),
      filmWrite: async (i) => i.draft ? i.draft.replaceAll('Which one?', 'John?') : new OfflineSuite().filmWrite(i),
      judge: async (i) => ({ winner: change && i.a.includes('John?') ? 'a' : 'b', reason: 'The name.' }),
    });
    const result = await director.draftAndReview();
    expect(result).toMatchObject({ revised: change ? 1 : 0, pages: 1, delta: 0, missing: 0 });
    expect(agents.count('filmCoverage')).toBe(change ? 2 : 1);
    expect(agents.count('filmWrite')).toBe(2);
    expect(director.summary().coverage?.stale).toBe(false);
    expect(director.summary().coverage?.coverage.priorities.length).toBe(change ? 0 : 1);
  });

  it('treats new author directions during a read as a reason to stop automatic revisions', async () => {
    const { director, agents, store } = await film(1, {
      filmCoverage: async () => {
        store.saveIntent({ ...store.project.intent, ending_type: 'Do not reveal the name.' });
        return { strongest: 'First', arc: 'Discovery', ending: 'A face', priorities: [
          { category: 'voice', scene: 's001', quote: 'Which one?', problem: 'Generic', direction: 'Try a name.' },
        ] };
      },
    });
    await expect(director.draftAndReview()).rejects.toThrow(/fresh table read/);
    expect(agents.count('filmWrite')).toBe(1);
    expect(director.summary().coverage?.stale).toBe(true);
    expect(store.scene('s001').prose?.body).toContain('Which one?');
  });

  const repeated = 'EXT. PIER - NIGHT\n\nA horn sounds.\n\nALAN\nStill here?\n\nJO\n(on the phone)\nStill here?';

  it.each([true, false])('rehearses one occurrence of a repeated line and leaves the decision with the author (%s)', async (agreement) => {
    const { director, store, agents } = await film(1, {
      filmRehearse: async (i) => {
        expect(i.direction).toBe('Missed the question.');
        expect(i.source).toBe(repeated.replace('ALAN\nStill', 'ALAN\n6 | Still').replace('phone)\nStill', 'phone)\n10 | Still'));
        return { changes: [{ line: 10, speech: 'Say again?' }] };
      },
      judge: async (i) => ({ winner: agreement && i.a.includes('Say again?') ? 'a' : 'b', reason: 'The horn.' }),
    });
    await director.import(repeated);
    const preview = await director.revision('s001', 'Missed the question.', true);
    expect(preview.rehearsal).toMatchObject({ winner: agreement ? 'b' : 'tie', changes: 1 });
    expect(agents.count('judge')).toBe(2);
    expect(preview.body).toBe(repeated.replace('phone)\nStill here?', 'phone)\nSay again?'));
    expect(store.scene('s001').prose?.body).toBe(repeated);
    if (!agreement) store.saveProse('s001', 'New text.', 'author');
    const action = director.applyRevision('s001', preview.version, preview.body);
    if (agreement) {
      await action;
      store.reload();
      expect(store.scene('s001').prose?.body).toBe(preview.body);
    } else await expect(action).rejects.toThrow(/changed/);
  });

  it.each([[3, 'The boat goes.'], [8, 'OTHER'], [9, '(whispering)'], [6, 'Again?'], [10, ' \nJO\nHi.'], [10, '(in the boat)'], [10, 'Yes? '.repeat(80)] ] as const)(
    'rejects an entire rehearsal if line %i is duplicated, invalid or goes over budget', async (line, speech) => {
      const { director, agents } = await film(1, {
        filmRehearse: async () => ({ changes: [{ line: 6, speech: 'Jo?' }, { line, speech }] }),
      });
      await director.import(repeated);
      const preview = await director.revision('s001', '', true);
      expect(preview.body).toBe(repeated);
      expect(preview.rehearsal?.changes).toBe(0);
      expect(agents.count('judge')).toBe(0);
    },
  );

  it('makes no rehearsal request for a silent or locked scene', async () => {
    const { director, agents, store } = await film(1);
    await director.import('EXT. LAKE - NIGHT\n\nA duck dives.\n\n' + repeated);
    await expect(director.revision('s001', '', true)).rejects.toThrow(/no spoken/);
    store.saveCard({ ...store.scene('s002').card, lock: 'both', status: 'locked' });
    await expect(director.revision('s002', '', true)).rejects.toThrow(/locked/i);
    expect(agents.count('filmRehearse')).toBe(0);
  });

  it('retains the syntax of forced headings through import and dialogue rehearsal', async () => {
    const { director, store } = await film(2, {
      filmRehearse: async () => ({ changes: [{ line: 8, speech: 'Please.' }] }),
    });
    await director.import('FADE IN:\n\n.ONE HOUR EARLIER\n\n!NOTICE: Closed.\n\n@McKay\nGo.\n\nINT./EXT. TRUCK - CAB - DAWN\n\nA coin rolls.');
    expect(store.scene('s001').card).toMatchObject({ title: 'ONE HOUR EARLIER', film: { heading: '.ONE HOUR EARLIER' }, location: 'one-hour-earlier', time: '' });
    expect(store.scene('s002').card).toMatchObject({ location: 'truck-cab', time: 'DAWN' });
    const rehearsal = await director.revision('s001', '', true);
    expect(rehearsal.body).toContain('@McKay\nPlease.');
    expect(director.summary().checks.notes).toEqual([]);
  });

  it('supports quiet visual storytelling and distinct cues when importing an existing script', async () => {
    const { director, store } = await film(2);
    await expect(director.import('No heading.')).rejects.toThrow(/headings/);
    const body = 'INT. AIRLOCK - NIGHT\n\nA drop of blood rises to the ceiling.\n\nEXT. DISH - DAY\n\nJO (V.O.)\nStill here.\n\n@McKay\nHold.';
    await director.import('Title: Drift\r\nAuthor: A Writer\r\n\r\n' + body);
    expect(store.book.screenplay?.author).toBe('A Writer');
    expect(store.order()).toHaveLength(2);
    expect(store.order().map((id) => store.scene(id).prose!.body).join('\n\n')).toBe(body);
    expect(store.errors()).toEqual([]);
    expect(director.summary().checks.voices.map((v) => v.cue)).toEqual(['JO', 'MCKAY']);
    await expect(director.import(body)).rejects.toThrow(/unchanged/);
    expect(scriptChecks([{ id: 's', body: body.split('\n\nEXT')[0] }]).dialogueWords).toBe(0);
  });
});

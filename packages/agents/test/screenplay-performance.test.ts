import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Engine, GraphStore, filmBrief, filmEvidenceScript, filmProofs, filmScenes, filmStory, initProject,
  layoutScreenplay, proseHash, scriptBlocks, storyLines, type AgentSuite, type FilmReads, type FilmSceneInput,
} from '@quillgon/core';
import { filmWriterBrief } from '../../core/src/engine/film-memory.js';
import { filmCastErrors } from '../../core/src/engine/film-draft.js';
import { OfflineSuite, ScriptedSuite } from '../src/index.js';

const current: GraphStore[] = [];
afterEach(() => {
  for (const s of current.splice(0)) s.close();
});
const offline = new OfflineSuite();

async function create(pages = 1, overrides: Partial<AgentSuite> = {}, enabled = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'character-film-'));
  const store = await initProject(dir, {
    title: 'After Hours', kind: 'screenplay', premise: 'A pair of siblings lock up their father’s workshop for the last time.',
    offline: true, screenplay: { pages, character_led: enabled || undefined },
  });
  current.push(store);
  const agents = new ScriptedSuite(overrides);
  const engine = new Engine(store, agents);
  return { store, agents, film: engine.screenplay, engine };
}

const setup = [
  'INT. WORKSHOP - NIGHT', 'PAT\nUnder one condition. I get the key back tonight.',
  'KIT\nYou will. I have a spare. Take mine.',
  'Pat releases the ring. Kit picks a straw out of the grease on the back of the old workbench.',
].join('\n\n');

describe('short performance cues on full cast cards', () => {
  async function names(enabled = true) {
    const { store, film } = await create(4, {}, enabled);
    await film.plan();
    for (const [id, name] of [['pat', 'Pat Walker'], ['kit', 'Kit Ford']])
      store.saveCharacter({ bio: { ...store.project.characters.get(id)!.bio, name } });
    const card = store.scene('s001').card;
    store.saveCard({ ...card, film: { ...card.film!, heard_only: ['pat'], story: [{
      id: 'spare', kind: 'trust', question: 'Why offer a spare?', setup: 's001',
      show: 'Pat asks for the key back.', consequence: 'Kit offers the spare.', show_by: 'pat', consequence_by: 'kit',
    }] } });
    const scenes = filmScenes(store);
    scenes[0].body = setup.replace('PAT\n', 'PAT (V.O.)\n');
    scenes[1].body = 'EXT. DEPOT - NIGHT\n\nRain.';
    const brief = () => filmBrief(store, 's003', scenes, {}, 30);
    const board = (reads: FilmReads = {}) => filmStory(store, scenes, reads);
    return { store, scenes, brief, board };
  }

  it('carries earlier performances with their actual cues and applies the same entrance and voice-only checks', async () => {
    const { store, scenes, brief } = await names();
    expect(brief().voices).toEqual([
      { speaker: 'PAT', scene: 's001', line: 'Under one condition. I get the key back tonight.' },
      { speaker: 'KIT', scene: 's001', line: 'You will. I have a spare. Take mine.',
        follows: { speaker: 'PAT', line: 'Under one condition. I get the key back tonight.' } },
    ]);
    expect(filmCastErrors(store, 's001', scenes[0].body)).toEqual([]);
    expect(filmCastErrors(store, 's001', setup)).toEqual([expect.stringContaining('PAT is only heard')]);
    const c = store.scene('s002').card;
    store.saveCard({ ...c, characters: ['pat'] });
    expect(filmCastErrors(store, 's002', setup)).toEqual([expect.stringContaining('KIT is not in this scene')]);
    expect(filmCastErrors(store, 's002', 'FORD\nHere.')).toEqual([]);
    scenes[1].body += '\n\nKIT FORD\nHe forgot the van again.';
    expect(brief().voices?.map((q) => q.speaker)).not.toContain('KIT');
    scenes[2].body = setup;
    expect(brief().voices?.every((q) => q.scene !== 's003')).toBe(true);
  });

  it.each([true, false])('verifies short and full speakers and rechecks ownership after a cast edit (short %s)', async (useShort) => {
    const { store, scenes, board, brief } = await names();
    if (!useShort) scenes[0].body = scenes[0].body.replace('PAT (V.O.)', 'PAT WALKER (V.O.)');
    const body = scenes[0].body;
    const checks = board().tasks.get('s001')!;
    expect(checks).toMatchObject([{ performer: 'Pat Walker', shortCue: 'PAT' }, { performer: 'Kit Ford', shortCue: 'KIT' }]);
    const answers = ['I get the key back tonight.', 'Take mine.'].map((quote, i) =>
      ({ id: checks[i].id, verdict: 'shown' as const, quote, reason: 'A bargain.' }));
    const wrong = [{ ...answers[0], quote: answers[1].quote }];
    expect(filmProofs(checks, body, wrong, scenes)[0]).toMatchObject({ quote: '', speaker: 'KIT', unverified: true });
    const proofs = filmProofs(checks, body, answers, scenes);
    expect(proofs.map((p) => p.quote)).toEqual(answers.map((a) => a.quote));
    const reads: FilmReads = { s001: { proofs, hash: proseHash(body), continuity: '', edits: [],
      targetRows: 25, decision: 'unchanged', reasons: [], attempts: 1 } };
    expect(board(reads).story[0]).toMatchObject({ setup: { status: 'seen' }, decision: { status: 'seen' } });
    store.saveCharacter({ bio: { id: 'other', name: 'Pat Rios' } });
    const status = useShort ? 'stale' : 'seen';
    expect(board(reads).story[0]).toMatchObject({ setup: { status }, decision: { status } });
    expect(brief().voices?.map((v) => v.speaker)).not.toContain('PAT');
    expect(board().tasks.get('s001')![0].shortCue).toBeUndefined();
  });

  it('requires the matching ID and leaves standard-mode cue resolution unchanged', async () => {
    const { store, brief, board } = await names(false);
    expect(brief().voices).toBeUndefined();
    expect(board().tasks.get('s001')!.every((q) => !q.shortCue)).toBe(true);
    store.saveCharacter({ bio: { ...store.project.characters.get('pat')!.bio, name: 'Patricia Walker' } });
    store.updateBook({ screenplay: { ...store.book.screenplay!, character_led: true } });
    expect(brief().voices?.map((v) => v.speaker)).toEqual(['KIT']);
    expect(board().tasks.get('s001')![0].shortCue).toBeUndefined();
  });

  it('learns a quoted cast ID only after the introduction and checks later appearances and evidence', async () => {
    const { store, scenes, brief, board } = await names();
    store.saveCharacter({ bio: { ...store.project.characters.get('kit')!.bio, name: 'Katherine Ford' } });
    const first = scenes[0].body.replace('PAT (V.O.)', 'KATHERINE “KIT” FORD, 42, tests the lock.\n\nPAT (V.O.)');
    expect(brief().voices?.map((v) => v.speaker)).toEqual(['PAT']);
    scenes[0].body = first;
    store.saveProse('s001', first, 'author');
    const card = store.scene('s002').card;
    store.saveCard({ ...card, film: { ...card.film!, heard_only: ['kit'] } });
    expect(filmCastErrors(store, 's002', setup)).toEqual([expect.stringContaining('KIT is only heard')]);
    expect(brief().voices?.map((v) => v.speaker)).toEqual(['PAT', 'KIT']);
    const later = store.scene('s003').card;
    store.saveCard({ ...later, film: { ...later.film!, story: [{
      id: 'offer', kind: 'trust', question: 'Why take it?', setup: 's003',
      show: 'Kit hands it over.', consequence: 'Pat agrees.', show_by: 'kit', consequence_by: 'pat',
    }] } });
    expect(board().tasks.get('s001')![1].shortCue).toBeUndefined();
    const checks = board().tasks.get('s003')!;
    expect(checks[0].shortCue).toBe('KIT');
    const body = 'INT. DEPOT - DAY\n\nKIT\nHold the spare, please.\n\nPAT\nIf you insist.';
    scenes[2].body = body;
    const answers = ['Hold the spare, please.', 'If you insist.'].map((quote, i) =>
      ({ id: checks[i].id, verdict: 'shown' as const, quote, reason: 'A bargain.' }));
    const proofs = filmProofs(checks, body, answers, scenes);
    const reads: FilmReads = { s003: { proofs, hash: proseHash(body), continuity: '', edits: [],
      targetRows: 25, decision: 'unchanged', reasons: [], attempts: 1 } };
    const status = () => board(reads).story.find((s) => s.id === 'offer')!.setup.status;
    expect(status()).toBe('seen');
    scenes[0].body = first.replace('“KIT” ', '');
    expect(status()).toBe('stale');
    scenes[0].body = first.replace('“KIT”', '"KIT"');
    expect(status()).toBe('seen');
    store.saveCharacter({ bio: { id: 'other', name: 'Kit Wong' } });
    expect(status()).toBe('stale');
    expect(brief().voices?.map((v) => v.speaker)).not.toContain('KIT');
    expect(filmCastErrors(store, 's002', setup)).toEqual([]);
  });

  it('rejects a nickname on a later page, after the cue, in speech, from a different name or in a voice-only role', async () => {
    const { store, scenes, brief } = await names();
    for (const [id, name] of [['pat', 'Patricia Walker'], ['kit', 'Katherine Ford']])
      store.saveCharacter({ bio: { ...store.project.characters.get(id)!.bio, name } });
    const intro = 'KATHERINE “KIT” FORD, 42, waits.';
    const base = scenes[0].body;
    scenes[2].body = intro + '\n\n' + setup;
    for (const text of [base, base + '\n\n' + intro, 'JO\n' + intro + '\n\n' + base,
      intro.replace('FORD', 'BANKS') + '\n\n' + base, 'PATRICIA “PAT” WALKER, 40, looks out.\n\n' + base]) {
      scenes[0].body = text;
      expect(brief().voices).toBeUndefined();
    }
    scenes[0].body = intro + '\n\n' + base;
    store.updateBook({ screenplay: { ...store.book.screenplay!, character_led: false } });
    expect(brief().voices).toBeUndefined();
  });
});

describe('the actual source of a decision', () => {
  async function memory(body = setup) {
    const { store, film } = await create();
    await film.import(body + '\n\nEXT. SHUTTER - DAWN\n\nPAT\nOpen up.');
    const card = store.scene('s002').card;
    store.saveCard({ ...card, film: { ...card.film!, story: [{
      id: 'keys', kind: 'trust', question: 'Why risk giving up the ring?', setup: 's001',
      show: 'Kit offers the spare key.', consequence: 'Pat demands the key back.', show_by: 'kit',
    }] } });
    const scenes = filmScenes(store);
    const event = [...filmEvidenceScript(body).excerpts.values()].find((e) => e.quote === 'Take mine.')!;
    const check = filmStory(store, scenes, {}).tasks.get('s001')!;
    const proofs = filmProofs(check, body, [{ ...event, id: check[0].id, verdict: 'shown', reason: 'An offer.' }], scenes);
    const reads: FilmReads = { s001: { proofs, hash: proseHash(body), continuity: 'Key offered.', edits: [],
      targetRows: 15, decision: 'unchanged', reasons: [], attempts: 1 } };
    const original = filmBrief(store, 's002', scenes, reads, 20);
    const write = () => filmWriterBrief(store, original, scenes, reads);
    return { store, scenes, original, write, reads };
  }

  it('shows the writer the condition, full reply and reaction without changing the source used for verification', async () => {
    const { store, scenes, original, write, reads } = await memory();
    const before = structuredClone(original);
    const result = write();
    const source = original.checks![0].source!;
    expect(source.context).not.toContain('key back tonight');
    expect(result.checks![0].source).toEqual({ ...source, context:
      '[PAT] I get the key back tonight.\n[KIT] You will. I have a spare. Take mine.\nPat releases the ring.' });
    expect(JSON.stringify(result.checks).length).toBeLessThanOrEqual(JSON.stringify(original.checks).length);
    expect(result.voices).toBe(original.voices);
    expect(storyLines(setup, reads.s001.proofs!).has(4)).toBe(false);
    expect(storyLines(setup, reads.s001.proofs!, true).has(4)).toBe(true);
    expect(result.openStaging).toBeUndefined(); // Imported pages have no card provenance.
    expect(original).toEqual(before);
    expect(filmStory(store, scenes, reads).tasks.get('s002')).toEqual(original.checks);

    scenes[0].body = setup.replace('tonight', 'on Tuesday');
    expect(write().checks).toEqual(original.checks);
    const stale = filmBrief(store, 's002', scenes, reads, 20);
    expect(filmWriterBrief(store, stale, scenes, reads).checks!.every((c) => !c.source)).toBe(true);
  });

  it.each([
    ['a fourth fragment in the answer', setup.replace('I have', 'Sure. I have')],
    ['an intervening pause', setup.replace('KIT\n', 'KIT\n(a beat)\n')],
    ['another action block', setup.replace('ring. Kit', 'ring.\n\nKit')],
    ['a measurement after the reaction', setup.replace('a straw', 'a 12 cm straw')],
    ['a short excerpt with no space for the change', setup.replace('Kit picks a straw out of the grease on the back of the old workbench.', 'Kit nods.')],
  ])('stays with the verified context for %s', async (_why, body) => {
    const { original, write } = await memory(body);
    expect(original.checks![0].source?.quote).toBe('Take mine.');
    expect(write().checks).toEqual(original.checks);
  });

  it('honours a changed decision, a disputed source and a disabled mode', async () => {
    const { original, write, reads, store } = await memory();
    const c = original.checks![0];
    const task = c.task;
    c.task = 'Pat takes the workbench.';
    expect(write().checks).toEqual(original.checks);
    c.task = task;
    reads.s001.proofs![0].ambiguous = true;
    expect(write().checks).toEqual(original.checks);
    delete reads.s001.proofs![0].ambiguous;
    store.updateBook({ screenplay: { ...store.book.screenplay!, character_led: false } });
    expect(write()).toBe(original);
  });
});

describe('character-led writing from plan to first delivery', () => {
  it('connects the last action across a cutaway without assuming an overlap or reading ahead', async () => {
    const { film, store } = await create(4);
    await film.plan();
    const scenes = filmScenes(store);
    const a = store.scene('s001').card;
    const b = store.scene('s002').card;
    const c = store.scene('s003').card;
    const actual = 'Pat tears off the last label.';
    const view = () => {
      const brief = filmBrief(store, 's003', scenes, {}, 34);
      const copy = structuredClone(brief);
      const writing = filmWriterBrief(store, brief, scenes, {});
      expect(brief).toEqual(copy);
      expect(writing.previous).toBe(scenes[1].body);
      return writing.story.slice(brief.story.length);
    };
    store.saveCharacter({ bio: { id: 'sam', name: 'Sam' } });
    const cut = { ...b, characters: ['sam'] };
    scenes[0].body = a.film!.heading + '\n\n' + actual;
    scenes[1].body = b.film!.heading + '\n\nSam waves.';
    scenes[2].body = c.film!.heading + '\n\nA future answer.';
    expect(view()).toEqual([]); // Same people were also in the intervening scene.
    store.saveCard(cut);
    const note = view();
    expect(note).toEqual([expect.stringContaining('Last seen here in s001: ' + actual)]);
    expect(note[0]).not.toContain('future answer');
    expect(note[0]).toContain('If continuous');
    store.saveCard({ ...b, film: { ...b.film!, heard_only: ['pat', 'kit'] } });
    expect(view()).toEqual(note);
    store.saveCard({ ...a, film: { ...a.film!, heard_only: ['pat', 'kit'] } });
    expect(view()).toEqual([]);
    store.saveCard(a);
    store.saveCard(cut);
    const body = scenes[0].body, away = scenes[1].body;
    for (const s of ['', 'INT. STAIRWELL - NIGHT\n\nFrost.', body + '\n\nPAT\nWait.', body + '\n\nA week later.', body + 'x'.repeat(180)]) {
      scenes[0].body = s;
      expect(view()).toEqual([]);
    }
    scenes[0].body = body;
    scenes[1].body = '';
    expect(view()).toEqual([]);
    scenes[1].body = away;
    store.saveCard({ ...c, purpose: 'Replay the label from another angle.' });
    expect(view()).toEqual([]);
    store.saveCard(c);
    store.updateBook({ screenplay: { ...store.book.screenplay!, character_led: false } });
    expect(view()).toEqual([]);
  });

  it('recalls one answered question only when both people and the surrounding business return', async () => {
    const { film, store } = await create(4);
    await film.plan();
    const scenes = filmScenes(store);
    const a = store.scene('s001').card, c = store.scene('s003').card;
    store.saveCard({ ...a, purpose: 'Pat returns the compass.' });
    const earlier = ['INT. STATION - NIGHT', 'Pat opens the compass.', 'PAT\nWho left it?', 'KIT\nMother.',
      'Pat pockets the compass.'].join('\n\n');
    const other = 'EXT. BEACH - MORNING\n\nKit wades in.';
    scenes[0].body = earlier;
    scenes[1].body = other;
    scenes[2].body = earlier.replace('Mother.', 'An unwritten answer.');
    const view = (pressure = 'The compass is wrong.') => {
      const brief = { ...filmBrief(store, 's003', scenes, {}, 34), pressure, turn: 'Pat gives in.' };
      const copy = structuredClone(brief);
      const writing = filmWriterBrief(store, brief, scenes, {});
      expect(brief).toEqual(copy);
      return writing.story.slice(brief.story.length);
    };
    const note = view();
    expect(note).toEqual([expect.stringContaining('Earlier in s001, near “Pat opens the compass.”:\n[PAT] Who left it?\n[KIT] Mother.')]);
    expect(note[0]).toContain('Never assume others heard');
    expect(note[0]).not.toContain('unwritten');
    expect(view('Pat swims.')).toEqual([]);
    scenes[0].body = earlier.replace('Mother.', 'Your brother.');
    expect(view()).toEqual([expect.stringContaining('[KIT] Your brother.')]);
    for (const variant of [earlier.replace('Mother.', 'Who?'), earlier.replace('it?', 'it.'),
      earlier.replace('KIT\n', 'PAT\n'), earlier.replace('KIT\n', 'KIT (RECORDING)\n'),
      earlier.replace('opens the compass', 'smiles'), earlier.replace('pockets the compass', 'frowns'),
      earlier + '\n\n' + earlier, earlier.replace('Mother.', 'M'.repeat(121))]) {
      scenes[0].body = variant;
      expect(view()).toEqual([]);
    }
    scenes[0].body = earlier;
    scenes[1].body = other + '\n\nKit drops the compass.';
    expect(view()).toEqual([]);
    scenes[1].body = other;
    store.saveCard({ ...a, purpose: 'Pat moves on.', outcome: 'Kit waits.' });
    expect(view()).toEqual([]);
    store.saveCard({ ...a, purpose: 'They examine the compass.' });
    expect(view()).toEqual(note);
    store.saveCard({ ...c, purpose: 'Pat pretends to forget.' });
    expect(view()).toEqual([]);
    store.saveCard(c);
    store.saveCharacter({ bio: { id: 'compass', name: 'Mr Compass' } });
    expect(view()).toEqual([]);
  });

  it('retains the author’s edits on reopen, including private motives and physical constraints', async () => {
    const { film, store } = await create(4);
    await film.plan();
    const reopened = GraphStore.open(store.dir);
    current.push(reopened);
    expect(reopened.book.screenplay?.character_led).toBe(true);
    const scenes = filmScenes(reopened);
    const view = () => filmWriterBrief(reopened, filmBrief(reopened, 's001', scenes, {}, 34), scenes, {});
    expect(view().openStaging).toBe(true);
    expect(view().cast[0].role).toContain('Private stake: Has never missed a delivery');
    expect(view().cast[0].role).toContain('Wants: Go home');
    expect(view().cast[0].example).toBe('');
    const card = reopened.scene('s001').card;
    reopened.saveCard({ ...card, purpose: 'Pat may only tap on the glass.', unsaid: 'Kit will be listening.' });
    expect(view()).toMatchObject({ pressure: 'Pat may only tap on the glass.', unsaid: 'Kit will be listening.', rows: 34 });
    expect(view().openStaging).toBeUndefined();
    reopened.saveCard(card);
    reopened.writeReport('film-development.json', '{}');
    expect(view().openStaging).toBeUndefined();
  });

  it('uses the original model assignments, settings and number of jobs on equivalent material', async () => {
    const a = await create(4, {}, false);
    const b = await create(4);
    expect(a.engine.estimate()).toEqual(b.engine.estimate());
    for (const key of ['models', 'agents', 'efforts'] as const) expect(b.store.book[key]).toEqual(a.store.book[key]);
    await a.film.writeAll();
    await b.film.writeAll();
    expect(b.agents.calls.map((c) => c.method)).toEqual(a.agents.calls.map((c) => c.method));
    expect(b.film.pages()).toEqual(a.film.pages());
    const take = (agents: ScriptedSuite) => agents.calls.find((q) => q.method === 'filmWrite')!.input as FilmSceneInput;
    expect(take(a.agents).openStaging).toBeUndefined();
    expect(take(b.agents).openStaging).toBe(true);
    expect(take(b.agents).turn).toBe(take(a.agents).turn);
  });

  it('never reuses planning work from a different mode after interruption', async () => {
    let interrupted = true;
    const { store, film, agents } = await create(1, {
      filmSequence: async (input) => {
        if (interrupted) throw new Error('Power cut');
        return offline.filmSequence(input);
      },
    }, false);
    await expect(film.plan()).rejects.toThrow('Power cut');
    interrupted = false;
    store.updateBook({ screenplay: { ...store.book.screenplay!, character_led: true } });
    await film.plan();
    expect(agents.count('filmOutline')).toBe(2);
  });

  it('detects an in-flight change in the earlier pages even without an explicit story link', async () => {
    const { film, store } = await create(4, {
      filmWrite: async (b) => {
        if (b.id === 's002') store.saveProse('s001', 'EXT. FIELD - NIGHT\n\nA hand opens.', 'author');
        return offline.filmWrite(b);
      },
    });
    await film.plan();
    await film.write('s001');
    await expect(film.write('s002')).rejects.toThrow('changed during drafting');
    expect(store.scene('s002').prose?.body).toBeFalsy();
    expect(store.scene('s001').prose?.body).toContain('A hand opens.');
  });

  it('keeps all the words by grouping adjacent action before paying for a shorter non-final take', async () => {
    let input = '';
    const { film, store, agents } = await create(4, {
      filmWrite: async (b) => {
        const count = Math.floor((b.rows * 1.22 + 1) / 2);
        input = [b.heading, ...Array.from({ length: count }, (_, i) => 'A shutter clicks ' + i + '.'), 'Kit pockets the key.'].join('\n\n');
        return input;
      },
    });
    await film.plan();
    await film.write('s001');
    const note = film.notes('s001')!;
    expect(layoutScreenplay([{ id: 's001', body: input }]).rows).toBeGreaterThan(note.targetRows * 1.22);
    const text = store.scene('s001').prose!.body;
    expect(agents.count('filmWrite')).toBe(1);
    expect(text.replace(/\s+/g, ' ')).toBe(input.replace(/\s+/g, ' '));
    expect(scriptBlocks(text).length).toBeLessThan(scriptBlocks(input).length);
    expect(text.endsWith('\n\nKit pockets the key.')).toBe(true);
  });

  it.each([0.45, 1.7])('protects the turn when a length correction is unavoidable (scale %s)', async (scale) => {
    const drafts: FilmSceneInput[] = [];
    const { film, store } = await create(1, {
      filmWrite: async (b) => {
        drafts.push(b);
        const rows = drafts.length === 1 ? Math.round(b.rows * scale) : b.rows;
        return (await offline.filmWrite({ ...b, rows })).replace('Which one?', 'How blue?');
      },
    });
    await film.writeAll();
    expect(drafts).toHaveLength(2);
    expect(drafts[1].draft).toContain('How blue?');
    expect(drafts[1].direction).toContain(scale > 1 ? 'words or silent action' : 'line or silent beat');
    expect(drafts[1].turn).toBe(drafts[0].turn);
    expect(store.scene('s001').prose!.body).toContain('How blue?');
    expect(film.summary()).toMatchObject({ pages: 1, delta: 0 });
  });
});

describe('the reader can save a discovery without locking the whole scene', () => {
  const answer = 'It was always yours.';
  const gesture = 'Kit pockets the price tag.';
  const question = 'You kept the blue one?';
  const better = 'Even the blue one?';
  const subject = 'the blue one?';
  const edit = { quote: question, replacement: better, reason: 'Play surprise instead of checking.' };

  async function run(quote: string, change: (body: string) => string, propose = false, enabled = true) {
    const { agents, store, film } = await create(1, {
      filmWrite: async (b) => b.draft ? change(b.draft) : (await offline.filmWrite(b))
        .replace('Which one?', question).replace('That used to be a seven.', answer)
        .replace('A thumb works at the wet label.', gesture),
      filmRead: async () => ({ continuity: 'They kept the tag.', keep: quote, edits: propose ? [
        { quote: answer, replacement: 'Take it.', reason: 'Shorter.' }, edit,
      ] : [] }),
      filmCoverage: async () => ({ strongest: 'The tag.', arc: 'An offer.', ending: 'A gift.', priorities: [
        { scene: 's001', category: 'voice', quote: subject, problem: 'Routine question.', direction: 'Play the surprise.' },
      ] }),
      judge: async (i) => ({ winner: i.a.includes(better) ? 'a' : 'b', reason: 'The surprise lands.' }),
    }, enabled);
    await film.writeAll();
    const read = await film.read();
    expect(read.coverage.priorities).toHaveLength(1);
    return { agents, store, film, body: () => store.scene('s001').prose!.body };
  }

  it('declines an edit on the protected line, but still compares the other suggestion in both orders', async () => {
    const { agents, film, body } = await run('always yours', (b) => b, true);
    expect(film.notes('s001')).toMatchObject({ keep: 'always yours', decision: 'edited' });
    expect(agents.count('judge')).toBe(2);
    expect(body()).toContain('KIT\n' + answer);
    expect(body()).toContain(better);
    expect(body()).not.toContain('Take it.');
  });

  it.each([
    ['cut', answer, (b: string) => b.replace(answer, 'Go ahead.')],
    ['different speaker', answer, (b: string) => b.replace('KIT\n' + answer, 'PAT\n' + answer)],
    ['different line', 'always yours', (b: string) => b.replace(answer, 'It wasn’t always yours.')],
    ['duplicate', answer, (b: string) => b.replace('I took it home.', answer)],
    ['silent business', gesture, (b: string) => b.replace(gesture, 'Kit stares.')],
  ] as const)('rejects a %s during automatic polish before spending money on judges', async (_reason, quote, change) => {
    const { agents, film, body } = await run(quote, (b) => change(b.replace(question, better)));
    expect(film.notes('s001')?.keep).toEqual(quote);
    const prior = body();
    const report = await film.polish();
    expect(report.decisions[0]).toMatchObject({ decision: 'original', reasons: [expect.stringContaining('marked to keep')] });
    expect(agents.count('judge')).toBe(0);
    expect(body()).toBe(prior);
  });

  it.each([answer, gesture])('carries only the current protected moment into the new cut for %s', async (quote) => {
    const { agents, film, store, body } = await run(quote, (b) => b.replace(question, better));
    const report = await film.polish();
    expect(report.decisions[0].decision).toBe('revised');
    expect(agents.count('judge')).toBe(2);
    expect(body()).toContain(better);
    expect(body()).toContain(quote);
    const reopened = GraphStore.open(store.dir);
    current.push(reopened);
    const currentFilm = new Engine(reopened, agents).screenplay;
    expect(currentFilm.notes('s001')).toMatchObject({ keep: quote, continuity: '', edits: [] });
    expect(currentFilm.summary().pages).toBe(1);
  });

  it('leaves the final choice to the author and clears stale advice', async () => {
    const { film, body } = await run(gesture, (b) => b.replace(gesture, 'Kit throws it away.'));
    const draft = await film.revision('s001', 'Lose the price tag.');
    expect(body()).toContain(gesture);
    await film.applyRevision('s001', draft.version, draft.body);
    expect(body()).toContain('Kit throws it away.');
    expect(film.notes('s001')).toBeNull();
    expect(film.summary().coverage?.stale).toBe(true);
  });

  it('does not enforce the new note in a project using the original workflow', async () => {
    const { film, body } = await run(answer, (b) => b, true, false);
    expect(film.notes('s001')?.keep).toBeUndefined();
    expect(body()).toContain('Take it.');
  });

  it('does not turn an unresolved contradiction into a protected moment', async () => {
    const { film } = await create(1, {
      filmWrite: async (b) => (await offline.filmWrite(b)).replace('Which one?', answer),
      filmRead: async ({ scene }) => ({ continuity: '', keep: answer, edits: [],
        conflicts: [{ quote: answer, evidence: scene.turn, correction: 'It belongs to somebody else.' }] }),
    });
    await film.writeAll();
    expect(film.notes('s001')?.continuityReview?.fixed).toBe(false);
    expect(film.notes('s001')?.keep).toBeUndefined();
  });
});

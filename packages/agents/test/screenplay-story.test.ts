import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  challengeContract, copiedNotes, developmentContract, earlierVoices, Engine, filmBrief, filmBudget, filmProofs, filmEvidenceContract, filmEvidenceScript, filmScenes, filmOutlineContract, sequenceContract,
  groupFilmAction, initProject, layoutScreenplay, replaysExchange, scriptBlocks, wrapCells, type AgentSuite, type FilmChallenge, type FilmReads, type FilmSceneInput, GraphStore,
} from '@quillgon/core';
import { OfflineSuite, ScriptedSuite } from '../src/index.js';

const active: GraphStore[] = [];
afterEach(() => { for (const store of active.splice(0)) store.close(); });
const base = new OfflineSuite();
const pressure = 'The last launch needs clearance in a crosswind.';
const turn = 'The inspector gives the wheel back.';
const question = 'Why would the inspector trust this pilot after the collision?';
const plan = { kind: 'trust' as const, setup: 's001', decision: 's001', quote: turn, question };
const answer = { id: 'q1', show: 'The pilot obeys the inspector’s signal under load.', consequence: 'Only then give up control.' };
const test = 'She chops one hand down. He kills the motor.';
const allow = 'Bring it back yourself.';
const intro = [
  'The pier is empty.', 'A bow line goes taut.', 'The wheel bucks in the inspector’s hands.',
  'The pilot waits with a boot against the rail.', 'She moves to the other side.',
  'The motor kicks over.', 'A gull drops a crab on the boards.', 'He palms the throttle.',
  'The inspector checks her watch.', 'The last ferry sounds its horn.', 'A seal surfaces.',
  'The ferry turns in the channel.', 'The pilot lets out the line.', 'Spray sheets across the glass.',
  'A buoy comes up on the wrong side.', 'She reaches for the flag.',
];
const page = (b: FilmSceneInput, works: boolean) =>
  [b.heading, ...intro, works ? test : 'He waves the flag away.', 'PAT\n' + allow].join('\n\n');

const observe: AgentSuite['filmEvidence'] = async ({ checks, body }) => checks.map(({ id }) => ({
  id, verdict: id.endsWith('setup') && !body.includes(test) ? 'absent' : 'shown',
  quote: id.endsWith('setup') ? body.includes(test) ? test : '' : allow, reason: 'He must stop on her signal.',
}));
const review: AgentSuite['filmRead'] = async () => ({ continuity: 'The launch leaves.', edits: [] });

async function make(pages = 1, overrides: Partial<AgentSuite> = {}) {
  const store = await initProject(fs.mkdtempSync(path.join(os.tmpdir(), 'film-story-')), {
    title: 'Crosswind', genre: 'Rescue drama', kind: 'screenplay', screenplay: { pages }, offline: true, premise: pressure,
  });
  active.push(store);
  const agents = new ScriptedSuite({
    filmSequence: async (input) => {
      const seq = await base.filmSequence(input);
      for (const card of seq.scenes) Object.assign(card, { pressure, turn });
      return seq;
    },
    filmChallenge: async () => ({ risks: [plan], pace: [] }),
    filmDevelop: async () => ({ facts: [], revisions: [], resolutions: [answer] }),
    filmEvidence: observe, filmRead: review, filmWrite: async (brief) => page(brief, true),
    judge: async ({ a }) => ({ winner: a.includes(test) ? 'a' : 'b', reason: 'The stop is earned.' }),
    ...overrides,
  });
  const director = new Engine(store, agents).screenplay;
  const reads = () => JSON.parse(store.readReport('film-scenes.json') ?? '{}') as FilmReads;
  return { agents, store, director, reads };
}

describe('story decisions before pages', () => {
  it('gives the provider the actual sequence and scene counts before decoding', async () => {
    const outline = await base.filmOutline({ pages: 4, sequences: 1, genre: 'Farce' });
    const contract = filmOutlineContract(1);
    const show = z.toJSONSchema(contract, { io: 'input' });
    expect(show.properties?.sequences).toMatchObject({ minItems: 1, maxItems: 1 });
    expect(show.properties?.callbacks).toMatchObject({ maxItems: 0 });
    expect(contract.safeParse({ ...outline, sequences: [...outline.sequences, ...outline.sequences] }).success).toBe(false);
    expect(contract.safeParse({ ...outline, cast: [outline.cast[0], outline.cast[0]] }).success).toBe(false);
    const seq = sequenceContract({ outline, index: 0, count: 3, pages: 4 }).schema;
    expect(z.toJSONSchema(seq, { io: 'input' }).properties?.scenes).toMatchObject({
      minItems: 3, maxItems: 3, items: { properties: { cast: { items: { enum: outline.cast.map((c) => c.id) } } } },
    });
  });

  it('keeps an uncut short in one scene unless the model specified more than one', async () => {
    const outline = await base.filmOutline({ pages: 3, sequences: 1, genre: 'Drama' });
    const short = filmOutlineContract(1, 3);
    expect(short.parse(outline).sequences[0].scene_count).toBe(1);
    expect(short.parse({ ...outline, sequences: [{ ...outline.sequences[0], scene_count: 3 }] }).sequences[0].scene_count).toBe(3);
    expect(filmOutlineContract(1, 8).parse(outline).sequences[0].scene_count).toBeUndefined();
  });

  it('asks a model to place the voices and cite the original request separately from the proposed solution', async () => {
    const outline = await base.filmOutline({ pages: 1, sequences: 1, genre: 'Rescue' });
    const input = { outline, index: 0, pages: 1, count: 1 };
    const sequence = await base.filmSequence(input);
    const scene = { ...sequence.scenes[0], id: 's001', pressure, turn };
    const voice = scene.cast.at(-1)!;
    expect(sequenceContract(input).schema.safeParse(sequence).success).toBe(true);
    const model = sequenceContract(input, true).schema;
    expect(model.safeParse({ scenes: [{ ...scene, heard_only: undefined }] }).success).toBe(false);
    expect(model.safeParse({ scenes: [{ ...scene, heard_only: [voice] }] }).success).toBe(true);
    expect(model.safeParse({ scenes: [{ ...scene, heard_only: [] }] }).success).toBe(true);
    const visible = scene.cast[0];
    expect(model.parse({ scenes: [{ ...scene, cast: [visible], heard_only: [voice, voice] }] }).scenes[0])
      .toMatchObject({ cast: [visible, voice], heard_only: [voice] });
    expect(model.safeParse({ scenes: [{ ...scene, heard_only: ['stranger'] }] }).success).toBe(false);
    const premise = 'The pilot has to prove he will stop\non command without leaving the launch.';
    const check = challengeContract({ outline, scenes: [scene], pages: 1, premise }, true);
    const result = { risks: [plan], pace: [] };
    expect(check.safeParse(result).success).toBe(false);
    expect(check.safeParse({ ...result, brief_quote: turn }).success).toBe(false);
    expect(check.safeParse({ ...result, brief_quote: 'he will stop on command' }).success).toBe(true);
    const short = challengeContract({ outline, scenes: [scene], pages: 1, premise: 'Rescue.' }, true);
    expect(short.safeParse(result).success).toBe(true);
  });

  it('makes the planner answer the reader even for a short, and resumes without paying twice', async () => {
    let fail = true;
    const { director, store, agents } = await make(1, {
      filmDevelop: async ({ risks, continuity }) => {
        expect(risks).toEqual([{ ...plan, id: 'q1' }]);
        expect(continuity).toBe('The launch has no radio.');
        if (fail) throw new Error('offline');
        return { facts: [], revisions: [], resolutions: [answer] };
      },
    });
    store.updateBook({ screenplay: { ...store.book.screenplay!, continuity: 'The launch has no radio.' } });
    await expect(director.plan()).rejects.toThrow('offline');
    expect(store.order()).toEqual([]);
    expect(store.project.characters.size).toBe(0);
    fail = false;
    await director.plan();
    store.reload();
    expect(agents.count('filmChallenge')).toBe(1);
    expect(agents.count('filmDevelop')).toBe(2);
    expect(JSON.parse(store.readReport('film-challenge.json')!).risks[0]).toMatchObject(plan);
    expect(director.summary().story[0]).toMatchObject({ question, setup: { status: 'planned' }, decision: { status: 'planned' } });
    await director.writeAll();
    expect(agents.calls.map((c) => c.method)).toEqual(['filmOutline', 'filmSequence', 'filmChallenge', 'filmDevelop', 'filmDevelop', 'filmWrite', 'filmEvidence', 'filmRead']);
    expect(director.summary().story[0]).toMatchObject({ setup: { status: 'seen', quote: test }, decision: { status: 'seen', quote: allow } });
    expect(director.summary().pages).toBe(1);
  });

  it('resumes a failed scene read across a restart without paying again for the take or evidence', async () => {
    let fail = true;
    const { director, store, agents } = await make(1, { filmRead: async (i) => {
      if (fail) throw new Error('credit_balance_exhausted');
      return review(i);
    } });
    await expect(director.writeAll()).rejects.toThrow('credit_balance_exhausted');
    expect(store.scene('s001').prose?.body).toBeFalsy();
    const file = path.join(store.dir, '.engine', 'proposals', 'film-draft-s001.json');
    const saved = fs.readFileSync(file, 'utf8');
    expect(saved).toContain(allow);
    expect(saved).not.toContain('credit_balance_exhausted');
    expect(saved).not.toContain(pressure);
    const next = GraphStore.open(store.dir);
    active.push(next);
    fail = false;
    const log: string[] = [];
    const resumed = new Engine(next, agents).screenplay;
    await resumed.writeAll((stage) => log.push(stage));
    expect(log.filter((s) => s === 'film-resume')).toHaveLength(2);
    expect(agents.count('filmWrite')).toBe(1);
    expect(agents.count('filmEvidence')).toBe(1);
    expect(agents.count('filmRead')).toBe(2);
    expect(fs.existsSync(file)).toBe(false);
    expect(resumed.summary().story[0].decision.status).toBe('seen');
  });

  it.each(['card', 'prompt', 'model', 'pages', 'corrupt cache'])('starts afresh after a changed %s', async (change) => {
    let fail = true;
    const { director, store, agents } = await make(1, { filmEvidence: async (i) => {
      if (fail) throw new Error('temporary interruption');
      return observe(i);
    } });
    await expect(director.writeAll()).rejects.toThrow('temporary interruption');
    if (change === 'card') store.saveCard({ ...store.scene('s001').card, unsaid: 'She was there last night.' });
    if (change === 'prompt') {
      fs.mkdirSync(path.join(store.dir, 'prompts'), { recursive: true });
      fs.writeFileSync(path.join(store.dir, 'prompts', 'writer.md'), 'Use a different rhythm.');
    }
    if (change === 'model') store.updateBook({ models: { ...store.book.models, writer: { provider: 'offline', model: 'alternative' } } });
    if (change === 'pages') store.updateBook({ screenplay: { ...store.book.screenplay!, pages: 2 } });
    if (change === 'corrupt cache') fs.writeFileSync(path.join(store.dir, '.engine', 'proposals', 'film-draft-s001.json'), '{');
    fail = false;
    await director.writeAll();
    expect(agents.count('filmWrite')).toBeGreaterThan(1);
    expect(agents.count('filmEvidence')).toBe(2);
  });

  it('keeps generated voice samples in the cast editor and sends authored examples to the writer', async () => {
    const { director, store } = await make();
    await director.plan();
    store.reload();
    const pat = store.project.characters.get('pat')!;
    const example = () => filmBrief(store, 's001', filmScenes(store), {}, 48).cast.find((c) => c.name === 'Pat')!.example;
    expect(pat.voice.sample_lines).toEqual(['How far?']);
    expect(example()).toBe('');
    const first = 'You keep your shoes on. You’ll be right back.';
    const second = 'Good. Now open the gate.';
    store.saveCharacter({ bio: pat.bio, voice: { ...pat.voice, sample_lines: ['How far?', first, second] } });
    expect(example()).toBe(first + ' / ' + second);
    store.saveCharacter({ bio: pat.bio, voice: { ...pat.voice, sample_lines: ['How far, exactly?'] } });
    expect(example()).toBe('How far, exactly?');
    store.writeReport('film-development.json', '{}');
    store.saveCharacter({ bio: pat.bio, voice: pat.voice });
    expect(example()).toBe('How far?');
  });

  it('does not pay for a review or invent checks if switched off', async () => {
    const { director, store, agents } = await make();
    store.updateBook({ screenplay: { ...store.book.screenplay!, story_check: false } });
    await director.writeAll();
    expect(agents.count('filmChallenge')).toBe(0);
    expect(agents.count('filmDevelop')).toBe(0);
    expect(director.summary().story).toEqual([]);
  });

  it('keeps a voice-only participant out of visible story checks on both sides of a cut', async () => {
    const outline = await base.filmOutline({ pages: 4, sequences: 1, genre: 'Mystery' });
    const list = await base.filmSequence({ outline, index: 0, pages: 4, count: 2 });
    const scenes = list.scenes.map((s, i) => ({ ...s, id: 's00' + (i + 1), heard_only: i ? ['kit'] : ['pat'] }));
    const contract = developmentContract({ outline, scenes, risks: [{ ...plan, id: 'q1', decision: 's002' }] });
    const valid = (changes: object) => contract.safeParse({ facts: [], revisions: [], resolutions: [{ ...answer, ...changes }] }).success;
    expect(valid({ show_by: 'pat', show_action: true })).toBe(false);
    expect(valid({ consequence_by: 'kit', consequence_action: true })).toBe(false);
    expect(valid({ show_by: 'pat', consequence_by: 'kit' })).toBe(true);
    expect(valid({ show_by: 'kit', show_action: true, consequence_by: 'pat', consequence_action: true })).toBe(true);
    const { director, store } = await make(1, {
      filmDevelop: async () => ({ facts: [], revisions: [], resolutions: [{ ...answer, show_by: 'pat', show_action: true }] }),
    });
    await director.plan();
    const card = store.scene('s001').card;
    store.saveCard({ ...card, film: { ...card.film!, heard_only: ['pat'] } });
    expect(director.summary().story[0].warning).toContain('voice-only');
    expect(filmBrief(store, 's001', filmScenes(store), {}, 48).checks).toBeUndefined();
  });

  it('refuses a made-up anchor, inverted cause, duplicate transfer or missing resolution before saving', async () => {
    const outline = await base.filmOutline({ pages: 12, sequences: 1, genre: 'Comedy' });
    const list = await base.filmSequence({ outline, index: 0, pages: 12, count: 2 });
    const scenes = list.scenes.map((s, i) => ({ ...s, id: 's00' + (i + 1), turn }));
    const schema = challengeContract({ outline, pages: 12, scenes });
    const required = challengeContract({ outline, pages: 12, scenes }, true);
    expect(required.safeParse({ risks: [], pace: [] }).success).toBe(false);
    const terse = scenes.map((s) => ({ ...s, turn: 'Go.', pressure: 'Run!' }));
    expect(challengeContract({ outline, pages: 12, scenes: terse }, true).safeParse({ risks: [], pace: [] }).success).toBe(true);
    const risk = { ...plan, decision: 's002' };
    expect(schema.safeParse({ risks: [{ ...risk, quote: scenes[0].unsaid }], pace: [] }).success).toBe(false);
    const pace = { from: 's001', to: 's002', cut: 'Skip labels', develop: 'Hold the look' };
    expect(schema.safeParse({ risks: [risk], pace: [pace] }).success).toBe(true);
    for (const bad of [{ quote: 'No one said this.' }, { decision: 's003' }, { decision: 's001', setup: 's002' }])
      expect(schema.safeParse({ risks: [{ ...risk, ...bad }], pace: [] }).success).toBe(false);
    for (const moves of [[pace, pace], [{ ...pace, to: 's001' }], [{ ...pace, from: 's004' }]])
      expect(schema.safeParse({ risks: [], pace: moves }).success).toBe(false);
    const revision = developmentContract({ outline, scenes, risks: [{ ...risk, id: 'q1' }] });
    for (const resolutions of [[], [answer, answer], [{ ...answer, id: 's002' }], [{ ...answer, consequence: answer.show }], [{ ...answer, show_by: 'visitor' }]])
      expect(revision.safeParse({ facts: [], revisions: [], resolutions }).success).toBe(false);
    const { director, store } = await make(1, { filmDevelop: async () => ({ facts: [], revisions: [] }) });
    await expect(director.plan()).rejects.toThrow('q1');
    expect(store.order()).toEqual([]);
  });

  it('moves typeset time across sequences without adding pages or changing other shares', async () => {
    const { director, store } = await make(24, {
      filmChallenge: async ({ scenes }) => ({ risks: [], pace: [
        { from: scenes[0].id, to: scenes.at(-1)!.id, cut: 'Compress the routine.', develop: 'Let the pilot hesitate.' },
      ] }),
      filmDevelop: base.filmDevelop, filmWrite: base.filmWrite,
    });
    await director.plan();
    const scenes = filmScenes(store);
    const [first, second, last] = [scenes[0].id, scenes[1].id, scenes.at(-1)!.id];
    const budget = () => [first, second, last].map((id) => filmBudget(store, scenes, id).rows);
    const adjusted = budget();
    expect(filmBrief(store, first, scenes, {}, 48).pace).toContain('Compress the routine.');
    expect(filmBrief(store, last, scenes, {}, 48).pace).toContain('Let the pilot hesitate.');
    const card = store.scene(first).card;
    store.saveCard({ ...card, film: { ...card.film!, pace: undefined } });
    const regular = budget();
    expect(adjusted[0]).toBeLessThan(regular[0]);
    expect(adjusted[2]).toBeGreaterThan(regular[2]);
    expect(adjusted[1]).toBe(regular[1]);
    expect(Math.abs(adjusted[0] + adjusted[2] - regular[0] - regular[2])).toBeLessThanOrEqual(1);
    store.saveCard(card);
    await director.writeAll();
    expect(director.summary()).toMatchObject({ pages: 24, missing: 0 });
  });
});
describe('story evidence on the actual pages', () => {
  const checks = [{ id: 'cause', task: answer.show }, { id: 'effect', task: answer.consequence, after: 'cause' }];
  const evidence = [{ id: 'cause', verdict: 'shown' as const, quote: test, reason: 'Stops.' }, { id: 'effect', verdict: 'shown' as const, quote: allow, reason: 'Permits.' }];
  const scene = 'EXT. LAUNCH - NIGHT\n\n' + test + '\n\nPAT\n' + allow;
  it('requires a unique action or spoken line in the right order', () => {
    const prove = (body: string, q = test) => filmProofs(checks, body, [{ ...evidence[0], quote: q }, evidence[1]], []);
    expect(prove(scene).map((p) => p.line)).toEqual([3, 6]);
    expect(prove(test + ' ' + allow).every((p) => p.quote)).toBe(true);
    for (const body of [allow + ' ' + test, 'PAT\n' + allow + '\n\n' + test]) {
      expect(prove(body)[1].reason).toContain('before');
    }
    for (const [body, bad] of [[scene, 'EXT. LAUNCH - NIGHT'], [scene, 'invisible signal'], [scene, 'one'],
      [scene + '\n\n' + test, test], ['THE INSPECTOR\n(signal here)\n' + allow, 'THE INSPECTOR'],
      ['THE INSPECTOR\n(signal here)\n' + allow, '(signal here)']]) {
      expect(prove(body, bad).map((p) => p.quote)).toEqual(['', '']);
    }
    const decision = filmProofs(checks, scene, [
      { ...evidence[0], quote: '', verdict: 'absent' }, evidence[1],
    ], [])[1];
    expect(decision).toMatchObject({ line: 6, speaker: 'PAT', observed: allow, quote: '' });
    expect(decision.reason).toContain('Keep the response once');
    const short = filmProofs([checks[0]], 'PAOLA (O.S.)\nNo.', [{ ...evidence[0], quote: 'No.' }], []);
    expect(short[0]).toMatchObject({ speaker: 'PAOLA (O.S.)', quote: 'No.', line: 2 });
    expect(filmProofs([checks[0]], 'PAOLA\nNo.\n\nLI\nNo.', [{ ...evidence[0], quote: 'No.' }], [])[0].quote).toBe('');
    const { script, excerpts } = filmEvidenceScript(scene);
    expect(script).toContain('3 [PAT] Bring it back yourself.');
    const schema = filmEvidenceContract(checks, excerpts.size);
    const result = { cause: { event: 'Stops.', line: 2, result: 'shown' }, effect: { event: 'Permits.', line: 3, result: 'shown' } };
    expect(schema.safeParse(result).success).toBe(true);
    expect(schema.safeParse({ cause: result.cause }).success).toBe(false);
    expect(schema.safeParse({ ...result, other: result.cause }).success).toBe(false);
    expect(schema.safeParse({ ...result, cause: { ...result.cause, line: 99 } }).success).toBe(false);
    expect(schema.safeParse({ ...result, cause: { ...result.cause, line: 0 } }).success).toBe(false);
    const pointed = filmProofs(checks, scene, [{ ...evidence[0], ...excerpts.get(2)! },
      { ...evidence[1], ...excerpts.get(3)! }], []);
    expect(pointed[0].quote).toBe('He kills the motor.');
    expect(pointed[1].speaker).toBe('PAT');
    const partial = filmProofs(checks, scene, [{ ...evidence[0], verdict: 'partial' }, evidence[1]], []);
    expect(partial[0]).toMatchObject({ observed: test, quote: '' });
    expect(partial[1].quote).toBe('');
  });

  it.each([
    [true, 'gap'], [true, 'unclear'], [false, 'shown'], [false, 'unclear'],
  ] as const)('leaves a disputed action open without another writing call (%s, %s)', async (onPage, second) => {
    const { director, agents, store } = await make(1, {
      filmWrite: async (b) => page(b, onPage),
      filmRead: async () => ({ continuity: 'They leave.', edits: [{ quote: allow, reason: 'Sharper.', replacement: 'Go.' }],
        assessment: { 'q1-setup': second, 'q1-decision': 'shown' } }),
    });
    await director.writeAll();
    const row = director.summary().story[0];
    expect(row.setup.status).toBe('ambiguous');
    expect(row.setup.observed).toBe(onPage ? test : undefined);
    expect(row.decision.status).toBe('unchecked');
    expect(row.decision.observed).toBe(allow);
    expect(store.scene('s001').prose?.body).toContain(allow);
    expect(agents.count('filmWrite')).toBe(1);
    expect(agents.count('filmRead')).toBe(1);
    expect(agents.count('filmEvidence')).toBe(1);
    expect(agents.count('judge')).toBe(0);
  });

  it('requires both readers to see the gap and both to accept the repair', async () => {
    const { director, agents } = await make(1, {
      filmWrite: async (b) => page(b, !!b.draft),
      filmRead: async ({ body }) => ({ continuity: 'They leave.', edits: [],
        assessment: { 'q1-setup': body.includes(test) ? 'shown' : 'gap', 'q1-decision': 'shown' } }),
    });
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(2);
    expect(agents.count('filmEvidence')).toBe(2);
    expect(agents.count('filmRead')).toBe(2);
    expect(director.notes('s001')?.storyReview?.result).toBe('corrected');
  });

  it('treats an objection without a cited line as unchecked without forcing another call', () => {
    const r = filmEvidenceContract([checks[0]], 3).parse({ cause: { line: 0, event: 'A different boat.', result: 'contradicted' } });
    const [p] = filmProofs([checks[0]], scene, [{ id: 'cause', verdict: r.cause.result, quote: '', reason: r.cause.event }], []);
    expect(p).toMatchObject({ quote: '', unverified: true });
  });

  it.each(['corrected', 'split', 'unchanged', 'lost cause', 'over budget', 'wrong cast', 'false quote'])(
    'bounds corrective drafting and checks the new result (%s)', async (mode) => {
      const { director, store, agents } = await make(1, {
        filmWrite: async (brief) => {
          if (!brief.draft) return page(brief, false);
          expect(brief.direction).toContain(answer.show);
          if (mode === 'over budget') return page(brief, true) + '\n\n' + 'Storm. '.repeat(450);
          if (mode === 'wrong cast') return page(brief, true) + '\n\nRAUL\nAll clear.';
          if (mode === 'lost cause') return page(brief, false).replace('pier', 'dock');
          return page(brief, mode !== 'unchanged');
        },
        filmEvidence: async (i) => {
          const r = await observe(i);
          if (mode === 'false quote' && i.body.includes(test)) r[0].quote = 'The inspector nods.';
          return r;
        },
        judge: async ({ a }) => ({ winner: mode === 'split' || a.includes(test) ? 'a' : 'b', reason: 'Tactic.' }),
      });
      await director.plan();
      store.saveCharacter({ bio: { id: 'raul', name: 'RAUL' } });
      await director.writeAll();
      expect(agents.count('filmWrite')).toBe(2);
      expect(agents.count('filmRead')).toBe(['over budget', 'wrong cast', 'unchanged'].includes(mode) ? 1 : 2);
      expect(agents.count('judge')).toBe(['corrected', 'split'].includes(mode) ? 2 : 0);
      const saved = mode === 'corrected';
      expect(store.scene('s001').prose?.body.includes(test)).toBe(saved);
      expect(director.notes('s001')?.storyReview?.result).toBe(saved ? 'corrected' : 'original');
      expect(director.summary().checks.notes.some((n) => n.kind === 'story')).toBe(!saved);
      expect(director.summary()).toMatchObject({ pages: 1, missing: 0 });
      await director.writeAll();
      expect(agents.count('filmWrite')).toBe(2);
    });

  it('uses a complete second take before commissioning a correction, and protects the line that earned it', async () => {
    const { director, store, agents } = await make(1, {
      filmWrite: async (brief) => page(brief, !!brief.alternate),
      filmRead: async (i) => ({ ...await review(i), edits: [{ quote: allow, reason: 'Punchier.', replacement: 'We’ll see.' }] }),
      judge: async ({ a }) => ({ winner: a.includes(test) ? 'b' : 'a', reason: 'Faster.' }),
    });
    store.updateBook({ screenplay: { ...store.book.screenplay!, two_takes: true } });
    await director.writeAll();
    expect(director.notes('s001')).toMatchObject({ storyReview: { result: 'alternate' }, takes: { kept: 2 } });
    expect(agents.count('filmWrite')).toBe(2);
    expect(agents.count('filmRead')).toBe(2);
    expect(agents.count('judge')).toBe(2);
    expect(store.scene('s001').prose!.body).toContain(allow);
    expect(director.summary().story[0].decision.status).toBe('seen');
  });

  it('protects the question that earned a short reply while letting unrelated lines improve', async () => {
    const question = 'Did you clear the channel?';
    const unrelated = 'She said the other dock was hers.';
    const { director, store, agents } = await make(1, {
      filmWrite: async (b) => [b.heading, 'KIT\n' + unrelated, ...intro.slice(2), test,
        'KIT\n' + question, 'PAT\nNo.'].join('\n\n'),
      filmEvidence: async ({ checks }) => checks.map(({ id }) => ({
        id, verdict: 'shown', quote: id.endsWith('setup') ? test : 'No.', reason: 'She refuses.',
      })),
      filmRead: async (i) => ({ ...await review(i), edits: [
        { quote: question, replacement: 'Is the channel still blocked?', reason: 'Shorten.' },
        { quote: unrelated, replacement: 'Her dock.', reason: 'Quicker.' },
      ] }),
      judge: async ({ a }) => ({ winner: a.includes('Her dock.') ? 'a' : 'b', reason: 'Faster.' }),
    });
    await director.writeAll();
    const prose = store.scene('s001').prose!.body;
    expect(agents.count('judge')).toBe(2);
    expect(prose).toContain('Her dock.');
    expect(prose).toContain(question + '\n\nPAT\nNo.');
    expect(director.summary().story[0].decision.status).toBe('seen');
  });

  it('carries the actual proof past the memory window and invalidates both ends after edits', async () => {
    const { director, store, reads, agents } = await make(24, {
      filmChallenge: async ({ scenes }) => ({ risks: [{ ...plan, decision: scenes.at(-1)!.id }], pace: [] }),
      filmWrite: async (b) => (await base.filmWrite(b))
        .replace('A parcel slides to the end of the belt.', b.id === 's001' ? test : 'The pilot looks out.')
        .replace(b.turn, b.id === 's001' ? 'The motor cools.' : 'PAT\n' + allow),
    });
    await director.plan();
    const last = store.order().at(-1)!;
    const brief = () => filmBrief(store, last, filmScenes(store), reads(), 48);
    expect(brief().checks?.some((c) => c.source)).toBe(false);
    await director.write('s001');
    store.reload();
    expect(brief().story.length).toBeLessThanOrEqual(12);
    expect(brief().checks).toEqual([{ id: 'q1-decision', task: answer.consequence, question, source: {
      scene: 's001', quote: test, context: 'She chops one hand down.\nHe kills the motor.\n[PAT] Which one?',
    } }]);
    const firstCall = agents.calls.find((c) => c.method === 'filmWrite')!.input as FilmSceneInput;
    expect(JSON.stringify(firstCall.checks)).not.toContain(answer.consequence);
    expect(JSON.stringify(firstCall.checks)).not.toContain(question);
    await director.write(last);
    expect(director.summary().story[0].decision.status).toBe('seen');
    const old = store.scene('s001').prose!.body;
    store.saveProse('s001', old.replace(test, 'The pilot ignores her.'), 'author');
    expect(brief().checks![0].task).toContain('Unverified');
    expect(brief().checks?.some((c) => c.source)).toBe(false);
    expect(director.summary().story[0]).toMatchObject({ setup: { status: 'stale' }, decision: { status: 'stale' } });
    const card = store.scene('s001').card;
    store.saveCard({ ...card, lock: 'both' });
    const before = store.scene('s001').prose;
    const count = agents.count('filmWrite');
    expect(await director.verifyStory('s001')).toEqual({ missing: 1, total: 1 });
    expect(store.scene('s001').prose).toEqual(before);
    expect(agents.count('filmWrite')).toBe(count);
    expect(director.summary().story[0].setup.status).toBe('missing');
    store.saveProse('s001', old.replace('The motor cools.', 'A fan stops.'), 'author');
    await director.verifyStory('s001');
    expect(director.summary().story[0].decision.status).toBe('stale');
    await director.verifyStory(last);
    expect(director.summary().story[0].decision.status).toBe('seen');
    store.deleteScene('s001');
    expect(director.summary().story[0].warning).toContain('Missing setup');
  });

  it('withholds an unearned consequence without asking for a rewrite or invalidating its setup', async () => {
    const { director, store, agents } = await make(1, {
      filmRead: async (i) => {
        expect(i.scene.checks?.find((c) => c.id === 'q1-decision')?.question).toBe(question);
        return { ...await review(i), assessment: { 'q1-setup': 'shown', 'q1-decision': 'unclear' } };
      },
    });
    await director.writeAll();
    expect(director.summary().story[0]).toMatchObject({
      setup: { status: 'seen' }, decision: { status: 'ambiguous', observed: allow },
    });
    expect(agents.count('filmWrite')).toBe(1);
    const before = store.scene('s001').card;
    const link = before.film!.story![0];
    store.saveCard({ ...before, film: { ...before.film!, story: [{ ...link, question: 'Can she see his hand from the pier?' }] } });
    expect(director.summary().story[0]).toMatchObject({
      setup: { status: 'seen' }, decision: { status: 'stale' },
    });
  });

  it('does not let a read for an old instruction stand after the task is edited', async () => {
    const { director, store } = await make();
    await director.writeAll();
    const card = store.scene('s001').card;
    const link = card.film!.story![0];
    store.saveCard({ ...card, film: { ...card.film!, story: [{ ...link, show: 'A different witness sees the stop.' }] } });
    expect(director.summary().story[0].setup.status).toBe('stale');
    expect(director.summary().story[0].decision.status).toBe('stale');
  });

  it('compares fresh speech with real earlier performances without inventing a voice', () => {
    const one = 'INT. THEATRE - DAY\n\nTESS (V.O.)\nI put it where the dog couldn’t get it.\n\nJO\nDoes he have the kitchen key?';
    const two = 'INT. CAR - DAY\n\nTESS\nI paid extra for the small one.\n\nJO\nNo.';
    const previous = [
      { id: 's001', body: one }, { id: 's002', body: two },
      { id: 's003', body: two }, ...Array.from({ length: 30 }, (_, i) => ({ id: 'cut-' + i, body: '' })),
    ];
    expect(earlierVoices(previous, ['Tess', 'Mina'])).toEqual([
      { scene: 's003', speaker: 'TESS', line: 'I paid extra for the small one.' },
      { scene: 's001', speaker: 'TESS', line: 'I put it where the dog couldn’t get it.' },
    ]);
    expect(earlierVoices(previous, ['Jo'])?.[0].line).toBe('Does he have the kitchen key?');
    const paired = earlierVoices(previous, ['Tess', 'Jo']);
    expect(paired).toContainEqual({ scene: 's003', speaker: 'JO', line: 'No.',
      follows: { speaker: 'TESS', line: 'I paid extra for the small one.' } });
    const cut = [{ id: 's001', body: two.replace('JO\n', 'A door closes.\n\nJO\n') }, { id: 's002', body: '' }];
    expect(earlierVoices(cut, ['Tess', 'Jo'])?.some((v) => v.follows)).toBe(false);
    expect(earlierVoices(previous, ['Mina'])).toBeUndefined();
    expect(earlierVoices(previous.slice(0, 1), ['Tess'])).toBeUndefined();
  });

  it('recognises the same conversation in order across a cut without mistaking a callback for it', () => {
    const exchange = ['KIT\nWhat time is the tide?', 'PAT\nHalf four.', 'KIT\nDo we wait here?',
      'PAT\nI’m afraid not.', 'KIT\nWhere else can we go?'];
    const prior = ['EXT. PIER - NIGHT', ...exchange].join('\n\n');
    const next = ['INT. BOAT - NIGHT', 'He unlocks the cabin.', ...exchange].join('\n\n');
    expect(replaysExchange(prior, next.replace('I’m', "I'm").replace('PAT\n', 'PAT (V.O.)\n'))).toBe(true);
    expect(replaysExchange(prior, next.replace('Half four.', 'An hour ago.'))).toBe(false);
    expect(replaysExchange(prior, next.replace('PAT\n', 'KIT\n'))).toBe(false);
    expect(replaysExchange(prior, exchange.slice(1).join('\n\n'))).toBe(false);
    const refrain = Array(6).fill('CHILD\nAre we there yet?\n\nFATHER\nNo, we are not.').join('\n\n');
    expect(replaysExchange(refrain, refrain)).toBe(false);
  });

  it('uses a length retry for a new continuation when the previous conversation fills the take', async () => {
    const { director, store, agents } = await make(3, {
      filmChallenge: async () => ({ risks: [], pace: [] }),
      filmWrite: async (i) => {
        if (i.direction) {
          expect(i.draft).toBeUndefined();
          expect(i.direction).toContain('repeated at least five speeches');
          expect(i.previous.length).toBeLessThanOrEqual(240);
          return base.filmWrite(i);
        }
        return i.heading + '\n\n' + i.previous + '\n\n' + 'The fog obscures the harbour. '.repeat(410);
      },
    });
    await director.plan();
    const [first, second] = store.order();
    const before = await base.filmWrite(filmBrief(store, first, filmScenes(store), {}, 49));
    store.saveProse(first, before, 'author');
    await director.write(second);
    expect(agents.count('filmWrite')).toBe(2);
    expect(store.scene(first).prose?.body).toBe(before);
    expect(store.scene(second).prose?.body).not.toContain('The fog obscures');
  });

  it('shares one correction between a contradiction and a missing cause', async () => {
    const { director, store, agents } = await make(1, {
      filmWrite: async (b) => {
        if (!b.draft) return page(b, false);
        expect(b.direction).toContain('The stop signal cannot be ignored.');
        expect(b.direction).toContain(answer.show);
        return page(b, true);
      },
      filmRead: async (i) => ({
        ...await review(i), conflicts: i.body.includes(test) ? [] : [
          { quote: 'He waves the flag away.', evidence: 'The inspector can stop this test.', correction: 'The stop signal cannot be ignored.' },
        ],
      }),
    });
    store.updateBook({ screenplay: { ...store.book.screenplay!, continuity: 'The inspector can stop this test.' } });
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(2);
    expect(agents.count('judge')).toBe(2);
    expect(director.notes('s001')).toMatchObject({ storyReview: { result: 'corrected' }, continuityReview: { fixed: true } });
    expect(director.summary().checks.notes.filter((n) => n.kind === 'story' || n.kind === 'continuity')).toEqual([]);
  });

  it.each([true, false])('checks a blind winner for lost story evidence during optional polish (retained %s)', async (retained) => {
    const { director, store } = await make(1, {
      filmWrite: async (b) => b.draft ? page(b, retained).replace('pier', 'dock') : page(b, true),
      filmCoverage: async () => ({ strongest: test, arc: 'Authority changes.', ending: allow,
        priorities: [{ scene: 's001', category: 'action', quote: 'The pier is empty.', problem: 'Wrong structure.', direction: 'Change to a dock.' }] }),
      judge: async ({ a }) => ({ winner: a.includes('dock') ? 'a' : 'b', reason: 'The dock fits.' }),
    });
    await director.writeAll();
    await director.read();
    const report = await director.polish();
    expect(report.decisions[0].decision).toBe(retained ? 'revised' : 'original');
    expect(store.scene('s001').prose?.body.includes('dock')).toBe(retained);
    expect(director.summary().story[0].decision.status).toBe('seen');
  });

  it('cannot use a statement as evidence of a required physical test', async () => {
    const [check] = [{ id: 'stop', task: 'The pilot cuts the engine.', performer: 'Kit', action_only: true }];
    const input = 'KIT\nI stopped.\n\nThe engine ticks.';
    const schema = filmEvidenceContract([check], 2, [2]);
    const item = { line: 1, event: 'Kit says it.', result: 'shown' };
    expect(schema.safeParse({ stop: item }).success).toBe(false);
    expect(schema.safeParse({ stop: { ...item, line: 2 } }).success).toBe(true);
    expect(schema.safeParse({ stop: { ...item, line: 0, result: 'absent' } }).success).toBe(true);
    const [claimed] = filmProofs([check], input, [{ id: check.id, verdict: 'shown', quote: 'I stopped.', reason: 'Claims to have stopped.' }], []);
    expect(claimed).toMatchObject({ quote: '', unverified: true, observed: 'I stopped.' });
    const { director, store, reads } = await make(1, {
      filmDevelop: async () => ({ facts: [], revisions: [], resolutions: [{ ...answer, show_action: true }] }),
    });
    await director.writeAll();
    expect(director.summary().story[0].setup).toMatchObject({ status: 'seen', action_only: true });
    expect(filmBrief(store, 's001', filmScenes(store), reads(), 48).checks?.[0].action_only).toBe(true);
  });

  it('keeps a possibly indirect reply in context without turning it into a fact or a rewrite', async () => {
    const { director, agents } = await make(1, {
      filmDevelop: async () => ({ facts: [], revisions: [], resolutions: [{ ...answer, consequence_by: 'pat' }] }),
      filmWrite: async (b) => page(b, true).replace('PAT\n' + allow, 'KIT\nCan I take her out?\n\nPAT\n' + allow),
      filmEvidence: async (i) => (await observe(i)).map((r) =>
        r.id.endsWith('decision') ? { ...r, verdict: 'partial', reason: 'Only a condition.' } : r),
    });
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(1);
    expect(agents.count('judge')).toBe(0);
    const beat = director.summary().story[0].decision;
    expect(beat).toMatchObject({ status: 'ambiguous', observed: allow, speaker: 'PAT' });
    expect(beat.quote).toBeUndefined();
    expect(beat.context).toContain('[KIT] Can I take her out?\n[PAT] ' + allow);
  });

  it('treats a request cited as partial permission as a reader error', () => {
    const checks = [{ id: 'permit', task: 'Lee lets Robin borrow the car.', performer: 'Lee' }];
    const body = 'ROBIN\nCan I borrow it?\n\nLEE\nBack by seven.';
    const [p] = filmProofs(checks, body, [{ id: 'permit', verdict: 'partial', quote: 'Can I borrow it?', reason: 'Robin asks.' }], []);
    expect(p).toMatchObject({ quote: '', unverified: true, observed: 'Can I borrow it?', speaker: 'ROBIN' });
  });

  it('ties a reply to the performer and does not turn a misattributed line into a rewrite', async () => {
    const { director, store, agents } = await make(1, {
      filmDevelop: async () => ({ facts: [], revisions: [], resolutions: [{ ...answer, show_by: 'kit', consequence_by: 'pat' }] }),
      filmWrite: async (b) => page(b, true).replace('PAT\n', 'KIT (O.S.)\n'),
    });
    await director.writeAll();
    const story = () => director.summary().story[0];
    expect(story().setup).toMatchObject({ status: 'seen', performer: 'Kit' });
    expect(story().decision).toMatchObject({ status: 'unchecked', performer: 'Pat', speaker: 'KIT (O.S.)', observed: allow });
    expect(agents.count('filmWrite')).toBe(1);
    const body = store.scene('s001').prose!.body;
    store.saveProse('s001', body.replace('KIT (O.S.)', 'PAT (V.O.)'), 'author');
    await director.verifyStory('s001');
    expect(story().decision).toMatchObject({ status: 'seen', speaker: 'PAT (V.O.)', quote: allow });
    store.saveCard({ ...store.scene('s001').card, characters: ['pat'] });
    expect(story().warning).toContain('missing');
  });

  it('respects a story opt-out after the plan was saved', async () => {
    const { director, store, agents } = await make();
    await director.plan();
    store.updateBook({ screenplay: { ...store.book.screenplay!, story_check: false } });
    await director.writeAll();
    expect(agents.count('filmEvidence')).toBe(0);
    expect(director.summary().story).toEqual([]);
    expect(store.scene('s001').card.film?.story).toHaveLength(1);
  });

  it('fits a new take by grouping adjacent short action without changing a word or a cue', async () => {
    const blocks = Array.from({ length: 22 }, (_, i) => 'A red light blinks over berth ' + (i + 1) + '.');
    const spoken = 'KIT\n(under her breath)\nStay there.\n\nPAT\nStay where?';
    const text = [...blocks.slice(0, 13), spoken, ...blocks.slice(13), 'A beat.', 'The last light goes dark.'].join('\n\n');
    const { director, store, agents } = await make(1, {
      filmChallenge: async () => ({ risks: [], pace: [] }),
      filmWrite: async ({ heading }) => heading + '\n\n' + text,
    });
    await director.writeAll();
    const raw = store.scene('s001').card.film!.heading + '\n\n' + text;
    expect(layoutScreenplay([{ id: 's001', body: raw }]).pages).toHaveLength(2);
    expect(agents.count('filmWrite')).toBe(1);
    const saved = store.scene('s001').prose!.body;
    expect(saved.split(/\s+/)).toEqual(raw.split(/\s+/));
    expect(saved).toContain(spoken);
    expect(saved).toMatch(/\n\nA beat\.\n\nThe last light goes dark\.$/);
    expect(director.pages().pages).toHaveLength(1);
    for (const b of scriptBlocks(saved)) if (b.elements[0].kind === 'action')
      expect(wrapCells(b.elements[0].text, 60).length).toBeLessThanOrEqual(3);
    expect(groupFilmAction(raw, () => false)).toEqual({ body: raw, joins: 0 });
  });

  it('leaves marked elements, pauses, multiple lines and transitions intact', () => {
    const body = ['INT. ROOM - NIGHT', 'The door clicks shut.', '!RADIO ON', 'The light turns red.',
      'A beat.', 'A second note.\nAnd a third.', 'THE PHONE RINGS.', '> CUT TO:', 'It goes dark.'].join('\n\n');
    expect(groupFilmAction(body, () => true)).toEqual({ body, joins: 0 });
  });

  it.each([1.25, 0.32])('distinguishes a thin final page from a planned short tag at weight %f', async (weight) => {
    const { director, store, agents } = await make(2, {
      filmChallenge: async () => ({ risks: [], pace: [] }),
      filmWrite: async (b) => {
        if (b.draft) {
          expect(b.direction).toContain('before the closing image');
          return base.filmWrite(b);
        }
        const earlier = filmScenes(store)[0];
        let body = b.heading;
        for (let n = 0; n < 60; n++) {
          body += '\n\nThe water rises.';
          const result = layoutScreenplay([earlier, { id: b.id, body }]);
          if (result.pages.length === 2) return body;
        }
        throw new Error('Test layout did not reach the second page');
      },
    });
    await director.plan();
    const card = store.scene('s002').card;
    store.saveCard({ ...card, film: { ...card.film!, weight } });
    store.saveProse('s001', store.scene('s001').card.film!.heading + '\n\n' + intro.slice(0, 6).join('\n\n'), 'author');
    await director.write('s002');
    expect(agents.count('filmWrite')).toBe(weight < 1 ? 1 : 2);
    expect(director.summary().pages).toBe(2);
    expect(director.pages().pages[1].at(-1)!.row < 5).toBe(weight < 1);
  });

  it('detects a copied private note and keeps the author’s prescribed text out of this check', async () => {
    const fact = 'The inspector has not crossed the channel since the week her father drowned.';
    const { director, store, reads, agents } = await make(1, {
      filmDevelop: async () => ({ facts: [fact], revisions: [], resolutions: [answer] }),
      filmWrite: async (b) => page(b, true).replace(intro[0], b.draft ? 'She peels the date off her pass.' : fact),
      judge: async ({ a }) => ({ winner: a.includes(fact) ? 'b' : 'a', reason: 'The action plays.' }),
    });
    await director.plan();
    const brief = () => filmBrief(store, 's001', filmScenes(store), reads(), 48);
    expect(brief().plannedFacts).toBe(true);
    expect(copiedNotes(brief(), 'PAT\n' + fact)).toMatchObject([{ copiedNote: true, evidence: fact }]);
    expect(copiedNotes(brief(), 'She has not crossed the channel.')).toEqual([]);
    await director.writeAll();
    expect(store.scene('s001').prose?.body).toContain('She peels the date');
    expect(agents.count('filmWrite')).toBe(2);
    expect(director.notes('s001')?.continuityReview).toMatchObject({ fixed: true, conflicts: [{ copiedNote: true }] });
    store.updateBook({ screenplay: { ...store.book.screenplay!, continuity: 'The letter reads exactly as follows.\n' + fact } });
    expect(brief().plannedFacts).toBeUndefined();
    expect(copiedNotes(brief(), 'PAT\n' + fact)).toEqual([]);
    expect(copiedNotes({ ...brief(), unsaid: fact }, fact)).toHaveLength(1);
    expect(copiedNotes({ ...brief(), unsaid: 'Don’t go.' }, 'PAT\nDon’t go.')).toEqual([]);
  });

  it('keeps a bad citation from driving a rewrite or becoming a fact', async () => {
    const { director, agents } = await make(1, { filmEvidence: async (input) => {
      const rows = await observe(input);
      rows[0].quote = 'An invention.';
      return rows;
    } });
    await director.writeAll();
    expect(agents.count('filmWrite')).toBe(1);
    expect(agents.count('judge')).toBe(0);
    const link = director.summary().story[0];
    expect(link.setup.status).toBe('unchecked');
    expect(link.decision.status).toBe('unchecked');
    expect(link.setup.reason).toContain('unique');
  });

  it('uses the pages for continuity when the scene reader was off', async () => {
    const { director, store, reads } = await make(2);
    store.updateBook({ screenplay: { ...store.book.screenplay!, dialogue_pass: false } });
    await director.plan();
    await director.write('s001');
    const next = filmBrief(store, 's002', filmScenes(store), reads(), 50);
    expect(next.story[0]).toContain(allow);
    expect(next.story[0]).not.toContain(turn);
    expect(director.notes('s001')?.continuity).toBe('');
  });

  it('does not treat an unwritten scene as evidence of an earlier event', async () => {
    const { director, store, agents } = await make(2, {
      filmChallenge: async () => ({ risks: [], pace: [] }),
      filmRead: async () => ({ continuity: 'The pilot stops.', edits: [],
        conflicts: [{ quote: 'The pier is empty.', evidence: 'Three inspectors are on the pier.', correction: 'Restore the inspectors.' }] }),
    });
    await director.plan();
    store.saveCard({ ...store.scene('s001').card, outcome: 'Three inspectors are on the pier.', unsaid: 'A secret in an unwritten scene.' });
    await director.write('s002');
    const brief = agents.calls.find((c) => c.method === 'filmWrite')!.input as FilmSceneInput;
    expect(brief.story[0]).toContain('Unwritten.');
    expect(brief.privateContext).toEqual([expect.stringContaining('unwritten plan')]);
    expect(director.notes('s002')?.continuityReview).toBeUndefined();
    expect(agents.count('filmWrite')).toBe(1);
  });

  it('carries a short reply with its speaker and the actual neighbouring exchange', async () => {
    const { store, director, reads } = await make(2, {
      filmChallenge: async () => ({ risks: [{ ...plan, decision: 's002' }], pace: [] }),
      filmWrite: async (b) => [b.heading, ...intro, 'PILOT\nHave you called the inspector?', 'PAT\nNo.', 'Pat cuts the motor.'].join('\n\n'),
      filmEvidence: async ({ checks, body }) => {
        const clip = [...filmEvidenceScript(body).excerpts.values()].find((p) => p.quote === 'No.')!;
        return checks.map(({ id }) => ({ ...clip, id, verdict: 'shown', reason: 'She answers.' }));
      },
    });
    await director.plan();
    await director.write('s001');
    const source = filmBrief(store, 's002', filmScenes(store), reads(), 50).checks?.[0].source;
    expect(source).toMatchObject({ scene: 's001', speaker: 'PAT', quote: 'No.' });
    expect(source?.context).toContain('[PILOT] Have you called the inspector?\n[PAT] No.\nPat cuts the motor.');
    expect(source?.context).not.toContain('She answers.');
  });

  it('does not spend on a scene read when disabled, and can verify later without drafting', async () => {
    const { director, store, agents } = await make();
    store.updateBook({ screenplay: { ...store.book.screenplay!, dialogue_pass: false } });
    await director.writeAll();
    expect(agents.count('filmRead')).toBe(0);
    expect(agents.count('filmEvidence')).toBe(0);
    expect(director.summary().story[0].setup.status).toBe('unchecked');
    expect(await director.verifyStory('s001')).toEqual({ total: 2, missing: 0 });
    expect(agents.count('filmRead')).toBe(0);
    expect(agents.count('filmEvidence')).toBe(1);
    expect(agents.count('filmWrite')).toBe(1);
    expect(director.summary().story[0].setup.status).toBe('seen');
  });

  it('refuses to save if a linked source changes in flight', async () => {
    const risk: FilmChallenge['risks'][number] = { ...plan, decision: 's002' };
    let editSource = false;
    const { director, store } = await make(2, {
      filmChallenge: async () => ({ risks: [risk], pace: [] }),
      filmRead: async (i) => {
        if (editSource) store.saveProse('s001', i.scene.heading + '\n\nShe leaves.', 'author');
        return review(i);
      },
    });
    await director.plan();
    await director.write('s001');
    editSource = true;
    await expect(director.write('s002')).rejects.toThrow('changed');
    expect(store.scene('s002').prose).toBeFalsy();
    expect(store.scene('s001').prose?.body).toContain('She leaves.');
  });
});

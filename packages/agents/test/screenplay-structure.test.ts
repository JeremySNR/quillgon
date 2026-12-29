import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  Engine, GraphStore, developmentContract, filmBrief, filmBudget, filmOutlineContract, filmScale, filmScenes, filmStory,
  initProject, sequencePages, type FilmDevelopmentInput,
} from '@quillgon/core';
import { nativeSchema, OfflineSuite, ScriptedSuite } from '../src/index.js';

const offline = new OfflineSuite();
const a = { choice: 'Kit puts down the receiver.', consequence: 'The gate closes on Pat.', return: 'An empty booth.' };
const b = { choice: 'Pat signs for Kit.', consequence: 'Kit loses the van.', return: 'Kit passes the booth on foot.' };
const pitch = async () => {
  const outline = await offline.filmOutline({ pages: 24, sequences: 2, genre: 'Road movie' });
  return {
    ...outline, alternatives: [a, b], select: 'second',
    sequences: outline.sequences.map((s, i) => ({ ...s, scene_count: 3, span: i ? 'expansive' : 'compact' })),
  };
};
const contract = filmOutlineContract(2, 24, true);
const wire = (schema: z.ZodType) => nativeSchema(z.toJSONSchema(schema, { io: 'input' }), 'responses')!.properties as object;

describe('testing a progression before planning scenes', () => {
  it('bounds the options on the wire and keeps only the selected path, including an open ending', async () => {
    expect(wire(contract)).toMatchObject({ alternatives: { minItems: 2, maxItems: 2 }, sequences: { minItems: 2, maxItems: 2 } });
    expect(Object.keys(wire(contract))).toEqual(['alternatives', 'select', 'cast', 'sequences', 'callbacks']);
    const input = await pitch();
    const film = contract.parse(input);
    expect(film.throughline).toEqual(b);
    expect(JSON.stringify(film)).not.toContain(a.choice);
    expect(film).not.toHaveProperty('alternatives');
    expect(contract.parse({ ...input, select: 'first' }).throughline).toEqual(a);
    for (const change of [
      { alternatives: [a, a] }, { alternatives: [a] }, { cast: [input.cast[0], input.cast[0]] },
      { callbacks: [{ id: 'gate', setup: 'open', payoff: 'shut', plant_in: 2, return_in: 2 }] },
    ]) expect(contract.safeParse({ ...input, ...change }).success).toBe(false);
  });

  it('lets a single sequence explore endings without adding cuts, pacing weights or callbacks', async () => {
    const input = await pitch();
    const solo = filmOutlineContract(1, 6, true);
    const plan = { ...input, sequences: [{ ...input.sequences[0], scene_count: 1 }] };
    expect(solo.parse(plan)).toMatchObject({ throughline: b, sequences: [{ scene_count: 1 }] });
    expect(solo.parse(plan).sequences[0]).not.toHaveProperty('span');
    expect(wire(solo)).toMatchObject({ callbacks: { anyOf: [{ type: 'array', maxItems: 0 }, { type: 'null' }] } });
    expect(solo.safeParse({ ...plan, alternatives: [a] }).success).toBe(false);
  });

  it('keeps the simple outline for very short or standard films', async () => {
    const input = await pitch();
    const standard = filmOutlineContract(2, 24);
    expect(wire(standard)).not.toHaveProperty('alternatives');
    expect(standard.parse(input).sequences[0]).not.toHaveProperty('span');
    const small = filmOutlineContract(1, 2, true);
    expect(wire(small)).not.toHaveProperty('alternatives');
    expect(small.parse({ ...input, sequences: [{ ...input.sequences[0], scene_count: undefined }] }).sequences[0].scene_count).toBe(1);
  });

  it('distributes every supported page total exactly', () => {
    const spans = ['compact', 'regular', 'expansive'] as const;
    for (let pages = 1; pages <= 180; pages++) {
      const seq = Array.from({ length: filmScale(pages).sequences }, (_, i) =>
        ({ title: 'Cut', pressure: 'P', turn: 'T', span: spans[i % 3] }));
      const shares = sequencePages(pages, seq);
      expect(shares.reduce((x, y) => x + y, 0)).toBe(pages);
      expect(shares.every((n) => n >= 1)).toBe(true);
    }
  });
});

const risk = { id: 'q1', kind: 'trust' as const, setup: 's001', decision: 's002', quote: 'A parcel is still waiting.', question: 'Why let Pat in?' };
const show = 'Pat signs for Kit';
const consequence = "Kit opens the driver's gate";
const resolution = { id: risk.id, show, consequence, show_by: 'pat', consequence_by: 'kit', show_action: true, consequence_action: true };
const revisions = [
  { id: 's002', reason: 'Risk a penalty.', pressure: 'A parcel is still waiting.', unsaid: 'She hates the booth.', turn: 'Pat signs for Kit on the glass.' },
  { id: 's003', reason: 'Offer access.', pressure: 'A parcel is still waiting.', unsaid: '', turn: 'Kit opens the driver’s gate.' },
];
const development = { facts: [], revisions, resolutions: [resolution] };
async function cards(): Promise<FilmDevelopmentInput> {
  const outline = contract.parse(await pitch());
  const { scenes } = await offline.filmSequence({ outline, index: 0, pages: 10, count: 3 });
  return { outline, scenes: scenes.map((s, i) => ({ ...s, id: 's00' + (i + 1), cast: [i === 1 ? 'pat' : 'kit'] })), risks: [risk] };
}

describe('linking questions to the final visible actions', () => {
  it('checks casting after locating the actions, and derives addresses again on resume', async () => {
    const input = await cards();
    const schema = developmentContract(input, true, true);
    expect(Object.keys(wire(schema))).toEqual(['facts', 'revisions', 'resolutions']);
    const parsed = schema.parse(development);
    expect(parsed.placements).toEqual([{ id: risk.id, setup: 's002', decision: 's003' }]);
    expect(developmentContract(input, false, true).parse({ ...parsed, placements: [risk] })).toEqual(parsed);
    expect(schema.safeParse({ ...development, resolutions: [{ ...resolution, show_by: 'kit' }] }).success).toBe(false);
    input.scenes[1].heard_only = ['pat'];
    const voice = developmentContract(input, true, true);
    expect(voice.safeParse(development).success).toBe(false);
    expect(voice.safeParse({ ...development, resolutions: [{ ...resolution, show_action: false }] }).success).toBe(true);
    input.scenes[2].cast.push('pat');
    const same = { ...development, revisions: [{ ...revisions[1], pressure: show }] };
    expect(developmentContract(input, true, true).parse(same).placements).toEqual([{ id: risk.id, setup: 's003', decision: 's003' }]);
  });

  it('rejects guesses, deleted turns, private context, repeated actions, word fragments and reversed causality', async () => {
    const input = await cards();
    const schema = developmentContract(input, true, true);
    for (const change of [
      { show: 'Pat signs for somebody' }, { show: input.scenes[1].turn }, { show: revisions[0].unsaid },
      { show: 'A parcel is still waiting.' }, { show: 'igns for Kit' }, { show: consequence }, { id: 'q2' },
      { show: consequence, consequence: show, show_by: 'kit', consequence_by: 'pat' },
    ]) expect(schema.safeParse({ ...development, resolutions: [{ ...resolution, ...change }] }).success).toBe(false);
    expect(schema.safeParse({ ...development, revisions: [revisions[0], revisions[0]] }).success).toBe(false);
    expect(schema.safeParse({ ...development, resolutions: [] }).success).toBe(false);
    const earlier = { facts: [], revisions: [], resolutions: [{ id: 'q1', show: 'A hand on a wheel', consequence: 'They leave.' }] };
    expect(developmentContract(input).parse(earlier)).toEqual(earlier);
    const short = { ...input, scenes: input.scenes.slice(0, 1), risks: [{ ...risk, decision: 's001' }] };
    expect(developmentContract(short, true, true).parse(earlier)).toEqual(earlier);
  });

  it('saves corrected links and page shares, preserving the independent first read', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-links-'));
    let store = await initProject(dir, { title: 'The gate', genre: 'Noir', kind: 'screenplay',
      screenplay: { pages: 24, character_led: true }, offline: true, premise: 'One delivery threatens two jobs.' });
    try {
      const allotted: number[] = [];
      const agents = new ScriptedSuite({
        filmOutline: async () => contract.parse(await pitch()),
        filmSequence: async (i) => { allotted[i.index] = i.pages; return offline.filmSequence(i); },
        filmChallenge: async () => ({ risks: [risk], pace: [] }),
        filmDevelop: async () => development,
      });
      await new Engine(store, agents).screenplay.plan();
      expect(allotted).toEqual([10, 14]);
      store.close();
      store = GraphStore.open(dir);
      const scenes = filmScenes(store);
      const links = filmStory(store, scenes, {});
      expect(links.tasks.has('s001')).toBe(false);
      expect(links.tasks.get('s002')?.[0].task).toBe(show);
      expect(links.story[0].decision.scene).toBe('s003');
      expect(filmBrief(store, 's003', scenes, {}, 100).checks?.at(-1)?.task).toBe(consequence);
      expect(links.story[0].setup.status).toBe('planned');
      expect(filmBudget(store, scenes, 's001').rows).toBeLessThan(filmBudget(store, scenes, 's004').rows);
      expect(JSON.parse(store.readReport('film-challenge.json')!).risks[0]).toMatchObject(risk);
      expect(JSON.parse(store.readReport('film-development.json')!)).toMatchObject({ throughline: b, placements: [{ setup: 's002', decision: 's003' }] });
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

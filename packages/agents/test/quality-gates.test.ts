import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPairs,
  costSummary,
  DEFAULT_RANGES,
  excerpt,
  mechanicalCards,
  parseLabel,
  proseRates,
  rangesFrom,
  rateFindings,
  scoreCalibration,
  slopLexicon,
  type Label,
  type SceneSample,
} from '@quillgon/core';
import { ScriptedSuite } from '../src/index.js';
import { exportCalibration, scoreCalibrationDir, type EvalRun } from '../../cli/src/eval.js';
import { fixtureEngine } from './helpers.js';

const plain = (n: number) => Array.from({ length: n }, (_, i) => `He put the kettle on at ${i} o'clock. The dog watched him from the mat and did not get up. Rain on the glass.`).join('\n\n');

describe('scene cards are judged before any prose', () => {
  it('flags a chapter whose scenes end on realisations, say nothing unsaid, and reveal by hearsay', async () => {
    const { store } = await fixtureEngine();
    const ids = store.order().slice(0, 4);
    ids.forEach((id, i) => {
      const c = store.scene(id).card;
      store.saveCard({ ...c, ending: i < 3 ? 'reflection' : 'action', unsaid: i === 0 ? 'She wants him to ask her to stay.' : undefined, beats: i === 1 ? ['Mara overhears the men talking about the debt', ...c.beats.slice(1)] : c.beats, reveals: i === 1 && !c.reveals.length ? [store.project.factGlossary.facts[0].id] : c.reveals });
    });
    const kinds = mechanicalCards(store.project, ids).map((f) => f.kind);
    expect(kinds).toContain('acceptance-ending');
    expect(kinds).toContain('rumour-device');
    // Only raised once the book uses the field: the fixture's other cards have no `unsaid`.
    expect(kinds).toContain('no-subtext');
  });

  it('says nothing about cards that vary', async () => {
    const { store } = await fixtureEngine();
    const ids = store.order().slice(0, 3);
    const endings = ['action', 'dialogue', 'image'] as const;
    ids.forEach((id, i) => store.saveCard({ ...store.scene(id).card, ending: endings[i], unsaid: 'Something each wants and will not ask for.', beats: store.scene(id).card.beats.slice(0, 2 + i) }));
    expect(mechanicalCards(store.project, ids).filter((f) => f.kind !== 'rumour-device')).toEqual([]);
  });

  it('sends one chapter’s cards to the critic at card level and writes a report', async () => {
    const { store, engine, agents } = await fixtureEngine({
      critique: async (i) => {
        expect(i.level).toBe('cards');
        expect(i.plan).toMatch(/Unsaid: /);
        expect(i.plan).toMatch(/Ends on: /);
        return { findings: [{ kind: 'generic-beat', where: 's01', evidence: 'x', suggestion: 'y', severity: 'low' }], strengths: [] };
      },
    });
    const chapter = store.project.structure.acts[0].chapters[0].id;
    const r = await engine.critiqueCards(chapter);
    expect(r.findings[0].kind).toBe('generic-beat');
    expect(agents.count('critique')).toBe(1);
    expect(store.readReport(`critique-cards-${chapter}.json`)).toContain('generic-beat');
  });

  it('writes voice sheets for the cast of the structure that was picked, once', async () => {
    const { store, engine, agents } = await fixtureEngine({
      castVoices: async (i) => ({ voices: i.characters.map((c) => ({ character: c.id, voice: { speech_patterns: [`${c.name} speaks in short lines`], sample_lines: ['Aye.'], avoid: [], notes: '' } })) }),
    });
    const out = await engine.pipeline.proposeStructures();
    const bare = { ...out, alternatives: out.alternatives.map((a) => ({ ...a, characters: [{ bio: { ...a.characters[0].bio, id: 'newcomer', name: 'Newcomer' }, voice: { speech_patterns: [], sample_lines: [], avoid: [], notes: '' } }] })) };
    engine.pipeline.proposals.set('structures', bare);
    await engine.pipeline.pickStructure(0);
    expect(agents.count('castVoices')).toBe(1);
    expect(store.project.characters.get('newcomer')!.voice.speech_patterns).toEqual(['Newcomer speaks in short lines']);
  });
});

describe('habits are counted against human writing', () => {
  const tics =
    'Her heart pounded, a drumbeat in her chest. The room was cold, quiet, and still. It was not fear, but something older. He moved like a shadow across the floor, watching her as if she might break. ' +
    'She let out a breath she had not known she was holding. The air smelled of salt, smoke, and rain. It wasn’t anger. It was grief. She turned away, feeling the weight of the years settle on her. ';

  it('counts similes, threes, deny-then-assert turns, stock body beats and tacked-on participles', () => {
    const r = proseRates(tics.repeat(4));
    expect(r.similes).toBeGreaterThan(5);
    expect(r.triads).toBeGreaterThan(5);
    expect(r.antithesis).toBeGreaterThan(5);
    expect(r.body_beats).toBeGreaterThan(5);
    expect(r.trailing_participles).toBeGreaterThan(5);
    expect(r.smell).toBeGreaterThan(0);
    const clean = proseRates(plain(30));
    expect(clean.similes + clean.triads + clean.antithesis + clean.body_beats).toBe(0);
  });

  it('does not take the verb "like" for a comparison', () => {
    expect(proseRates(`${plain(20)}\n\nI like the look of it. She would like a cup of tea. He ran like a hare.`).similes).toBeGreaterThan(0);
    expect(proseRates('I like the look of it. She would like a cup of tea. They do like the sea.'.repeat(30)).similes).toBe(0);
  });

  it('measures ranges from enough human text and falls back to defaults without it', () => {
    expect(rangesFrom('Too short.')).toMatchObject({ measured: false, ranges: DEFAULT_RANGES });
    const ref = rangesFrom(plain(120));
    expect(ref.measured).toBe(true);
    // A habit absent from the reference is still allowed a little: never banned outright.
    expect(ref.ranges.similes.max).toBeGreaterThan(0);
    const found = rateFindings(tics.repeat(6), ref.ranges, true).map((f) => f.key);
    expect(found).toEqual(expect.arrayContaining(['similes', 'triads', 'antithesis', 'body_beats']));
    expect(rateFindings('Short scene.', ref.ranges)).toEqual([]);
  });

  it('even sentences are flagged as monotonous', () => {
    const even = Array.from({ length: 80 }, () => 'The boat came in on the tide again.').join(' ');
    expect(rateFindings(even, DEFAULT_RANGES).map((f) => f.key)).toContain('sentence_cv');
  });

  it('finds the phrases generated prose leans on, leaving out names and one-scene phrases', () => {
    const scenes = Array.from({ length: 5 }, (_, i) => `Mara felt something shift in the quiet room. The weight of it settled. Scene ${i} went on with ${'ordinary harbour words about nets and tides '.repeat(8)} Something shift again, and Mara felt the weight of it.`);
    const reference = 'ordinary harbour words about nets and tides and a great many other plain things that people say when they talk about boats. '.repeat(120);
    const lex = slopLexicon(scenes, reference, { names: ['Mara Penrose'] });
    const phrases = lex.map((e) => e.phrase);
    expect(phrases.some((p) => p.includes('something shift'))).toBe(true);
    expect(phrases.some((p) => p.includes('weight'))).toBe(true);
    expect(phrases.some((p) => p.includes('mara'))).toBe(false);
    expect(phrases).not.toContain('harbour');
  });
});

describe('the judge is checked against a person', () => {
  const scene = (tag: string) => Array.from({ length: 8 }, (_, i) => `${tag} paragraph ${i}. ${'The tide went out and the boats sat down on the mud. '.repeat(6)}`).join('\n\n');
  const run = (id: string, tag: string, n = 30): EvalRun =>
    ({ id, books: Array.from({ length: n }, (_, i) => ({ id: `book-${i}`, error: null, metrics: null, scenes: [{ role: 'opening', id: 's001', title: 'One', prose: scene(`${tag}${i}`) }] })) }) as unknown as EvalRun;
  const samples = (r: EvalRun): SceneSample[] => r.books.flatMap((b) => b.scenes.map((s) => ({ premise: b.id, role: s.role, prose: s.prose })));

  it('excerpts the opening at paragraph ends, 300 to 500 words', () => {
    const e = excerpt(scene('X'));
    const n = e.split(/\s+/).length;
    expect(n).toBeGreaterThanOrEqual(300);
    expect(n).toBeLessThanOrEqual(500);
    expect(scene('X').startsWith(e.split('\n\n')[0])).toBe(true);
  });

  it('shuffles sides reproducibly and never says which run a side came from', () => {
    const a = buildPairs(samples(run('a', 'A')), samples(run('b', 'B')), { seed: 's' });
    const again = buildPairs(samples(run('a', 'A')), samples(run('b', 'B')), { seed: 's' });
    expect(a).toEqual(again);
    expect(new Set(a.map((p) => p.key.first)).size).toBe(2);
    for (const p of a) expect(p.key.first === 'b' ? p.first : p.second).toMatch(/^B\d+ paragraph/);
  });

  it('scores agreement on pairs where both chose, and reports which way each prefers', () => {
    const pairs = buildPairs(samples(run('a', 'A', 40)), samples(run('b', 'B', 40)), { seed: 's' });
    const side = (p: (typeof pairs)[number], runId: 'a' | 'b'): Label => (p.key.first === runId ? 'first' : 'second');
    // You prefer run B every time; the judge agrees on 30, prefers A on 6, and ties on 4.
    const labels = Object.fromEntries(pairs.map((p) => [p.id, side(p, 'b')]));
    const verdicts = Object.fromEntries(pairs.map((p, i) => [p.id, i < 30 ? side(p, 'b') : i < 36 ? side(p, 'a') : ('tie' as Label)]));
    const r = scoreCalibration(pairs, labels, verdicts);
    expect(r).toMatchObject({ pairs: 40, labelled: 40, decisive: 36, agree: 30, judge_ties: 4, b_preferred_by_you: 1 });
    expect(r.agreement).toBeCloseTo(0.83, 2);
    expect(r.verdict).toBe('trustworthy');
    expect(r.disagreements).toHaveLength(6);
    const coin = scoreCalibration(pairs, labels, Object.fromEntries(pairs.map((p, i) => [p.id, side(p, i % 2 ? 'a' : 'b')])));
    expect(coin.verdict).toBe('unreliable');
    expect(scoreCalibration(pairs.slice(0, 8), labels, verdicts).verdict).toBe('too-few');
  });

  it('a judge that prefers the overwritten decoy fails, however well it agrees with you', () => {
    const pairs = buildPairs(samples(run('a', 'A', 30)), samples(run('b', 'B', 30)), { seed: 's', human: [scene('Human')], decoy: [scene('Purple'), scene('Purple2')] });
    const controls = pairs.filter((p) => p.kind !== 'pair');
    expect(controls.map((p) => p.kind)).toEqual(['human', 'decoy', 'decoy']);
    const labels = Object.fromEntries(pairs.filter((p) => p.kind === 'pair').map((p) => [p.id, 'first' as Label]));
    const verdicts: Record<string, Label> = { ...labels };
    for (const c of controls) verdicts[c.id] = c.kind === 'human' ? c.key.expected! : c.key.expected === 'first' ? 'second' : 'first';
    const r = scoreCalibration(pairs, labels, verdicts);
    expect(r.human_controls).toEqual({ passed: 1, of: 1 });
    expect(r.decoy_controls).toEqual({ passed: 0, of: 2 });
    expect(r.verdict).toBe('unreliable');
  });

  it('reads labels leniently and rejects nonsense', () => {
    expect([parseLabel('First'), parseLabel(2), parseLabel('tie'), parseLabel('')]).toEqual(['first', 'second', 'tie', undefined]);
    expect(() => parseLabel('maybe')).toThrow(/first, second or tie/);
  });

  it('exports blind pairs, keeps labels already started, and scores them', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-cal-'));
    for (const [id, tag] of [['a', 'A'], ['b', 'B']] as const) {
      fs.mkdirSync(path.join(tmp, id));
      fs.writeFileSync(path.join(tmp, id, 'results.json'), JSON.stringify(run(id, tag, 6)));
    }
    const out = path.join(tmp, 'cal');
    const r = exportCalibration(path.join(tmp, 'a'), path.join(tmp, 'b'), out);
    expect(r.pairs).toBe(6);
    const md = fs.readFileSync(path.join(out, 'pairs.md'), 'utf8');
    expect(md).toMatch(/## p001/);
    expect(md).not.toMatch(/run|"a"|"b"/i);
    fs.writeFileSync(path.join(out, 'labels.yaml'), 'p001: first\np002: second\np003: tie\np004:\n');
    exportCalibration(path.join(tmp, 'a'), path.join(tmp, 'b'), out);
    expect(fs.readFileSync(path.join(out, 'labels.yaml'), 'utf8')).toContain('p001: first');
    const scored = await scoreCalibrationDir(out, { models: 'offline' });
    expect(scored.labelled).toBe(3);
    expect(scored.verdict).toBe('too-few');
    expect(JSON.parse(fs.readFileSync(path.join(out, 'calibration.json'), 'utf8')).verdicts).toHaveProperty('p001');
  });
});

describe('where the waiting went', () => {
  it('adds up seconds per agent from the call log', async () => {
    const { store } = await fixtureEngine();
    store.appendReport('costs.jsonl', JSON.stringify({ agent: 'writer.write', cost_usd: 0.1, input_tokens: 1, output_tokens: 1, ms: 30000 }));
    store.appendReport('costs.jsonl', JSON.stringify({ agent: 'writer.write', cost_usd: 0.1, input_tokens: 1, output_tokens: 1, ms: 20000 }));
    store.appendReport('costs.jsonl', JSON.stringify({ agent: 'judge.pairwise', cost_usd: 0.01, input_tokens: 1, output_tokens: 1 }));
    const s = costSummary(store);
    expect(s.by_agent['writer.write'].seconds).toBe(50);
    expect(s.by_agent['judge.pairwise'].seconds).toBe(0);
    expect(s.seconds).toBe(50);
    void ScriptedSuite;
  });
});

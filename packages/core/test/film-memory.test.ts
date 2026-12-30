import { describe, expect, it } from 'vitest';
import { filmReadContract, keptMoment, proseHash, type FilmReads, type FilmSceneInput, type ScriptScene } from '../src/index.js';
import { returningActions, returningExchange } from '../src/engine/film-memory.js';

const names = ['KAI', 'JO', 'WES'];
// Three speakers have examples, but the returning siblings have none together.
const voices: NonNullable<FilmSceneInput['voices']> = [
  { scene: 's005', speaker: 'KAI', line: 'Just so I can see.', follows: { speaker: 'WES', line: 'Move over here?' } },
  { scene: 's005', speaker: 'JO', line: 'Not at this hour.', follows: { speaker: 'WES', line: 'Would she take the call?' } },
  { scene: 's004', speaker: 'WES', line: 'I brought enough for two.' },
  { scene: 's002', speaker: 'KAI', line: 'You could have used the crossing by the road, like I told you to.', follows: { speaker: 'WES', line: 'My shoes are wet through.' } },
  { scene: 's003', speaker: 'JO', line: 'Do you think you could sit somewhere else?' },
];
const scene: FilmSceneInput = {
  id: 's006', heading: 'INT. REGISTRY - DAY', position: 'Scene 6', rows: 30,
  cast: names.map((name) => ({ name, role: '', voice: '', example: '' })),
  pressure: 'Jo wants the signature back.', turn: 'Kai returns the paper.',
  unsaid: '', previous: '', story: [], next: '', voices,
};
const exchange = 'KAI\nYour signature here.\n\nJO\nMy signature goes last.';
const prior = (body: string): ScriptScene[] => [{ id: 's001', body: 'INT. BOOTH - NIGHT\n\n' + body }];
const reference = { scene: 's001', speaker: 'JO', line: 'My signature goes last.', follows: { speaker: 'KAI', line: 'Your signature here.' } };
const marked = (body: string, keep: string): FilmReads[string] => ({
  hash: proseHash(body), keep, continuity: '', edits: [], decision: 'unchanged', reasons: [], targetRows: 20, attempts: 1,
});

describe('character-led memory', () => {
  it('recovers only observed actions and exact labels from the relevant earlier pages', () => {
    const setup = 'She lays out two files. One is marked CLOSED FOR WINTER.';
    const old = prior(setup + '\n\nKAI\nCall it SPRING FLING.\n\nA faded receipt.');
    const cut = { id: 's002', body: 'INT. OFFICE - DAY\n\nA red folder lies beside the shutter.' };
    const scene = { id: 's003', body: 'INT. HALL - DAY\n\nHe drops the folder by the shutter.' };
    const recall = () => returningActions([...old, cut, scene], 'Kai opens the folder by the shutter.', ['KAI'], new Set(['s001']));
    expect([...recall()]).toEqual([['s001', setup], ['s002', 'A red folder lies beside the shutter.']]);
    old[0].body = old[0].body.replace(setup, 'The files say “Fermé pour la saison”.');
    expect(recall().get('s001')).toBe('The files say “Fermé pour la saison”.');
    old[0].body = '';
    expect(recall().has('s001')).toBe(false);
  });

  it('limits action excerpts, never fills them with names, and leaves room for amounts and addresses', () => {
    const previous = Array.from({ length: 15 }, (_, i) => ({
      id: String(i), body: 'INT. BOOTH - DAY\n\nA folder marked FROZEN ' + String.fromCharCode(65 + i) + ' lies on the counter.',
    }));
    const focus = 'Gemma carries the folder to the counter.';
    expect([...returningActions(previous, focus, ['Gemma'], new Set()).keys()]).toEqual(['13', '12', '11', '10']);
    previous[1].body = 'Gemma holds a folder.\n\nThe folder on the counter costs £40.';
    expect(returningActions([previous[1], previous[2]], focus, ['GEMMA'], new Set())).toEqual(new Map());
  });

  it('recovers a distinctive exchange with the partners, text and source intact', () => {
    const before = structuredClone(scene);
    const result = returningExchange(prior(exchange), scene)!;
    expect(result.at(-1)).toEqual(reference);
    expect(result.slice(0, 3)).toEqual(voices.slice(0, 3));
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(JSON.stringify(voices).length);
    expect(result.length).toBeLessThanOrEqual(voices.length);
    expect(result.filter((v) => v.speaker === 'JO')).toHaveLength(2);
    expect(scene).toEqual(before);
  });

  it.each([
    ['two plausible sources', exchange + '\n\nKAI\nAnother signature then?\n\nJO\nSame signature.'],
    ['a listener outside the cast', exchange.replace('KAI', 'DINAH')],
    ['a single speaker', exchange.replace('KAI', 'JO (V.O.)')],
    ['an intervening gesture', exchange.replace('\n\nJO', '\n\nShe skips a page.\n\nJO')],
    ['a parenthetical that changes the reply', exchange.replace('JO\n', 'JO\n(reading aloud)\n')],
    ['only one turn names the subject', exchange.replace('Your signature here.', 'And that one?')],
    ['an overlong initiating line', exchange.replace('here.', 'here.'.repeat(26))],
    ['an overlong reply', exchange.replace('last.', 'last.'.repeat(34))],
  ])('declines to substitute with %s', (_label, body) => {
    expect(returningExchange(prior(body), scene)).toBe(voices);
  });

  it('ignores shared helper words, unrelated pairs, familiar topics, the previous tail and the unwritten future', () => {
    const priorWords = prior(exchange.replaceAll('signature', 'could'));
    expect(returningExchange(priorWords, { ...scene, pressure: 'Jo could leave.' })).toBe(voices);
    expect(returningExchange(prior(exchange), { ...scene, pressure: 'Wes needs a signature.', turn: 'Wes leaves.' })).toBe(voices);
    const previous = [...prior(exchange), { id: 's002', body: 'JO\nGet that signature.' }];
    expect(returningExchange(previous, scene)).toBe(voices);
    expect(returningExchange(prior(exchange), { ...scene, previous: exchange })).toBe(voices);
    expect(returningExchange(prior('WES\nThe paper is blank.'), { ...scene, next: exchange })).toBe(voices);
    expect(returningExchange(prior(exchange), { ...scene, voices: undefined })).toBeUndefined();
  });

  it('never trades away the first voice, a unique pairing, or the size limit', () => {
    const short = voices.slice(0, 3);
    const full = [...short, { ...reference, scene: 's003', line: 'A different argument.' }];
    const small = [...short, { scene: 's003', speaker: 'JO', line: 'Now?' }];
    const onlyPair = [...short, { ...voices[3], speaker: 'JO' }];
    onlyPair[1] = { scene: 's004', speaker: 'JO', line: 'No more money.' };
    for (const v of [short, full, small, onlyPair]) {
      expect(returningExchange(prior(exchange), { ...scene, voices: v })).toBe(v);
    }
  });

  it('matches people and subjects outside English and treats an unseen voice as speech', () => {
    const earlier = prior('KAI\nLa cortina.\n\nJO (V.O.)\n¿Qué cortina?');
    const actual = returningExchange(earlier, { ...scene, pressure: 'Jo se esconde detrás de la cortina.' });
    expect(actual?.at(-1)).toEqual({ ...reference, line: '¿Qué cortina?', follows: { speaker: 'KAI', line: 'La cortina.' } });
  });

  it('can retrieve an indirect reply among two regulars without requiring either to repeat the other', () => {
    const lines = prior('KAI\nYour signature here.\n\nJO\nMy lawyer goes first.');
    const note = marked(lines[0].body, 'My lawyer goes first.');
    const pair = [
      { ...voices[0], follows: { speaker: 'JO', line: 'Should I go?' } },
      { ...voices[1], follows: { speaker: 'KAI', line: 'Could you stay?' } },
      { ...voices[3], follows: { speaker: 'JO', line: 'My shoes are wet through.' } }, voices[4],
    ];
    const request = { ...scene, voices: pair, pressure: 'Jo refuses.', turn: 'Kai gives her lawyer the signature.' };
    const result = returningExchange(lines, request, { s001: note })!;
    expect(result.slice(0, 2)).toEqual(pair.slice(0, 2));
    expect(result.at(-1)).toEqual({ ...reference, line: 'My lawyer goes first.' });
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(JSON.stringify(pair).length);
    expect(returningExchange(lines, request)).toBe(pair);
    expect(returningExchange(lines, request, { s001: { ...note, hash: 'old' } })).toBe(pair);
    expect(returningExchange(lines, request, { s001: { ...note, keep: 'Your signature here.' } })).toBe(pair);
    expect(returningExchange(lines, { ...request, pressure: 'She refuses.' }, { s001: note })).toBe(pair);
    expect(returningExchange(lines, { ...request, turn: 'Kai gives her lawyer the paper.' }, { s001: note })).toBe(pair);
    const twice = [...lines, { id: 's002', body: 'INT. DESK - DAY\n\nKAI\nBring a lawyer.' }];
    expect(returningExchange(twice, request, { s001: note })).toBe(pair);
  });

  it('never gives up another line the reader marked to make room for a new pair', () => {
    const second = 'INT. LOBBY - DAY\n\nJO\n' + voices[4].line;
    const previous = [...prior(exchange), { id: 's003', body: second }];
    expect(returningExchange(previous, scene)?.at(-1)).toEqual(reference);
    expect(returningExchange(previous, scene, { s003: marked(second, voices[4].line) })).toBe(voices);
  });
});

describe('protecting a discovery', () => {
  const page = 'INT. HALL - DAWN\n\nKAI\n(on the radio)\nNo.\n\nA bell rings twice.\n\nJO\nWhat if I keep it?';
  it('grounds a short answer or unique action fragment on the page', () => {
    expect(keptMoment(page, 'No.')).toEqual({ line: 'No.', quote: 'No.', speaker: 'KAI', number: 5 });
    expect(keptMoment(page, 'rings twice')).toMatchObject({ line: 'A bell rings twice.', number: 7 });
    for (const quote of ['wrong quote', 'INT. HALL - DAWN', 'KAI', '(on the radio)', '', 'it?', 'No.\n\nA bell rings twice.']) {
      expect(keptMoment(page, quote)).toBeUndefined();
    }
    expect(keptMoment(page + '\n\nKAI\nNo.', 'No.')).toBeUndefined();
  });

  it('discards excessive praise locally and keeps the blind assessment contract', () => {
    const review = { continuity: 'A bell.', keep: 'a'.repeat(121), edits: [], conflicts: [], assessment: { cue: 'shown' } };
    const contract = filmReadContract([{ id: 'cue', task: 'Somebody rings.' }], true);
    expect(contract.parse(review)).toEqual(review);
    expect(keptMoment(page + '\n\n' + review.keep, review.keep)).toBeUndefined();
    expect(contract.safeParse({ ...review, assessment: {} }).success).toBe(false);
    const edits = Array(4).fill({ quote: 'No.', reason: 'The wrong answer.', replacement: 'Yes.' });
    expect(contract.safeParse({ ...review, edits }).success).toBe(false);
    expect(filmReadContract().safeParse({ ...review, edits }).success).toBe(true);
  });
});

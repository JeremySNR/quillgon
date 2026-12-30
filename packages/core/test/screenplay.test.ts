import { describe, expect, it } from 'vitest';
import { Book, fountainScene, isLifeBook, layoutScreenplay, scriptBlocks, scriptChecks, scriptLength, SCRIPT_ROWS, wrapCells } from '../src/index.js';

const opening = 'INT. TOY STORE - NIGHT\n\nA receipt curls out of a toy cash register.\n\nROBIN (O.S.)\n(to the machine)\nI know what I paid.\n\nCUT TO:';
const layout = (...texts: string[]) => layoutScreenplay(texts.map((body, i) => ({ id: String(i), body })));

describe('film scripts', () => {
  it('distinguishes all four project types and leaves old manuscripts alone', () => {
    expect(Book.parse({ title: 'Old book' }).kind).toBe('novel');
    expect(Book.parse({ title: 'Old book' }).screenplay).toBeUndefined();
    expect(isLifeBook({ kind: 'screenplay' })).toBe(false);
    expect(isLifeBook({ kind: 'memoir' })).toBe(true);
    for (const pages of [0, 1.25, 181]) expect(Book.safeParse({ kind: 'screenplay', title: 'Bad', screenplay: { pages } }).success).toBe(false);
  });
  it('recognises Fountain elements, extensions and forced action on both line endings', () => {
    const body = opening.replaceAll('\n', '\r\n') + '\r\n\r\n!NO ANSWER\r\nThe screen goes black.';
    expect(scriptBlocks(body).map((b) => b.elements[0].kind)).toEqual(['heading', 'action', 'character', 'transition', 'action']);
    expect(layout(body).pages[0].map(({ kind, col, row }) => [kind, col, row])).toEqual([
      ['heading', 0, 0], ['action', 0, 2], ['character', 25, 4], ['parenthetical', 16, 5], ['dialogue', 10, 6],
      ['transition', 53, 8], ['action', 0, 10], ['action', 0, 11],
    ]);
    expect(scriptChecks([{ id: 's', body }]).voices).toEqual([{ cue: 'ROBIN', turns: 1, words: 5, longest: 5 }]);
    expect(scriptBlocks('.AN HOUR LATER\n\n@McBRIDE\nWait.')[1].elements[0].text).toBe('McBRIDE');
  });
  it('flows scenes together, keeps headings and short speeches off the last line', () => {
    expect(layout('').pages).toEqual([]);
    expect(layout(opening, opening).pages).toHaveLength(1);
    const across = layout('Snow.\n'.repeat(50), opening);
    expect(across.pages[1][0].text).toBe('INT. TOY STORE - NIGHT');
    const cue = layout('Snow.\n'.repeat(51) + '\nROBIN\n(low)\nHo.');
    expect(cue.pages[1][0].text).toBe('ROBIN');
    expect(cue.pages[1].at(-1)?.text).toBe('Ho.');
  });
  it('keeps location with the following material at every possible break', () => {
    for (let i = 1; i <= SCRIPT_ROWS; i++) {
      for (const scene of [
        'One.\nTwo.\nThree.',
        'DOCTOR\n(low)\n' + 'on and on '.repeat(67).trim() + '.',
        'DOCTOR\n(low)\nNo.\n(under the door)\nI can see your shoes.',
      ]) {
        const sheet = layout('Light.\n'.repeat(i), 'INT. LAB - DAY\n\n' + scene);
        for (const page of sheet.pages) {
          expect(page.length).toBeGreaterThan(0);
          expect(page.at(-1)!.row).toBeLessThan(SCRIPT_ROWS);
          expect(['heading', 'character', 'parenthetical']).not.toContain(page.at(-1)!.kind);
          if (page.at(-1)!.kind === 'more') expect(page.at(-2)!.kind).toBe('dialogue');
        }
      }
    }
  });
  it('continues a long speech with the same cue and loses no spoken text', () => {
    const speech = 'I counted every one of them. '.repeat(141).trim();
    const { pages } = layout('EXT. STATION - DAY\n\nROBIN (V.O.)\n' + speech);
    expect(pages.length).toBeGreaterThan(2);
    for (const [i, page] of pages.entries()) {
      expect(page.at(-1)!.row).toBeLessThan(SCRIPT_ROWS);
      if (i) expect(page[0].text).toBe("ROBIN (V.O.) (CONT'D)");
      if (i < pages.length - 1) expect(page.at(-1)?.text).toBe('(MORE)');
    }
    expect(pages.flat().filter((l) => l.kind === 'dialogue').map((l) => l.text).join(' ')).toBe(speech);
  });
  it('counts real sheets, including exactly full pages, with no padding', () => {
    for (const target of [1, 5, 10, 90, 100, 120, 180]) {
      const full = layout('Snow.\n'.repeat(target * SCRIPT_ROWS));
      expect(scriptLength(full, target)).toMatchObject({ pages: target, delta: 0, remaining: 0 });
    }
    expect(() => wrapCells('a', 0)).toThrow('cells');
    expect(wrapCells('a'.repeat(147), 35).join('')).toBe('a'.repeat(147));
  });
  it('breaks oversized compounds at existing hyphens and keeps normal words intact', () => {
    const words = 'not finish-at-five-and-find-yourself-there-at-nine hours.';
    const dialogue = layout('JO\n' + words).pages[0].filter((r) => r.kind === 'dialogue');
    expect(dialogue.map((r) => r.text)).toEqual(['not finish-at-five-and-find-', 'yourself-there-at-nine hours.']);
    expect(wrapCells('In a walk-up', 9)).toEqual(['In a', 'walk-up']);
    expect(wrapCells('A a--bcccc', 6)).toEqual(['A', 'a--bcc', 'cc']);
    for (const width of [1, 2, 4, 10, 20, 35, 60]) {
      const unspaced = '中-🚪-'.repeat(50) + 'x'.repeat(200);
      const lines = wrapCells(unspaced, width);
      expect(lines.join('')).toBe(unspaced);
      expect(lines.every((s) => Array.from(s).length <= width && s.length > 0)).toBe(true);
    }
  });
  it('keeps a printed notice out of the cast, performance notes and dialogue count', () => {
    const copy = 'ANNUAL COUNTY FAIR\nGATES OPEN 10:00 AM\nRAIN OR SHINE.';
    const body = 'INT. TRAIN - NIGHT\n\nBeside her, a poster:\n\n' + copy + '\n\nJO\nWe missed it.';
    const check = scriptChecks([{ id: 's01', body }]);
    expect(check.voices).toEqual([{ cue: 'JO', turns: 1, words: 3, longest: 3 }]);
    expect(check.dialogueWords).toBe(3);
    expect(check.notes).toEqual([]);
    expect(layout(body).pages[0].slice(2, 5).map((r) => [r.kind, r.col])).toEqual(Array(3).fill(['action', 0]));
    const marked = fountainScene(body);
    expect(marked).toBe(body.replace(copy, '!' + copy));
    expect(fountainScene(marked)).toBe(marked);
    expect(fountainScene(body.replaceAll('\n', '\r\n'))).toBe(marked.replaceAll('\n', '\r\n'));
    expect(scriptBlocks(marked)).toEqual(scriptBlocks(body));
    expect(layout(marked)).toEqual(layout(body));
  });
  it.each(['JO\nKEEP OUT.', '@JO HART\nKEEP OUT.', 'JO HART (V.O.)\nKEEP OUT.', 'JO HART\n(LOUDLY)\nKEEP OUT.', 'JO HART\nKeep out.'])(
    'keeps explicit or spoken cues after text on a screen (%s)', (speech) => {
      const body = 'On the screen:\n\n' + speech;
      expect(scriptBlocks(body)[1].elements[0].kind).toBe('character');
      expect(fountainScene(body)).toBe(body);
    });
  it('recognises mistyped speaker labels but allows signs and inserts', () => {
    const test = 'INT. ARCHIVE - DAY\n\nROBIN:\nHello.\n\nSTAFF (V.O.): Hello.\n\nON SCREEN: SOLD.\n\nINSERT: A note.';
    const checks = scriptChecks([{ id: 's', body: test }]);
    expect(checks.notes.map((n) => n.quote)).toEqual(['ROBIN:', 'STAFF (V.O.): Hello.']);
  });
  it('respects forced action and asks about repeated cues only when there is no intervening business', () => {
    const body = 'INT. STUDIO - DAY\n\n!RUTH: NOT AVAILABLE\n\nRUTH\nFirst.\n\nRUTH\nSecond.\n\nA light blinks.\n\nRUTH\nThird.';
    expect(scriptChecks([{ id: 's1', body }]).notes).toMatchObject([{ kind: 'rhythm', quote: 'RUTH', line: 8 }]);
    expect(wrapCells('Cafe\u0301', 4)).toEqual(['Café']);
  });
  it('flags exposition and interchangeable lines without punishing every short reply', () => {
    const test = 'EXT. STOP - NIGHT\n\nTOM\nAs you know, I built that thing.\n\nROBIN\nAs you know, I built that thing.';
    const result = scriptChecks([{ id: 's', body: test + '\n\n' + ('TOM\nNo.\n\nROBIN\nYes.\n\n').repeat(4) }]);
    expect(result.notes.map((n) => n.kind)).toEqual(['exposition', 'exposition', 'voice', 'rhythm']);
    expect(scriptChecks([{ id: 'x', body: 'ROBIN: There he goes.' }]).notes[0].kind).toBe('format');
  });
});

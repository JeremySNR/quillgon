import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { makeReadingPanel, saveReadingPanel, scoreReadingPanel } from '../src/index.js';

const pages = [
  { heading: 'First', original: 'Wind.', revision: 'Water.', contextBefore: 'It began.' },
  { heading: 'Second', original: 'Leaves.', revision: 'Rivers.', contextAfter: 'It ended. <script>alert(1)</script>' },
];

describe('a private reader panel', () => {
  it('counterbalances complete sequences, hides the key and escapes manuscript text', () => {
    const panel = makeReadingPanel(pages);
    expect(panel).toHaveLength(5);
    expect([2, 3]).toContain(panel.filter((r) => r.revision === 'A').length);
    expect(new Set(panel.map((r) => r.reader)).size).toBe(5);
    for (const item of panel) {
      const a = item.html.split('<details id="b"')[0];
      expect(a.includes('Water.')).toBe(item.revision === 'A');
      expect(a.includes('Rivers.')).toBe(item.revision === 'A');
      expect(a).toContain('It began.');
      expect(item.html).not.toContain('<script>alert');
      expect(item.html).not.toMatch(/original|revision|criteria\.json|key\.json|https?:\/\//i);
    }
  });

  it('requires complete, independently coded responses and never counts a duplicate', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'blind-')), 'panel');
    saveReadingPanel(dir, pages, ['Private criteria']);
    expect(() => saveReadingPanel(dir, pages, [])).toThrow();
    const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name + '.json'), 'utf8'));
    const write = (name: string, data: unknown) => fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(data));
    const key = read('private/key');
    const coding = read('private/coding');
    expect(scoreReadingPanel(dir)).toMatchObject({ responses: 0, decision: 'pending' });
    for (let i = 0; i < key.length; i++) {
      const { reader, revision } = key[i];
      write(`responses/${i}`, { reader, preference: i < 4 ? revision : 'tie', why: 'the river', protect: 'wind', attention: 'trees', problems: 'none' });
      coding[reader] = { noticed: i < 3, seriousNewError: false };
    }
    expect(scoreReadingPanel(dir)).toMatchObject({ coded: 0, decision: 'pending' });
    write('private/coding', coding);
    expect(scoreReadingPanel(dir)).toMatchObject({ preferred: 4, noticed: 3, ties: 1, decision: 'advance' });
    coding[key[0].reader].noticed = false;
    write('private/coding', coding);
    expect(scoreReadingPanel(dir).decision).toBe('review');
    coding[key[0].reader].seriousNewError = true;
    write('private/coding', coding);
    expect(scoreReadingPanel(dir).decision).toBe('stop');
    write('responses/copy', read('responses/0'));
    expect(() => scoreReadingPanel(dir)).toThrow('duplicate');
  });
});

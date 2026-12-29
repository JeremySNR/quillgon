import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { loadProject, makeReadingPanel, wholeWorkPair, saveReadingPanel, saveWholeBookPanel, scoreReadingPanel } from '../src/index.js';
import { FIXTURE } from './helpers.js';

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

  it('uses each whole book’s chapter order, omits planning data and never drops a final chapter', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'whole-read-'));
    const dir = path.join(parent, 'test');
    try {
      const { project: before } = loadProject(FIXTURE);
      const after = structuredClone(before);
      const [first, second] = after.structure.acts[0].chapters;
      first.scenes.push(...second.scenes);
      after.structure.acts[0].chapters.splice(1, 1);
      after.scenes.get('s01')!.prose!.body = 'New beginning. </details><script>disclose()</script>';
      after.scenes.get('s12')!.prose!.body = 'New final page.';
      after.book.title = 'Private experiment';
      first.title = 'Secret chapter heading';
      saveWholeBookPanel(dir, before, after, ['Unprompted change in character']);
      const key = JSON.parse(fs.readFileSync(path.join(dir, 'private/key.json'), 'utf8'));
      const criteria = JSON.parse(fs.readFileSync(path.join(dir, 'private/criteria.json'), 'utf8'));
      expect(criteria.objectives).toEqual(['Unprompted change in character']);
      expect(key).toHaveLength(5);
      for (let i = 0; i < 5; i++) {
        const file = fs.readFileSync(path.join(dir, 'readers', `reader-${i + 1}.html`), 'utf8');
        const [sideA, sideB] = file.split('<details id="b"');
        const [edited, original] = key[i].revision === 'A' ? [sideA, sideB] : [sideB, sideA];
        expect(edited).toContain('New beginning. &lt;/details&gt;&lt;script&gt;');
        expect(edited).toContain('New final page.');
        expect(edited).toContain('Chapter 5');
        expect(edited).not.toContain('Chapter 6');
        expect(original).toContain('The bus left Mara');
        expect(original).toContain('Chapter 6');
        expect(original).not.toContain('New final page.');
        expect(file).not.toMatch(/Private experiment|Secret chapter heading|Unprompted change|<script>disclose|generated_from|last_extracted/);
      }
      expect(scoreReadingPanel(dir)).toMatchObject({ responses: 0, decision: 'pending' });
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  });

  it('rejects identical, incomplete and repeated pages before creating a panel', () => {
    const { project } = loadProject(FIXTURE);
    const other = structuredClone(project);
    const dir = path.join(os.tmpdir(), 'whole-read-invalid-' + process.pid);
    const save = () => saveWholeBookPanel(dir, project, other, []);
    expect(save).toThrow('identical');
    other.scenes.get('s12')!.prose!.body = '  ';
    expect(save).toThrow('Missing prose for s12');
    other.structure.acts[0].chapters[0].scenes.push('s01');
    expect(save).toThrow('appears twice');
    other.structure.acts[0].chapters[0].scenes = [];
    expect(save).toThrow('empty chapter');
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('uses the script typesetter in the private ballot and gives the judge every page without labels', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'script-read-'));
    const dir = path.join(parent, 'pair');
    try {
      const before = loadProject(FIXTURE).project;
      before.book.kind = 'screenplay';
      before.book.title = 'Hidden title';
      for (const [id, scene] of before.scenes) {
        scene.prose!.body = 'INT. HALL - NIGHT\n\nA shoe falls ' + id + '.\n\nMARIE\nYours?';
      }
      const after = structuredClone(before);
      after.scenes.get('s12')!.prose!.body += '\n\nRINA\nIt was once.\n\n</pre><script>alert(2)</script>';
      const pair = wholeWorkPair(before, after);
      expect(pair.a).not.toMatch(/Hidden title|Chapter |It was once/);
      expect(pair.b).toContain('Page 2');
      expect(pair.b).toContain(' '.repeat(25) + 'MARIE\n' + ' '.repeat(10) + 'Yours?');
      expect(pair.b).toContain('It was once.');
      saveWholeBookPanel(dir, before, after, []);
      const file = fs.readFileSync(path.join(dir, 'readers/reader-1.html'), 'utf8');
      expect(file).toContain('<pre>');
      expect(file).not.toContain('</pre><script>alert');
      expect(file).toContain('It was once.');
      expect(file).toContain('Neither holds my interest');
      const next = fs.readFileSync(path.join(dir, 'recall/reader-1.html'), 'utf8');
      expect(next).not.toMatch(/MARIE|Yours|It was once|Hidden title|https?:/);
      after.book.kind = 'novel';
      expect(() => wholeWorkPair(before, after)).toThrow(/same form/);
      before.book.kind = 'memoir';
      expect(() => wholeWorkPair(before, after)).toThrow(/fiction/);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  });

  it('counts rejection and later recommendations separately and rejects duplicate or unmatched recall', () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'recall-'));
    const dir = path.join(parent, 'panel');
    try {
      saveReadingPanel(dir, pages, []);
      const [{ reader, revision }] = JSON.parse(fs.readFileSync(path.join(dir, 'private/key.json'), 'utf8'));
      const write = (name: string, value: unknown) => fs.writeFileSync(path.join(dir, 'responses', name + '.json'), JSON.stringify(value));
      const later = { reader, phase: 'recall', memory: 'Two voices on the water', recommend: revision };
      write('later', later);
      expect(() => scoreReadingPanel(dir)).toThrow(/missing/);
      write('now', { reader, preference: 'neither', why: 'Both lost me', protect: 'Wind', attention: 'Leaves', problems: 'None' });
      expect(scoreReadingPanel(dir)).toMatchObject({ preferred: 0, original: 0, ties: 0, neither: 1, responses: 1, recalls: 1, recommended: { revision: 1 } });
      write('copy', later);
      expect(() => scoreReadingPanel(dir)).toThrow(/duplicate/);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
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

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHARACTER_NOTE, GraphStore } from '@quillgon/core';
import { copyFixture } from '../../core/test/helpers.js';
import { parseArgs } from '../src/args.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const main = path.resolve(here, '../src/main.ts');

describe('argument parsing', () => {
  it('boolean flags never swallow the next argument', () => {
    expect(parseArgs(['write', '--yes', 's01'])).toEqual({ flags: { yes: true }, args: ['write', 's01'] });
    expect(parseArgs(['init', 'book', '--offline', '--title', 'The Book'])).toEqual({ flags: { offline: true, title: 'The Book' }, args: ['init', 'book'] });
  });
  it('takes values after = or as the next argument, and stops at --', () => {
    expect(parseArgs(['export', '--format=epub', '--dir', 'x'])).toEqual({ flags: { format: 'epub', dir: 'x' }, args: ['export'] });
    expect(parseArgs(['read', '--outline=false'])).toEqual({ flags: { outline: false }, args: ['read'] });
    expect(parseArgs(['spark', '--', '--not-a-flag'])).toEqual({ flags: {}, args: ['spark', '--not-a-flag'] });
  });
});

async function book() {
  const dir = copyFixture();
  const s = GraphStore.open(dir, { memoryIndex: true });
  await s.repo.init();
  await s.checkpoint('Fixture');
  s.close();
  return dir;
}

function cli(dir: string, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', main, ...args, '--dir', dir], {
    encoding: 'utf8',
    input: '', // no terminal: stdin is a pipe
    env: { ...process.env, QUILLGON_OFFLINE: '1', HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'ql-home-')), FORCE_COLOR: '0', ...env },
    timeout: 120_000,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const commits = (dir: string) => spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim();

describe('quillgon CLI', () => {
  it('offers one optional, editable note for fresh short stories', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-cli-')), 'Ice');
    const init = ['init', dir, '--offline', '--title', 'Ice', '--premise', 'The river freezes.', '--adaptive'];
    expect(cli(dir, [...init, '--character-note', '--form', 'novel']).code).not.toBe(0);
    expect(fs.existsSync(dir)).toBe(false);
    const created = cli(dir, [...init, '--form', 'story', '--character-note']);
    expect(created.code, created.out).toBe(0);
    const run = (...args: string[]) => cli(dir, ['adaptive', ...args, '--json']);
    expect(JSON.parse(run('status').out).settings.story_note).toBe(CHARACTER_NOTE);
    expect(run('draft', '--yes', '--story-note', 'Another').code).not.toBe(0);
    expect(run('on', '--character-note', '--story-note', 'Another').code).not.toBe(0);
    expect(run('on', '--story-note', 'Keep the ice offstage.').code).toBe(0);
    expect(JSON.parse(run('status').out).settings.story_note).toBe('Keep the ice offstage.');
    expect(run('on', '--story-note=').code).toBe(0);
    expect(JSON.parse(run('status').out).settings.story_note).toBeUndefined();
  }, 120_000);

  it('can draft a direct novella without a word target and resume safely', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'direct-cli-')), 'Birds');
    const init = ['init', dir, '--offline', '--title', 'Birds', '--premise', 'Two rival sisters retire.', '--adaptive', '--form', 'novella'];
    expect(cli(dir, [...init, '--word-target']).code).not.toBe(0);
    expect(fs.existsSync(dir)).toBe(false);
    const created = cli(dir, init);
    expect(created.code, created.out).toBe(0);
    const run = (...args: string[]) => cli(dir, ['adaptive', ...args, '--json']);
    expect(run('draft').code).not.toBe(0);
    expect(run('on', '--word-target').code).not.toBe(0);
    const draft = run('draft', '--yes');
    expect(draft.code, draft.out).toBe(0);
    expect(JSON.parse(draft.out)).toMatchObject({ form: 'novella', chapters: 2, complete: true });
    const saved = commits(dir);
    expect(JSON.parse(run('draft', '--yes').out)).toMatchObject({ written: 0, complete: true });
    expect(commits(dir)).toEqual(saved);
    const status = JSON.parse(run('status').out);
    expect(status.settings).toMatchObject({ form: 'novella', length: false });
    expect(status.checkpoint).toMatch(/^before-adaptive-/);
    expect(run('on', '--form', 'planned').code).not.toBe(0);
    expect(run('another').code).not.toBe(0);
    const fork = run('another', '--yes');
    expect(fork.code, fork.out).toBe(0);
    expect(JSON.parse(fork.out)).toMatchObject({ from: 'main', name: expect.stringMatching(/^version-/) });
    expect(JSON.parse(run('status').out).started).toBe(false);
    expect(run('off').code).toBe(0);
  }, 120_000);

  it('lists a full saved version and opens it as a new draft while retaining the adaptive branch', async () => {
    const dir = await book();
    const run = (...args: string[]) => {
      const result = cli(dir, [...args, '--json']);
      expect(result.code, result.out).toBe(0);
      return JSON.parse(result.out);
    };
    const { checkpoint } = run('adaptive', 'on', '--budget', '0');
    const history = run('log');
    expect(checkpoint).toBe('before-adaptive-' + history[1].hash.slice(0, 10));
    const copy = run('adaptive', 'continue', history[1].hash, '--yes');
    const store = GraphStore.open(dir, { noIndex: true });
    try {
      expect(await store.repo.currentBranch()).toBe(copy.name);
      expect(store.book.adaptive).toBeUndefined();
      await store.openWhatIf(copy.from);
      expect(store.book.adaptive?.enabled).toBe(true);
      expect(await store.repo.head()).toBe(history[0].hash);
    } finally { store.close(); }
  }, 90_000);
  it('prepares a choice, revises an alternative, then saves it only after review', async () => {
    const dir = await book();
    const read = (...args: string[]) => {
      const result = cli(dir, [...args, '--json']);
      expect(result.code, result.out).toBe(0);
      return JSON.parse(result.out);
    };
    expect(read('prepare', 'suggest').reading.links).toHaveLength(1);
    expect(read('prepare', 'use').links[0].earlier).toBe('s01');
    const count = Number(commits(dir));
    expect(read('reshape', 'plan', '--scenes', '1', '--no-polish').options).toMatchObject({ maxScenes: 1, polish: false });
    const preview = read('reshape', 'preview').preview;
    const revised = read('reshape', 'preview', '--from', 'new-afterword', '--notes', 'Look across the bay.').preview;
    expect(revised.id).not.toEqual(preview.id);
    expect(revised.from).toBe('new-afterword');
    expect(read('reshape', 'compare').preview.readings).toHaveLength(2);
    expect(cli(dir, ['reshape', 'accept', '--yes']).code).toBe(1);
    expect(Number(commits(dir))).toBe(count);
    expect(read('reshape', 'accept', '--yes', '--acknowledge').order.at(-1)).toBe('new-afterword');
    expect(Number(commits(dir))).toBe(count + 1);
  }, 120_000);

  it('creates, resumes and exports an offline screenplay without running the book pipeline', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'script-cli-'));
    const dir = path.join(home, 'screenplay');
    const file = path.join(home, 'idea.txt');
    fs.writeFileSync(file, 'An office messenger with a secret must deliver the last package.');
    expect(cli(dir, ['init', '--character-led', dir, '--screenplay', '--title', 'Overnight', '--brief', file, '--offline', '--pages', '5', '--two-takes']).code).toBe(0);
    expect(fs.readFileSync(path.join(dir, 'book.yaml'), 'utf8')).toContain('character_led: true');
    expect(cli(dir, ['screenplay', 'write', '--quiet'])).toMatchObject({ code: 0, out: expect.stringContaining('5 / 5 script pages') });
    const saved = commits(dir);
    const report = cli(dir, ['screenplay', 'write', '--json']);
    expect(JSON.parse(report.out)).toMatchObject({ pages: 5, complete: true, delta: 0, missing: 0 });
    expect(commits(dir)).toBe(saved);
    expect(cli(dir, ['screenplay', 'write', '--polish'])).toMatchObject({ code: 1, out: expect.stringContaining('--yes') });
    const auto = cli(dir, ['screenplay', 'write', '--polish', '--yes', '--json']);
    expect(JSON.parse(auto.out)).toMatchObject({ pages: 5, complete: true, coverage: { stale: false } });
    const rehearsal = cli(dir, ['screenplay', 'rehearse', 's001', '--json']);
    expect(JSON.parse(rehearsal.out)).toMatchObject({ applied: false, rehearsal: { changes: 0 } });
    expect(cli(dir, ['screenplay', 'read']).out).toContain('placeholder scenes');
    expect(cli(dir, ['screenplay', 'polish'])).toMatchObject({ code: 1, out: expect.stringContaining('--yes') });
    expect(cli(dir, ['screenplay', 'polish', '--yes']).code).toBe(0);
    expect(cli(dir, ['export']).out).toContain('Overnight.pdf');
    expect(fs.readFileSync(path.join(dir, 'export', 'Overnight.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
    expect(cli(dir, ['export', '--format', 'docx']).code).toBe(1);
  }, 120_000);

  it('validates and reports status', async () => {
    const dir = await book();
    expect(cli(dir, ['validate'])).toMatchObject({ code: 0 });
    const status = cli(dir, ['status']);
    expect(status.code).toBe(0);
    expect(status.out).toMatch(/12/);
  });

  it('lists and stages the final lines locally before reading a shorter ending', async () => {
    const dir = await book();
    const read = (...args: string[]) => {
      const result = cli(dir, ['reshape', ...args, '--json']);
      expect(result.code, result.out).toBe(0);
      return JSON.parse(result.out);
    };
    const count = Number(commits(dir));
    const menu = read('endings');
    const choice = menu.choices[0];
    expect(read('stop', choice.id, '--outcome', 'Mara stays.')).toMatchObject({ spent: 0, ending: { id: choice.id } });
    const { preview } = read('preview');
    expect(preview.pages[0].after.prose).toBe(menu.text.slice(0, choice.stop));
    expect(read('discard', '--yes')).toEqual({ discarded: true });
    expect(Number(commits(dir))).toBe(count);
  }, 90_000);

  it('compares two complete projects locally without creating a working copy or an editorial letter', () => {
    const first = copyFixture();
    const second = copyFixture();
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-panel-'));
    try {
      const prose = path.join(second, 'scenes/s12/prose.md');
      fs.appendFileSync(prose, '\n\nAnother last line.\n');
      const dest = path.join(parent, 'read');
      const out = cli(first, ['edit', 'panel', '--against', second, '--out', dest, '--focus', 'Did the ending work?', '--json']);
      expect(out.code, out.out).toBe(0);
      expect(JSON.parse(out.out)).toEqual({ dir: dest });
      expect(fs.readdirSync(path.join(dest, 'readers'))).toHaveLength(5);
      expect(fs.readFileSync(path.join(dest, 'private/criteria.json'), 'utf8')).toContain('Did the ending work?');
      expect(JSON.parse(cli(first, ['edit', 'score', dest]).out)).toMatchObject({ responses: 0, decision: 'pending' });
      for (const p of [first, second]) expect(fs.existsSync(path.join(p, '.engine'))).toBe(false);
      expect(cli(first, ['edit', 'panel', '--against', first, '--out', path.join(parent, 'same')]).code).toBe(1);
    } finally {
      for (const dir of [first, second, parent]) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps generated scene notes optional and refuses ambiguous editorial work', async () => {
    const dir = await book();
    const before = commits(dir);
    const suggestion = cli(dir, ['compose', 'suggest', '--json']);
    expect(suggestion.code, suggestion.out).toBe(0);
    const notes = JSON.parse(suggestion.out);
    expect(notes.notes).toHaveLength(12);
    expect(commits(dir)).toBe(before);
    expect(cli(dir, ['compose', 'use'])).toMatchObject({ code: 0 });
    const saved = GraphStore.open(dir, { memoryIndex: true });
    try {
      expect(saved.book.writing.composition).toEqual(notes);
      expect(saved.book.writing.use_composition).toBe(true);
      expect(cli(dir, ['compose', 'off'])).toMatchObject({ code: 0 });
      saved.reload();
      expect(saved.book.writing.use_composition).toBe(false);
      expect(saved.book.writing.composition).toEqual(notes);
    } finally { saved.close(); }
    const conflict = cli(dir, ['edit', 'plan', '--relationships', '--resistance']);
    expect(conflict.code).toBe(1);
    expect(conflict.out).toMatch(/one editorial pass/);
    const plan = cli(dir, ['edit', 'plan', '--resistance', '--focus', 'Can he afford the fare?', '--json']);
    expect(plan.code, plan.out).toBe(0);
    expect(JSON.parse(plan.out).options).toMatchObject({ pass: 'resistance', focus: 'Can he afford the fare?' });
  });

  it('a piped run never accepts a change on its own; --yes does', async () => {
    const dir = await book();
    // A scripted $EDITOR: Mara no longer knows who holds the debts at the end of s04.
    const editor = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ql-ed-')), 'edit.mjs');
    fs.writeFileSync(editor, "import fs from 'node:fs';\nconst f = process.argv[2];\nfs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('\\n').filter((l) => !l.includes('eliza-holds-debts')).join('\\n'));\n");
    const env = { EDITOR: `"${process.execPath}" "${editor}"`, VISUAL: '' };
    const before = commits(dir);

    const piped = cli(dir, ['change', 'state:mara@s04'], env);
    expect(piped.code).toBe(1);
    expect(piped.out).toMatch(/needs an answer.*--yes/s);
    expect(commits(dir)).toBe(before);
    expect(fs.existsSync(path.join(dir, '.engine', 'ripple'))).toBe(false);

    fs.rmSync(path.join(dir, 'characters'), { recursive: true });
    spawnSync('git', ['checkout', '--', '.'], { cwd: dir });
    const yes = cli(dir, ['change', 'state:mara@s04', '--yes'], env);
    expect(yes.code, yes.out).toBe(0);
    const log = spawnSync('git', ['log', '--format=%s'], { cwd: dir, encoding: 'utf8' }).stdout;
    expect(log).toMatch(/^Ripple round 1:/m);
  });
});

describe('quillgon serve', () => {
  it('--port 0 picks a free port (the desktop shell relies on it)', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', main, 'serve', '--port', '0'], { env: { ...process.env, FORCE_COLOR: '0', QUILLGON_OFFLINE: '1' } });
    try {
      const port = await new Promise<number>((resolve, reject) => {
        let out = '';
        child.stdout.on('data', (d) => {
          out += d;
          const m = out.match(/127\.0\.0\.1:(\d+)/);
          if (m) resolve(Number(m[1]));
        });
        child.on('exit', (code) => reject(new Error(`exited ${code}: ${out}`)));
      });
      expect(port).toBeGreaterThan(0);
      expect(port).not.toBe(4317);
    } finally {
      child.kill();
    }
  });
});

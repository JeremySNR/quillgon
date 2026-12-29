/** Exercise the real renderer, server, job queue and git. No personal projects or keys. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { chromePath } from './browser.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-adaptive-'));
Object.assign(process.env, { HOME: home, QUILLGON_HOME: path.join(home, 'settings'), QUILLGON_OFFLINE: '1' });
delete process.env.OPENAI_API_KEY;
const { NovelServer } = await import('@quillgon/server');
const { initProject, loadProject, saveWholeBookPanel, scoreReadingPanel } = await import('@quillgon/core');
const server = new NovelServer({ staticDir: path.resolve('apps/desktop/dist') });
const base = 'http://127.0.0.1:' + await server.listen(0);
const api = async (p: string) => (await fetch(base + '/api' + p, { headers: { 'x-quillgon-token': server.token } })).json() as Promise<any>;
const shots = process.argv[2];
const browser = await chromium.launch({ executablePath: chromePath() });
const page = await browser.newPage({ viewport: { width: 1390, height: 1030 } });
page.setDefaultTimeout(16000);
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) errors.push(r.status() + ' ' + r.url()); });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const capture = async (name: string) => {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  if (shots) await page.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
};
const settings = async () => {
  await page.goto(base + '/#/settings/adaptive');
  await page.locator('.adaptive').waitFor();
};
const enable = async () => {
  await button('Adaptive').click();
  const budget = page.getByLabel('Allowance for extra calls (USD)', { exact: true });
  await budget.fill('-1');
  assert(await button('Save version and enable').isDisabled());
  await budget.fill('1.25');
  await button('Save version and enable').click();
  await page.getByText(/Find the version before this experiment/).waitFor();
  const status = await api('/adaptive');
  assert(status.settings.enabled && status.settings.budget_usd === 1.25 && status.spent === 0);
  assert.match(status.checkpoint, /^before-adaptive-/);
};
const open = async (kind: 'novel' | 'screenplay' | 'memoir') => {
  const dir = path.join(home, kind);
  const book = await initProject(dir, { title: 'The New Owner', kind, offline: true, target_words: 9300,
    ...(kind === 'screenplay' ? { premise: 'Two dancers close a hall for the last time.', screenplay: { pages: 6 } } : {}) });
  book.close();
  await page.goto('about:blank');
  server.open(dir);
  await settings();
  assert.equal((await api('/adaptive')).settings.enabled, false);
};
try {
  await open('novel');
  await enable();
  await page.getByLabel('Story idea', { exact: true }).fill('A baker must teach her oldest rival how to open her shop.');
  await button('Draft from brief').click();
  await button('Start writing').click();
  await button('Open the draft').waitFor({ timeout: 60000 });
  const finished = await api('/project');
  assert(finished.totals.words > 0 && finished.book.stage === 'complete');
  assert((await api('/adaptive')).decisions.some((d: any) => d.step === 'sequence'));
  await capture('writing');
  await button('Browse versions').click();
  await page.locator('.timeline-commit').filter({ hasText: 'Set adaptive writing options' }).click();
  await page.locator('.card-head h3').filter({ hasText: 'Set adaptive writing options' }).waitFor();
  await capture('history');
  await button('Continue from here').click();
  await button('Open new what-if').click();
  const versions = page.locator('.topbar button[aria-haspopup="menu"]').filter({ hasText: /^version-/ });
  await versions.waitFor();
  const earlier = await api('/project');
  assert.equal(earlier.totals.words, 0);
  assert(earlier.branches.all.includes('main'));
  await versions.click();
  await page.getByRole('menuitem', { name: 'Main version', exact: true }).click();
  await page.locator('.topbar button[aria-haspopup="menu"]').filter({ hasText: 'Main version' }).waitFor();
  assert.equal((await api('/project')).totals.words, finished.totals.words);
  await settings();
  await button('Standard').click();
  await button('Use standard writing').click();
  await page.getByText(/Switch to Adaptive to review/).waitFor();
  assert.equal((await api('/adaptive')).settings.enabled, false);
  assert.equal((await api('/project')).totals.words, finished.totals.words);
  await open('screenplay');
  await enable();
  await capture('screenplay');
  await button('Continue with the film brief').click();
  await button('Plan and write').click();
  await button('Review the draft').waitFor({ timeout: 45000 });
  const film = await api('/project');
  assert(film.film.complete && film.film.pages === 6);
  // A reading file must work without the desktop, a network or a saved session.
  const panel = path.join(home, 'panel');
  const before = loadProject(path.join(home, 'screenplay')).project;
  const after = structuredClone(before);
  [...after.scenes.values()].at(-1)!.prose!.body += '\n\nA light goes out.';
  saveWholeBookPanel(panel, before, after, []);
  const ballot = await browser.newPage({ acceptDownloads: true });
  ballot.on('pageerror', (e) => errors.push(e.message));
  await ballot.context().setOffline(true);
  const send = async (name: string) => {
    const downloaded = ballot.waitForEvent('download', { timeout: 6000 });
    await ballot.getByRole('button', { name: 'Download response' }).click();
    await (await downloaded).saveAs(path.join(panel, 'responses', name + '.json'));
  };
  await ballot.setContent(fs.readFileSync(path.join(panel, 'readers/reader-1.html'), 'utf8'));
  await ballot.getByRole('link', { name: 'Reading B' }).click();
  assert(await ballot.locator('#b pre').first().isVisible());
  for (const field of ['why', 'attention', 'protect', 'problems']) await ballot.locator('textarea[name=' + field + ']').fill('A test response');
  await ballot.locator('input[value="neither"]').check();
  await send('first');
  await ballot.setContent(fs.readFileSync(path.join(panel, 'recall/reader-1.html'), 'utf8'));
  await ballot.locator('textarea').fill('The turn in the last conversation.');
  await ballot.locator('select').selectOption('Neither');
  await send('later');
  assert.equal(scoreReadingPanel(panel).neither, 1);
  assert.equal(scoreReadingPanel(panel).recommended.neither, 1);
  await ballot.close();
  await open('memoir');
  await enable();
  assert.equal(await button('Draft from brief').count(), 0);
  assert.equal(await page.getByText('Try a different choice across two scenes').count(), 0);
  await page.setViewportSize({ width: 800, height: 850 });
  const overflow = await page.locator('.adaptive').evaluate((el) => el.scrollWidth - el.clientWidth);
  assert(overflow <= 2);
  await capture('memoir');
  assert.deepEqual(errors, []);
  console.log('Wrote a book and a six-page script. Reopened an earlier version, returned to the book and disabled the mode. Memoir kept its approval steps.');
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(0, 2600));
  await capture('failure');
  throw error;
} finally {
  await browser.close();
  server.close();
}

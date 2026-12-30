/** The desktop screenplay workflow in Chromium. No key, no live writing, no user project. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chromePath } from './browser.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv[2];
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quillgon-film-'));
Object.assign(process.env, { HOME: home, QUILLGON_HOME: path.join(home, '.quillgon'), QUILLGON_OFFLINE: '1' });
delete process.env.OPENAI_API_KEY;
const { NovelServer } = await import('@quillgon/server');
const server = new NovelServer({ staticDir: path.resolve(root, 'apps/desktop/dist') });
const base = 'http://127.0.0.1:' + await server.listen(0);
const browser = await chromium.launch({ executablePath: chromePath() });
const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
page.setDefaultTimeout(12000);
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => {
  if (!r.ok() && r.status() >= 400 && r.url().includes('/api/')) errors.push(new URL(r.url()).pathname + ' ' + r.status());
});
const screen = async (name: string) => {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  if (shots) await page.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
};
const button = (name: string) => page.getByRole('button', { name, exact: true });
const label = (name: string) => page.getByLabel(name, { exact: true });
const goto = async (name: string) => page.locator('.sidebar .nav-item[title="' + name + '"]').click();
const create = async (title: string, brief: string) => {
  await page.getByRole('radio', { name: /A screenplay/ }).click();
  await label('Title').fill(title);
  await label('Genre').fill('Comedy drama');
  await label('Script pages').fill('181');
  assert.equal(await button('Create screenplay').isDisabled(), true);
  await label('Script pages').fill('5');
  await label('Film idea').fill(brief);
  await page.locator('summary').filter({ hasText: 'More options' }).click();
  await label('Where the AI comes from').selectOption('offline');
  await screen('welcome');
  await button('Create screenplay').click();
  await page.locator('.film-desk').waitFor();
  assert.equal(await page.locator('.film h1').textContent(), title);
  assert.equal(await label('Film idea').inputValue(), brief);
  assert.equal(await page.getByRole('button', { name: /^Sessions/ }).count(), 0);
};
const checkFit = async () => {
  const excess = await page.locator('.film').evaluate(async (el) => {
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getTiming().iterations === 1).map((a) => a.finished));
    return el.scrollWidth - el.clientWidth;
  });
  if (excess >= 3) console.error('Content outside film', await page.locator('.film').evaluate((el) => {
    const right = el.getBoundingClientRect().left + el.clientWidth - el.scrollLeft;
    return [el, ...el.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > right + 2 || e.scrollWidth > e.clientWidth + 2).slice(0, 14)
      .map((e) => [e.tagName, e.className, e.getBoundingClientRect().right, e.scrollWidth, e.clientWidth, e.scrollLeft]);
  }));
  assert(excess < 3, 'Viewport overflowed by ' + excess + 'px');
};
try {
  await page.goto(base);
  await create('Night Call', 'A driver and a dispatcher have one more delivery to make before the depot closes for good.');
  const story = page.getByRole('checkbox', { name: /Test the story before drafting/ });
  assert.equal(await story.isChecked(), true);
  await story.uncheck();
  await story.check();
  await label('Tone and dialogue').fill('A quiet, dry two-hander. Let them dodge the farewell.');
  await page.getByText('Title page, ending and constraints').click();
  await label('Written by').fill('A. Writer');
  const characterLed = page.getByRole('checkbox', { name: /Character-led writing/ });
  assert.equal(await characterLed.isChecked(), false);
  await characterLed.check();
  await page.getByRole('checkbox', { name: /Try two takes/ }).check();
  await button('Save brief').click();
  await page.getByText('Written by A. Writer', { exact: true }).waitFor();
  assert.equal(server.engine!.store.book.screenplay?.character_led, true);
  assert.equal(await characterLed.isChecked(), true);
  await page.getByText('Title page, ending and constraints').click();
  await screen('desk');
  // Exercise story evidence with a deterministic reader, all the way
  // through the desktop, file graph and read-only verification endpoint.
  const testAgents = server.engine!.agents;
  const keep = 'A parcel slides to the end of the belt.';
  testAgents.filmRead = async ({ scene }) => ({ edits: [], continuity: scene.turn, keep });
  testAgents.filmChallenge = async ({ scenes }) => ({
    risks: [{ kind: 'motive', quote: scenes.at(-1)!.turn, setup: scenes[1].id, decision: scenes.at(-1)!.id,
      question: 'What makes them stay for another delivery?' }], pace: [],
  });
  testAgents.filmDevelop = async ({ scenes }) => ({ facts: [], revisions: [
    { id: scenes[1].id, pressure: keep, turn: scenes[1].turn, unsaid: '', reason: 'Place the parcel.' },
  ], resolutions: [
    { id: 'q1', show: keep, consequence: 'They carry it home together.' },
  ] });
  testAgents.filmEvidence = async ({ checks }) => checks.map(({ id }) => ({
      id, verdict: 'shown', quote: id.endsWith('-setup') ? 'A parcel slides to the end of the belt.' : 'They carry it home together.',
      reason: 'The action is visible.',
    }));
  await button('Plan film').click();
  await button('Open scene plan').waitFor();
  await button('Open scene plan').click();
  await page.locator('.film-plan-row').nth(3).waitFor();
  await page.getByText('Story checks · 0 of 2 actions located').waitFor();
  await screen('plan');
  await page.locator('.film-scene-link').last().click();
  await page.locator('summary').filter({ hasText: 'What makes them stay for another delivery?' }).click();
  await label('Who sets this up?').selectOption('pat');
  await label('Who acts on it?').selectOption('kit');
  await page.getByRole('checkbox', { name: /Require physical action/ }).first().check();
  if (shots) await page.locator('.toast').first().waitFor({ state: 'hidden' });
  await button('Save scene plan').scrollIntoViewIfNeeded();
  await screen('decision');
  await page.setViewportSize({ width: 390, height: 910 });
  await label('Who sets this up?').scrollIntoViewIfNeeded();
  await checkFit();
  await page.setViewportSize({ width: 1440, height: 960 });
  await button('Save scene plan').click();
  await button('Save scene plan').waitFor({ state: 'hidden' });
  const decision = server.engine!.store.scene('s004').card.film!.story![0];
  assert.equal(decision.show_by, 'pat');
  assert.equal(decision.show_action, true);
  assert(!decision.consequence_action);
  assert.equal(decision.consequence_by, 'kit');
  console.log('Created a screenplay, set target, saved the brief and planned scenes.');
  await goto('Cast & voices');
  await label('Private stakes').fill('They need one last ride together.');
  await button('Save character').click();
  await button('Save character').waitFor({ state: 'hidden' });
  await screen('voices');
  await goto('Scene plan');
  await page.locator('.film-scene-link').first().click();
  await label('Pressure').fill('A delivery requires two signatures.');
  await button('Save scene plan').click();
  await button('Write scene').click();
  await page.locator('.film-paper').first().waitFor();
  await page.getByText('Draft notes', { exact: true }).click();
  await page.getByText('Both takes were identical.').waitFor();
  const discovery = page.getByText('Worth keeping', { exact: true });
  await discovery.waitFor();
  assert((await discovery.locator('..').innerText()).includes(keep));
  await discovery.scrollIntoViewIfNeeded();
  await screen('keep');
  await button('Fountain').click();
  const editor = label('Fountain scene');
  const line = 'Pat keeps the pink copy.';
  await editor.fill((await editor.inputValue()) + '\n\n' + line);
  await button('Lock').click();
  await button('Unlock').waitFor();
  assert(await editor.getAttribute('readonly') !== null);
  await discovery.waitFor({ state: 'hidden' });
  await button('Unlock').click();
  await label('Revision direction').fill('Keep the silence at the end.');
  await label('Revision length').selectOption('27');
  await button('Preview revision').click();
  const comparison = page.locator('.film-length-comparison');
  await comparison.waitFor();
  assert.match((await comparison.innerText()).replace(/\s+/g, ' '), /Script pages \d+ → \d+ of \d+/);
  await button('Keep original').click();
  await label('Revision length').selectOption('0');
  assert((await editor.inputValue()).includes(line));
  await button('Preview revision').click();
  await button('Apply revision').click();
  await page.locator('.film-paper').first().waitFor();
  await button('Fountain').click();
  assert(!(await editor.inputValue()).includes(line));
  await screen('editor');
  console.log('Edited a voice, drafted a scene, autosaved, locked it and compared two revisions.');
  await goto('Film desk');
  assert.equal(await characterLed.isChecked(), true);
  await button('Write remaining scenes').click();
  await button('Review the draft').waitFor({ timeout: 30000 });
  await button('View script').click();
  await label('Script page').waitFor();
  assert.equal(await label('Script page').locator('option').count(), 5);
  await button('Next page').click();
  await page.getByRole('article', { name: 'Script page 2' }).waitFor();
  await screen('pages');
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('article', { name: 'Script page 1' }).waitFor();
  for (const format of ['pdf', 'fdx', 'fountain']) {
    await label('Export format').selectOption(format);
    const [download] = await Promise.all([page.waitForEvent('download'), button('Export').click()]);
    assert.equal(download.suggestedFilename(), 'Night-Call.' + format);
    const out = path.join(shots || home, 'export.' + format);
    await download.saveAs(out);
    const body = fs.readFileSync(out, 'utf8');
    assert(body.startsWith({ pdf: '%PDF-', fdx: '<?xml', fountain: 'Title: Night Call' }[format]!));
    if (format !== 'pdf') assert(body.includes('A. Writer'));
  }
  console.log('Resumed the film, paged through five sheets and exported PDF, Fountain and FDX.');
  await goto('Scene plan');
  await page.getByText('Story checks · 2 of 2 actions located').click();
  await page.locator('.film-evidence q').nth(1).waitFor();
  const prose = server.engine!.store.scene('s002').prose!.body;
  const verified = page.waitForResponse((r) => r.url().includes('/api/film/s002/verify') && r.ok());
  await button('Recheck scene 2').click();
  await verified;
  await page.waitForFunction(() => !document.querySelector('.film-evidence .btn:disabled'));
  assert.equal(server.engine!.store.scene('s002').prose!.body, prose);
  if (shots) await page.locator('.toast').first().waitFor({ state: 'hidden' });
  const passage = page.locator('.film-passage details').first();
  await passage.locator('summary').click();
  assert.match(await passage.locator('pre').innerText(), /A parcel slides to the end of the belt\.[\s\S]*Which one\?/);
  await screen('story');
  await page.setViewportSize({ width: 390, height: 910 });
  await checkFit();
  await screen('story-mobile');
  await page.setViewportSize({ width: 1440, height: 960 });
  await goto('Table read');
  await button('Run table read').click();
  await page.getByText('Strongest moment').waitFor();
  await screen('reader');
  await page.getByText('Dialogue by character', { exact: true }).click();
  await page.locator('.film-role').first().click();
  const part = page.getByRole('dialog');
  await part.locator('.part').first().waitFor();
  assert.equal(await part.locator('.reply').count(), 0);
  await part.getByRole('checkbox', { name: /Show surrounding dialogue/ }).check();
  await part.locator('.reply').first().waitFor();
  await screen('character-lines');
  await button('Back to table read').click();
  await button('Hide the cues').click();
  await button('Reveal speaker').click();
  await button('Open scene').click();
  await page.locator('.film-workbench').waitFor();
  await goto('Scene plan');
  await button('Add scene').click();
  await label('Working title').waitFor();
  await button('Delete scene').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete scene' }).click();
  await page.locator('.film-plan-row').first().waitFor();
  assert.equal(await page.locator('.film-plan-row').count(), 4);
  await button('Move scene 1 down').click();
  await page.locator('.film-scene-link').first().getByText('Parcel 1.2').waitFor();
  await goto('Table read');
  await page.getByText('Script or brief changed since this read').waitFor();
  console.log('Read the draft, hid and revealed a cue, added, removed and moved scenes, invalidated the read.');
  await goto('Settings');
  await page.getByText('Where the AI comes from', { exact: true }).waitFor();
  await page.keyboard.press('Control+8');
  await goto('Your projects');
  await create('Second Shift', '');
  assert.equal(await characterLed.isChecked(), false);
  await label('Fountain script').setInputFiles(path.join(shots || home, 'export.fountain'));
  await label('Script page').waitFor();
  assert.equal(await label('Script page').locator('option').count(), 5);
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ['Film desk', 'Scene plan', 'Script pages', 'Table read', 'Cast & voices']) {
      await goto(name);
      await page.waitForFunction((name) => document.querySelector('.nav-item[aria-current="page"]')?.getAttribute('title') === name, name);
      await checkFit();
      await screen(name.toLowerCase().replaceAll(' ', '-') + '-' + width);
    }
  }
  assert.deepEqual(errors, []);
  console.log('Imported the screenplay and checked small viewports. No browser errors.');
} catch (e) {
  await screen('failure');
  console.error(e, errors);
  console.log((await page.locator('main, .welcome').first().innerText({ timeout: 1000 }).catch(() => '')).slice(0, 950));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}

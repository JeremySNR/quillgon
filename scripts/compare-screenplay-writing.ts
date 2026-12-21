/**
 * Paired workflow check. Each version starts from the same frozen idea and
 * develops its own plan. No network by default. Paid runs require an explicit
 * case and per-version budget. See docs/screenplays.md for interpretation.
 */
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const cases = [
  ['Comedy', 'Acting Manager', 'A supermarket manager who has pretended to be a trainee for a television show needs the real trainee to fire him before his wife reaches the till.'],
  ['Comedy', 'The Ordinary Member', 'An allotment society holds its disciplinary hearing in a prize marrow tent during a downpour. The accused is the only member who has read the constitution. Let the argument run long enough for an unexpected person to become its best advocate. Nobody leaves the tent.'],
  ['Quiet drama', 'The Shallows', 'Two sisters who swam this stretch of river every day as girls try to get their father into the water one last time.'],
  ['Quiet drama', 'Reserved', 'For twenty years a projectionist has left one seat empty at every screening. On her last Saturday there is a child sitting in it. Keep the camera in the booth for a sustained passage. Do not explain the tradition or confirm whether someone was expected.'],
  ['Romance', 'The Night Porter', 'On a hotel night shift, two people who have been pretending to be married for the residents start to disagree about how they met.'],
  ['Romance', 'After the Interval', 'Two former lovers play the front and back of a pantomime horse on the last night of the tour. One has accepted a job in another town. Neither is allowed to spoil the show. Let the audience in the theatre hear a different conversation from the one we hear.'],
  ['Suspense', 'The Wrong Shore', 'A rowing coach taking the last crew in before a storm sees her own launch coming downriver with no one aboard.'],
  ['Suspense', 'Dead Air', 'A woman in an empty concert hall is about to unlock the stage door. A sound from the auditorium changes her mind. Make the geography and the reason for her decision legible without spoken words, captions, messages or narration.'],
  ['Speculative fiction', 'Second Hand', 'A jeweller can remove one minute from a customer’s past but has to live through it first.'],
  ['Speculative fiction', 'In Plain Sight', 'A city casts the shadows of its citizens a day in advance. A street vendor sees two shadows at her pitch where there should be one. Keep the rule consistent, make the trouble funny before it gets frightening and leave the identity of one visitor open.'],
  ['Family adventure', 'The Big Lift', 'A boy who is afraid of heights convinces his grandmother to help him put a stranded whale back in the sky.'],
  ['Family adventure', 'Nine Lives Left', 'On an island with one bus and no bridge, three cousins mistake a retired magician’s carrier pigeon for a messenger in distress. Give the youngest a skill that the others overlook. Resolve the adventure before the last bus leaves and give the bird a safe landing.'],
] as const;

const { values } = parseArgs({ options: {
  out: { type: 'string' }, case: { type: 'string' }, live: { type: 'boolean' },
  'budget-per-film': { type: 'string' }, list: { type: 'boolean' },
} });
if (values.list) {
  cases.forEach(([genre, title], i) => console.log(i + 1, genre, '·', title));
  process.exit(0);
}

const selected = Number(values.case);
if (values.case !== undefined && (!Number.isInteger(selected) || selected < 1 || selected > cases.length))
  throw new Error('Select one case from --list.');
const budget = Number(values['budget-per-film']);
if (values.live && (!selected || !Number.isFinite(budget) || budget <= 0))
  throw new Error('For two paid runs choose one --case and a positive --budget-per-film in USD.');
if (!values.out) throw new Error('Choose a new --out directory.');
const root = path.resolve(values.out);
if (fs.existsSync(root)) throw new Error('Choose a new --out directory. Leave previous results intact.');
const evaluator = fileURLToPath(new URL('eval-screenplay.ts', import.meta.url));
const directory = (...parts: string[]) => {
  const dir = path.join(root, ...parts);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
};
const records: object[] = [];
const save = () => fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify(records, null, 2) + '\n');
console.log(values.live ? 'Two paid films. Each estimate is checked between jobs and can be exceeded.'
  : 'Practice only. These placeholder pages test the workflow and cannot measure creative quality.');
for (const [i, [genre, title, premise]] of cases.entries()) {
  if (selected && i + 1 !== selected) continue;
  const id = String(i + 1).padStart(2, '0');
  const projects = directory('projects', id);
  const brief = path.join(projects, 'idea.txt');
  fs.writeFileSync(brief, premise + '\n');
  const order = randomInt(2) ? [true, false] : [false, true];
  // Vary reading order independently of which version was generated first.
  const labels = randomInt(2) ? ['A', 'B'] : ['B', 'A'];
  const pair: string[] = [];
  for (const [index, enabled] of order.entries()) {
    const label = labels[index];
    const project = path.join(projects, enabled ? 'character-led' : 'standard');
    const args = ['--import', 'tsx', evaluator, '--dir', project, '--title', title, '--genre', genre,
      '--pages', '10', '--brief', brief, ...(enabled ? ['--character-led'] : []),
      ...(values.live ? ['--live', '--budget', String(budget)] : [])];
    const started = Date.now();
    const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
    const measurement = path.join(project, 'export', 'measurements.json');
    const data = fs.existsSync(measurement) ? JSON.parse(fs.readFileSync(measurement, 'utf8')) : null;
    const ok = !result.error && result.status === 0 && data?.complete && data?.pages === 10 && data?.target === 10 &&
      !data.formatErrors && data.characterLed === enabled && data.run === (values.live ? 'OpenAI' : 'practice');
    const { run, callsThisRun, attemptsThisRun, failedCallsThisRun, inputTokensThisRun, cachedTokensThisRun,
      outputTokensThisRun, estimatedUsdThisRun, models, protectedMoments, pages, formatErrors } = data ?? {};
    records.push({ id, title, genre, label, enabled, order: index + 1, ok: !!ok, elapsedMs: Date.now() - started,
      run, callsThisRun, attemptsThisRun, failedCallsThisRun, inputTokensThisRun, cachedTokensThisRun,
      outputTokensThisRun, estimatedUsdThisRun, models, protectedMoments, pages, formatErrors });
    save();
    if (!ok) throw new Error('Case ' + id + ' did not pass. The partial result is in results.json. No further jobs started.');
    const pdf = data.files.find((f: string) => f.toLowerCase().endsWith('.pdf'));
    if (!pdf || path.basename(pdf) !== pdf) throw new Error('Missing PDF export.');
    pair.push(path.join(project, 'export', pdf));
  }
  // Never invite a creative judgement on the practice writer's placeholders.
  if (values.live) {
    const blind = directory('read', id);
    fs.copyFileSync(brief, path.join(blind, 'idea.txt'));
    for (const [n, file] of pair.entries()) fs.copyFileSync(file, path.join(blind, labels[n] + '.pdf'));
  }
  console.log(id, title, '· both versions delivered ten script pages.');
}

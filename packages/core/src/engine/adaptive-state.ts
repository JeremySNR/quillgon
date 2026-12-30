import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AudienceRead, PageVote, type PairInput } from '../agents/adaptive.js';
import type { AgentSuite } from '../agents/contracts.js';
import { creativeBrief } from '../discovery.js';
import { AdaptiveSettings, Id, type Chapter } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { hashValue } from '../util.js';
import { cardHash } from '../sync.js';
import type { Progress } from './style-passes.js';

export const ADAPTIVE_REPORT = 'adaptive.json';
export const CHARACTER_NOTE = 'Each person in this story has a life the premise knows nothing about. Allow what they want for themselves to complicate it. Trust the reader to notice.';
const Decision = z.object({
  step: z.enum(['voice', 'reader', 'sequence', 'departure', 'preserve', 'plan', 'testimony']),
  scenes: z.array(Id), result: z.string(), reasons: z.array(z.string()),
  protected: z.string().optional(),
  firstTake: z.string().regex(/^first-take-[a-f0-9-]{10}$/).optional(),
});
const Reading = AudienceRead.extend({ through: Id, source: z.string(), anchor: Id.optional() });
const Log = z.object({
  version: z.literal(1),
  checkpoint: z.string().regex(/^before-adaptive-[0-9a-f]{10}$/).optional(),
  generated: z.record(Id, z.string()),
  chapters: z.record(Id, z.string()).default({}),
  placement: z.record(Id, z.string()).default({}),
  lengths: z.record(Id, z.object({
    requested: z.number().int().positive(), body: z.string(), profile: z.string(),
  })).default({}),
  decisions: z.array(Decision),
  // Store only verified illustrations of the selected technique. The
  // samples never become part of the story or its writing instructions.
  direction: z.object({
    source: z.string(), voice: z.string().max(500), examples: z.array(z.string().min(8).max(240)).max(2).optional(),
  }).optional(),
  readings: z.array(Reading),
  questions: z.array(z.object({ scenes: z.array(Id), issue: z.string(), urgent: z.boolean() })),
});
export type AdaptiveLog = z.infer<typeof Log>;

function emptyLog() {
  return Log.parse({ version: 1, generated: {}, decisions: [], readings: [], questions: [] });
}

export function logOf(store: GraphStore): AdaptiveLog {
  const body = store.readReport(ADAPTIVE_REPORT);
  return body ? Log.parse(JSON.parse(body)) : emptyLog();
}

export function record(store: GraphStore, step: z.infer<typeof Decision>, change?: (log: AdaptiveLog) => void) {
  const log = logOf(store);
  change?.(log);
  log.decisions.push(step);
  store.writeReport(ADAPTIVE_REPORT, JSON.stringify(Log.parse(log), null, 2) + '\n');
}

export const summaryHash = (chapter: Chapter) => hashValue([chapter.id, chapter.title, chapter.summary]);

/** The structure and its initial summaries can originate in a different
 * step from the scene plans. Edits to either remove permission to adapt. */
export function registerStructure(store: GraphStore) {
  if (!store.book.adaptive?.enabled) return;
  const log = logOf(store);
  log.chapters = Object.fromEntries(store.project.structure.acts.flatMap((a) => a.chapters).map((c) => [c.id, summaryHash(c)]));
  store.writeReport(ADAPTIVE_REPORT, JSON.stringify(Log.parse(log), null, 2) + '\n');
}

export function generatedDirection(store: GraphStore, id: string, log = logOf(store)) {
  const ch = store.project.structure.acts.flatMap((act) => act.chapters).find((c) => c.scenes.includes(id));
  return !!ch && log.chapters[ch.id] === summaryHash(ch) && log.placement[id] === hashValue([ch.id, ch.scenes]) &&
    log.generated[id] === cardHash(store.scene(id).card);
}

/** Only call from the generator immediately after creating the cards. A
 * pre-existing card has no provenance. An author edit revokes permission. */
export function markGenerated(store: GraphStore, ids: string[], questions: AdaptiveLog['questions'] = []) {
  if (!store.book.adaptive?.enabled) return;
  const log = logOf(store);
  for (const id of ids) {
    log.generated[id] = cardHash(store.scene(id).card);
    const ch = store.project.structure.acts.flatMap((act) => act.chapters).find((c) => c.scenes.includes(id));
    if (ch) log.placement[id] = hashValue([ch.id, ch.scenes]);
  }
  log.questions.push(...questions);
  store.writeReport(ADAPTIVE_REPORT, JSON.stringify(Log.parse(log), null, 2) + '\n');
}

export function mayAdapt(store: GraphStore, id: string, log = logOf(store)) {
  const s = store.scene(id);
  return !!store.book.adaptive?.enabled && s.card.lock === 'none' && s.card.status === 'draft' &&
    !s.prose && !s.facts && generatedDirection(store, id, log);
}

export function directionSource(store: GraphStore) {
  const { kind, screenplay, writing, models, agents, efforts } = store.book;
  const pins = [...store.project.plotPoints.values()].filter((p) => p.locked).sort((a, b) => a.id.localeCompare(b.id));
  return hashValue([creativeBrief(store.project), kind, screenplay?.pages, writing.voice_direction, pins, models, agents, efforts]);
}

function currentDirection(store: GraphStore, log: AdaptiveLog) {
  const d = log.direction;
  return d?.source === directionSource(store) && d.voice ? d : undefined;
}

export function voiceOf(store: GraphStore) {
  if (store.book.adaptive?.enabled && store.book.adaptive.explore) return currentDirection(store, logOf(store))?.voice;
}

export function readingSource(store: GraphStore, ids: string[]) {
  const texts = ids.map((s) => store.scene(s).prose?.body.trim() || '');
  if (!texts.length || texts.some((text) => !text)) return;
  const source = hashValue([store.book.kind, ids, texts]);
  return { texts, source };
}

// The ledger stays local. Reverting pages in History can't refund API calls.
// Reserve before every attempt, retaining the hold if usage is unknown.
const ledger = (store: GraphStore) => path.join(store.dir, '.engine', 'adaptive-spent.json');
export function adaptiveSpend(store: GraphStore): number {
  const file = ledger(store);
  // A malformed or redirected ledger must never silently restore the
  // allowance. Keep ordinary work and the way back to Standard available.
  try {
    const folder = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false });
    if (folder && !folder.isDirectory()) return Infinity;
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!entry) return 0;
    if (!entry.isFile() || entry.nlink !== 1 || entry.size > 128) return Infinity;
    return z.number().finite().nonnegative().parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch { return Infinity; }
}
function reserve(store: GraphStore, delta: number, limit: number) {
  const file = ledger(store);
  const temp = file + '.' + randomUUID();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.lstatSync(path.dirname(file)).isDirectory()) throw new Error('Check the project’s .engine folder.');
  // The desktop and CLI can both open the same folder. Serialise each
  // short read-modify-write, never the provider request.
  const lock = file + '.lock';
  try { fs.writeFileSync(lock, '', { flag: 'wx', mode: 0o600 }); }
  catch { throw new OptionalBudget('The adaptive allowance is busy or unavailable.'); }
  try {
    const amount = Math.max(0, adaptiveSpend(store) + delta);
    if (!Number.isFinite(amount) || (delta > 0 && amount > limit + 1e-9)) throw new OptionalBudget('Adaptive budget exhausted');
    fs.writeFileSync(temp, JSON.stringify(amount), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(lock, { force: true });
    fs.rmSync(temp, { force: true });
  }
}

export function adaptiveStatus(store: GraphStore) {
  const settings = store.book.adaptive ?? AdaptiveSettings.parse({});
  const balance = adaptiveSpend(store);
  const spent = Number.isFinite(balance) ? balance : null;
  let log: AdaptiveLog;
  let historyWarning: string | undefined;
  try { log = logOf(store); } catch {
    log = emptyLog();
    historyWarning = 'The adaptive writing record is unreadable. Switch to Standard or open an earlier version in History.';
  }
  const direction = settings.enabled && settings.explore ? currentDirection(store, log) : undefined;
  const order = store.order();
  const readings = log.readings.filter((r) => {
    const end = order.indexOf(r.through);
    return end >= 0 && r.source === readingSource(store, order.slice(0, end + 1))?.source;
  }).map((r) => {
    // Join by a unique, current quotation only after the blind reading.
    // Proximity is useful to the author, never a claim of resolution.
    const questions = r.anchor ? log.questions.filter((q) => q.scenes.includes(r.anchor!)).map((q) => q.issue) : [];
    return { ...r, questions };
  });
  return {
    characterNote: store.book.kind === 'novel' ? CHARACTER_NOTE : undefined,
    settings, spent, historyWarning, started: !!store.readReport('adaptive-run.json') || !!store.readReport('fiction-draft.json'),
    direct: !!store.readReport('fiction-draft.json'), checkpoint: log.checkpoint,
    remaining: historyWarning ? 0 : Math.max(0, settings.budget_usd - balance),
    voice: direction?.voice, examples: direction?.examples, decisions: log.decisions, readings,
  };
}

function settingsFor(store: GraphStore, patch: Partial<AdaptiveSettings>) {
  const adaptive = AdaptiveSettings.strict().parse({ ...store.book.adaptive, ...patch });
  if (adaptive.form && store.book.kind !== 'novel') throw new Error('Only fiction can use a direct draft.');
  if ((store.readReport('fiction-draft.json') || store.readReport('adaptive-run.json')) &&
      (adaptive.form ?? null) !== (store.book.adaptive?.form ?? null)) {
    throw new Error('This draft already has a form. Open the saved version from before drafting to try another.');
  }
  if (!adaptive.story_note) delete adaptive.story_note;
  if (adaptive.story_note !== store.book.adaptive?.story_note) {
    if (store.readReport('fiction-draft.json')) throw new Error('Open a version from before drafting to change the story note.');
    if (adaptive.story_note && adaptive.form !== 'story') throw new Error('Only short stories use a story note.');
  }
  if (adaptive.form) adaptive.length = false;
  if (adaptive.enabled && !Number.isFinite(adaptiveSpend(store))) throw new Error('The adaptive allowance is unreadable. Switch to Standard or restore the local spending record.');
  return adaptive;
}

export async function setAdaptive(store: GraphStore, patch: Partial<AdaptiveSettings>) {
  let adaptive = settingsFor(store, patch);
  if (adaptive.enabled && !store.book.adaptive?.enabled) {
    await store.saveEdition('Save work before adaptive writing');
    adaptive = settingsFor(store, patch);
    const checkpoint = await store.repo.preserveVersion();
    if (!checkpoint) throw new Error('Save the project in a folder with Quillgon history before enabling adaptive writing.');
    const log = logOf(store);
    store.writeReport(ADAPTIVE_REPORT, JSON.stringify({ ...log, checkpoint }, null, 2) + '\n');
  }
  store.updateBook({ adaptive });
  await store.commit(adaptive.enabled ? 'Set adaptive writing options' : 'Return to standard writing', { files: ['book.yaml', ...(store.uncommitted().includes('reports/' + ADAPTIVE_REPORT) ? ['reports/' + ADAPTIVE_REPORT] : [])] });
  return adaptiveStatus(store);
}

export class OptionalBudget extends Error {}
export function isBudgetError(error: unknown) {
  return error instanceof OptionalBudget || /editorial budget|Adaptive budget exhausted|Set the model prices/.test(String(error));
}

/** Bound only the additional calls. A refusal, cancellation or a real
 * provider error is never a prompt for a fresh unmetered request. */
export async function extra<T>(store: GraphStore, suite: AgentSuite, work: () => Promise<T>) {
  const settings = store.book.adaptive;
  if (!settings?.enabled || !suite.adaptive) throw new OptionalBudget('Adaptive writing is off.');
  const limit = settings.budget_usd;
  const left = limit - adaptiveSpend(store);
  if (left <= 0) throw new OptionalBudget('Adaptive budget exhausted');
  if (!suite.withBudget) {
    if (store.book.models.frontier?.provider !== 'offline') throw new OptionalBudget('The provider has no spending guard.');
    return work();
  }
  return suite.withBudget(left, work, (delta) => reserve(store, delta, limit));
}

export function skipped(store: GraphStore, step: z.infer<typeof Decision>['step'], scenes: string[], progress: Progress, error: unknown) {
  if (!isBudgetError(error)) throw error;
  const reason = 'The allowance did not cover this step. Kept the standard version.';
  record(store, { step, scenes, result: 'skipped', reasons: [reason] });
  progress('adaptive-budget', reason);
}

/** Two orderings are a consistency check on one judge. Unsubstantiated
 * praise, an order effect and shared failure have different meanings. */
export async function readBoth(suite: AgentSuite, input: PairInput, check?: () => void, beforeVote?: () => void) {
  const judge = suite.adaptive!;
  const votes: PageVote[] = [];
  const missing: { order: number; letter: 'a' | 'b'; project: 'first' | 'second'; claimed: string }[] = [];
  for (const reversed of [false, true]) {
    const pair = reversed ? { ...input, a: input.b, b: input.a } : input;
    check?.();
    beforeVote?.();
    const vote = PageVote.parse(await judge.compare(pair));
    check?.();
    for (const letter of ['a', 'b'] as const) {
      if (!pair[letter].includes(vote[letter])) {
        const project = (letter === 'a') !== reversed ? 'first' : 'second';
        missing.push({ order: reversed ? 2 : 1, letter, project, claimed: vote[letter] });
      }
    }
    if (missing.length && input.purpose !== 'benchmark') break;
    votes.push(vote);
  }
  if (missing.length) return {
    winner: 'tie' as const, agreement: 'unverified' as const, votes: [],
    reasons: ['A quoted passage was absent.'],
    // The author can inspect a disputed quotation in the comparison output.
    // Never pass it or the invalid judgement to another writing step.
    ...(input.purpose === 'benchmark' ? { unmatched: missing } : {}),
  };
  const flipped = votes[1].winner === 'a' ? 'b' : votes[1].winner === 'b' ? 'a' : votes[1].winner;
  const winner = votes[0].winner === flipped ? flipped : 'tie';
  const split = votes[0].winner !== flipped;
  const reasons = votes.map((v, i) => {
    if (input.purpose === 'benchmark') return v.reason;
    const [first, second] = input.purpose === 'voice' ? ['first sample', 'second sample']
      : input.purpose === 'repair' ? ['correction', 'discovery'] : ['first version', 'alternative'];
    const order = i ? [second, first] : [first, second];
    return 'A = ' + order[0] + ' · B = ' + order[1] + '. ' + v.reason + (v.risk ? ' ' + v.risk : '');
  });
  if (split && input.purpose !== 'benchmark') reasons.unshift('The two readings disagreed when the order changed.');
  return { winner, agreement: split ? 'split' as const : 'consistent' as const, reasons, votes };
}

export const ReadingMethod = z.enum(['open', 'craft', 'both']);

/** External comparison only. A second question tests sensitivity to the prompt.
 * It is still the same judge reading the same pages and can share the same bias. */
export async function compareReadings(suite: AgentSuite, pair: PairInput, method: z.infer<typeof ReadingMethod> = 'craft', beforeVote?: () => void) {
  if (pair.purpose !== 'benchmark' || pair.before) throw new Error('Compare complete anonymous works without planning context.');
  ReadingMethod.parse(method);
  const read = (question: 'open' | 'craft') => readBoth(suite, { ...pair, question }, undefined, beforeVote);
  if (method !== 'both') return { method, ...await read(method) };
  const open = await read('open');
  const craft = await read('craft');
  const agreement = [open, craft].some((v) => v.agreement === 'unverified') ? 'unverified'
    : [open, craft].some((v) => v.agreement === 'split') ? 'split'
    : open.winner !== craft.winner ? 'different preferences' : 'consistent';
  return { method, open, craft, agreement, winner: agreement === 'consistent' ? open.winner : 'tie' as const };
}

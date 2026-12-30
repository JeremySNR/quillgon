import type { AgentSuite } from '../agents/contracts.js';
import type { Project } from '../project.js';
import type { GraphStore } from '../store.js';
import { StateSnapshot, type Contradiction } from '../schemas/index.js';
import { stateAt } from '../project.js';
import type { ContinuityIssue } from '../quality/continuity.js';
import { sceneSync } from '../sync.js';
import { uniq } from '../util.js';
import { HEALTH_LOG, repairBook } from '../invariants.js';
import { applyExtraction, runExtraction, type ExtractionResult } from './extraction.js';
import type { Progress } from './style-passes.js';

/**
 * Every issue ends in one of three places: fixed by a rule (invariants.ts), fixed by the
 * writer straight after drafting (draftProblems + fixScene), or put to the author as a
 * choice: keep the prose (the plan changes to match) or keep the plan (the scene is
 * rewritten). An author can also dismiss an issue as not a problem.
 */

const DISMISSED = 'dismissed-issues.json';

export const issueKey = (i: Pick<ContinuityIssue, 'scene' | 'message'>) => `${i.scene}|${i.message}`;

export function dismissedIssues(store: GraphStore): Set<string> {
  try {
    return new Set(JSON.parse(store.readReport(DISMISSED) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export function dismissIssue(store: GraphStore, issue: Pick<ContinuityIssue, 'scene' | 'message'>) {
  store.writeReport(DISMISSED, JSON.stringify([...dismissedIssues(store), issueKey(issue)], null, 2));
}

/** The issues still open: not dismissed by the author. */
export function openIssues<T extends Pick<ContinuityIssue, 'scene' | 'message'>>(store: GraphStore, issues: T[]): T[] {
  const gone = dismissedIssues(store);
  return issues.filter((i) => !gone.has(issueKey(i)));
}

const name = (p: Project, id: string) => p.characters.get(id)?.bio.name.split(' ')[0] ?? id;
const statement = (p: Project, fact: string) => p.factGlossary.facts.find((f) => f.id === fact)?.statement ?? fact;

/** What the reviser is told, in story terms rather than ids. */
export function fixInstruction(p: Project, issue: ContinuityIssue): string {
  if (issue.kind === 'unknown-fact' && issue.character && issue.fact) {
    const who = name(p, issue.character);
    const what = statement(p, issue.fact);
    return issue.planned
      ? `${who} must not yet know, say or rely on this: "${what}". The story reveals it to them later, in ${issue.planned}. Rework the lines where they do.`
      : `${who} must not know, say or rely on this: "${what}". Nothing earlier in the story tells them. Rework the lines where they do.`;
  }
  return issue.message;
}

/** The extractor's own judgement that the prose departs from the card, as an instruction. */
export function contradictionInstruction(c: Contradiction): string {
  return `The draft departs from the scene card (${c.field}). The card says: ${c.card_says}. The prose has: ${c.prose_says}. Make the prose match the card.`;
}

const PROSE_FIXABLE = new Set<ContinuityIssue['kind']>(['unknown-fact', 'dead-acts']);

/**
 * The continuity panel also checks the plan. Before charging for a rewrite,
 * require the reading of this draft to identify this speaker using this fact.
 * On a planned disclosure, a reading may credit only the recipient. Leave
 * that uncertainty for review unless the speaker is due to learn it later.
 * This never grants knowledge, dismisses a warning or alters a future reveal.
 */
function supportsRewrite(p: Project, issue: ContinuityIssue, ex: ExtractionResult): boolean {
  if (issue.kind !== 'unknown-fact') return true;
  if (!p.book.adaptive?.enabled || !p.book.adaptive.preserve || p.book.kind !== 'novel') return true;
  const { character, fact } = issue;
  if (!character || !fact || !ex.facts.some((f) => f.subject === character && f.predicate === 'mentions' && f.object === fact)) return false;
  if (issue.planned) return true;
  const card = p.scenes.get(issue.scene)!.card;
  if (!card.reveals.includes(fact) || !card.mentions.some((m) => m.character === character && m.fact === fact)) return true;
  const disclosed = card.deltas.some((d) =>
    d.character !== character && card.characters.includes(d.character) && d.learns.includes(fact) &&
    ex.facts.some((f) => f.subject === d.character && f.predicate === 'knows' && f.object === fact && f.confidence >= .9),
  );
  return !disclosed;
}

/**
 * Problems a fresh draft introduced: continuity issues on this scene that were not open
 * before it was written, and the extractor's own contradictions with the card. Its
 * bookkeeping of who learned what (`deltas...`) is left out: a character who already knew
 * something is not a fault in the prose.
 */
export function draftProblems(p: Project, sceneId: string, before: Set<string>, issues: ContinuityIssue[], ex: ExtractionResult): string[] {
  // Only what the prose can fix. Times and places come from the cards, and the timeline file's
  // order is bookkeeping: rewriting a scene for those changes words and fixes nothing.
  const fresh = issues.filter((i) => i.scene === sceneId && PROSE_FIXABLE.has(i.kind) && !before.has(issueKey(i)) && supportsRewrite(p, i, ex));
  const departures = ex.output.contradictions.filter((c) => !c.field.startsWith('deltas'));
  return uniq([...fresh.map((i) => fixInstruction(p, i)), ...departures.map(contradictionInstruction)]);
}

/** Rewrite a scene to fix specific problems, changing as little as possible, and read it back. */
export async function fixScene(store: GraphStore, agents: AgentSuite, sceneId: string, problems: string[], progress?: Progress): Promise<ExtractionResult> {
  const s = store.scene(sceneId);
  if (!s.prose) throw new Error(`${sceneId} has no prose to fix`);
  const p = store.project;
  progress?.('fix', problems.length === 1 ? 'Fixing a problem in the draft' : `Fixing ${problems.length} problems in the draft`);
  const voices = s.card.characters.filter((c) => p.characters.has(c)).map((c) => ({ character: c, name: p.characters.get(c)!.bio.name, voice: p.characters.get(c)!.voice }));
  const change = ['Fix these problems in the draft. Change only what they need and keep everything else word for word.', ...problems.map((x) => `- ${x}`)].join('\n');
  const out = await agents.reviseProse({ intent: p.intent, change, old_card: s.card, new_card: s.card, old_prose: s.prose.body, voices });
  store.saveProse(sceneId, out.prose, 'generated');
  progress?.('extract', 'Noting what the fix changed');
  const ex = await runExtraction(store, agents, sceneId);
  applyExtraction(store, ex);
  store.appendReport(HEALTH_LOG, JSON.stringify({ ts: new Date().toISOString(), kind: 'fix', scene: sceneId, message: `Rewrote ${sceneId} to fix: ${problems.join(' ')}` }));
  return ex;
}

/**
 * Keep the prose: the plan changes to match it. For a character who speaks about something
 * the cards do not give them yet, they now learn it in this scene (and no longer in the later
 * scene that planned it), and their knowledge carries forward from here.
 */
export function keepProse(store: GraphStore, issue: ContinuityIssue) {
  if (issue.kind !== 'unknown-fact' || !issue.character || !issue.fact) throw new Error('only a knowledge issue can be fixed by changing the plan');
  const { character, fact } = issue;
  const learnHere = (sid: string, add: boolean) => {
    const card = store.scene(sid).card;
    const wasInSync = sceneSync(store.scene(sid)).state === 'in_sync';
    const has = card.deltas.some((d) => d.character === character);
    const deltas = has
      ? card.deltas.map((d) => (d.character === character ? { ...d, learns: add ? uniq([...d.learns, fact]) : d.learns.filter((f) => f !== fact) } : d))
      : add
        ? [...card.deltas, { character, learns: [fact], forgets: [] }]
        : card.deltas;
    store.saveCard({ ...card, deltas });
    // The card now says what the prose already does.
    if (add && wasInSync) store.markInSync(sid);
  };
  learnHere(issue.scene, true);
  if (issue.planned) learnHere(issue.planned, false);
  const ch = store.project.characters.get(character);
  if (ch) {
    const snap = ch.state[issue.scene] ?? stateAt(store.project, character, issue.scene)?.snapshot ?? StateSnapshot.parse({});
    store.saveCharacterState(character, { ...ch.state, [issue.scene]: { ...snap, knows: uniq([...snap.knows, fact]) } });
  }
  repairBook(store);
}

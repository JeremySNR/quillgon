import type { AgentSuite } from '../agents/contracts.js';
import type { FilmCoverage } from '../agents/screenplay.js';
import { layoutScreenplay, SCRIPT_ROWS } from '../screenplay.js';
import type { GraphStore } from '../store.js';
import { proseHash } from '../sync.js';
import { filmBrief, filmReference, filmScenes, type FilmReads } from './film-context.js';
import { copiedNotes, filmCastErrors, filmFormatErrors, FILM_CRITERIA, readFilmTake, verificationNote } from './film-draft.js';
import { filmSettings } from './film-plan.js';
import { filmWriterBrief } from './film-memory.js';
import { keptMoment, keepsMoment } from './film-story.js';
import { judgeBothWays } from './judge.js';
import type { Progress } from './style-passes.js';

export type PolishDecision = {
  scene: string;
  decision: 'revised' | 'original' | 'skipped';
  reasons: string[];
};

export type PolishReport = {
  at: string;
  decisions: PolishDecision[];
};

/** One candidate per scene, even when several notes concern the same exchange.
 * A note is a hypothesis. The new scene still has to beat the current pages. */
export async function polishScene(store: GraphStore, agents: AgentSuite, id: string, reads: FilmReads,
  notes: FilmCoverage['priorities'], progress: Progress): Promise<{ body?: string; note?: FilmReads[string]; reasons: string[] }> {
  const scenes = filmScenes(store);
  const author = store.project.intent;
  const original = store.scene(id).prose!.body;
  const rows = layoutScreenplay([{ id, body: original }]).rows;
  const layout = layoutScreenplay(scenes);
  const before = layout.pages.length;
  const target = filmSettings(store.book).pages;
  // Use a pacing note to recover space when the complete film missed its
  // target. Limit each change and recompute after every accepted revision.
  const room = target * SCRIPT_ROWS - 16 - layout.rows;
  const limit = Math.min(SCRIPT_ROWS, Math.floor(rows / 4));
  const change = before !== target && notes.some((note) => note.category === 'pacing')
    ? Math.max(-limit, Math.min(limit, room)) : 0;
  const brief = filmBrief(store, id, scenes, reads, rows + change);
  const writing = filmWriterBrief(store, brief, scenes, reads);
  const keep = store.book.screenplay?.character_led && reads[id]?.hash === proseHash(original)
    ? keptMoment(original, reads[id].keep) : undefined;
  const direction = [
    ...(change ? ['The whole film is ' + before + ' pages for a ' + target + '-page brief. ' +
      (change > 0 ? 'Give a consequential turn room to play. No filler.' : 'Trim incidental business. Protect necessary beats.')] : []),
    keep ? 'Fix warranted notes. Preserve the handoff and the full ' +
      (keep.speaker ? 'line spoken by ' + keep.speaker : 'action line') + ' containing “' + keep.quote + '”.'
      : 'Address these table-read notes where warranted. Change only what earns its place. Keep the neighbouring scenes intact. Preserve the most particular language, stage business and the exact handoff.',
    ...notes.map((n) => '“' + n.quote + '” ' + n.problem + ' ' + n.direction),
  ].join('\n');
  let feedback = '';
  for (let i = 0; i < 2; i++) {
    const body = (await agents.filmWrite({ ...writing, rows: brief.rows, draft: original, direction: direction + feedback })).trim();
    if (body === original.trim()) return { reasons: ['The rewrite matched the original.'] };
    if (keep && !keepsMoment(body, keep)) {
      return { reasons: ['The rewrite lost or reassigned the moment the scene reader marked to keep.'] };
    }
    const errors = [...filmFormatErrors(id, body, brief.heading), ...filmCastErrors(store, id, body)];
    for (const copy of copiedNotes(brief, body)) errors.push('At “' + copy.evidence + '” ' + copy.correction);
    const after = layoutScreenplay(scenes.map((s) => s.id === id ? { id, body } : s)).pages.length;
    if (Math.abs(after - target) > Math.abs(before - target)) {
      const actual = layoutScreenplay([{ id, body }]).rows;
      const adjustment = after > target ? -1 : 1;
      const aim = Math.max(5, brief.rows + adjustment * Math.min(8, Math.ceil(rows * 0.075)));
      brief.rows = aim;
      errors.push('A version of ' + actual + ' lines moved the script further from its target. Aim at ' + aim + ' lines. ' +
        (adjustment < 0 ? 'Cut one less important exchange or repeated piece of staging.' : 'Develop a change of tactic.'));
    }
    if (errors.length) {
      feedback = '\n' + errors.join(' ');
      if (i === 0) progress('film-polish', 'Checking the revision against the page layout');
      continue;
    }
    progress('film-judge', 'Checking the rewrite in both reading orders');
    const verdict = await judgeBothWays(agents, {
      task: 'Choose the stronger scene. ' + brief.pressure + ' Preserve this outcome: ' + brief.turn,
      criteria: [...FILM_CRITERIA, ...notes.map((n) => 'Check for this possible problem: ' + n.problem)],
      reference: filmReference(brief),
      a: original, b: body,
    });
    if (verdict.winner !== 'b') return { reasons: verdict.reasons };
    if (brief.checks?.length && (filmSettings(store.book).dialogue_pass || reads[id]?.proofs?.length)) {
      progress('film-story', 'Checking that the revised scene still earns the decision');
      const result = await readFilmTake(agents, brief, body, scenes, author);
      if (result.conflicts.length || result.missing.length)
        return { reasons: ['The revision lost a required cause or introduced a continuity conflict.'] };
      const note = verificationNote(result, body, brief.rows);
      if (keep) note.keep = keep.quote;
      return { body, note, reasons: verdict.reasons };
    }
    // Carry only the verified line into the new cut. Old continuity notes
    // and judgements describe the earlier version and cannot be reused.
    if (keep) return { body, reasons: verdict.reasons, note: {
      hash: proseHash(body), keep: keep.quote, continuity: '', targetRows: brief.rows, attempts: i + 1,
      decision: 'unchanged', edits: [], reasons: [],
    } };
    return { body, reasons: verdict.reasons };
  }
  return { reasons: [feedback.trim()] };
}

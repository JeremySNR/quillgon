import { editingReference } from '../craft.js';
import type { AgentSuite, SpanEdit, VoiceFlag } from '../agents/contracts.js';
import { rangesFrom, rateFindings, referenceText, similes, type RateFinding } from '../style-rates.js';
import { countWords } from '../text.js';
import type { GraphStore } from '../store.js';
import { dialogue } from '../context.js';
import { findBannedPatterns, type BannedHit } from '../style.js';
import { applyFixes, checkStyle, type StyleViolation } from '../style-check.js';
import { styleRules } from '../style-sheet.js';
import { judgeBothWays } from './judge.js';

export interface StylePassReport {
  protected?: string;
  voiceFlags: VoiceFlag[];
  bannedBefore: BannedHit[];
  bannedAfter: BannedHit[];
  /** Deterministic fixes applied (spelling, preferred words, dialogue tags). */
  autoFixes: number;
  rounds: { edits: number; applied: number; enforcedBefore: number; enforcedAfter: number; kept: boolean; why: string }[];
  /** Habits counted against human writing (similes, lists of three, even rhythm…) still outside its range. */
  habits: RateFinding[];
  /** What is still wrong after repair; shown to the author, never hidden. */
  remaining: StyleViolation[];
  enforcedBefore: number;
  enforcedAfter: number;
  guidedAfter: number;
}

/**
 * Where a long job is: which scene it is on, how far through a run of items, and whether this
 * is a point where stopping loses nothing (between scenes, between chapters).
 */
export interface ProgressAt {
  scene?: string;
  done?: number;
  total?: number;
  safe?: boolean;
}

export type Progress = (stage: string, detail?: string, at?: ProgressAt) => void;

/** Apply span edits whose `find` text occurs exactly once; skip the rest. */
export function applySpanEdits(text: string, edits: SpanEdit[], keep?: string): { text: string; applied: SpanEdit[] } {
  let out = text;
  const applied: SpanEdit[] = [];
  for (const e of edits) {
    const at = out.indexOf(e.find);
    if (at < 0 || out.indexOf(e.find, at + 1) >= 0 || e.find === e.replace) continue;
    const next = out.slice(0, at) + e.replace + out.slice(at + e.find.length);
    if (keep && (!next.includes(keep) || next.indexOf(keep) !== next.lastIndexOf(keep))) continue;
    out = next;
    applied.push(e);
  }
  return { text: out, applied };
}

/** Share by which a line edit may lengthen a scene before it is refused: the editor's job is to cut. */
const MAX_GROWTH = 1.03;

/**
 * Edits the gate refuses before any judge sees them: ones that add a figure of speech.
 * A model judge leans towards the more decorated version, so ornament is capped by code.
 */
export function withoutOrnament(edits: SpanEdit[]): SpanEdit[] {
  return edits.filter((e) => similes(e.replace) <= similes(e.find));
}

/**
 * Run after every prose write, in order:
 *  1. deterministic fixes: spelling, preferred words, dialogue tags (no model)
 *  2. repair rounds: code finds style violations and habits counted against human writing;
 *     the line editor proposes span edits for those, for the habits of machine prose, and
 *     for dialogue that has drifted from a character's voice sheet, all in one call.
 *     Edits that add ornament are dropped. A round is kept only if it removes enforced
 *     violations, or keeps them level, does not lengthen the scene, and wins a both-ways
 *     judge against the original.
 * Nothing here rewrites a scene wholesale. Extraction is done by the caller.
 */
export async function runStylePasses(
  store: GraphStore,
  agents: AgentSuite,
  sceneId: string,
  prose: string,
  progress: Progress = () => undefined,
  opts: { repair?: boolean } = {},
): Promise<{ prose: string; report: StylePassReport }> {
  const p = store.project;
  const card = store.scene(sceneId).card;
  const sheet = p.style.sheet;
  const check = (t: string) => checkStyle(t, sheet, { book: p.book, banned: p.style.banned });
  const reference = rangesFrom(referenceText(p));
  const habitsOf = (t: string) => rateFindings(t, reference.ranges, reference.measured);
  let text = prose;

  progress('banned', 'Checking every word against the style sheet');
  const bannedBefore = findBannedPatterns(text, p.style.banned);
  const first = check(text);
  const fixed = applyFixes(text, first.violations);
  text = fixed.text;

  const voices = card.characters
    .filter((c) => p.characters.has(c))
    .map((c) => ({ character: c, name: p.characters.get(c)!.bio.name, voice: p.characters.get(c)!.voice }))
    .filter((v) => v.voice.speech_patterns.length || v.voice.sample_lines.length || v.voice.avoid.length);

  const voiceFlags: VoiceFlag[] = [];
  const rounds: StylePassReport['rounds'] = [];
  const protect = p.book.adaptive?.enabled && p.book.adaptive.preserve && p.book.kind === 'novel';
  let passage: string | undefined;
  if (opts.repair !== false) {
    for (let round = 1; round <= Math.max(1, sheet.repair_passes); round++) {
      const before = check(text);
      const habits = habitsOf(text);
      progress('humanise', `Line edit${sheet.repair_passes > 1 ? `, round ${round}` : ''}`);
      const lines = voices.length
        ? dialogue(p, sceneId, text)
            .filter((l) => l.character && voices.some((v) => v.character === l.character))
            .map((l) => ({ character: l.character!, line: l.line }))
        : [];
      const out = await agents.humanise({
        prose: text,
        skill: '',
        banned_hits: findBannedPatterns(text, p.style.banned).map((h) => ({ text: h.match, rule: h.label })),
        violations: [
          ...before.violations.filter((v) => v.text).slice(0, 40).map((v) => ({ rule: v.rule, text: v.text, message: v.message })),
          // Habits have no single offending span: the editor is told the count and picks what to cut.
          ...habits.map((h) => ({ rule: `habit:${h.key}`, text: '', message: h.message })),
        ],
        style_rules: styleRules(p),
        style_samples: editingReference(p, 4000),
        voices: lines.length ? voices : [],
        lines,
      });
      const quote = out.keep?.trim();
      if (protect && !passage && quote && quote.length >= 8 && quote.length <= 240 &&
          text.includes(quote) && text.indexOf(quote) === text.lastIndexOf(quote)) passage = quote;
      const plain = withoutOrnament(out.edits);
      const candidate = applySpanEdits(text, plain, passage);
      if (passage && !candidate.text.includes(passage)) throw new Error('The line edit lost a protected passage.');
      if (!candidate.applied.length) {
        rounds.push({ edits: out.edits.length, applied: 0, enforcedBefore: before.enforced, enforcedAfter: before.enforced, kept: false, why: out.edits.length ? 'no edit could be applied safely' : 'nothing to change' });
        break;
      }
      const after = check(candidate.text);
      let kept = false;
      let why = '';
      if (countWords(candidate.text) > countWords(text) * MAX_GROWTH) {
        why = 'the edit made the scene longer';
      } else if (after.enforced < before.enforced) {
        kept = true;
        why = `fixed ${before.enforced - after.enforced} enforced issue(s)`;
      } else if (after.enforced === before.enforced) {
        progress('judge', 'Judging the edit against the original, both ways');
        const verdict = await judgeBothWays(agents, {
          task: 'Two versions of the same scene. Which would a good editor keep: the one that is plainer, more exact and closer to the reference voice, without changing what happens?',
          criteria: [
            'Same events and facts',
            ...(protect ? ['What does the change cost? Preserve telling irregularities, pleasure, specific perception and the music of the paragraph. Plainness alone is no gain.'] : []),
            'Closer to the reference voice',
            'Plainer and more exact: fewer figures of speech, fewer stock phrases, nothing explained that the scene already shows',
            'Specific rather than generic',
            'Each character still sounds like themselves',
          ],
          a: text,
          b: candidate.text,
          reference: editingReference(p, 3000),
        });
        kept = verdict.winner === 'b';
        why = kept ? 'judge preferred the edit both ways' : verdict.winner === 'tie' ? 'judge split: kept the original' : 'judge preferred the original';
      } else {
        why = 'the edit introduced new style violations';
      }
      rounds.push({ edits: out.edits.length, applied: candidate.applied.length, enforcedBefore: before.enforced, enforcedAfter: kept ? after.enforced : before.enforced, kept, why });
      if (!kept) break;
      text = candidate.text;
      for (const e of candidate.applied) if (e.category === 'voice') voiceFlags.push({ character: e.character ?? '', line: e.find, reason: e.reason, suggestion: e.replace });
      if (after.violations.length === 0 && !habitsOf(text).length) break;
    }
  }

  const final = check(text);
  return {
    prose: text.trim(),
    report: {
      ...(passage ? { protected: passage } : {}),
      voiceFlags,
      bannedBefore,
      bannedAfter: findBannedPatterns(text, p.style.banned),
      autoFixes: fixed.applied,
      rounds,
      habits: habitsOf(text),
      remaining: final.violations,
      enforcedBefore: first.enforced,
      enforcedAfter: final.enforced,
      guidedAfter: final.guided,
    },
  };
}

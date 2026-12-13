import {
  PassagePlan, PassageReview, type EditorialAgents, type EditorialInput,
  type EditorialLetter, type Passage,
} from '../agents/editor.js';
import { wordCount } from '../util.js';
import type { Progress } from './style-passes.js';

export interface PassageChange extends Passage {
  id: number;
  original: string;
}

type Scene = EditorialInput['scenes'][number];

/** Keep original offsets, including irregular blank lines outside the edits. */
function paragraphs(body: string) {
  const rows: { start: number; end: number; text: string }[] = [];
  let start = 0;
  for (const m of body.matchAll(/\r?\n(?:[ \t]*\r?\n)+/g)) {
    rows.push({ start, end: m.index, text: body.slice(start, m.index) });
    start = m.index + m[0].length;
  }
  rows.push({ start, end: body.length, text: body.slice(start) });
  return rows;
}

const words = (s: string) => s.trim().split(/\s+/);
const normalize = (s: string) => s.normalize('NFC').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const overlaps = (a: Passage, b: Passage) => a.scene === b.scene && a.first <= b.last && b.first <= a.last;

function anchored(scene: Scene, edit: Passage) {
  const rows = paragraphs(scene.prose);
  const first = rows[edit.first - 1], last = rows[edit.last - 1];
  if (!scene.editable || !first || !last || edit.last < edit.first) return;
  // Providers sometimes return three words where four were requested. Require
  // whole words, including punctuation, at both ends of the numbered range.
  const opening = words(edit.opens);
  const closing = words(edit.closes);
  if (opening.length < Math.min(3, words(first.text).length) || closing.length < Math.min(3, words(last.text).length)) return;
  if (normalize(edit.opens) !== normalize(words(first.text).slice(0, opening.length).join(' '))) return;
  if (normalize(edit.closes) !== normalize(words(last.text).slice(-closing.length).join(' '))) return;
  if (!edit.replace || /^\s*(?:#|\[\d+\]|\[\[(?:BEFORE|AFTER|END)|---|\*\*\*|```)/m.test(edit.replace)) return;
  const original = scene.prose.slice(first.start, last.end);
  if (normalize(original) === normalize(edit.replace)) return;
  return { original, start: first.start, end: last.end };
}

function fits(changes: PassageChange[], limit: number) {
  return (['replace', 'original'] as const).every((key) => changes.reduce((sum, c) => sum + wordCount(c[key]), 0) <= limit);
}

/** Never keep one end of a dependent pair. A rejected range supplies no new location to guess at. */
export function selectPassages(input: EditorialInput, patches: Passage[]) {
  const rows = new Map(input.scenes.map((s) => [s.id, s]));
  const groups = new Map<string, PassageChange[]>();
  const rejected = new Set<string>();
  const selected: PassageChange[] = [];
  patches.forEach((edit, i) => {
    const s = rows.get(edit.scene);
    const found = s && anchored(s, edit);
    if (!found || patches.some((other, j) => i !== j && overlaps(edit, other))) {
      rejected.add(edit.link);
      return;
    }
    const item = { ...edit, id: i + 1, original: found.original };
    groups.set(edit.link, [...(groups.get(edit.link) ?? []), item]);
  });
  const limit = input.scenes.reduce((n, s) => n + wordCount(s.prose), 0) * .08;
  for (const [link, group] of groups) {
    if (rejected.has(link)) continue;
    const all = [...selected, ...group];
    const ids = new Set(all.map((e) => e.scene));
    if (ids.size > input.options.maxScenes || !fits(all, limit)) continue;
    if ([...ids].some((id) => !fits(all.filter((e) => e.scene === id), wordCount(rows.get(id)!.prose) * .23))) continue;
    selected.push(...group);
  }
  return selected.sort((a, b) => a.id - b.id);
}

/** Replay against the exact original paragraphs. Never ask a writer to reproduce the other pages. */
export function applyPassages(scene: Scene, changes: PassageChange[], mark = false) {
  const here = changes.filter((c) => c.scene === scene.id).sort((a, b) => b.first - a.first);
  let text = scene.prose;
  for (const c of here) {
    const match = anchored(scene, c);
    if (!match || match.original !== c.original || here.some((o) => o !== c && overlaps(c, o))) {
      throw new Error(`The passage in ${scene.id} no longer matches the plan`);
    }
    const replacement = mark
      ? `[[BEFORE ${c.id}]]\n${c.original}\n[[AFTER ${c.id}]]\n${c.replace}\n[[END ${c.id}]]`
      : c.replace;
    text = text.slice(0, match.start) + replacement + text.slice(match.end);
  }
  return text;
}

function assignment(s: Scene, changes: PassageChange[]) {
  const here = changes.filter((e) => e.scene === s.id);
  if (!here.length) return [];
  const untouched = paragraphs(s.prose).filter((_, i) => !here.some((e) => e.first <= i + 1 && i + 1 <= e.last));
  const keep = untouched.find((p) => wordCount(p.text) >= 8) ?? untouched.find((p) => wordCount(p.text));
  if (!keep) throw new Error(`No protected passage remains in ${s.id}`);
  return [{
    scene: s.id,
    evidence: words(here[0].original).slice(0, 14).join(' '),
    keep: words(keep.text).slice(0, 14).join(' '),
    change: here.map((e) => e.reason).join(' '),
    cut: 'Replace only the quoted passages and keep all surrounding prose.',
  }];
}

export async function planPassages(input: EditorialInput, tasks: EditorialAgents, progress?: Progress) {
  const total = input.scenes.reduce((n, s) => n + wordCount(s.prose), 0);
  const manuscript = input.scenes.map((s) => [
    `## ${s.id} (${s.editable ? 'editable' : 'locked'})`,
    ...paragraphs(s.prose).map((p, i) => `[${i + 1}] ${p.text}`),
  ].join('\n')).join('\n\n');
  const resistance = input.options.pass === 'resistance';
  const maxChanges = Math.min(resistance ? 8 : 16, Math.max(5, Math.round(total / 2800)));
  const result = PassagePlan.parse(await tasks.passages({
    manuscript, maxChanges, maxWords: Math.max(1, Math.floor(total * .08)),
    maxScenes: input.options.maxScenes, focus: input.options.focus, voice: input.voice, pass: input.options.pass,
  }));
  if (result.patches.length > maxChanges) throw new Error('The editor proposed too many passage changes');
  const candidates = selectPassages(input, result.patches);
  const decisions: string[] = [];
  const skipped = result.patches.length - candidates.length;
  if (skipped) decisions.push(`Left out ${skipped} ${skipped === 1 ? 'change' : 'changes'} because a quotation, linked passage or size limit failed a check.`);
  const restore = new Set<string>();
  if (candidates.length) {
    progress?.('editor', 'Reading the proposed passages together and checking their consequences');
    const marked = input.scenes.map((s) => `## ${s.id}\n\n${applyPassages(s, candidates, true)}`).join('\n\n');
    const check = PassageReview.parse(await tasks.joins({ manuscript: marked }));
    for (const item of check.restore) {
      const change = candidates.find((e) => e.id === item.id);
      if (!change) throw new Error('The second read cited an unknown passage');
      restore.add(change.link);
      decisions.push(`Kept the original in ${change.scene} and any linked passages. ${item.problem}`);
    }
  }
  const passages = candidates.filter((c) => !restore.has(c.link));
  const changes = input.scenes.flatMap((s) => assignment(s, passages));
  const letter: EditorialLetter = {
    strengths: result.reading, decisions, repetitions: [],
    proposals: changes.length ? [{
      title: resistance ? 'A difficult choice' : 'Private lives',
      problem: resistance ? 'A turning point depends on a choice the reader needs to witness.' : 'A relationship can carry more of the story.',
      solution: 'Read these small changes together. Only the selected paragraphs will change.',
      tradeoff: resistance ? 'Check the timing, the price paid and who knows what afterward.' : 'Check that the invented details belong to these people and leave enough unsaid.',
      changes,
    }] : [],
  };
  return { letter, passages };
}

import type { Project, SceneEntry } from './project.js';
import { sceneOrder } from './project.js';
import { clip, wordsPerScene } from './scope.js';
import { proseHash } from './sync.js';
import { hashValue } from './util.js';
import type { CompositionInput } from './agents/editor.js';
import type { z } from 'zod';
import { authorSamples } from './style-sheet.js';

/** Weights express relative space. Allocate the exact book target by largest remainder. */
export function sceneBudgets(p: Project): Map<string, number> {
  const order = sceneOrder(p);
  const fallback = wordsPerScene(p);
  const w = p.book.writing;
  const chapters = p.structure.acts.flatMap((a) => a.chapters);
  if (p.book.kind !== 'novel' || !w.variable_lengths || !order.length || p.book.target_words < order.length ||
      chapters.some((c) => !c.scenes.length && c.planned_scenes)) {
    return new Map(order.map((id) => [id, fallback]));
  }
  const weights = order.map((id) => {
    const c = p.scenes.get(id)!.card;
    const override = w.scene_weights?.[id];
    if (typeof override === 'number') return override;
    // Let consequential turns borrow room from brief transitions. No forced pattern.
    return 1 + Math.min(2, c.pays_off.length) * .3 + Math.min(2, c.plot_points.length) * .2
      + Math.min(3, c.reveals.length) * .09 + (c.ending === 'reversal' ? .15 : 0)
      - (c.beats.length < 3 && !c.pays_off.length && !c.plot_points.length ? .3 : 0);
  });
  const total = weights.reduce((n, x) => n + x, 0);
  const quotas = weights.map((w) => 1 + w * (p.book.target_words - order.length) / total);
  const words = quotas.map(Math.floor);
  const left = p.book.target_words - words.reduce((n, x) => n + x, 0);
  const rank = quotas.map((x, i) => ({ i, part: x - words[i] })).sort((a, b) => b.part - a.part);
  for (const { i } of rank.slice(0, left)) words[i]++;
  return new Map(order.map((id, i) => [id, words[i]]));
}

/** The text must still match the extraction. Never use a later chapter to brief an earlier one. */
function sceneEvents(p: Project, s: SceneEntry): string[] {
  if (!s.prose || s.facts?.extracted_from !== proseHash(s.prose.body)) return [];
  // Older books only have the generated timeline. Keep manual timeline notes and multi-scene events out.
  return s.facts.events ?? p.timeline.events
    .filter((e) => e.scenes.length === 1 && e.scenes[0] === s.id && e.id.startsWith(`e-${s.id}-`))
    .map((e) => e.description);
}

/** Keep an explicit author choice. Adaptive planning can use events that
 * survived onto the page even when a project has never set this option. */
export function remembersProse(p: Project) {
  const mode = p.book.adaptive;
  return p.book.kind === 'novel' && (p.book.writing.remember_prose ?? !!(mode?.enabled && !mode.form));
}

/** A late payoff can refer back across viewpoints. Rank the actual events
 * against individual intentions, including reveals, so a small earlier
 * action isn't crowded out by a long list of names in the scene outcome.
 * These are accounts of what happened, never instructions to a character. */
function relevantEvents(p: Project, card: SceneEntry['card'], earlier: string[]) {
  const terms = (s: string) => new Set(s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}]{4,}|\p{N}+/gu) ?? []);
  const statements = new Map(p.factGlossary.facts.map((f) => [f.id, f.statement]));
  const queries = [card.purpose, card.outcome, ...card.beats, ...card.reveals.map((id) => statements.get(id) ?? id)]
    .filter(Boolean).map(terms);
  const events = earlier.flatMap((id) => sceneEvents(p, p.scenes.get(id)!)
    .map((event) => ({ id, event, words: terms(event) })));
  const counts = new Map<string, number>();
  for (const { words } of events) for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  const weight = (term: string) => Math.log((events.length + 1) / (counts.get(term) ?? 1));
  const ranked = events.map((entry, index) => {
    const { words } = entry;
    let score = 0;
    for (const query of queries) {
      const shared = [...query].filter((w) => words.has(w));
      if (shared.length < 2) continue;
      const value = shared.reduce((sum, w) => sum + weight(w), 0);
      score = Math.max(score, value / Math.sqrt(query.size));
    }
    return { ...entry, index, score };
  });
  const last = ranked.at(-1);
  const picks = ranked.filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score || b.index - a.index);
  // Keep whole events. Cutting a long sentence can turn a refusal into
  // an acceptance, or omit the result of an offer.
  const seen = new Set<string>();
  const selected: typeof ranked = [];
  let room = 1600;
  if (last && last.id === earlier.at(-1)) picks.unshift(last);
  for (const pick of picks) {
    const { event } = pick;
    if (!event.trim() || seen.has(event) || event.length > room) continue;
    selected.push(pick);
    seen.add(event);
    room -= event.length;
    if (selected.length === 6) break;
  }
  return selected.sort((a, b) => a.index - b.index).map(({ id, event }) => id + ': ' + event);
}

/** Prefer what survived onto the page to a superseded outline when looking back. */
export function pastOutcome(p: Project, scene: string): string {
  const s = p.scenes.get(scene);
  if (!s) return '';
  const actual = remembersProse(p) && sceneEvents(p, s);
  return actual && actual.length ? clip(actual.join(' '), 360) : s.card.outcome;
}

export function proseMemory(p: Project, scene: string): string[] {
  if (!remembersProse(p)) return [];
  const order = sceneOrder(p);
  const idx = order.indexOf(scene);
  if (idx <= 0) return [];
  const card = p.scenes.get(scene)!.card;
  if (p.book.adaptive?.enabled && !p.book.adaptive.form) return relevantEvents(p, card, order.slice(0, idx));
  const tokens = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  const query = tokens(`${card.purpose} ${card.outcome} ${card.reveals.join(' ')}`);
  const outcome = tokens(card.outcome);
  const candidates = order.slice(0, idx).flatMap((id, i) => {
    const s = p.scenes.get(id)!;
    if (i < idx - 3 && !s.card.characters.includes(card.pov)) return [];
    return sceneEvents(p, s).map((event) => {
      const shared = [...tokens(event)].filter((t) => query.has(t));
      const relevance = shared.filter((t) => outcome.has(t)).length;
      return { id, i, event, score: shared.length + relevance * 2 + (i === idx - 1 ? 4 : 0), overlap: shared.length };
    });
  });
  const seen = new Set<string>();
  const selected = candidates.filter((c) => c.i === idx - 1 || c.overlap >= 2)
    .sort((a, b) => b.score - a.score || b.i - a.i)
    .filter(({ event }) => !seen.has(event) && seen.add(event)).slice(0, 2);
  return selected.sort((a, b) => a.i - b.i).map((c) => `${c.id}: ${clip(c.event, 230)}`);
}

export function pointOfView(p: Project, id: string): string {
  const w = p.book.writing;
  if (!w.use_portraits || p.book.kind !== 'novel') return '';
  const portrait = w.portraits?.find((v) => v.character === id);
  const chosen = w.observations?.[id];
  return [
    chosen && `From the author: ${chosen}`,
    portrait && `${portrait.notices} ${portrait.contradiction} ${portrait.memory}`,
  ].filter(Boolean).join('\n');
}

/** Deliberately omit book files, author notes, drafts, locks and the evolving character state.
 * Writing the next page must not invalidate the directions for the rest of the novel. */
export function compositionInput(p: Project): z.infer<typeof CompositionInput> {
  const { title, genre, target_words: words, pov_mode: pov, tense } = p.book;
  const { premise, themes, tone, hard_rules, ending_type, approved } = p.intent;
  return {
    title, genre, words, pov, tense,
    intent: { premise, themes, tone, hard_rules, ending_type, approved },
    cast: [...p.characters.values()].map(({ bio: { id, name, role } }) => ({ id, name, role })).sort((a, b) => a.id.localeCompare(b.id, 'en')),
    scenes: sceneOrder(p).map((id) => {
      const { title, pov, characters, purpose, outcome } = p.scenes.get(id)!.card;
      return { id, title, pov, characters, purpose, outcome };
    }),
  };
}

export function compositionSource(p: Project): string {
  return hashValue(compositionInput(p));
}

export function currentComposition(p: Project) {
  const w = p.book.writing;
  if (p.book.kind !== 'novel' || !w.use_composition || !w.composition) return;
  if (w.composition.source !== compositionSource(p)) return;
  return w.composition;
}

/** A selected fictional opening informs cadence. It is neither history nor an author's own pages. */
export function voiceDirection(p: Project): string {
  const w = p.book.writing;
  const chosen = w.use_voice && p.book.kind === 'novel' && w.voice_direction;
  const v = chosen || currentComposition(p);
  if (!v) return '';
  return [v.direction, w.voice_avoid && `Avoid this habit: ${w.voice_avoid}`, chosen ? clip(v.sample, 1050) : v.sample].filter(Boolean).join('\n\n');
}

export function editingReference(p: Project, limit: number): string {
  // The generated example is a prompt for the first draft. It must never
  // become the benchmark that decides whether those pages survive an edit.
  const direction = p.book.writing.use_voice && p.book.writing.voice_direction ? voiceDirection(p) : '';
  return [direction && `Chosen voice (fictional example, style only):\n${direction}`, authorSamples(p.style.samples)]
    .filter(Boolean).join('\n\n').slice(0, limit);
}

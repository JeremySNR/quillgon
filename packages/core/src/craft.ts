import type { Project, SceneEntry } from './project.js';
import { sceneOrder } from './project.js';
import { clip, wordsPerScene } from './scope.js';
import { proseHash } from './sync.js';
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

/** Prefer what survived onto the page to a superseded outline when looking back. */
export function pastOutcome(p: Project, scene: string): string {
  const s = p.scenes.get(scene);
  if (!s) return '';
  const actual = p.book.kind === 'novel' && p.book.writing.remember_prose && sceneEvents(p, s);
  return actual && actual.length ? clip(actual.join(' '), 360) : s.card.outcome;
}

export function proseMemory(p: Project, scene: string): string[] {
  if (p.book.kind !== 'novel' || !p.book.writing.remember_prose) return [];
  const order = sceneOrder(p);
  const idx = order.indexOf(scene);
  if (idx <= 0) return [];
  const card = p.scenes.get(scene)!.card;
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

/** A selected fictional opening informs cadence. It is neither history nor an author's own pages. */
export function voiceDirection(p: Project): string {
  const w = p.book.writing;
  const v = w.use_voice && p.book.kind === 'novel' && w.voice_direction;
  if (!v) return '';
  return [v.direction, w.voice_avoid && `Avoid this habit: ${w.voice_avoid}`, clip(v.sample, 1050)].filter(Boolean).join('\n\n');
}

export function editingReference(p: Project, limit: number): string {
  const direction = voiceDirection(p);
  return [direction && `Chosen voice (fictional example, style only):\n${direction}`, authorSamples(p.style.samples)]
    .filter(Boolean).join('\n\n').slice(0, limit);
}

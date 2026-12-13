import { z } from 'zod';
import { Redraft } from '../agents/editor.js';
import { ReshapePlan } from '../agents/novel.js';
import type { GraphStore } from '../store.js';
import { hashValue, wordCount } from '../util.js';
import { editable } from './editor.js';

/** A local choice of verbatim stopping points. Offsets are never accepted
 * from the client. A changed book gives every choice a different ID. */
export function stoppingPoints(store: GraphStore, source: string) {
  const scene = store.order().at(-1)!;
  const entry = store.scene(scene);
  if (!editable(entry)) throw new Error('The final scene is locked or out of sync');
  const text = entry.prose!.body.trimEnd();
  const ends = new Set<number>();
  for (const { index, segment } of new Intl.Segmenter('und', { granularity: 'sentence' }).segment(text)) {
    const end = index + segment.trimEnd().length;
    if (segment.trim() && end < text.length) ends.add(end);
  }
  for (const m of text.matchAll(/\S(?=[ \t]*\r?\n\s*\n)/g)) ends.add(m.index + 1);
  const offsets = [...ends].filter((n) => n > 0 && n < text.length).sort((a, b) => a - b);
  const choices = offsets.map((stop, i) => {
    const line = text.slice(offsets[i - 1] ?? 0, stop).trim();
    return { id: hashValue([source, scene, stop]), stop, line };
  }).reverse().filter((c) => wordCount(c.line)).slice(0, 12)
    .map((c) => ({ ...c, words: wordCount(text.slice(c.stop)) })).filter((c) => c.words);
  if (!choices.length) throw new Error('The last scene needs at least two sentences or paragraphs to try a shorter ending');
  return { scene, text, choices, beats: entry.card.beats, outcome: entry.card.outcome };
}
export type EndingMenu = ReturnType<typeof stoppingPoints>;

const EndingSelection = z.object({
  id: z.string().min(1), outcome: z.string().trim().min(1).max(1600).optional(),
  beats: z.array(z.string().trim().min(1).max(1600)).min(1).max(8).optional(),
});
export type EndingSelection = z.infer<typeof EndingSelection>;

/** Unlike a writing assignment, a stopping point permits exactly one
 * deletion at the end of the final scene. Neither a writer nor a style
 * pass is allowed to rewrite the retained passage. */
export function shorterEnding(store: GraphStore, source: string, input: EndingSelection) {
  const selection = EndingSelection.parse(input);
  const { choices, scene, text } = stoppingPoints(store, source);
  const item = choices.find((v) => v.id === selection.id);
  if (!item) throw new Error('Choose a stopping point from the current book');
  const { card } = store.scene(scene);
  const prose = text.slice(0, item.stop);
  const outcome = selection.outcome ?? (card.outcome.trim() || item.line);
  const beats = selection.beats ?? (card.beats.length ? card.beats : [outcome]);
  const purpose = card.purpose.trim() || outcome;
  const summary = 'End the novel ' + item.words + (item.words === 1 ? ' word' : ' words') + ' earlier. Leave the preceding text unchanged.';
  const after = Redraft.parse({ prose, purpose, outcome, beats, summary });
  const plan = ReshapePlan.parse({
    discovery: 'What does the reader already understand before the last beat?',
    evidence: { scene, quote: text.slice(item.stop).trim().slice(0, 400) },
    protect: { scene, quote: item.line.slice(-400) },
    tradeoff: 'Check whether the shorter version loses an answer, a consequence or a moment of pleasure.',
    proposal: summary,
    writes: [{
      scene, title: card.title || scene, pov: card.pov, characters: card.characters,
      location: card.location, time: card.time, change: summary, purpose, outcome,
      words: Math.min(6000, Math.max(50, wordCount(prose))),
    }],
    placements: [], cuts: [], people: [], places: [], turns: [], retire: [],
  });
  return { plan, after, selection };
}

/** Share only an identical prefix. Include the last part of the retained
 * scene in each option so both have enough prose to judge and quote. */
export function finalPages({ original, alternative }: { original: string; alternative: string }) {
  if (!alternative || !original.startsWith(alternative) || original === alternative) {
    throw new Error('The books differ before the chosen closing line');
  }
  const limit = Math.min(original.length - 1000, alternative.length - 500);
  const paragraph = original.lastIndexOf('\n\n', limit);
  const start = paragraph < 0 ? 0 : paragraph + 2;
  return { shared: original.slice(0, start), original: original.slice(start), alternative: alternative.slice(start) };
}

import { breaksContinuity } from './film-clock.js';
import type { ScriptBlock, ScriptNote } from './screenplay.js';

type Page = { scene: string; heading: string; blocks: ScriptBlock[] };

function actionLines(page: Page) {
  return page.blocks.flatMap(({ elements, line }) => elements.flatMap(({ kind, text }, i) => {
    if (kind !== 'action' || !/\p{Ll}/u.test(text)) return [];
    const words = text.normalize('NFKC').toLowerCase().replace(/’/g, "'").match(/\p{L}+(?:'\p{L}+)*/gu) ?? [];
    return words.length >= 4 ? [{ text, line: line + i, words }] : [];
  }));
}

/** Spot a cluster of repeated business across a cut. A single gesture,
 * a repeated line, or even several matches in one paragraph won't do.
 * No plot inference. The reader can decide if the return is deliberate. */
function repeated(older: Page, here: Page) {
  const phrases = new Map<string, number>();
  for (const { words, line } of actionLines(older)) {
    for (const n of [6, 4]) for (let i = 0; i + n <= words.length; i++) {
      const key = words.slice(i, i + n).join(' ');
      phrases.set(key, phrases.has(key) ? 0 : line);
    }
  }
  const seen = new Set<number>();
  let anchor: { line: number; text: string } | undefined;
  for (const row of actionLines(here)) {
    const words = row.words;
    find: for (const n of [6, 4]) for (let i = 0; i + n <= words.length; i++) {
      const source = phrases.get(words.slice(i, i + n).join(' '));
      if (!source || seen.has(source)) continue;
      seen.add(source);
      if (n === 6) anchor ??= row;
      break find;
    }
    if (seen.size >= 3 && anchor) return anchor;
  }
}

/** Keep only the last four scenes. Tokenise action only for an actual
 * return, not on every keypress in a scene with a new heading. */
export function actionRepeats(notes: ScriptNote[]) {
  const recent: Page[] = [];
  return (scene: string, blocks: ScriptBlock[]) => {
    const heading = blocks[0]?.elements[0];
    if (heading?.kind !== 'heading' || blocks.some((b, i) => b.elements.some((e) =>
      (e.kind === 'heading' && i > 0) || ((e.kind === 'heading' || e.kind === 'action') && breaksContinuity(e.text))))) {
      recent.length = 0;
      return;
    }
    const here = { scene, heading: heading.text, blocks };
    const prior = recent.findLast((p) => p.heading === here.heading);
    if (prior && prior !== recent.at(-1)) {
      const hit = repeated(prior, here);
      if (hit) notes.push({
        scene, line: hit.line, kind: 'repeat', quote: hit.text.slice(0, 180),
        message: 'Several actions echo ' + prior.scene + ' in the same setting. Check what has already happened. Keep a deliberate return.',
      });
    }
    recent.push(here);
    if (recent.length > 4) recent.shift();
  };
}

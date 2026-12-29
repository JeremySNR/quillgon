import { cueName, scriptBlocks, type ScriptScene } from '../screenplay.js';
import type { GraphStore } from '../store.js';

/** A short cue must be a unique cast ID and either a first name or
 * explicitly introduced in action on earlier pages. Never infer an
 * identity from a surname, initials, similarity or location. */
export function filmCues(store: GraphStore, pages: ScriptScene[], options: { performances?: boolean } = {}) {
  const cast = [...store.project.characters].map(([id, c]) => ({ id, name: cueName(c.bio.name) }));
  const known = new Map(cast.map(({ id, name }) => [name, id]));
  const short = new Map<string, string>();
  const introduced = new Map<string, number>();
  const possible = new Map<string, { id: string; name: string; prefix: string }>();
  if (store.book.screenplay?.character_led) for (const { id, name } of cast) {
    const cue = id.toUpperCase();
    if (known.has(cue) || cast.some((other) => other.id !== id &&
      (other.id.toUpperCase() === cue || other.name === name || other.name.split(/\s+/).includes(cue)))) continue;
    if (name.startsWith(cue + ' ')) {
      known.set(cue, id);
      short.set(name, cue);
    } else if (name.includes(' ') && /^[\p{Lu}][\p{Lu}\p{M}'-]*$/u.test(cue) && !name.split(' ').includes(cue)) {
      possible.set(cue, { id, name, prefix: name.replace(' ', ' "' + cue + '" ') + ',' });
    }
  }
  // Require the full introduction (e.g. PATRICIA “PAT” WALKER, 42, ...)
  // before the first PAT cue and in the very same on-screen appearance.
  // An already-used cue could belong to somebody else.
  const performed = new Map<string, string>();
  for (const [index, page] of pages.entries()) {
    if (!possible.size && !(options.performances && short.size)) break;
    const action: string[] = [];
    for (const { elements } of scriptBlocks(page.body)) {
      if (possible.size && elements[0].kind === 'action') {
        for (const e of elements) if (/["“]/.test(e.text)) action.push(e.text.replace(/[“”]/g, '"'));
      }
      if (elements[0].kind !== 'character') continue;
      const cue = cueName(elements[0].text);
      const candidate = possible.get(cue);
      if (candidate) {
        possible.delete(cue);
        const { id, name, prefix } = candidate;
        const { card } = store.scene(page.id);
        if (card.characters.includes(id) && !card.film?.heard_only?.includes(id) && action.some((s) => s.startsWith(prefix))) {
          short.set(name, cue);
          known.set(cue, id);
          introduced.set(name, index);
        }
      }
      const id = known.get(cue);
      if (options.performances && id) performed.set(id, cue);
    }
  }
  const shortBefore = (name: string, index: number) =>
    (introduced.get(name) ?? -1) < index ? short.get(name) : undefined;
  return { known, shortBefore, performed };
}

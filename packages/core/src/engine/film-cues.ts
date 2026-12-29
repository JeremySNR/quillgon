import { cueName, scriptBlocks, type ScriptScene } from '../screenplay.js';
import type { GraphStore } from '../store.js';

/** A cast card can say Jo Hart when the pages say JO. Allow the short
 * cue only if the author or planner also used it as the character ID,
 * it is the first word of the name, and nobody else shares it. Never
 * infer an identity from a surname, initials, similarity or location. */
export function filmCues(store: GraphStore) {
  const cast = [...store.project.characters].map(([id, c]) => ({ id, name: cueName(c.bio.name) }));
  const known = new Map(cast.map(({ id, name }) => [name, id]));
  const short = new Map<string, string>();
  if (store.book.screenplay?.character_led) for (const { id, name } of cast) {
    const cue = id.toUpperCase();
    if (!name.startsWith(cue + ' ') || known.has(cue)) continue;
    if (cast.some((other) => other.id !== id && other.name.split(/\s+/).includes(cue))) continue;
    known.set(cue, id);
    short.set(name, cue);
  }
  // Prefer the actual cue used in the last performance. An abbreviation
  // is a possible match, never an instruction to rename a speaker.
  function performed(previous: ScriptScene[]) {
    const names = new Map<string, string>();
    if (short.size) for (const { body } of previous) {
      for (const { elements } of scriptBlocks(body)) {
        if (elements[0].kind !== 'character') continue;
        const cue = cueName(elements[0].text);
        const id = known.get(cue);
        if (id) names.set(id, cue);
      }
    }
    return names;
  }
  return { known, short, performed };
}

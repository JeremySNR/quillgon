import type { AgentSuite } from '../agents/contracts.js';
import { layoutScreenplay } from '../screenplay.js';
import type { GraphStore } from '../store.js';
import { filmBrief, filmReference, filmScenes, type FilmReads } from './film-context.js';
import { filmFormatErrors, spokenLines, FILM_CRITERIA } from './film-draft.js';
import { filmSettings } from './film-plan.js';
import { filmWriterBrief } from './film-memory.js';
import { judgeBothWays, type Verdict } from './judge.js';

export type Rehearsal = { winner: Verdict; reasons: string[]; changes: number };

/** Let two replies change together, even when a line such as "Yes." is
 * repeated. Only actual speech gets an address. Reject a broken exchange
 * as a unit so a correction never loses its corresponding question. */
export async function rehearseFilmScene(store: GraphStore, agents: AgentSuite, id: string, direction: string, reads: FilmReads) {
  const original = store.scene(id).prose?.body;
  if (!original?.trim()) throw new Error('Draft the scene before rehearsing it.');
  const scenes = filmScenes(store);
  const rows = layoutScreenplay([{ id, body: original }]).rows;
  const scene = filmBrief(store, id, scenes, reads, rows);
  const spoken = spokenLines(original);
  if (!spoken.size) throw new Error('This scene has no spoken lines.');
  const lines = original.split(/\r\n?|\n/);
  const source = lines.map((s, i) => spoken.has(i) ? (i + 1) + ' | ' + s : s).join('\n');
  const { changes } = await agents.filmRehearse({ scene: filmWriterBrief(store, scene, scenes, reads), source, direction });
  const unchanged = (reason: string) => ({
    original, body: original, rehearsal: { winner: 'tie', reasons: [reason], changes: 0 } as Rehearsal,
  });
  let count = 0;
  for (const { line, speech } of changes) {
    const text = speech.trim();
    if (!spoken.delete(line - 1) || !text || /[\r\n\u2028\u2029]/.test(speech) || /^\(.*\)$/.test(text)) {
      return unchanged('The suggestion would have changed more than the dialogue.');
    }
    if (lines[line - 1].trim() !== text) {
      lines[line - 1] = text;
      count++;
    }
  }
  if (!count) return unchanged('The rehearsal left the dialogue as written.');
  const body = lines.join('\n');
  const issues = filmFormatErrors(id, body, scene.heading);
  if (issues.length) return unchanged(issues.join(' '));
  const proposedRows = layoutScreenplay([{ id, body }]).rows;
  if (Math.abs(proposedRows - rows) > 4) return unchanged('The revisions need a different amount of space. Try a full scene rewrite.');
  const target = filmSettings(store.book).pages;
  const before = layoutScreenplay(scenes).pages.length;
  const after = layoutScreenplay(scenes.map((s) => s.id === id ? { id, body } : s)).pages.length;
  if (scenes.every((s) => s.body.trim()) && Math.abs(after - target) > Math.abs(before - target)) return unchanged('The new dialogue would move the script further from its page target.');
  const result = await judgeBothWays(agents, {
    task: 'Choose the more playable version. ' + scene.pressure + ' ' + scene.turn + ' ' + direction,
    criteria: FILM_CRITERIA, a: original, b: body, reference: filmReference(scene),
  });
  return { original, body, rehearsal: { ...result, changes: count } };
}

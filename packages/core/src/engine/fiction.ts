import { FictionForm } from '../agents/adaptive.js';
import type { AgentSuite } from '../agents/contracts.js';
import type { Project } from '../project.js';

/** The author determines the form. The project's sizing estimate never
 * becomes a word quota, a scene count or a deadline for the ending. */
export function fictionBrief(p: Project) {
  if (p.book.kind !== 'novel') throw new Error('Choose a fiction project for this kind of draft.');
  const { title, genre, pov_mode, tense, writing } = p.book;
  const { premise, tone, themes, hard_rules, ending_type, notes } = p.intent;
  if (!premise.trim()) throw new Error('Give the writer a story idea first.');
  const pins = [...p.plotPoints.values()].filter((q) => q.locked).map(({ description, position }) => ({ description, position }));
  const voice = writing.use_voice ? writing.voice_direction : undefined;
  const brief = { title, genre, premise, tone, themes, hard_rules, ending_type, notes, pov_mode, tense, pins, voice };
  return 'Author’s brief\n' + JSON.stringify(Object.fromEntries(Object.entries(brief).filter(([, v]) => Array.isArray(v) ? v.length : !!v)));
}

export async function writeFictionPart(
  agents: AgentSuite, form: FictionForm, brief: string, chapters: string[], onText?: (text: string) => void,
) {
  FictionForm.parse(form);
  if (!agents.adaptive?.fiction) throw new Error('This writer cannot draft directly from the brief.');
  if (form === 'story' && chapters.length) throw new Error('A standalone story is already complete.');
  const raw = (await agents.adaptive.fiction({ form, brief, chapters }, onText)).trim();
  const marker = /(?:^|\n)[ \t]*\[\[(CONTINUE|END OF BOOK)\]\]$/.exec(raw);
  if (form !== 'story' && !marker) throw new Error('The writer did not signal a chapter ending. The previous pages are unchanged.');
  const text = (marker ? raw.slice(0, marker.index) : raw).trim();
  if (!text || /\[\[(CONTINUE|END OF BOOK)\]\]/.test(text) || (form === 'story' && marker?.[1] === 'CONTINUE')) {
    throw new Error('The writer returned an incomplete or ambiguous manuscript.');
  }
  if (chapters.some((c) => c.trim() === text)) throw new Error('The writer repeated a whole chapter. The previous pages are unchanged.');
  return { text, complete: form === 'story' || marker?.[1] === 'END OF BOOK' };
}

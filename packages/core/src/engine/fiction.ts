import { z } from 'zod';
import { FictionForm, Id } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { hashValue, wordCount } from '../util.js';
import type { Progress } from './style-passes.js';
import type { Engine } from './engine.js';
import { sourceCheck } from './adaptive-plan.js';
import { extra, isBudgetError } from './adaptive-state.js';
import type { AgentSuite } from '../agents/contracts.js';
import type { Project } from '../project.js';

/** The author determines the form. The project's sizing estimate never
 * becomes a word quota, a scene count or a deadline for the ending. */
export function fictionBrief(p: Project) {
  if (p.book.kind !== 'novel') throw new Error('Choose a fiction project for this kind of draft.');
  const { title, genre, pov_mode, tense, writing } = p.book;
  const { premise, tone, themes, hard_rules, ending_type } = p.intent;
  const option = p.book.adaptive;
  const note = option?.enabled && option.form === 'story' ? option.story_note : undefined;
  const notes = note && note !== p.intent.notes.trim()
    ? [p.intent.notes, note].filter(Boolean).join('\n\n') : p.intent.notes;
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

const report = 'fiction-draft.json';
const Manuscript = z.object({
  version: z.literal(1), form: FictionForm, source: z.string(),
  chapters: z.array(Id), complete: z.boolean(),
});
type Manuscript = z.infer<typeof Manuscript>;

function openManuscript(store: GraphStore, form: FictionForm, brief: string): Manuscript {
  const p = store.project;
  const source = hashValue(brief);
  const raw = store.readReport(report);
  if (raw) {
    const saved = Manuscript.parse(JSON.parse(raw));
    if (saved.form !== form || saved.source !== source) throw new Error('The brief or form changed. Restore it or open the earlier version in History.');
    if (hashValue(saved.chapters) !== hashValue(store.order()) || p.scenes.size !== saved.chapters.length ||
        saved.chapters.some((id) => !p.scenes.get(id)?.prose?.body.trim())) {
      throw new Error('The manuscript structure changed. Check the saved chapters in History.');
    }
    return saved;
  }
  if (store.readReport('adaptive-run.json') || p.structure.acts.length || p.scenes.size || p.characters.size ||
      p.threads.size || p.obligations.size || [...p.plotPoints.values()].some((q) => !q.locked)) {
    throw new Error('Use an empty fiction project for a direct draft. The existing plan and pages are unchanged.');
  }
  return { version: 1, form, source, chapters: [], complete: false };
}

const partId = (n: number) => 's' + String(n).padStart(3, '0');

/** Surround the finished pages with the smallest editable project. The
 * narrator and chapter are filing labels. No fictitious extraction, plot
 * events or invented character facts are credited to a reader. */
function savePart(store: GraphStore, run: Manuscript, part: { text: string; complete: boolean }) {
  const n = run.chapters.length + 1;
  const id = partId(n);
  const ch = 'ch-' + n;
  const title = run.form === 'story' ? store.book.title : 'Chapter ' + n;
  if (store.project.scenes.has(id) || store.project.structure.acts.some((a) => a.chapters.some((c) => c.id === ch))) {
    throw new Error('An existing chapter has this name. Kept your pages.');
  }
  const structure = structuredClone(store.project.structure);
  if (n === 1) {
    store.saveCharacter({ bio: { id: 'narrator', name: 'Narrator', role: 'Narrative viewpoint' } });
    structure.acts.push({ id: 'manuscript', title: store.book.title, chapters: [] });
  }
  const act = structure.acts.at(-1)!;
  act.chapters.push({ id: ch, title, scenes: [id], planned_scenes: 0, summary: '' });
  store.saveStructure(structure);
  store.saveCard({
    id, title, pov: 'narrator', characters: ['narrator'], location: 'unspecified',
  });
  store.saveProse(id, part.text, 'generated');
  // These empty directions were created from this exact text. It is in
  // sync with its container, and has no facts file until a later read.
  store.markInSync(id);
  store.updateBook({ stage: part.complete ? 'complete' : 'prose' });
  const next = { ...run, chapters: [...run.chapters, id], complete: part.complete };
  store.writeReport(report, JSON.stringify(next, null, 2) + '\n');
  if (store.errors().length) throw new Error('The chapter could not be saved safely. Check the project in History.');
  return next;
}

/** A single call for a short story. Books grow one chapter at a time
 * from the preceding text. Stop safely between chapters. A pause never
 * instructs the author to conclude, stretch, cut or rewrite the work. */
export async function draftFiction(
  engine: Engine, form: FictionForm, progress: Progress, onText?: (id: string, text: string | null) => void,
) {
  const { store, agents, pipeline } = engine;
  if (!store.book.adaptive?.enabled || store.book.adaptive.form !== form || !store.repo.isRepo()) {
    throw new Error('Save a version and select this fiction form before drafting.');
  }
  if (pipeline.proposals.get('structures')) throw new Error('Keep or dismiss the pending structure before starting a direct draft.');
  await store.saveEdition('Save the brief before writing fiction');
  const brief = fictionBrief(store.project);
  let run = openManuscript(store, form, brief);
  let written = 0;
  let pause: 'budget' | 'checkpoint' | undefined;
  while (!run.complete) {
    if (written >= 32) { pause = 'checkpoint'; break; }
    const check = sourceCheck(store);
    const chapters = run.chapters.map((id) => store.scene(id).prose!.body);
    const id = partId(chapters.length + 1);
    const label = form === 'story' ? 'the story' : 'chapter ' + (chapters.length + 1);
    progress('write', 'Writing ' + label + ' from the brief and pages', { safe: true });
    let part: Awaited<ReturnType<typeof writeFictionPart>>;
    try {
      part = await extra(store, agents, () => writeFictionPart(agents, form, brief, chapters, (text) => onText?.(id, text)));
    } catch (error) {
      if (!isBudgetError(error)) throw error;
      pause = 'budget';
      break;
    } finally { onText?.(id, null); }
    check();
    const copy = store.preview();
    run = savePart(copy, run, part);
    await store.acceptPreview(copy, 'Save ' + label, check, 'Before writing ' + label);
    written++;
  }
  const words = run.chapters.reduce((n, id) => n + wordCount(store.scene(id).prose!.body), 0);
  return { form, written, words, complete: run.complete, chapters: run.chapters.length, pause };
}

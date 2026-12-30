import { z } from 'zod';
import { Book, FictionForm, Id, Intent, PlotPoint, Structure } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { fromYaml, hashValue, wordCount } from '../util.js';
import type { Progress } from './style-passes.js';
import type { Engine } from './engine.js';
import { sourceCheck } from './adaptive-plan.js';
import { extra, isBudgetError } from './adaptive-state.js';
import type { AgentSuite } from '../agents/contracts.js';
import { parsers, paths, type Project } from '../project.js';

/** The author determines the form. The project's sizing estimate never
 * becomes a word quota, a scene count or a deadline for the ending. */
export function fictionBrief(p: Pick<Project, 'book' | 'intent' | 'plotPoints'>) {
  if (p.book.kind !== 'novel') throw new Error('Choose a fiction project for this kind of draft.');
  const { title, genre, pov_mode, tense, writing } = p.book;
  const { premise, tone, themes, hard_rules, ending_type } = p.intent;
  const option = p.book.adaptive;
  const note = option?.enabled && option.form === 'story' ? option.story_note : undefined;
  const notes = note && note !== p.intent.notes.trim()
    ? [p.intent.notes, note].filter(Boolean).join('\n\n') : p.intent.notes;
  if (!premise.trim()) throw new Error('Give the writer a story idea first.');
  // Match the saved filenames even if the author just pinned two events
  // in a different order. A reload must not change the brief mid-book.
  const pins = [...p.plotPoints.values()].filter((q) => q.locked)
    .sort((a, b) => a.id === b.id ? 0 : paths.plotPoint(a.id) < paths.plotPoint(b.id) ? -1 : 1)
    .map(({ description, position }) => ({ description, position }));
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

/** Start on a new branch at the actual brief, including any premise
 * entered after enabling the experiment. Find the parent of the first
 * chapter on this lineage. Never trust a commit ID in a project file. */
export async function anotherFictionDraft(store: GraphStore) {
  const raw = store.readReport(report);
  if (!raw || !store.repo.isRepo() || store.book.kind !== 'novel') {
    throw new Error('Choose a direct fiction draft with saved chapters.');
  }
  const run = Manuscript.parse(JSON.parse(raw));
  const fail = () => new Error('Could not verify the original brief. Choose a saved version in History.');
  const git = store.repo.git;
  const base = (await git.raw([
    'log', '--first-parent', '--no-renames', '--diff-filter=A', '-1', '--format=%P', '--', 'reports/' + report,
  ])).trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base)) throw fail();
  const read = async (file: string) => {
    const text = await store.repo.readAt(base, file);
    if (text === null) throw fail();
    return text;
  };
  const book = Book.parse(fromYaml(await read(paths.book)));
  if (book.kind !== 'novel' || !book.adaptive?.enabled || book.adaptive.form !== run.form ||
      Structure.parse(fromYaml(await read(paths.structure))).acts.length) throw fail();
  const intent = Intent.parse(parsers.intent(await read(paths.intent)));
  const plotPoints = new Map<string, PlotPoint>();
  const files = await git.raw(['ls-tree', '-rz', '--name-only', base, '--', 'plot-points']);
  for (const file of files.split('\0').filter((f) => f.endsWith('.yaml')).sort()) {
    const point = PlotPoint.parse(fromYaml(await read(file)));
    if (file !== paths.plotPoint(point.id) || !point.locked) throw fail();
    plotPoints.set(point.id, point);
  }
  if (hashValue(fictionBrief({ book, intent, plotPoints })) !== run.source ||
      store.readReport(report) !== raw) throw fail();
  // continueFrom checkpoints newer edits, verifies ancestry, then opens
  // a fresh working copy. The local spending ledger is outside history.
  return store.continueFrom(base);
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

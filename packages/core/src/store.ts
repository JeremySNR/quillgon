import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  Book,
  isLifeBook,
  FactGlossary,
  Locations,
  Obligation,
  StyleSheet,
  IdeaBoard,
  Notebook,
  Questions,
  SceneNotes,
  Session,
  Story,
  CharacterBio,
  CharacterState,
  CharacterVoice,
  Id,
  Intent,
  PlotPoint,
  ProseMeta,
  SceneCard,
  SceneFacts,
  Structure,
  Thread,
  Timeline,
} from './schemas/index.js';
import {
  loadProject,
  parseOrThrow,
  paths,
  sceneOrder,
  scenePlaces,
  serialise,
  stateAt,
  stateBefore,
  validateReferences,
  type Issue,
  type Project,
  type ProseFile,
} from './project.js';
import { ProjectIndex } from './index-db.js';
import { assertBranch, DirtyTreeError, Repo } from './git.js';
import { cardHash, proseHash, projectSync, sceneSync } from './sync.js';
import { parseBannedPatterns } from './style.js';
import { timestamp, toYaml, wordCount } from './util.js';

export interface OpenOptions {
  /** Use an in-memory index instead of .engine/index.sqlite (tests). */
  memoryIndex?: boolean;
  /** Skip the index entirely (validation-only commands). */
  noIndex?: boolean;
}

/**
 * The graph store is the only thing that writes to the manuscript repo.
 * Agents return structured results; the store validates and writes them,
 * keeps the derived index current, and commits.
 */
export class GraphStore {
  project!: Project;
  issues: Issue[] = [];
  private fileIssues: Issue[] = [];
  index: ProjectIndex | null = null;
  readonly repo: Repo;
  /** Files written since they were last committed, with the write sequence of the latest write. */
  private dirty = new Map<string, number>();
  private writeSeq = 0;
  private staged?: Map<string, string>;
  private archives = new Map<string, string>();
  private listeners = new Set<(e: StoreEvent) => void>();

  private constructor(readonly dir: string, private opts: OpenOptions) {
    this.repo = new Repo(dir);
  }

  static open(dir: string, opts: OpenOptions = {}): GraphStore {
    const s = new GraphStore(path.resolve(dir), opts);
    s.reload();
    // Checkpoints stage the whole tree, so the index (and a life story's recordings) must be
    // ignored even in an older repo.
    if (s.repo.isRepo()) s.repo.ensureIgnored(s.ignoredExtra());
    return s;
  }

  /** What else this book keeps out of git: a life story's recordings. */
  ignoredExtra(): string[] {
    return isLifeBook(this.project.book) ? ['audio/'] : [];
  }

  /** Re-read every file from disk and rebuild the index. */
  reload() {
    const { project, issues } = loadProject(this.dir);
    this.project = project;
    this.issues = issues;
    const refIssues = new Set(validateReferences(project).map((i) => `${i.file}|${i.path}|${i.message}`));
    this.fileIssues = issues.filter((i) => !refIssues.has(`${i.file}|${i.path}|${i.message}`));
    if (!this.opts.noIndex) {
      if (!this.index) this.index = this.opts.memoryIndex ? new ProjectIndex(':memory:') : ProjectIndex.forProject(this.dir);
      this.index.rebuild(project);
    }
    this.emit({ type: 'reloaded' });
  }

  close() {
    this.index?.close();
    this.index = null;
  }

  on(fn: (e: StoreEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: StoreEvent) {
    for (const fn of this.listeners) fn(e);
  }

  // --------------------------------------------------------------- reads

  get book() {
    return this.project.book;
  }
  order(): string[] {
    return sceneOrder(this.project);
  }
  places() {
    return scenePlaces(this.project);
  }
  scene(id: string) {
    const s = this.project.scenes.get(id);
    if (!s) throw new Error(`unknown scene "${id}"`);
    return s;
  }
  stateAt(character: string, scene: string) {
    return stateAt(this.project, character, scene);
  }
  stateBefore(character: string, scene: string) {
    return stateBefore(this.project, character, scene);
  }
  sync() {
    return projectSync(this.project);
  }
  sceneSync(id: string) {
    return sceneSync(this.scene(id));
  }
  errors() {
    return this.issues.filter((i) => i.severity === 'error');
  }

  // --------------------------------------------------------------- low-level write

  private write(rel: string, text: string) {
    if (this.staged) {
      this.staged.set(rel, text);
      return;
    }
    const abs = path.join(this.dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    this.dirty.set(rel, ++this.writeSeq);
  }

  private remove(rel: string) {
    if (this.staged) throw new Error('A preview cannot remove files');
    const abs = path.join(this.dir, rel);
    if (fs.existsSync(abs)) fs.rmSync(abs, { recursive: true, force: true });
    this.dirty.set(rel, ++this.writeSeq);
  }

  private after(entity: string) {
    // File-level problems persist until that file is rewritten; reference problems are recomputed.
    for (const rel of this.dirty.keys()) this.fileIssues = this.fileIssues.filter((i) => i.file !== rel);
    this.issues = [...this.fileIssues, ...validateReferences(this.project)];
    this.index?.update(this.project);
    this.emit({ type: 'changed', entity });
  }

  // --------------------------------------------------------------- entity writes

  saveBook(value: unknown) {
    const book = parseOrThrow(Book, value, paths.book);
    this.write(paths.book, toYaml(book));
    this.project.book = book;
    this.after('book');
    return book;
  }

  updateBook(patch: Partial<Book>) {
    return this.saveBook({ ...this.project.book, ...patch });
  }

  saveIntent(value: unknown) {
    const intent = parseOrThrow(Intent, value, paths.intent);
    this.write(paths.intent, serialise.intent(intent));
    this.project.intent = intent;
    this.after('intent');
    return intent;
  }

  savePlotPoint(value: unknown) {
    const pp = parseOrThrow(PlotPoint, value, 'plot-points/?.yaml');
    this.write(paths.plotPoint(pp.id), toYaml(pp));
    this.project.plotPoints.set(pp.id, pp);
    this.after(`plot:${pp.id}`);
    return pp;
  }

  deletePlotPoint(id: string) {
    this.remove(paths.plotPoint(id));
    this.project.plotPoints.delete(id);
    this.after(`plot:${id}`);
  }

  saveThread(value: unknown) {
    const t = parseOrThrow(Thread, value, 'threads/?.yaml');
    this.write(paths.thread(t.id), toYaml(t));
    this.project.threads.set(t.id, t);
    this.after(`thread:${t.id}`);
    return t;
  }

  deleteThread(id: string) {
    this.remove(paths.thread(id));
    this.project.threads.delete(id);
    this.after(`thread:${id}`);
  }

  saveObligation(value: unknown) {
    const o = parseOrThrow(Obligation, value, 'obligations/?.yaml');
    this.write(paths.obligation(o.id), toYaml(o));
    this.project.obligations.set(o.id, o);
    this.after(`obligation:${o.id}`);
    return o;
  }

  deleteObligation(id: string) {
    this.remove(paths.obligation(id));
    this.project.obligations.delete(id);
    for (const s of this.project.scenes.values()) {
      if (s.card.sets_up.includes(id) || s.card.pays_off.includes(id))
        this.saveCard({ ...s.card, sets_up: s.card.sets_up.filter((x) => x !== id), pays_off: s.card.pays_off.filter((x) => x !== id) });
    }
    this.after(`obligation:${id}`);
  }

  saveCharacter(value: { bio: unknown; voice?: unknown; state?: unknown }) {
    const bio = parseOrThrow(CharacterBio, value.bio, 'characters/?/bio.md');
    const prev = this.project.characters.get(bio.id);
    const voice = parseOrThrow(CharacterVoice, value.voice ?? prev?.voice ?? {}, paths.voice(bio.id));
    const state = parseOrThrow(CharacterState, value.state ?? prev?.state ?? {}, paths.state(bio.id));
    this.write(paths.bio(bio.id), serialise.bio(bio));
    this.write(paths.voice(bio.id), serialise.voice(voice));
    this.write(paths.state(bio.id), toYaml(state));
    this.project.characters.set(bio.id, { id: bio.id, bio, voice, state });
    this.after(`character:${bio.id}`);
    return this.project.characters.get(bio.id)!;
  }

  saveCharacterState(id: string, value: unknown) {
    const ch = this.project.characters.get(id);
    if (!ch) throw new Error(`unknown character "${id}"`);
    const state = parseOrThrow(CharacterState, value, paths.state(id));
    this.write(paths.state(id), toYaml(state));
    ch.state = state;
    this.after(`character:${id}`);
    return state;
  }

  saveStructure(value: unknown) {
    const st = parseOrThrow(Structure, value, paths.structure);
    this.write(paths.structure, toYaml(st));
    this.project.structure = st;
    this.after('structure');
    return st;
  }

  saveTimeline(value: unknown) {
    const tl = parseOrThrow(Timeline, value, paths.timeline);
    tl.events.sort((a, b) => a.when.localeCompare(b.when));
    this.write(paths.timeline, toYaml(tl));
    this.project.timeline = tl;
    this.after('timeline');
    return tl;
  }

  saveFactGlossary(value: unknown) {
    const g = parseOrThrow(FactGlossary, value, paths.factGlossary);
    this.write(paths.factGlossary, toYaml(g));
    this.project.factGlossary = g;
    this.after('facts');
    return g;
  }

  /** Add facts that don't exist yet; existing ids are left alone. */
  addFacts(facts: { id: string; statement: string }[]) {
    const g = structuredClone(this.project.factGlossary);
    let added = 0;
    for (const f of facts) if (!g.facts.some((x) => x.id === f.id)) (g.facts.push(f), added++);
    if (added) this.saveFactGlossary(g);
  }

  saveLocations(value: unknown) {
    const l = parseOrThrow(Locations, value, paths.locations);
    this.write(paths.locations, toYaml(l));
    this.project.locations = l;
    this.after('locations');
    return l;
  }

  addLocations(locs: { id: string; name: string; description?: string }[]) {
    const l = structuredClone(this.project.locations);
    let added = 0;
    for (const x of locs)
      if (!l.locations.some((y) => y.id === x.id)) (l.locations.push({ id: x.id, name: x.name, description: x.description ?? '', near: [] }), added++);
    if (added) this.saveLocations(l);
  }

  saveIdea(value: unknown) {
    const idea = parseOrThrow(IdeaBoard, value, paths.idea);
    this.write(paths.idea, toYaml(idea));
    this.project.idea = idea;
    this.after('idea');
    return idea;
  }

  saveStyleSheet(value: unknown) {
    const sheet = parseOrThrow(StyleSheet, value, paths.styleSheet);
    this.write(paths.styleSheet, toYaml(sheet));
    this.project.style.sheet = sheet;
    this.after('style');
    return sheet;
  }

  saveStyle(value: { samples?: string; banned?: string }) {
    if (value.banned !== undefined) {
      const banned = parseBannedPatterns(value.banned);
      this.write(paths.banned, value.banned);
      this.project.style.banned = banned;
      this.project.style.bannedRaw = value.banned;
    }
    if (value.samples !== undefined) {
      this.write(paths.samples, value.samples);
      this.project.style.samples = value.samples;
    }
    this.after('style');
  }

  /**
   * Save a scene card. If the prose was in sync and `adoptIntoProse` is set (the card was
   * changed to match the prose, e.g. by extraction), the prose is re-stamped as generated
   * from the new card; otherwise the scene becomes card_ahead.
   */
  saveCard(value: unknown, opts: { adoptIntoProse?: boolean } = {}) {
    const card = parseOrThrow(SceneCard, value, 'scenes/?/card.yaml');
    const existing = this.project.scenes.get(card.id);
    this.write(paths.card(card.id), toYaml(card));
    const entry = existing ?? { id: card.id, card, prose: null, facts: null };
    entry.card = card;
    this.project.scenes.set(card.id, entry);
    if (opts.adoptIntoProse && entry.prose) {
      entry.prose.meta.generated_from = cardHash(card);
      this.write(paths.prose(card.id), serialise.prose(entry.prose));
    }
    this.after(`scene:${card.id}`);
    return entry;
  }

  /**
   * Save prose. `source` decides how hashes move:
   *  - 'generated': written from the current card; generated_from = card hash.
   *  - 'author': hand edit; hashes untouched so the scene shows prose_ahead until extracted.
   */
  saveProse(id: string, body: string, source: 'generated' | 'author', meta: Partial<ProseMeta> = {}) {
    const entry = this.scene(id);
    const prev = entry.prose?.meta ?? ProseMeta.parse({});
    const next: ProseFile = {
      meta: parseOrThrow(ProseMeta, { ...prev, ...meta, word_count: wordCount(body) }, paths.prose(id)),
      body: body.trim(),
    };
    if (source === 'generated') next.meta.generated_from = cardHash(entry.card);
    entry.prose = next;
    this.write(paths.prose(id), serialise.prose(next));
    this.after(`scene:${id}`);
    return entry;
  }

  /** Record that the prose has been read back into the graph. */
  markExtracted(id: string, facts: unknown) {
    const entry = this.scene(id);
    if (!entry.prose) throw new Error(`scene "${id}" has no prose to extract from`);
    const ph = proseHash(entry.prose.body);
    const f = parseOrThrow(SceneFacts, { ...(facts as object), extracted_from: ph }, paths.facts(id));
    entry.facts = f;
    entry.prose.meta.last_extracted = ph;
    this.write(paths.facts(id), toYaml(f));
    this.write(paths.prose(id), serialise.prose(entry.prose));
    this.after(`scene:${id}`);
    return f;
  }

  /** Accept the current card+prose pair as reconciled (author says: these agree). */
  markInSync(id: string) {
    const entry = this.scene(id);
    if (!entry.prose) return;
    entry.prose.meta.generated_from = cardHash(entry.card);
    entry.prose.meta.last_extracted = proseHash(entry.prose.body);
    this.write(paths.prose(id), serialise.prose(entry.prose));
    this.after(`scene:${id}`);
  }

  setSceneStatus(id: string, patch: { status?: SceneCard['status']; lock?: SceneCard['lock'] }) {
    const entry = this.scene(id);
    const card = { ...entry.card, ...patch };
    this.saveCard(card);
    if (entry.prose && patch.status) {
      entry.prose.meta.status = patch.status;
      this.write(paths.prose(id), serialise.prose(entry.prose));
    }
  }

  /** Delete a scene. Returns the characters whose state had an entry for it. */
  deleteScene(id: string): string[] {
    const states: string[] = [];
    this.remove(`scenes/${id}`);
    this.project.scenes.delete(id);
    const st = structuredClone(this.project.structure);
    for (const a of st.acts) for (const c of a.chapters) c.scenes = c.scenes.filter((s) => s !== id);
    this.saveStructure(st);
    for (const ch of this.project.characters.values()) {
      if (ch.state[id]) {
        const { [id]: _gone, ...rest } = ch.state;
        this.saveCharacterState(ch.id, rest);
        states.push(ch.id);
      }
    }
    this.after(`scene:${id}`);
    return states;
  }

  // --------------------------------------------------------------- life stories

  saveStory(value: unknown) {
    const st = parseOrThrow(Story, value, 'stories/?.yaml');
    this.write(paths.story(st.id), toYaml(st));
    this.project.stories.set(st.id, st);
    this.after(`story:${st.id}`);
    return st;
  }

  deleteStory(id: string) {
    this.remove(paths.story(id));
    this.project.stories.delete(id);
    this.after(`story:${id}`);
  }

  saveSession(value: unknown) {
    const se = parseOrThrow(Session, value, 'sessions/?.yaml');
    this.write(paths.session(se.id), toYaml(se));
    this.project.sessions.set(se.id, se);
    this.after(`session:${se.id}`);
    return se;
  }

  saveQuestions(value: unknown) {
    const q = parseOrThrow(Questions, value, paths.questions);
    this.write(paths.questions, toYaml(q));
    this.project.questions = q;
    this.after('questions');
    return q;
  }

  saveNotebook(value: unknown) {
    const n = parseOrThrow(Notebook, value, paths.notebook);
    this.write(paths.notebook, toYaml(n));
    this.project.notebook = n;
    this.after('notebook');
    return n;
  }

  saveNotes(sceneId: string, value: unknown) {
    const entry = this.scene(sceneId);
    const notes = parseOrThrow(SceneNotes, value, paths.notes(sceneId));
    this.write(paths.notes(sceneId), toYaml(notes));
    entry.notes = notes;
    this.after(`scene:${sceneId}`);
    return notes;
  }

  /** Keep a recording next to its session. Never committed (audio/ is git-ignored). */
  saveAudio(session: string, file: string, data: Uint8Array) {
    if (!/^[a-z0-9-]+$/.test(session) || !/^[a-z0-9-]+\.wav$/.test(file)) throw new Error('invalid recording name');
    const abs = path.join(this.dir, paths.audio(session, file));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data, { mode: 0o600 });
    return paths.audio(session, file);
  }

  readAudio(session: string, file: string): Buffer | null {
    if (!/^[a-z0-9-]+$/.test(session) || !/^[a-z0-9-]+\.wav$/.test(file)) return null;
    const abs = path.join(this.dir, paths.audio(session, file));
    return fs.existsSync(abs) ? fs.readFileSync(abs) : null;
  }

  // --------------------------------------------------------------- reports

  writeReport(name: string, content: string) {
    const rel = `${paths.reports}/${name}`;
    this.write(rel, content);
    return rel;
  }

  readReport(name: string): string | null {
    const staged = this.staged?.get(`${paths.reports}/${name}`);
    if (staged !== undefined) return staged;
    const abs = path.join(this.dir, paths.reports, name);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  }

  listReports(prefix = ''): string[] {
    const dir = path.join(this.dir, paths.reports);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.startsWith(prefix))
      .sort();
  }

  appendReport(name: string, line: string) {
    if (this.staged) {
      // Only the chosen version's repairs belong in the health log.
      // API usage is always recorded on the real project, for both takes.
      if (name === 'health.jsonl' && this.book.adaptive?.enabled) {
        this.writeReport(name, (this.readReport(name) ?? '') + (line.endsWith('\n') ? line : line + '\n'));
      }
      return;
    }
    const abs = path.join(this.dir, paths.reports, name);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.appendFileSync(abs, line.endsWith('\n') ? line : line + '\n');
    this.dirty.set(`${paths.reports}/${name}`, ++this.writeSeq);
  }

  // --------------------------------------------------------------- git

  /** An isolated copy for a linked edit. Model inputs and all graph updates see the
   * preceding changes, but no manuscript file or search index is touched. */
  preview(): GraphStore {
    const scratch = new GraphStore(this.dir, { noIndex: true });
    scratch.project = structuredClone(this.project);
    scratch.fileIssues = [...this.fileIssues];
    scratch.issues = [...this.issues];
    scratch.staged = new Map();
    return scratch;
  }

  /** Snapshot only the completed part of a first draft. A later failed
   * extraction or a partial second scene must not escape the preview. */
  completedDraft() {
    if (!this.staged || this.archives.size) throw new Error('Expected a writing preview');
    const copy = this.preview();
    copy.staged = new Map(this.staged);
    return copy;
  }

  /** A cut leaves the manuscript but remains available, even without git.
   * Only intact scene folders can be moved, never an arbitrary model path.
   * The caller must remap all story references before accepting the preview. */
  archiveScene(id: string, version: string) {
    if (!this.staged || !/^[a-f0-9-]{36}$/.test(version)) throw new Error('Cuts require a structural preview');
    const scene = this.scene(Id.parse(id));
    if (scene.card.lock !== 'none' || scene.card.status === 'locked' || scene.prose?.meta.status === 'locked') {
      throw new Error('A locked scene cannot be archived');
    }
    const source = 'scenes/' + id;
    const target = 'cuts/' + version + '/' + id;
    this.checkArchive(source, target);
    this.archives.set(source, target);
    this.project.scenes.delete(id);
    this.after('scene:' + id);
  }

  private checkArchive(source: string, target: string) {
    for (const rel of ['scenes', source, 'cuts', path.dirname(target)]) {
      const file = path.join(this.dir, rel);
      if (fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory() === false) throw new Error('Unsafe archive path');
    }
    const known = new Set(['card.yaml', 'prose.md', 'facts.yaml', 'notes.yaml']);
    const files = fs.readdirSync(path.join(this.dir, source), { withFileTypes: true });
    if (!files.some((f) => f.name === 'card.yaml') || files.some((f) => !f.isFile() || !known.has(f.name)) ||
        fs.lstatSync(path.join(this.dir, target), { throwIfNoEntry: false }) ||
        [...(this.staged?.keys() ?? [])].some((rel) => rel.startsWith(source + '/'))) {
      throw new Error(`Cannot safely archive ${source}. Check the scene folder for other files.`);
    }
  }

  private checkPreviewFiles() {
    // A project may have been unpacked or edited outside the app. Never
    // follow a link while installing a preview or restoring its source.
    for (const [source, target] of this.archives) this.checkArchive(source, target);
    for (const rel of this.staged!.keys()) {
      let current = this.dir;
      for (const part of rel.split(/[\\/]/)) {
        current = path.join(current, part);
        const entry = fs.lstatSync(current, { throwIfNoEntry: false });
        if (!entry) break;
        if (entry.isSymbolicLink() || (current === path.join(this.dir, rel) ? !entry.isFile() || entry.nlink > 1 : !entry.isDirectory())) {
          throw new Error(`Cannot safely write ${rel}. Check for links or unexpected files.`);
        }
      }
    }
  }

  /** Keep the completed first take on its own branch, including the
   * preceding scenes and their facts if the chapter is still in progress. */
  async keepFirstTake(scratch: GraphStore, check: () => void) {
    if (this.staged || !scratch.staged || scratch.dir !== this.dir || scratch.archives.size) throw new Error('Invalid first take');
    check();
    scratch.checkPreviewFiles();
    await this.saveEdition('Save the manuscript before a linked choice');
    check();
    const name = 'first-take-' + randomUUID().slice(0, 10);
    return this.repo.saveFirstTake(scratch.staged, name);
  }

  /** Publish only graph files produced by the validated store methods. A linked edit
   * is one history entry. Keep a preceding uncommitted version independently undoable. */
  async acceptPreview(scratch: GraphStore, message: string, check: () => void, checkpoint = 'Checkpoint before second draft') {
    if (!scratch.staged || scratch.dir !== this.dir || this.staged) throw new Error('Invalid preview');
    const files = [...scratch.staged.keys(), ...scratch.archives.keys(), ...scratch.archives.values()];
    if (!files.length) throw new Error('Empty preview');
    scratch.checkPreviewFiles();
    check();
    await this.commit(checkpoint, { files });
    scratch.checkPreviewFiles();
    check();
    const previous = new Map<string, string | null>();
    const archived: [string, string][] = [];
    const seq = this.writeSeq;
    let hash: string | null;
    try {
      for (const [source, target] of scratch.archives) {
        const from = path.join(this.dir, source);
        const to = path.join(this.dir, target);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(from, to);
        archived.push([from, to]);
      }
      for (const [rel, text] of scratch.staged) {
        const file = path.join(this.dir, rel);
        previous.set(rel, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
        this.write(rel, text);
      }
      // Usage is appended to the real project while the pages are written
      // in a preview. Include only the log the app actually wrote. Never
      // stage the whole reports folder or restore the spending balance.
      const usage = paths.reports + '/costs.jsonl';
      if (this.book.adaptive?.enabled && this.dirty.has(usage) && !files.includes(usage)) files.push(usage);
      hash = await this.commit(message, { files });
    } catch (err) {
      for (const [rel, value] of previous) {
        // A concurrent author save must survive a failed commit.
        if ((this.dirty.get(rel) ?? 0) > seq + scratch.staged.size) continue;
        const file = path.join(this.dir, rel);
        if (value === null) {
          fs.rmSync(file, { force: true });
          // An empty scene or character directory would be mistaken for a
          // broken entity on reload after a failed insertion.
          const parent = path.dirname(file);
          if (/^(scenes|characters)\//.test(rel) && fs.existsSync(parent) && !fs.readdirSync(parent).length) fs.rmdirSync(parent);
        }
        else fs.writeFileSync(file, value);
      }
      for (const [from, to] of archived.reverse()) if (!fs.existsSync(from)) fs.renameSync(to, from);
      this.reload();
      throw err;
    }
    this.reload();
    return hash;
  }

  /**
   * Commit what the store has written (or just `files`), and nothing else. Edits made in
   * another editor, or files the author is still working on elsewhere, never ride along
   * in an unrelated commit, so reverting that commit cannot undo them.
   */
  async commit(message: string, opts: { files?: string[] } = {}): Promise<string | null> {
    if (!this.repo.isRepo()) return null;
    const files = opts.files ?? [...this.dirty.keys()];
    const seq = this.writeSeq;
    const hash = await this.repo.commit(message, { files });
    this.settle(files, seq);
    if (hash) this.emit({ type: 'committed', hash, message });
    return hash;
  }

  /**
   * Commit everything in the working tree, including edits made outside the app (or
   * everything except `exclude`). For explicit checkpoints: a new book, before a revert.
   */
  async checkpoint(message: string, opts: { exclude?: string[] } = {}): Promise<string | null> {
    if (!this.repo.isRepo()) return null;
    const seq = this.writeSeq;
    const exclude = opts.exclude ?? [];
    const hash = await this.repo.commit(message, exclude.length ? { exclude } : {});
    const ex = new Set(exclude);
    this.settle([...this.dirty.keys()].filter((f) => !ex.has(f)), seq);
    if (hash) this.emit({ type: 'committed', hash, message });
    return hash;
  }

  /** Preserve manuscript files edited outside the desktop as well as
   * autosaves. Never sweep unrelated untracked files into the book. */
  async saveEdition(message: string) {
    if (!this.repo.isRepo() || !await this.repo.head()) throw new Error('This project needs a saved version in History.');
    const owned = /^(?:(?:book|structure|timeline|locations|facts|idea)\.yaml|intent\.md|(?:plot-points|threads|obligations|stories|sessions)\/[a-z0-9-]+\.yaml|characters\/[a-z0-9-]+\/(?:bio\.md|voice\.md|state\.yaml)|scenes\/[a-z0-9-]+\/(?:card\.yaml|facts\.yaml|notes\.yaml|prose\.md)|ghostwriter\/(?:questions|notebook)\.yaml|style\/(?:style\.yaml|samples\.md|banned-patterns\.md))$/;
    const external = (await this.repo.git.status(['--untracked-files=all'])).files
      .flatMap(({ path: file, from, index }) => (from ? [from, file] : [file])
        .filter((rel) => owned.test(rel) || (index !== '?' && rel.startsWith('reports/'))))
      .filter((file) => !this.dirty.has(file));
    await this.commit(message, { files: [...new Set([...this.dirty.keys(), ...external])] });
    if (external.length) this.reload();
  }

  /** An automatic bookmark is a return point, not a working draft.
   * Open an editable copy, so opening it again always recovers the same
   * pages. An ordinary user-created what-if is still opened in place. */
  async openWhatIf(name: string) {
    assertBranch(name);
    const { all, current } = await this.repo.branches();
    if (!all.includes(name)) throw new Error('This what-if no longer exists.');
    const saved = /^(?:before-adaptive-[0-9a-f]{10}|first-take-[0-9a-f]{8}-[0-9a-f])$/.test(name);
    if (saved || this.book.adaptive || current.startsWith('version-')) {
      await this.saveEdition('Save work before opening a what-if');
      if ((await this.repo.git.status()).files.some((f) => f.index !== '?')) throw new DirtyTreeError('Save the outstanding edits before switching versions.');
      if (saved) {
        const hash = (await this.repo.git.revparse(['refs/heads/' + name])).trim();
        const copy = 'version-' + hash.slice(0, 8) + '-' + randomUUID().slice(0, 6);
        await this.repo.git.checkoutBranch(copy, hash);
      } else await this.repo.git.checkout(name);
    } else {
      await this.repo.switchBranch(name);
    }
    this.reload();
    return { current: await this.repo.currentBranch(), copied: saved };
  }

  /** Continue at a whole saved edition without asking git to invert
   * overlapping edits to the same file. The current edition stays named. */
  async continueFrom(hash: string) {
    if (!this.repo.isRepo()) throw new Error('This project has no saved versions.');
    const from = await this.repo.currentBranch();
    if (!from || from === 'HEAD') throw new Error('Choose a project branch before starting another version.');
    await this.saveEdition('Save work before continuing from history');
    const name = 'version-' + hash.slice(0, 8) + '-' + randomUUID().slice(0, 6);
    await this.repo.continueFrom(hash, name);
    this.reload();
    return { from, name };
  }

  /**
   * Revert commits (newest first) as one commit, after checkpointing pending work. An
   * autosave can land between the checkpoint and the revert; then checkpoint again.
   */
  async revertCommits(hashes: string[], message: string): Promise<string | null> {
    for (let attempt = 1; ; attempt++) {
      await this.checkpoint('Checkpoint before revert');
      try {
        return await this.repo.revertAll(hashes, message);
      } catch (e) {
        if (!(e instanceof DirtyTreeError) || attempt >= 3) throw e;
      }
    }
  }

  /** Forget files that are now committed, unless they were written again while committing. */
  private settle(files: string[], seq: number) {
    for (const f of files) if ((this.dirty.get(f) ?? Infinity) <= seq) this.dirty.delete(f);
  }

  hasUncommitted() {
    return this.dirty.size > 0;
  }

  /** A point in the write history; see writtenSince. */
  writeMark(): number {
    return this.writeSeq;
  }

  /** Uncommitted files written after a writeMark. */
  writtenSince(mark: number): string[] {
    return [...this.dirty].filter(([, seq]) => seq > mark).map(([f]) => f);
  }

  /** Files written and not yet committed. */
  uncommitted(): string[] {
    return [...this.dirty.keys()];
  }

  // --------------------------------------------------------------- prompts

  /** Save (or with null, remove) the book's override of an agent's prompt. */
  savePrompt(agent: string, text: string | null) {
    if (!/^[a-z][a-z-]*$/.test(agent)) throw new Error(`invalid agent name "${agent}"`);
    const rel = `prompts/${agent}.md`;
    if (text === null) this.remove(rel);
    else this.write(rel, text);
    this.emit({ type: 'changed', entity: `prompt:${agent}` });
  }

  stamp() {
    return timestamp();
  }
}

export type StoreEvent =
  | { type: 'reloaded' }
  | { type: 'changed'; entity: string }
  | { type: 'committed'; hash: string; message: string };

import fs from 'node:fs';
import path from 'node:path';
import type { AgentSuite } from '../agents/contracts.js';
import { FilmCoverage } from '../agents/screenplay.js';
import { cueName, layoutScreenplay, scriptBlocks, scriptChecks, scriptLength } from '../screenplay.js';
import type { GraphStore } from '../store.js';
import { paths } from '../project.js';
import { canGenerate, proseHash } from '../sync.js';
import { hashValue } from '../util.js';
import type { Progress } from './style-passes.js';
import { draftTogether } from './adaptive-draft.js';
import { manuscriptCheck, safeToDraftPair } from './adaptive-plan.js';
import { closeReading, explore, entering } from './adaptive-reader.js';
import { filmSettings, importFountain, planFilm } from './film-plan.js';
import { rehearseFilmScene, type Rehearsal } from './film-rehearsal.js';
import { polishScene, type PolishReport } from './film-polish.js';
import { filmProofs, filmStory } from './film-story.js';
import { resumableDraft } from './film-resume.js';
import { filmBrief, filmScenes, type FilmReads } from './film-context.js';
import { draftFilmScene, proposeFilmRevision } from './film-draft.js';

type CoverageReport = { hash: string; briefHash?: string; at: string; coverage: FilmCoverage };

export class Screenplay {
  constructor(private store: GraphStore, private agents: AgentSuite) {}

  async plan(progress: Progress = () => undefined) {
    if (this.store.book.kind === 'screenplay' && !this.store.project.scenes.size && !this.store.project.structure.acts.length) {
      await explore(this.store, this.agents, progress);
    }
    return planFilm(this.store, this.agents, progress);
  }

  import(source: string) {
    return importFountain(this.store, source);
  }

  private readReport<T>(name: string, fallback: T): T {
    try {
      return JSON.parse(this.store.readReport(name) ?? 'null') ?? fallback;
    } catch {
      return fallback;
    }
  }

  private reads() {
    return this.readReport<FilmReads>('film-scenes.json', {});
  }

  private briefHash() {
    const { title, genre, screenplay } = this.store.book;
    const { premise, tone, hard_rules, ending_type } = this.store.project.intent;
    return hashValue({ title, genre, premise, tone, hard_rules, ending_type, pages: screenplay?.pages, continuity: screenplay?.continuity,
      character_led: screenplay?.character_led || undefined });
  }

  summary() {
    const settings = filmSettings(this.store.book);
    const scenes = filmScenes(this.store);
    const drafted = scenes.filter((s) => s.body.trim());
    const layout = layoutScreenplay(drafted);
    const spans: Record<string, { from: number; to: number }> = {};
    layout.pages.forEach((lines, i) => {
      for (const line of lines) {
        spans[line.scene] ??= { from: i + 1, to: i + 1 };
        spans[line.scene].to = i + 1;
      }
    });
    const report = this.readReport<CoverageReport | null>('film-coverage.json', null);
    const missing = scenes.length - drafted.length;
    // Keep unwritten gaps between clock readings, even though an empty
    // scene has no lines to check or typeset.
    const checks = scriptChecks(scenes, { skipUnwritten: true });
    const reads = this.reads();
    const { story, callbacks } = filmStory(this.store, scenes, reads);
    for (const link of story) {
      if (link.warning) {
        checks.notes.push({ scene: link.decision.scene, line: 1, kind: 'story', quote: '', message: link.warning + '. ' + link.question });
        continue;
      }
      for (const beat of [link.setup, link.bridge, link.decision]) {
        if (!beat || beat.status === 'planned' || beat.status === 'seen') continue;
        const reason = beat.reason || (beat.status === 'stale' ? 'The pages or the check changed.' : 'This beat has not been checked.');
        checks.notes.push({ scene: beat.scene, line: beat.line ?? 1, kind: 'story', quote: beat.observed ?? '', message: beat.task + ' · ' + reason });
      }
    }
    for (const s of drafted) {
      const review = reads[s.id]?.continuityReview;
      if (!review || review.fixed || reads[s.id].hash !== proseHash(s.body)) continue;
      for (const issue of review.conflicts) {
        const at = s.body.indexOf(issue.quote);
        checks.notes.push({ scene: s.id, line: at < 0 ? 1 : s.body.slice(0, at).split('\n').length,
          kind: issue.copiedNote ? 'exposition' : 'continuity', quote: issue.quote, message: issue.correction });
      }
    }
    return {
      ...scriptLength(layout, settings.pages), spans, missing, written: drafted.length,
      complete: !!drafted.length && !missing, callbacks, story,
      checks,
      polish: this.readReport<PolishReport | null>('film-polish.json', null),
      coverage: report && { ...report, stale: report.hash !== hashValue(drafted) || (report.briefHash !== undefined && report.briefHash !== this.briefHash()) },
    };
  }

  pages() {
    filmSettings(this.store.book);
    return layoutScreenplay(filmScenes(this.store));
  }

  dialogue() {
    filmSettings(this.store.book);
    return filmScenes(this.store).flatMap(({ id, body }) => scriptBlocks(body).flatMap(({ elements }) => {
      if (elements[0].kind !== 'character') return [];
      const line = elements.filter((e) => e.kind === 'dialogue').map((e) => e.text).join(' ');
      return line ? [{ scene: id, speaker: cueName(elements[0].text), line }] : [];
    }));
  }

  notes(id: string) {
    const read = this.reads()[id];
    return read?.hash === proseHash(this.store.scene(id).prose?.body ?? '') ? read : null;
  }

  private assertEditable(id: string) {
    filmSettings(this.store.book);
    const scene = this.store.scene(id);
    const check = canGenerate(scene);
    if (!check.ok || scene.card.status === 'locked') throw new Error(check.reason ?? 'The scene is locked.');
    return scene;
  }

  /** An external editor may write to disk while the server defers file-watcher reloads. */
  private version(id: string) {
    const entry = this.store.scene(id);
    const disk = [paths.card(id), paths.prose(id)].map((rel) => {
      const file = path.join(this.store.dir, rel);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    });
    return hashValue([entry.card, entry.prose, disk]);
  }

  /** Includes any linked card or earlier page the scene is relying on.
   * A hand edit during a model call must not quietly endorse an obsolete cause. */
  private storyVersion(id: string) {
    const order = this.store.order();
    const relevant = new Set([id]);
    // A returning exchange need not have an explicit story link. Protect
    // the earlier pages from changing under an in-flight selection.
    if (this.store.book.screenplay?.character_led) for (const s of order.slice(0, order.indexOf(id))) relevant.add(s);
    const callbacks = new Set(this.store.scene(id).card.film?.callbacks?.map((c) => c.id));
    for (const other of order) {
      const film = this.store.scene(other).card.film;
      for (const link of film?.story ?? []) {
        if (other === id || link.setup === id) {
          relevant.add(other);
          if (order.includes(link.setup)) relevant.add(link.setup);
        }
      }
      if (film?.callbacks?.some((c) => callbacks.has(c.id))) relevant.add(other);
    }
    return hashValue([order, this.briefHash(), [...relevant].map((s) => this.version(s))]);
  }

  /** This command only updates the report. Locked pages can be read safely. */
  async verifyStory(id: string) {
    filmSettings(this.store.book);
    const scenes = filmScenes(this.store);
    const scene = scenes.find((s) => s.id === id);
    if (!scene?.body.trim()) throw new Error('Choose a written scene.');
    const reads = this.reads();
    const rows = layoutScreenplay([scene]).rows;
    const brief = filmBrief(this.store, id, scenes, reads, rows);
    if (!brief.checks?.length) throw new Error('No story checks for this scene.');
    const version = this.storyVersion(id);
    const evidence = await this.agents.filmEvidence({ id, checks: brief.checks, body: scene.body });
    const proofs = filmProofs(brief.checks, scene.body, evidence, scenes);
    if (version !== this.storyVersion(id)) throw new Error('The story changed during the read. Check this scene again.');
    const latest = this.reads();
    const hash = proseHash(scene.body);
    latest[id] = latest[id]?.hash === hash ? { ...latest[id], proofs } : {
      hash, proofs, evidenceOnly: true, continuity: '', attempts: 0, targetRows: rows,
      edits: [], decision: 'unchanged', reasons: [],
    };
    this.store.writeReport('film-scenes.json', JSON.stringify(latest, null, 2) + '\n');
    await this.store.commit('Check story evidence in ' + id, { files: ['reports/film-scenes.json'] });
    return { missing: proofs.filter((p) => !p.quote).length, total: proofs.length };
  }

  async write(id: string, opts: { progress?: Progress; onText?: (text: string) => void } = {}) {
    const entry = this.assertEditable(id);
    if (entry.prose?.body.trim()) throw new Error('This scene is already written. Request a revision to compare a new draft.');
    const version = this.storyVersion(id);
    const reads = this.reads();
    const progress = opts.progress ?? (() => undefined);
    const before = this.store.book.adaptive?.enabled ? manuscriptCheck(this.store) : undefined;
    const audience = await entering(this.store, this.agents, id, progress);
    const { body, read } = await resumableDraft(this.store, id, this.agents, progress, (a) =>
      draftFilmScene(this.store, a, id, reads, { progress, onText: opts.onText, audience }));
    if (version !== this.storyVersion(id)) throw new Error('This scene changed during drafting. The newer work has been kept.');
    before?.();
    this.store.saveProse(id, body, 'generated');
    this.store.markInSync(id);
    this.store.writeReport('film-scenes.json', JSON.stringify({ ...this.reads(), [id]: read }, null, 2) + '\n');
    const complete = this.store.order().every((s) => this.store.scene(s).prose?.body.trim());
    if (complete) this.store.updateBook({ stage: 'complete' });
    await this.store.commit('Write film scene ' + id + ' · ' + entry.card.title);
    return { id, attempts: read.attempts, decision: read.decision };
  }

  /** A second run resumes at the first gap. Never overwrite pages to meet a number. */
  async writeAll(progress: Progress = () => undefined, onText?: (id: string, text: string | null) => void) {
    filmSettings(this.store.book);
    if (!this.store.order().length) await this.plan(progress);
    const order = this.store.order();
    let advanced = false;
    for (const [i, id] of order.entries()) {
      if (this.store.scene(id).prose?.body.trim()) continue;
      advanced = true;
      progress('film-write', this.store.scene(id).card.title, { scene: id, done: i, total: order.length, safe: true });
      try {
        const pair = this.agents.adaptive && safeToDraftPair(this.store, id, order);
        if (pair) {
          await draftTogether(this.store, this.agents, pair, progress, async (copy, scene, audience, alternate) => {
            const reads = new Screenplay(copy, this.agents).reads();
            const opts = { progress, audience };
            const { body, read } = alternate
              ? await draftFilmScene(copy, this.agents, scene, reads, opts)
              : await resumableDraft(copy, scene, this.agents, progress, (a) => draftFilmScene(copy, a, scene, reads, opts));
            copy.saveProse(scene, body, 'generated');
            copy.markInSync(scene);
            copy.writeReport('film-scenes.json', JSON.stringify({ ...reads, [scene]: read }, null, 2) + '\n');
            if (order.at(-1) === scene) copy.updateBook({ stage: 'complete' });
          });
        } else await this.write(id, { progress, onText: onText && ((text) => onText(id, text)) });
      } finally {
        onText?.(id, null);
      }
    }
    if (advanced) await closeReading(this.store, this.agents, progress);
    const { pages, target, delta, missing } = this.summary();
    return { pages, target, delta, missing };
  }

  /** A single opt-in run. One pass through the notes, followed by a new
   * read if any pages changed. The new read cannot start another rewrite. */
  async draftAndReview(progress: Progress = () => undefined, onText?: (id: string, text: string | null) => void) {
    await this.writeAll(progress, onText);
    progress('film-read', 'Reading the complete screenplay', { safe: true });
    await this.read();
    const decisions = (await this.polish(progress)).decisions;
    const revised = decisions.filter((d) => d.decision === 'revised').length;
    if (revised) {
      progress('film-read', 'Checking the revised pages', { safe: true });
      await this.read();
    }
    const { pages, target, delta, missing } = this.summary();
    return { pages, target, delta, missing, revised };
  }

  async revision(id: string, direction: string, dialogueOnly = false, lineChange = 0): Promise<{
    version: string; original: string; body: string; rehearsal?: Rehearsal;
    length: { before: number; after: number; target: number; originalRows: number; revisedRows: number };
  }> {
    this.assertEditable(id);
    const version = this.version(id);
    const { pages: target } = filmSettings(this.store.book);
    const scenes = filmScenes(this.store);
    const draft = dialogueOnly
      ? await rehearseFilmScene(this.store, this.agents, id, direction, this.reads())
      : await proposeFilmRevision(this.store, this.agents, id, direction, this.reads(), lineChange);
    // Reflow the actual cut. A scene that grows by a line can force a whole
    // later speech onto another page even if its own span looks unchanged.
    const after = layoutScreenplay(scenes.map((s) => s.id === id ? { id, body: draft.body } : s)).pages.length;
    const rows = (body: string) => layoutScreenplay([{ id, body }]).rows;
    return { ...draft, version, length: {
      before: layoutScreenplay(scenes).pages.length, after, target,
      originalRows: rows(draft.original), revisedRows: rows(draft.body),
    } };
  }

  async applyRevision(id: string, version: string, body: string) {
    if (version !== this.version(id)) throw new Error('The scene changed since the preview. Review a new version before applying.');
    this.assertEditable(id);
    if (!body.trim()) throw new Error('Empty rewrite.');
    // Preserve the pre-revision text in history even if it was last autosaved by hand.
    await this.store.commit('Before revising ' + id, { files: [paths.prose(id)] });
    if (version !== this.version(id)) throw new Error('The scene changed while saving. Your pages are untouched.');
    this.store.saveProse(id, body, 'generated');
    this.store.markInSync(id);
    await this.store.commit('Revise film scene ' + id);
    return { id };
  }

  /** Explicit opt-in. Each accepted scene has its own history checkpoint.
   * Never chase a moving script with notes from a different cut. */
  async polish(progress: Progress = () => undefined) {
    const { coverage, complete } = this.summary();
    if (!complete || !coverage || coverage.stale) throw new Error('Run a fresh table read of the complete script before polishing.');
    const notes = coverage.coverage.priorities;
    const ids = [...new Set(notes.map((n) => n.scene))];
    const report: PolishReport = { at: new Date().toISOString(), decisions: [] };
    const briefHash = this.briefHash();
    const versions = new Map(this.store.order().map((id) => [id, this.version(id)]));
    const check = () => {
      if (briefHash !== this.briefHash()) throw new Error('The brief changed. Run a new table read.');
      const order = this.store.order();
      if (order.length !== versions.size || order.some((s) => versions.get(s) !== this.version(s))) {
        throw new Error('The script changed during revision. Newer work has been kept. Run a fresh table read.');
      }
    };
    for (const [i, id] of ids.entries()) {
      check();
      const scene = this.store.scene(id);
      progress('film-polish', scene.card.title, { scene: id, safe: true, done: i, total: ids.length });
      const editable = canGenerate(scene);
      if (!editable.ok || scene.card.status === 'locked' || scene.card.lock !== 'none') {
        report.decisions.push({ scene: id, decision: 'skipped', reasons: [editable.reason ?? 'Scene locked.'] });
      } else {
        const { body, reasons, note } = await polishScene(this.store, this.agents, id, this.reads(), notes.filter((n) => n.scene === id), progress);
        check();
        if (body) {
          await this.applyRevision(id, versions.get(id)!, body);
          versions.set(id, this.version(id));
          if (note) this.store.writeReport('film-scenes.json', JSON.stringify({ ...this.reads(), [id]: note }, null, 2) + '\n');
        }
        report.decisions.push({ scene: id, decision: body ? 'revised' : 'original', reasons });
      }
      this.store.writeReport('film-polish.json', JSON.stringify(report, null, 2) + '\n');
      await this.store.commit('Record table read decision for ' + id);
    }
    return report;
  }

  async read() {
    filmSettings(this.store.book);
    const scenes = filmScenes(this.store).filter((s) => s.body.trim());
    if (!scenes.length) throw new Error('Draft a scene before the table read.');
    const pages = layoutScreenplay(scenes).pages.length;
    const briefHash = this.briefHash();
    const target = scenes.length === this.store.order().length ? filmSettings(this.store.book).pages : undefined;
    const result = FilmCoverage.parse(await this.agents.filmCoverage({ scenes, pages, target }));
    const normal = (s: string) => s.replace(/\s+/g, ' ').replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
    // An invented quotation must never become a navigation link or a revision instruction.
    result.priorities = result.priorities.filter((n) => {
      const source = scenes.find((s) => s.id === n.scene);
      return source && normal(source.body).includes(normal(n.quote));
    });
    const report: CoverageReport = { hash: hashValue(scenes), briefHash, at: new Date().toISOString(), coverage: result };
    this.store.writeReport('film-coverage.json', JSON.stringify(report, null, 2) + '\n');
    await this.store.commit('Table read of ' + pages + ' script pages');
    return report;
  }
}

import { touchesOffLimits } from '../life.js';
import { loadProject, type Project } from '../project.js';
import type { Story } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { hashValue } from '../util.js';
import { editorialSource } from './editorial-source.js';

/** A relative may be an important source without ever being a sample
 * of the narrator’s own voice. Match the interviewer's speaker rule. */
export function narratorSession(p: Project, speaker: string) {
  return !speaker || speaker === p.book.life.narrator;
}

/** A writer can work from a memory the author typed themselves. An
 * additional audition needs traceable words in a story marked ready.
 * In either case, a withdrawn source is never a writing sample. */
export function allowedStory(p: Project, s: Story | undefined, audition = false) {
  if (!s || s.sensitive || s.status === 'parked' || s.status === 'cut' || (audition && s.status !== 'enough')) return false;
  if (audition && (s.versions.length || s.details.some((d) => d.certainty !== 'sure'))) return false;
  if (s.people.some((id) => p.characters.get(id)?.bio.sensitive)) return false;
  const notes = [...s.details, ...s.quotes, ...s.versions];
  if (touchesOffLimits([s.title, s.summary, s.then, s.now, s.place, s.when, ...notes.map((q) => q.text)].join(' '), p.notebook.off_limits)) return false;
  return notes.every(({ from }) => {
    if (!from) return !audition;
    const session = p.sessions.get(from.session);
    const turn = session?.turns[from.turn];
    if (!session || !turn || turn.role !== 'author' || turn.off_record || turn.undone ||
        p.characters.get(session.speaker)?.bio.sensitive) return false;
    if (audition && (!narratorSession(p, session.speaker) || (turn.story && turn.story !== s.id) ||
        touchesOffLimits(turn.text, p.notebook.off_limits))) return false;
    const origin = turn.story ? p.stories.get(turn.story) : undefined;
    return !turn.story || (!!origin && !origin.sensitive && origin.status !== 'cut' && origin.status !== 'parked');
  });
}

export function allowedPages(store: GraphStore, ids: string[]) {
  const p = store.project;
  return ids.every((id) => {
    const s = store.scene(id);
    return s.card.stories?.length && s.card.stories.every((key) => allowedStory(p, p.stories.get(key), true)) &&
      !s.card.characters.some((who) => p.characters.get(who)?.bio.sensitive) &&
      !touchesOffLimits(s.prose?.body ?? '', p.notebook.off_limits);
  });
}

/** Recheck after every asynchronous read, including between orderings.
 * Neither a second dispatch nor a late answer can overrule a withdrawal. */
export function checkLifeSources(store: GraphStore) {
  if (!store.book.adaptive?.enabled) return;
  const stamp = (p: Project) => hashValue([editorialSource(p), p.notebook,
    Object.fromEntries(p.stories), Object.fromEntries(p.sessions)]);
  const start = stamp(store.project);
  return () => {
    if (start !== stamp(store.project) || start !== stamp(loadProject(store.dir).project)) {
      throw new Error('The chapter or interview sources changed. Review them before drafting again.');
    }
  };
}

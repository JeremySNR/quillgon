import { AudienceRead } from '../agents/adaptive.js';
import type { AgentSuite } from '../agents/contracts.js';
import { sceneBudgets } from '../craft.js';
import { currentDiscovery } from '../discovery.js';
import { touchesOffLimits } from '../life.js';
import type { Project } from '../project.js';
import { isLifeBook, type Story } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { hashValue } from '../util.js';
import { directionSource, extra, logOf, readBoth, record, skipped, voiceOf, type AdaptiveLog } from './adaptive-state.js';
import type { Progress } from './style-passes.js';

/** Two samples under different conditions. The judge never sees their pitches.
 * A direction is advice on technique only. The draft cannot inherit sample events. */
export async function explore(store: GraphStore, suite: AgentSuite, progress: Progress = () => undefined) {
  const { kind, adaptive, writing } = store.book;
  if (!adaptive?.enabled || !adaptive.explore || !suite.adaptive || isLifeBook(store.book) || store.order().length ||
      currentDiscovery(store.project) || (writing.use_voice && writing.voice_direction) || !store.project.intent.premise.trim()) return;
  const source = directionSource(store);
  if (logOf(store).direction?.source === source) return;
  const pins = [...store.project.plotPoints.values()].filter((p) => p.locked).map((p) => p.description);
  progress('adaptive-trial', 'Trying two voices in quiet moments and under pressure');
  try {
    const choice = await extra(store, suite, async () => {
      const a = await suite.adaptive!.trial({ kind, pins, approach: 'close' });
      const b = await suite.adaptive!.trial({ kind, pins, approach: 'counterpoint' });
      return readBoth(suite, { kind, a, b, before: '', purpose: 'voice' });
    });
    if (directionSource(store) !== source || store.order().length) throw new Error('The brief changed during the trials.');
    const voice = ['a', 'b'].includes(choice.winner) ? choice.votes[0].voice : '';
    record(store, { step: 'voice', scenes: [], result: choice.winner, reasons: choice.reasons },
      (log) => { log.direction = { source, voice }; });
  } catch (e) {
    skipped(store, 'voice', [], progress, e);
  }
}

export function planningDirection(store: GraphStore) {
  const saved = currentDiscovery(store.project);
  if (saved) return saved;
  const voice = voiceOf(store);
  if (voice) return { voice, vision: 'Let this voice shape what the reader notices.', shape: 'Find a form that can sustain this voice through a change of pace.' };
}

type Reading = AdaptiveLog['readings'][number];

function prefix(store: GraphStore, ids: string[]) {
  const texts = ids.map((s) => store.scene(s).prose?.body.trim() || '');
  if (!texts.length || texts.some((text) => !text)) return;
  const source = hashValue([store.book.kind, ids, texts]);
  return { texts, source };
}

/** Reuse a read only for exactly the preceding pages. Withheld chapters,
 * an out-of-order write or an external edit invalidate affected impressions. */
export async function readBefore(store: GraphStore, suite: AgentSuite, ids: string[], progress: Progress): Promise<Reading | undefined> {
  if (!store.book.adaptive?.enabled || !store.book.adaptive.reader || !suite.adaptive || !ids.length) return;
  const prior = prefix(store, ids);
  if (!prior) return;
  const through = ids.at(-1)!;
  const readings = logOf(store).readings;
  const cached = readings.find((r) => r.source === prior.source);
  if (cached) return cached;
  const previous = readings.findLast((r) => {
    const end = ids.indexOf(r.through);
    return end >= 0 && end < ids.length - 1 && r.source === prefix(store, ids.slice(0, end + 1))?.source;
  });
  const start = previous ? ids.indexOf(previous.through) + 1 : 0;
  const pages = prior.texts.slice(start).join('\n\n').slice(-32000);
  if (pages.length < 8) return;
  const memory = previous ? [previous.impression, previous.expectation].filter(Boolean).join(' ') : '';
  progress('adaptive-read', 'Reading the pages without the outline');
  try {
    const reaction = await extra(store, suite, () => suite.adaptive!.observe({ kind: store.book.kind, pages, memory }));
    const read = AudienceRead.parse(reaction);
    if (prefix(store, ids)?.source !== prior.source) throw new Error('Earlier pages changed during the reading.');
    if (!prior.texts.slice(start).some((body) => body.includes(read.passage)) || !pages.includes(read.passage)) {
      record(store, { step: 'reader', scenes: [through], result: 'ignored', reasons: ['No matching quotation on the new pages.'] });
      return;
    }
    const entry = { ...read, through, source: prior.source };
    record(store, { step: 'reader', scenes: [through], result: 'read', protected: read.passage, reasons: [read.strength] },
      (log) => { log.readings = [...log.readings.filter((r) => r.through !== through), entry]; });
    return entry;
  } catch (e) {
    skipped(store, 'reader', [through], progress, e);
  }
}

function readerNote(r?: Reading) {
  if (!r) return;
  const reaction = r.expectation || r.impression;
  // A reaction is never a new fact, a demanded turn, or a line of dialogue.
  if (reaction) return 'One reader’s impression so far, private and fallible. Nobody in the story automatically knows this. You may leave it unanswered. ' + reaction;
}

/** One read per chapter/sequence boundary. Long uninterrupted stretches
 * get an additional pause. Only the next writer sees the live question. */
export async function entering(store: GraphStore, suite: AgentSuite, id: string, progress: Progress) {
  if (!store.book.adaptive?.enabled || !store.book.adaptive.reader || isLifeBook(store.book)) return;
  const order = store.order();
  const i = order.indexOf(id);
  if (i <= 0) return;
  const chapter = store.project.structure.acts.flatMap((act) => act.chapters).find((c) => c.scenes.includes(id));
  const stride = store.book.kind === 'screenplay' ? 5 : 3;
  if (chapter && chapter.scenes.indexOf(id) % stride && !(chapter.scenes.length > 2 && order.length === chapter.scenes.length && i === Math.floor(order.length / 2))) return;
  return readerNote(await readBefore(store, suite, order.slice(0, i), progress));
}

/** Life writing has no invented audition. Try two arrangements of the
 * speaker's own on-record words. Withhold private, cut and uncertain material. */
export async function lifeDirection(store: GraphStore, suite: AgentSuite, stories: Story[], earlier: string[], progress: Progress) {
  const { adaptive, kind } = store.book;
  if (!isLifeBook(store.book) || !adaptive?.enabled || !suite.adaptive) return [];
  const p = store.project;
  const eligible = (s: Story | undefined) => !!s && s.status === 'enough' && !s.sensitive &&
    !touchesOffLimits([s.title, s.summary, s.then, s.now, s.place, ...s.details.map((d) => d.text), ...s.quotes.map((q) => q.text)].join(' '), p.notebook.off_limits) &&
    !s.people.some((id) => p.characters.get(id)?.bio.sensitive) &&
    ![...s.details, ...s.quotes, ...s.versions].some((q) => {
      if (!q.from) return true;
      const turn = p.sessions.get(q.from.session)?.turns[q.from.turn];
      return !turn || turn.role !== 'author' || turn.off_record || turn.undone;
    });
  const notes: string[] = [];
  if (adaptive.explore) {
    const words = stories.filter((s) => eligible(s) && eligible(p.stories.get(s.id))).flatMap((s) => s.quotes)
      .filter((q) => q.from && p.sessions.get(q.from.session)?.turns[q.from.turn]?.text.includes(q.text))
      .map((q) => q.text).filter((text) => text.length >= 8 && !touchesOffLimits(text, p.notebook.off_limits)).slice(0, 6);
    if (words.length > 1 && words[0] !== words.at(-1)) {
      try {
        const result = await extra(store, suite, () => readBoth(suite, { kind, before: '', purpose: 'voice',
          a: words.join('\n\n'), b: [...words].reverse().join('\n\n') }));
        if (result.winner === 'a' || result.winner === 'b') {
          const first = result.winner === 'a' ? words[0] : words.at(-1)!;
          notes.push('Consider starting with the cadence of this recorded passage. Keep its speaker, setting and exact words intact if used. ' + first);
        }
        record(store, { step: 'voice', scenes: [], result: result.winner, reasons: result.reasons });
      } catch (e) {
        skipped(store, 'voice', [], progress, e);
      }
    }
  }
  if (earlier.every((id) => {
    const s = store.scene(id);
    return s.card.stories?.length && s.card.stories.every((key) => eligible(p.stories.get(key))) &&
      !s.card.characters.some((who) => p.characters.get(who)?.bio.sensitive) &&
      !touchesOffLimits(s.prose?.body ?? '', p.notebook.off_limits);
  })) {
    const read = await readBefore(store, suite, earlier, progress);
    if (read?.strength) notes.push('An earlier passage worth keeping in mind for its rhythm alone. Never borrow its facts for this chapter. ' + read.passage);
  }
  return notes;
}

/** Distribute an emerging shortfall or excess across remaining scenes by
 * their original weights. Never demand padding or sacrifice the ending. */
export function remainingWords(p: Project, id: string, planned: number) {
  if (!p.book.adaptive?.enabled || p.book.kind !== 'novel') return planned;
  const chapters = p.structure.acts.flatMap((a) => a.chapters);
  if (chapters.some((c) => !c.scenes.length && c.planned_scenes)) return planned;
  const budgets = sceneBudgets(p);
  const left = [...budgets].filter(([s]) => !p.scenes.get(s)?.prose);
  if (!left.some(([s]) => s === id) || left.length === budgets.size) return planned;
  const used = [...budgets.keys()].reduce((n, s) => n + (p.scenes.get(s)?.prose?.meta.word_count ?? 0), 0);
  const pool = left.reduce((n, [, words]) => n + words, 0);
  const ratio = (p.book.target_words - used) / Math.max(1, pool);
  return Math.max(1, Math.round(planned * Math.min(1.2, Math.max(.8, ratio))));
}

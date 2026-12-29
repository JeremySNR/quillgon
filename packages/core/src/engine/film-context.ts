import type { FilmRead, FilmSceneInput } from '../agents/screenplay.js';
import { cueName, recentClock, scriptBlocks, type ScriptScene } from '../screenplay.js';
import type { GraphStore } from '../store.js';
import { filmStory, type FilmProof } from './film-story.js';
import { returningActions } from './film-memory.js';
import { filmCues } from './film-cues.js';
import { proseHash } from '../sync.js';
import { hashValue } from '../util.js';

export type FilmConflict = NonNullable<FilmRead['conflicts']>[number] & { copiedNote?: boolean };
export type FilmReads = Record<string, {
  hash: string;
  continuity: string;
  keep?: string;
  evidenceOnly?: boolean;
  proofs?: FilmProof[];
  storyReview?: { result: 'alternate' | 'corrected' | 'original'; missing: string[]; reasons: string[] };
  continuityReview?: { fixed: boolean; conflicts: FilmConflict[]; reasons: string[] };
  edits: FilmRead['edits'];
  decision: 'original' | 'edited' | 'unchanged';
  reasons: string[];
  attempts: number;
  takes?: { kept: 1 | 2; rows: number[]; reasons: string[] };
  targetRows: number;
}>;

export const filmScenes = (store: GraphStore) => store.order().map((id) => ({ id, body: store.scene(id).prose?.body ?? '' }));

/** A summary, however good, can lose a house number or an amount on a bill.
 * Keep a small, fresh set of verbatim lines, even after a hand edit invalidates
 * an exit note. These are observations. A new price or even a lie is possible. */
function earlierDetails(previous: ScriptScene[], actions?: Map<string, string>) {
  const entries = new Map<string, { scene: string; quote: string; sequence: number; score: number }>();
  let sequence = 0;
  for (const scene of previous) {
    const action = actions?.get(scene.id);
    if (action) entries.set(action, { scene: scene.id, quote: action, sequence: sequence++, score: 3 });
    for (const raw of scene.body.split('\n')) {
      const text = raw.trim();
      if (!/\p{N}/u.test(text)) continue;
      // Don't fill the context with clock inserts or ages on first appearances.
      const detail = text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '')
        .replace(/\p{Lu}[\p{Lu} '-]{0,40},\s*\d{1,2},/gu, '');
      const digit = detail.search(/\p{N}/u);
      if (digit < 0) continue;
      const score = /\p{Sc}|\d+\s+\p{Lu}[\p{L}]+/u.test(detail) ? 2 : 1;
      const start = Math.max(0, text.search(/\p{N}/u) - 60);
      const quote = Array.from(text.slice(start)).slice(0, 165).join('').trim();
      entries.set(quote, { scene: scene.id, quote, sequence: sequence++, score });
    }
  }
  const selected = [...entries.values()].sort((a, b) => b.score - a.score || b.sequence - a.sequence).slice(0, 10);
  return selected.length ? selected.sort((a, b) => a.sequence - b.sequence).map((e) => e.scene + ' · ' + e.quote) : undefined;
}

/** A card describes what a voice might sound like. Carry a small sample of
 * what was actually performed, including scene partners returning after a gap.
 * Never introduce new lines for a silent character or quote an unwritten scene. */
export function earlierVoices(previous: ScriptScene[], speakers: string[]): FilmSceneInput['voices'] {
  const names = new Set(speakers.map(cueName));
  if (!names.size) return;
  type Sample = NonNullable<FilmSceneInput['voices']>[number];
  const samples = new Map<string, Sample[]>();
  for (let i = previous.length - 1; i >= 0; i--) {
    const { body, id } = previous[i];
    if (!body.trim()) continue;
    const last = new Map<string, Sample>();
    let prior: Sample['follows'];
    for (const { elements } of scriptBlocks(body)) {
      if (elements[0].kind !== 'character') { prior = undefined; continue; }
      const speaker = cueName(elements[0].text);
      const line = elements.filter((e) => e.kind === 'dialogue').map((e) => e.text).join(' ');
      // A two-word answer can be specific to a relationship. Carry the
      // preceding turn only for returning partners in adjacent speeches.
      const follows = prior?.speaker !== speaker ? prior : undefined;
      prior = names.has(speaker) && line.length > 0 && line.length <= 120 ? { speaker, line } : undefined;
      const saved = samples.get(speaker) ?? [];
      if (!names.has(speaker) || saved.length >= 2 || !line || line.length > 165) continue;
      if ((!follows && line.length < 12) || saved.some((s) => s.line === line)) continue;
      if (i === previous.length - 1 && body.slice(-1700).includes(line)) continue;
      if (!follows && last.get(speaker)?.follows) continue;
      last.set(speaker, { scene: id, speaker, line, ...(follows ? { follows } : {}) });
    }
    for (const [speaker, sample] of last) {
      const rows = samples.get(speaker) ?? [];
      rows.push(sample);
      samples.set(speaker, rows);
    }
    if (samples.size === names.size && [...samples.values()].every((lines) => lines.length >= 2)) break;
  }
  // Give each returning voice a turn before using second samples.
  const values = [...samples.values()];
  const voices = [...values.map((v) => v[0]), ...values.flatMap((v) => v.slice(1))].slice(0, 8);
  return voices.length ? voices : undefined;
}

export function filmReference(brief: FilmSceneInput) {
  return [
    brief.continuity,
    brief.clock,
    ...(brief.privateContext ?? []),
    brief.unsaid && 'Private to this scene: ' + brief.unsaid,
    brief.pace,
    ...(brief.voices ?? []).map((v) => 'Earlier in ' + v.scene + ' · ' +
      (v.follows ? v.follows.speaker + ': ' + v.follows.line + '\n' : '') + v.speaker + ': ' + v.line),
    ...brief.checks?.map((c) => [c.source && 'On the page in ' + c.source.scene + (c.source.speaker ? ' · ' + c.source.speaker : '') + ': ' + (c.source.context ?? c.source.quote),
      c.question, c.id + (c.after ? ' after ' + c.after : '') + ' · ' + (c.performer ? c.performer + ': ' : '') + c.task + (c.action_only ? ' (Must happen in action.)' : '')].filter(Boolean).join('\n')) ?? [],
    brief.previous, ...(brief.details ?? []), ...(brief.callbacks ?? []), brief.next,
  ].filter(Boolean).join('\n');
}

/** Keep user-written sample lines and directions available to the writer.
 * Only classify unchanged text with a matching record from planning. */
function generatedNotes(store: GraphStore) {
  const { continuity } = store.book.screenplay ?? {};
  try {
    const report = JSON.parse(store.readReport('film-development.json') ?? 'null');
    return {
      plannedFacts: continuity && report?.plannedFacts === true && Array.isArray(report.facts) &&
        report.facts.join('\n') === continuity ? true : undefined,
      samples: report?.plannedSamples as Record<string, string> | undefined,
    };
  } catch { return {}; } // Older or edited project. Preserve the writer's examples.
}

export function filmBrief(store: GraphStore, id: string, scenes: ScriptScene[], reads: FilmReads, rows: number): FilmSceneInput {
  const index = scenes.findIndex((s) => s.id === id);
  if (index < 0) throw new Error('Place the scene in the film first.');
  const { card } = store.scene(id);
  const { plannedFacts, samples } = generatedNotes(store);
  const previous = scenes.slice(0, index);
  const { performed } = filmCues(store, previous, { performances: true });
  const board = filmStory(store, scenes, reads);
  const seen = new Set(previous.flatMap((s) => {
    const prior = store.scene(s.id).card;
    return prior.characters.filter((c) => !prior.film?.heard_only?.includes(c));
  }));
  const sequence = store.project.structure.acts.flatMap((a) => a.chapters).find((c) => c.scenes.includes(id));
  const payoffs = new Set(card.film?.callbacks?.filter((b) => b.kind === 'payoff').map((b) => b.id));
  const links = board.story.filter((q) => !q.warning && q.decision.scene === id);
  const actions = store.book.screenplay?.character_led && previous.length ? returningActions(previous,
    [card.purpose, card.outcome, ...links.map((q) => q.setup.task)].join(' '),
    [...store.project.characters.values()].map((c) => c.bio.name),
    new Set(links.map((q) => q.setup.scene))) : undefined;
  const story = previous.map((scene) => {
    const before = store.scene(scene.id).card;
    const memory = reads[scene.id];
    if (scene.body && memory?.hash === proseHash(scene.body) && memory.continuity && memory.continuity !== before.outcome && !memory.evidenceOnly && !memory.proofs?.some((p) => !p.quote) && memory.continuityReview?.fixed !== false) return memory.continuity.slice(0, 480);
    if (scene.body) return scene.body.slice(-240).replace(/\s+/g, ' ');
    return 'Unwritten. Do not assume this happened: ' + before.outcome;
  });
  // Preserve the last encounter with a returning character even after a
  // long parallel storyline. Nearby events and setups still take priority.
  const lastSeen = new Set(card.characters.map((person) =>
    previous.findLastIndex((s) => store.scene(s.id).card.characters.includes(person))));
  // From the rest prefer a recurring place or a shared cast.
  const relevant = previous.map((s, n) => {
    const c = store.scene(s.id).card;
    const shared = c.characters.filter((x) => card.characters.includes(x)).length;
    const returning = c.film?.callbacks?.some((b) => b.kind === 'setup' && payoffs.has(b.id));
    const score = returning ? 110 : n === 0 || n >= index - 5 ? 100 : lastSeen.has(n) ? 90 : shared + Number(card.location === c.location) * 3 + n / index;
    return { n, score };
  }).sort((a, b) => b.score - a.score).slice(0, 12).sort((a, b) => a.n - b.n);
  // An actor may carry a secret through a cut. A plot summary can easily
  // omit it. Keep a few recent private notes separate from visible evidence.
  const privateContext = relevant.flatMap(({ n }) => {
    const prior = store.scene(previous[n].id).card;
    if (!prior.unsaid?.trim() || !prior.characters.some((p) => card.characters.includes(p))) return [];
    const label = previous[n].body.trim() ? 'private then, not necessarily known' : 'unwritten plan, private, no evidence yet';
    return [prior.id + ' (' + label + '): ' + prior.unsaid.trim().slice(0, 400)];
  }).slice(-3);
  const next = scenes[index + 1];
  const after = next && store.scene(next.id).card;
  // An unperformed exchange or handoff in a later card is easy to spend
  // early. Keep this bounded even when the film has hundreds of scenes.
  const later = scenes.slice(index + 1, index + 5).flatMap((s) => {
    const outcome = store.scene(s.id).card.outcome.trim();
    return outcome ? [s.id + ' · ' + outcome.slice(0, 220)] : [];
  });
  // A person in a cutaway can be gone for much longer than four scenes.
  // Preserve the next entrance so an exit here can lead to it.
  const returns = new Map<number, string[]>();
  for (const person of card.characters) {
    const at = scenes.findIndex((s, i) => i > index && store.scene(s.id).card.characters.includes(person));
    if (at < 0) continue;
    const future = store.scene(scenes[at].id).card;
    if (at <= index + 4 && (future.location !== card.location || future.time !== card.time)) continue;
    const name = store.project.characters.get(person)?.bio.name;
    if (name && name !== 'ACTION') returns.set(at, [...(returns.get(at) ?? []), name]);
  }
  for (const [at, people] of [...returns].sort(([a], [b]) => a - b).slice(0, 4)) {
    const scene = scenes[at];
    const future = store.scene(scene.id).card;
    const where = future.film?.heading ?? '';
    const event = scene.body || [future.purpose, future.outcome].join(' ');
    const same = card.location === future.location && card.time === future.time;
    later.push('Next appearance of ' + people.join(', ') + ' in ' + scene.id + ': ' + where + ' · ' + event.slice(0, 350) +
      (same ? ' Same location and time of day. Unless the plan specifies a journey, keep ' + people.join(', ') + ' here. Avoid inventing an exit and offscreen return.' : ''));
  }
  const heading = card.film?.heading || 'INT. ' + card.location.toUpperCase() + ' - ' + (card.time || 'DAY').toUpperCase();
  const clock = store.book.screenplay?.character_led && recentClock(previous, heading);
  return {
    id, heading,
    ...(clock ? { clock: clock.scene + ' showed ' + clock.display + '. ' + clock.wordsSince +
      ' words of dialogue since then. If continuous, allow time for that speech and the action before showing another time.' } : {}),
    continuity: store.book.screenplay?.continuity?.trim() || undefined,
    plannedFacts,
    checks: board.tasks.get(id), pace: board.pace.get(id),
    details: earlierDetails(previous, actions),
    voices: earlierVoices(previous, card.characters.flatMap((id) => {
      const name = performed.get(id) ?? store.project.characters.get(id)?.bio.name;
      return name && name !== 'ACTION' ? [name] : [];
    })),
    privateContext: privateContext.length ? privateContext : undefined,
    sequence: sequence && sequence.scenes.length > 1 ? sequence.summary.slice(0, 600) || undefined : undefined,
    callbacks: card.film?.callbacks?.map((b) => {
      if (b.kind === 'setup') return 'Plant unobtrusively: ' + b.beat;
      const link = board.story.find((q) => q.id === 'callback-' + b.id);
      return (link?.setup.quote ? 'Build on the verified setup in ' + link.setup.scene + ': ' :
        'No verified setup. Do not assume prior knowledge: ') + b.beat;
    }),
    pressure: card.purpose, unsaid: card.unsaid ?? '', turn: card.outcome, rows,
    cast: card.characters.flatMap((person) => {
      const c = store.project.characters.get(person);
      if (!c || c.bio.name === 'ACTION') return [];
      const heardOnly = card.film?.heard_only?.includes(person);
      const role = store.book.screenplay?.character_led
        ? [c.bio.role, c.bio.want && 'Wants: ' + c.bio.want, c.bio.need && 'Private stake: ' + c.bio.need].filter(Boolean).join('\n')
        : [c.bio.role, c.bio.want, c.bio.need].filter(Boolean).join('. ');
      return [{
        name: c.bio.name, entrance: !heardOnly && !seen.has(person), ...(heardOnly ? { heard_only: true } : {}), role,
        voice: [...c.voice.speech_patterns, c.voice.notes].filter(Boolean).join(' ').slice(0, 390),
        example: c.voice.sample_lines.filter((line) => samples?.[person] !== hashValue(line)).slice(0, 2).join(' / ').slice(0, 200),
      }];
    }),
    position: 'Scene ' + (index + 1) + ' of ' + scenes.length + (next ? '' : '. End of the film.'),
    previous: previous.at(-1)?.body.slice(-1700) ?? '',
    story: relevant.map(({ n }) => (n + 1) + '. ' + story[n]),
    next: after ? [
      'Leave for the next scene: ' + (after.film?.heading ?? '') + ' ' + (next.body || after.purpose).slice(0, 350),
      ...(later.length ? ['Reserve these events for later. Do not play them here or give a character their result in advance.', ...later] : []),
    ].join('\n') : '',
  };
}

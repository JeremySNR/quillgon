import { matchesFilmSpeaker, type FilmCheck, type FilmEvidence, type FilmRead } from '../agents/screenplay.js';
import { filmCues } from './film-cues.js';
import { cueName, scriptBlocks, type ScriptScene } from '../screenplay.js';
import type { FilmStoryLink } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { proseHash } from '../sync.js';
import { hashValue } from '../util.js';
import type { FilmReads } from './film-context.js';

type Passage = { speaker?: string; line: number; start: number; end: number };
export type FilmProof = { id: string; start?: number; signature: string; quote: string; unverified?: boolean; ambiguous?: boolean; observed?: string; reason: string; line?: number; speaker?: string };

/** Evidence must point to one identifiable action or speech in the source.
 * Headings, names, acting directions and the plan cannot serve as evidence. */
function passage(body: string, quote: string, address?: { line?: number; start?: number }): Passage | undefined {
  if (quote.length > 320 || /[\r\n]/.test(quote) || !/[\p{L}\p{N}]/u.test(quote)) return;
  let found: Passage | undefined;
  for (const { line, elements } of scriptBlocks(body)) {
    for (const [offset, e] of elements.entries()) {
      if (e.kind !== 'action' && e.kind !== 'dialogue') continue;
      if (address?.line && address.line !== line + offset) continue;
      // A single "No." can carry a scene. A short fragment of some longer
      // sentence cannot. Keep the actual cue with the evidence.
      if (quote.length < 8 && e.text !== quote && address?.start === undefined) continue;
      const start = address?.start ?? e.text.indexOf(quote);
      if (start < 0 || e.text.slice(start, start + quote.length) !== quote) continue;
      if (found || (address?.start === undefined && start !== e.text.lastIndexOf(quote))) return;
      found = { line: line + offset, start, end: start + quote.length,
        ...(e.kind === 'dialogue' ? { speaker: elements[0].text } : {}) };
    }
  }
  return found;
}

/** A reader may defend one moment, but only the actual page can identify it.
 * Hold the entire source line and its owner, even for a quoted fragment. */
export function keptMoment(body: string, excerpt?: string) {
  const quote = excerpt?.trim();
  if (!quote || quote.length > 120) return;
  const found = passage(body, quote);
  if (!found) return;
  const line = body.split(/\r\n?|\n/)[found.line - 1].trim();
  return { quote, line, speaker: found.speaker, number: found.line };
}

/** The line can move when the scene is tightened. It must still be
 * identifiable exactly once and belong to the same speaker or action. */
export function keepsMoment(body: string, original: NonNullable<ReturnType<typeof keptMoment>>) {
  const next = keptMoment(body, original.quote);
  return next?.line === original.line && next.speaker === original.speaker;
}

/** Number what can actually be seen or heard. The model selects an ID.
 * Quillgon supplies the words and the source address. Preserve small replies
 * and separate successive actions within one paragraph for order checks. */
export function filmEvidenceScript(body: string) {
  const excerpts = new Map<number, { line: number; start: number; quote: string; speaker?: string }>();
  const lines: string[] = [];
  for (const { line, elements } of scriptBlocks(body)) {
    for (const [offset, element] of elements.entries()) {
      if (element.kind !== 'action' && element.kind !== 'dialogue') {
        if (element.kind !== 'character') lines.push(element.text);
        continue;
      }
      const label = element.kind === 'dialogue' ? elements[0].text : 'Action';
      const chunks = element.text.split(/(?<=[.!?])\s+(?=[\p{Lu}\d])/u);
      let cursor = 0;
      for (const chunk of chunks) {
        let rest = chunk;
        while (rest) {
          const end = rest.length > 320 ? Math.max(rest.lastIndexOf(' ', 320), 1) : rest.length;
          let cut = end === 1 && rest.length > 320 ? 320 : end;
          if (cut > 1 && /[\uD800-\uDBFF]/.test(rest.charAt(cut - 1))) cut--;
          const quote = rest.slice(0, cut).trim();
          const start = element.text.indexOf(quote, cursor);
          rest = rest.slice(cut).trimStart();
          cursor = start + quote.length;
          if (!/[\p{L}\p{N}]/u.test(quote)) continue;
          const id = excerpts.size + 1;
          excerpts.set(id, { line: line + offset, start, quote, ...(element.kind === 'dialogue' ? { speaker: label } : {}) });
          lines.push(id + ' ' + (element.kind === 'dialogue' ? '[' + label + '] ' : '') + quote);
        }
      }
    }
  }
  return { excerpts, script: lines.join('\n') };
}

/** A reply can change meaning without changing a word. Use the same
 * surrounding exchange in the inspector, the next scene and line polish. */
function exchange(body: string, proof: FilmProof) {
  const nearby = [...filmEvidenceScript(body).excerpts.values()];
  const index = nearby.findIndex((v) => v.line === proof.line && proof.start != null &&
    v.start <= proof.start && proof.start < v.start + v.quote.length);
  return index < 0 ? [] : nearby.slice(Math.max(0, index - 2), index + 3);
}

export function storyLines(body: string, proofs: FilmProof[], protectLead = false) {
  const lines = new Set<number>();
  const blocks = protectLead && proofs.length ? scriptBlocks(body) : [];
  for (const proof of proofs) {
    if (proof.line) lines.add(proof.line);
    for (const nearby of exchange(body, proof)) lines.add(nearby.line);
    // A long reply can push its condition out of the normal five fragments.
    // An automatic line edit must not change the bargain underneath it.
    if (!blocks.length || !proof.speaker || !proof.quote) continue;
    const i = blocks.findIndex((b) => b.line + 1 === proof.line);
    const prior = blocks[i - 1];
    if (prior?.elements[0].kind === 'character' && prior.elements.length === 2 &&
        prior.elements[1].kind === 'dialogue' && cueName(prior.elements[0].text) !== cueName(proof.speaker))
      lines.add(prior.line + 1);
  }
  return lines;
}

function passageContext(body: string, proof: FilmProof) {
  if ((proof.quote || proof.observed || '').length > 120) return;
  const nearby = exchange(body, proof);
  if (nearby.length < 2) return;
  const text = nearby
    .map((v) => v.speaker ? '[' + v.speaker + '] ' + v.quote : v.quote).join('\n');
  if (text.length <= 500) return text;
}

// The short cue is a derived lookup. Preserve signatures on existing
// checks and validate the actual speaker against the current cast below.
const instruction = (check?: FilmCheck) => check?.shortCue ? { ...check, shortCue: undefined } : check;
const signature = (check: FilmCheck, scenes: ScriptScene[], checks: FilmCheck[]) =>
  hashValue([instruction(check), check.after && instruction(checks.find((c) => c.id === check.after)),
    check.source && proseHash(scenes.find((s) => s.id === check.source!.scene)?.body ?? '')]);

/** What the reader thinks the quote means is a judgement. Its presence,
 * uniqueness, source and order are all independently testable. */
export function filmProofs(checks: FilmCheck[], body: string, evidence: FilmEvidence[], scenes: ScriptScene[], assessment?: FilmRead['assessment']): FilmProof[] {
  const found = new Map<string, Passage>();
  const unverified = new Set<string>();
  return checks.map((check) => {
    const { id, after } = check;
    const record = { id, signature: signature(check, scenes, checks) };
    const matches = evidence.filter((e) => e.id === id);
    const answer = matches.length === 1 ? matches[0] : undefined;
    const missing = (reason: string) => ({ ...record, quote: '', reason });
    const quote = answer?.quote.trim();
    const unread = (reason: string) => {
      unverified.add(id);
      return { ...missing(reason), unverified: true };
    };
    if (!answer) return unread('The reader supplied no unique answer.');
    const second = assessment?.[id];
    const disputed = second === 'unclear' || (second !== undefined && (second === 'shown') !== (answer.verdict === 'shown'));
    const question = () => ({
      ...unread((second === 'unclear' ? 'The scene editor is unsure. ' : 'The two reads disagree. ') +
        'Evidence reader: ' + answer.reason), ambiguous: true,
    });
    if (answer.verdict === 'absent') return disputed ? question() : missing(answer.reason);
    if (!quote) return unread('The reader gave no quote. ' + answer.reason);
    const place = passage(body, quote, answer);
    if (!place) return unread('The reader’s quote did not identify a unique action or speech on these pages.');
    if (place.speaker && check.action_only) {
      return { ...unread('This check requires action. A line spoken by ' + place.speaker + ' cannot establish it.'),
        line: place.line, start: place.start, speaker: place.speaker, observed: quote };
    }
    if (place.speaker && check.performer && !matchesFilmSpeaker(check, place.speaker)) {
      return { ...unread('The selected line belongs to ' + place.speaker + '. Look for ' + check.performer + '’s own words or behaviour.'),
        line: place.line, start: place.start, speaker: place.speaker, observed: quote };
    }
    // Never promote a disputed passage to continuity or use the dispute
    // as a reason to rewrite a good exchange.
    if (disputed) return {
      ...question(), line: place.line, start: place.start, speaker: place.speaker, observed: quote,
    };
    // An indirect reply can grant permission, deny it or dodge a question
    // in exactly the same words. Surface the exchange for a person to
    // read. The observer's uncertainty alone cannot justify a rewrite.
    if (answer.verdict === 'partial' && place.speaker && check.performer) {
      return { ...unread('This may be an indirect reply. ' + answer.reason), ambiguous: true,
        line: place.line, start: place.start, speaker: place.speaker, observed: quote };
    }
    if (answer.verdict !== 'shown') return {
      ...missing((answer.verdict === 'partial' ? 'Partial. ' : 'Contradicted. ') + answer.reason),
      line: place.line, start: place.start, speaker: place.speaker, observed: quote,
    };
    if (after) {
      // Keep the response visible for inspection even when the chain
      // fails. Otherwise a repair may repeat an answer already on the page.
      const response = { line: place.line, start: place.start, speaker: place.speaker, observed: quote };
      if (unverified.has(after)) return { ...unread('The preceding action needs a fresh read.'), ...response };
      const before = found.get(after);
      if (!before || before.line > place.line || (place.line === before.line && before.end > place.start))
        return { ...missing('The reader found this response, but its cause must come before it. Keep the response once.'), ...response };
    }
    found.set(id, place);
    return { ...record, line: place.line, start: place.start, speaker: place.speaker, quote, reason: answer.reason };
  });
}

type Status = 'planned' | 'ambiguous' | 'unchecked' | 'stale' | 'missing' | 'seen';
export type FilmBeat = {
  scene: string; task: string; performer?: string; action_only?: boolean; status: Status; quote?: string; context?: string; observed?: string; speaker?: string; reason?: string; line?: number;
};
export type FilmStory = {
  id: string; kind: FilmStoryLink['kind'] | 'callback'; question: string; warning?: string;
  setup: FilmBeat; decision: FilmBeat; bridge?: FilmBeat;
};

type Placement = { scene: string; index: number; beat: string };
export function filmStory(store: GraphStore, scenes: ScriptScene[], reads: FilmReads) {
  const enabled = store.book.screenplay?.story_check !== false;
  const { shortBefore } = filmCues(store, scenes);
  const order = new Map(scenes.map(({ id }, i) => [id, i]));
  const placements = new Map<string, Partial<Record<'setup' | 'payoff', Placement>>>();
  const links: (Omit<FilmStoryLink, 'kind'> & { decision: string; kind: FilmStory['kind'] })[] = [];
  const pace = new Map<string, string>();
  const tasks = new Map<string, FilmCheck[]>();
  for (const [index, { id }] of scenes.entries()) {
    const film = store.scene(id).card.film;
    for (const c of film?.callbacks ?? []) {
      const link = placements.get(c.id) ?? {};
      link[c.kind] = { scene: id, index, beat: c.beat };
      placements.set(c.id, link);
    }
    if (!enabled) continue;
    for (const q of film?.story ?? []) links.push({ ...q, decision: id });
    const move = film?.pace;
    if (move && order.has(move.to) && id !== move.to) {
      pace.set(id, 'Compress this business without losing a cause: ' + move.cut);
      pace.set(move.to, 'Give this moment time to play: ' + move.develop);
    }
  }
  const callbacks = Array.from(placements, ([id, { setup, payoff }]) => ({
    id, setup, payoff, warning: !setup ? 'Missing setup' : !payoff ? 'Missing payoff' :
      setup.index >= payoff.index ? 'Payoff comes before setup' : null,
  }));
  if (enabled) {
    for (const { id, setup, payoff, warning } of callbacks) {
      if (!setup || !payoff || warning) continue;
      links.push({ id: 'callback-' + id, setup: setup.scene, decision: payoff.scene, kind: 'callback',
        question: 'Does this return build on an earlier moment?', show: setup.beat, consequence: payoff.beat });
    }
  }

  // Derive both the writer's instructions and the desktop status here. A
  // fresh exit note is not evidence that a particular event happened.
  function assign(scene: string, check: FilmCheck, staleCause = false): FilmBeat {
    const shortCue = check.performer && !check.action_only && shortBefore(cueName(check.performer), order.get(scene) ?? 0);
    if (shortCue) check = { ...check, shortCue };
    const entry = { scene, task: check.task, performer: check.performer, action_only: check.action_only };
    if (!order.has(scene)) return { ...entry, status: 'unchecked' };
    const assigned = tasks.get(scene) ?? [];
    assigned.push(check);
    tasks.set(scene, assigned);
    const { body } = scenes[order.get(scene)!];
    if (!body.trim()) return { ...entry, status: 'planned' };
    const note = reads[scene];
    const proof = note?.proofs?.find((p) => p.id === check.id);
    if (!proof) return { ...entry, status: 'unchecked' };
    if (staleCause || note.hash !== proseHash(body) || proof.signature !== signature(check, scenes, assigned))
      return { ...entry, status: 'stale' };
    if (!proof.quote) return { ...entry, status: proof.ambiguous ? 'ambiguous' : proof.unverified ? 'unchecked' : 'missing', reason: proof.reason,
      observed: proof.observed, speaker: proof.speaker, line: proof.line, context: proof.observed ? passageContext(body, proof) : undefined };
    const actual = passage(body, proof.quote, proof);
    if (!actual || (actual.speaker && !matchesFilmSpeaker(check, actual.speaker))) return { ...entry, status: 'stale' };
    return { ...entry, status: 'seen', quote: proof.quote, context: passageContext(body, proof), line: actual.line, speaker: actual.speaker, reason: proof.reason };
  }
  const performer = (scene: string, person?: string) =>
    person && order.has(scene) && store.scene(scene).card.characters.includes(person) ? store.project.characters.get(person)?.bio.name : undefined;
  const voiceOnly = (scene: string, actor?: string) => actor && store.scene(scene).card.film?.heard_only?.includes(actor);
  const story = links.map(({ id, kind, question, show, consequence, setup, decision, show_by, consequence_by, show_action, consequence_action }): FilmStory => {
    const common = { id, kind, question };
    const causeActor = performer(setup, show_by);
    const effectActor = performer(decision, consequence_by);
    const warning = !order.has(setup) ? 'Missing setup scene' :
      order.get(setup)! > order.get(decision)! ? 'Decision comes before setup' :
      show_by && !causeActor || consequence_by && !effectActor ? 'The named character is missing from the scene' :
      show_action && voiceOnly(setup, show_by) || consequence_action && voiceOnly(decision, consequence_by) ?
        'A voice-only character cannot perform a visible action' : undefined;
    if (warning) {
      return { ...common, warning,
        setup: { scene: setup, task: show, status: 'unchecked' }, decision: { scene: decision, task: consequence, status: 'unchecked' } };
    }
    const cause = { id: id + '-setup', task: show, performer: causeActor, action_only: show_action || undefined };
    const first = assign(setup, cause);
    const effect: FilmCheck = { id: id + '-decision', task: consequence, question, performer: effectActor, action_only: consequence_action || undefined };
    let bridge: FilmBeat | undefined;
    if (setup === decision) effect.after = cause.id;
    else if (first.quote) effect.source = { scene: setup, quote: first.quote, ...(first.context ? { context: first.context } : {}), ...(first.speaker ? { speaker: first.speaker } : {}) };
    else {
      // Out-of-order writing and hand edits are legal. Do not tell the
      // writer or a judge that an unverified setup actually took place.
      effect.after = id + '-bridge';
      bridge = assign(decision, { id: effect.after,
        task: 'Unverified earlier setup. Find a present reason for the turn without assuming or replaying this event: ' + show });
    }
    // Keep the plan stable before either end has pages. The fallback is a
    // drafting instruction for an out-of-order write, not a third planned beat.
    if (bridge?.status === 'planned' && first.status === 'planned') bridge = undefined;
    // A cast edit can invalidate the owner of an earlier line in this
    // very scene without changing a byte of the screenplay.
    return { ...common, setup: first, bridge, decision: assign(decision, effect, setup === decision && first.status === 'stale') };
  });
  return { story, callbacks, tasks, pace };
}

import type { AgentSuite } from '../agents/contracts.js';
import type { FilmEvidence, FilmRead, FilmSceneInput } from '../agents/screenplay.js';
import { cueName, layoutScreenplay, scriptBlocks, scriptChecks, SCRIPT_COLS, SCRIPT_ROWS, wrapCells, type ScriptScene } from '../screenplay.js';
import type { Intent } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { proseHash } from '../sync.js';
import { filmBrief, filmReference, filmScenes, type FilmConflict, type FilmReads } from './film-context.js';
import { filmProofs, keptMoment, keepsMoment, storyLines } from './film-story.js';
import { filmWriterBrief } from './film-memory.js';
import { filmCues } from './film-cues.js';
import { filmSettings } from './film-plan.js';
import type { DraftAgents } from './film-resume.js';
import { voiceOf } from './adaptive-state.js';
import { judgeBothWays } from './judge.js';
import type { Progress } from './style-passes.js';

/** Apportion the *remaining typeset space* by planned dramatic size. Existing and
 * locked pages count. Leave some white space at the foot of the very last sheet. */
export function filmBudget(store: GraphStore, scenes: ScriptScene[], id: string) {
  const { pages, story_check } = filmSettings(store.book);
  const without = scenes.filter((s) => s.id !== id && s.body.trim());
  const used = layoutScreenplay(without).rows;
  const pending = scenes.filter((s) => s.id === id || !s.body.trim());
  const weight = (key: string) => store.scene(key).card.film?.weight ?? 1;
  // Divide a sequence's planned time among its scenes. A sequence with
  // seven quick cuts must not steal the space of a three-scene reckoning.
  const shares = new Map<string, number>();
  const sequences = store.project.structure.acts.flatMap((a) => a.chapters);
  const weighted = sequences.every((s) => s.film_pages);
  for (const sequence of sequences) {
    const size = sequence.scenes.reduce((n, s) => n + weight(s), 0);
    for (const s of sequence.scenes) shares.set(s, weight(s) / size * (weighted ? sequence.film_pages! : 1));
  }
  // Move a bounded share of screen time between beats, even across
  // sequences. The reader cannot add pages or starve a scene.
  if (story_check) for (const [id, from] of shares) {
    const move = store.scene(id).card.film?.pace;
    const to = move && shares.get(move.to);
    if (!move || !to || move.to === id) continue;
    const amount = Math.min(0.3 * from, 0.5 * to);
    shares.set(id, from - amount);
    shares.set(move.to, to + amount);
  }
  const share = (s: ScriptScene) => shares.get(s.id) ?? 1;
  let available = SCRIPT_ROWS * pages - Math.min(22, pages * 6) - used;
  let pool = pending;
  let allocation = 0;
  // Redistribute a long scene's excess while there is still room elsewhere.
  while (pool.length) {
    const total = pool.reduce((n, s) => n + share(s), 0);
    const planned = (s: ScriptScene) => available * share(s) / total;
    allocation = Math.round(planned(pool.find((s) => s.id === id)!));
    const rest = pool.filter((s) => planned(s) <= SCRIPT_ROWS * 6);
    if (rest.length === pool.length || !rest.some((s) => s.id === id)) break;
    available -= (pool.length - rest.length) * SCRIPT_ROWS * 6;
    pool = rest;
  }
  // Do not turn a closing image into a twenty-page monologue to hide an earlier miss.
  const rows = Math.max(8, Math.min(SCRIPT_ROWS * 6, allocation)) - (used > 0 ? 2 : 0);
  return { rows, used, pages, last: pending.length === 1 };
}

export const FILM_CRITERIA = [
  'Does each line change what its listener does next? Can you hear different people with the cues covered?',
  'Do the rhythms fit these people, their relationship and this genre? Protect pauses, sudden plainness and earned long turns.',
  'Prefer playable pressure and implication. Penalise shared facts recited to the audience, stock life lessons and interchangeable quips.',
  'Would this person make that choice now? Look for a visible cause before a reversal and a reason for each speaker to offer information. A fact the audience knows may be private to one character.',
  'Preserve the scene turn, facts and physical continuity. Judge silent passages by visible changes in behaviour.',
];

/** Zero-based source line offsets. Stage directions have no address. */
export function spokenLines(body: string) {
  const spoken = new Set<number>();
  for (const block of scriptBlocks(body)) block.elements.forEach((e, i) => {
    if (e.kind === 'dialogue') spoken.add(block.line - 1 + i);
  });
  return spoken;
}

/** Accept only an unambiguous whole spoken line. A proposed edit cannot rewrite action,
 * add a cue, silently change a different speaker, or turn a beat into a speech. */
export function tryDialogueEdits(body: string, edits: FilmRead['edits']) {
  const lines = body.split('\n');
  const spoken = spokenLines(body);
  const original = lines.slice();
  for (const edit of edits) {
    const replacement = edit.replacement.trim();
    const at = original.indexOf(edit.quote);
    if (!spoken.has(at) || at !== original.lastIndexOf(edit.quote) || lines[at] !== original[at]) continue;
    if (!replacement || /[\r\n\u2028\u2029]/.test(edit.replacement) || replacement.length > Math.max(55, edit.quote.length * 1.5)) continue;
    if (/^\(.*\)$/.test(replacement)) continue;
    lines[at] = replacement;
  }
  return lines.join('\n');
}

export function filmFormatErrors(id: string, body: string, heading: string) {
  const checks = scriptChecks([{ id, body }]);
  const errors = checks.notes.filter((n) => n.kind === 'format').map((n) => n.message);
  const first = scriptBlocks(body).find((b) => b.elements[0].kind === 'heading')?.elements[0].text ?? '';
  const normalise = (s: string) => s.toUpperCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (normalise(first) !== normalise(heading.replace(/^\./, ''))) errors.push('Use the supplied heading verbatim: ' + heading);
  if (checks.headings !== 1) errors.push('Write only this scene, with exactly one heading.');
  if (!checks.actionWords && !checks.dialogueWords) errors.push('The scene is empty.');
  if (/^(\(MORE\)|\d+\.|THE END|\x60{3}.*)$/im.test(body)) errors.push('Omit page marks, Markdown and end titles.');
  return [...new Set(errors)];
}

/** Reject early appearances by other named cast members. Allow unnamed
 * incidentals, and never make up an identity for an unfamiliar cue. */
export function filmCastErrors(store: GraphStore, id: string, body: string) {
  const card = store.scene(id).card;
  const scenes = filmScenes(store);
  const index = scenes.findIndex((s) => s.id === id);
  const { known } = filmCues(store, scenes.slice(0, Math.max(0, index)));
  const errors = new Set<string>();
  for (const { elements } of scriptBlocks(body)) {
    const first = elements[0];
    if (first.kind !== 'character') continue;
    const name = cueName(first.text);
    const person = known.get(name);
    if (!person) continue;
    if (!card.characters.includes(person)) errors.add(name + ' is not in this scene. Reserve their entrance for the correct scene.');
    else if (card.film?.heard_only?.includes(person) && !/\((?:V\.?O\.?|O\.?[SC]\.?|(?:ON (?:THE )?)?(?:PHONE|RADIO)|FILTERED|RECORDING)\)/i.test(first.text)) {
      errors.add(name + ' is only heard. Use an appropriate (V.O.) or (O.S.) cue and remove any visible business for this voice.');
    }
  }
  return [...errors];
}

/** Match substantial private notes copied wholesale into directions
 * or speech. Do not treat authored continuity or scene turns as leaks. */
export function copiedNotes(brief: FilmSceneInput, body: string): FilmConflict[] {
  const notes = [brief.unsaid, ...(brief.plannedFacts ? brief.continuity?.split('\n') ?? [] : [])];
  const normal = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
  const long = [...new Set(notes.map(normal))].filter((s) =>
    (s.length >= 40 && s.split(' ').length >= 8) || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{18}/u.test(s));
  if (!long.length) return [];
  const passages = scriptBlocks(body).flatMap((b) => b.elements.filter((e) => e.kind === 'action' || e.kind === 'dialogue'));
  return long.flatMap((evidence) => {
    const where = passages.find((e) => normal(e.text).includes(evidence));
    if (!where) return [];
    return [{ copiedNote: true, quote: where.text, evidence,
      correction: 'A private note was copied onto the page. Keep the fact true. Let us infer it from a specific action or response, or leave it unspoken.' }];
  }).slice(0, 3);
}

type AuthorDirections = Pick<Intent, 'premise' | 'hard_rules' | 'ending_type'>;
function verifiedConflicts(review: FilmRead, brief: FilmSceneInput, body: string, author?: AuthorDirections) {
  const normal = (s: string) => s.replace(/\s+/g, ' ').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').trim();
  // These constraints are supplied in the editor's system instructions.
  // The plan may have omitted them. Never use tentative notes or stitch
  // separate rules together to substantiate a proposed correction.
  const sources = [author?.premise, author?.ending_type, ...(author?.hard_rules ?? []), brief.heading, brief.pressure, brief.turn, brief.unsaid, brief.previous, brief.next, brief.continuity, brief.sequence,
    ...brief.story.filter((s) => !s.includes('Unwritten. Do not assume this happened:')),
    ...(brief.details ?? []), ...(brief.callbacks ?? []).filter((s) => !s.startsWith('No verified setup.')), ...(brief.privateContext ?? []).filter((s) => !s.includes('(unwritten plan,')),
    ...(brief.checks ?? []).map((c) => c.source?.quote)]
    .map((s) => normal(s ?? ''));
  return (review.conflicts ?? []).filter((c) => {
    const evidence = normal(c.evidence);
    return evidence.length >= 8 && normal(c.quote) && normal(body).includes(normal(c.quote)) && sources.some((s) => s.includes(evidence));
  });
}

/** Only a beat on the current pages can support the next scene. */
export async function readFilmTake(agents: Pick<AgentSuite, 'filmRead' | 'filmEvidence'>, brief: FilmSceneInput, body: string, scenes: ScriptScene[], author?: AuthorDirections) {
  // Two independent contexts. The observer cannot see the plan, dialogue
  // suggestions, later events or editorial judgements.
  const evidence: FilmEvidence[] = brief.checks?.length ? await agents.filmEvidence({ id: brief.id, checks: brief.checks, body }) : [];
  const checks = scriptChecks(scenes.map((s) => s.id === brief.id ? { id: s.id, body } : s), { skipUnwritten: true });
  const flags = checks.notes.filter((n) => n.scene === brief.id)
    .sort((a, b) => Number(b.kind === 'continuity') - Number(a.kind === 'continuity'))
    .slice(0, 6).map((n) => n.message + ' ' + n.quote);
  const review = await agents.filmRead({ scene: brief, body, flags });
  const conflicts: FilmConflict[] = [...copiedNotes(brief, body), ...verifiedConflicts(review, brief, body, author)];
  const proofs = filmProofs(brief.checks ?? [], body, evidence, scenes, review.assessment);
  return { review, conflicts, proofs, evidence, missing: proofs.filter((p) => !p.quote) };
}

/** A read-only verification can replace stale evidence, including after a hand edit. */
export function verificationNote(result: Awaited<ReturnType<typeof readFilmTake>>, body: string, targetRows: number,
  prior?: FilmReads[string]): FilmReads[string] {
  const hash = proseHash(body);
  const keep = prior?.hash === hash ? prior : undefined;
  return {
    ...keep, hash, targetRows: keep?.targetRows ?? targetRows, attempts: keep?.attempts ?? 0, decision: keep?.decision ?? 'unchanged',
    keep: result.conflicts.length || result.missing.length ? undefined : keptMoment(body, keep?.keep ?? result.review.keep)?.quote,
    reasons: keep?.reasons ?? [], edits: keep?.edits ?? [], proofs: result.proofs, continuity: result.review.continuity,
    continuityReview: result.conflicts.length ? { fixed: false, conflicts: result.conflicts, reasons: ['Read only. No changes made.'] } :
      keep?.continuityReview?.fixed ? keep.continuityReview : undefined,
  };
}

/** Translate a measured miss into the size of this particular scene.
 * A page of rapid turns and a page of action carry different word counts. */
function measuredShape(body: string, actual: number, rows: number) {
  const blocks = scriptBlocks(body).map((b) => b.elements[0].kind);
  const speeches = blocks.filter((k) => k === 'character').length;
  const action = blocks.filter((k) => k === 'action').length;
  if (actual < 12 || !(speeches + action)) return '';
  const scale = (n: number) => n ? Math.max(1, Math.round(n * rows / actual)) : 0;
  const parts = [speeches && scale(speeches) + ' speaking turns', action && scale(action) + ' action paragraphs'].filter(Boolean);
  return 'At the measured density there is room for about ' + parts.join(' and ') +
    '. Trade one for another as needed. Keep a silent scene silent. Do not number the parts.';
}

/** A length retry can get anchored to an entire conversation just over
 * the cut. A single callback, a repeated refrain or changed speakers do
 * not qualify. This never disqualifies a take or requests an extra one. */
export function replaysExchange(previous: string, body: string) {
  if (!previous) return false;
  const runs = (text: string) => {
    const turns = scriptBlocks(text).flatMap(({ elements }) => {
      if (elements[0].kind !== 'character') return [];
      const line = elements.filter((e) => e.kind === 'dialogue').map((e) => e.text).join(' ')
        .toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
      return line ? [{ name: cueName(elements[0].text), line }] : [];
    });
    const all = new Set<string>();
    for (let i = 5; i <= turns.length; i++) {
      const run = turns.slice(i - 5, i);
      if (new Set(run.map((t) => t.name)).size < 2 || new Set(run.map((t) => t.line)).size < 4) continue;
      if (run.reduce((n, t) => n + t.line.split(' ').length, 0) >= 16) all.add(JSON.stringify(run));
    }
    return all;
  };
  const earlier = runs(previous);
  return !!earlier.size && [...runs(body)].some((run) => earlier.has(run));
}

/** A stack of one-sentence directions can push a few lines onto an
 * extra sheet. Only on a new, unsaved take, try normal action paragraphs
 * of at most three printed lines. Keep all words, speeches, marked
 * elements, short isolated beats and the final image. */
export function groupFilmAction(body: string, fits: (text: string) => boolean) {
  const blocks = scriptBlocks(body);
  const lines = body.split('\n');
  const removed = new Set<number>();
  let previous = -1;
  let paragraph = '';
  let joins = 0;
  for (let i = 1; i < blocks.length - 1; i++) {
    const { elements, line } = blocks[i];
    const at = line - 1;
    const text = lines[at].trim();
    if (elements.length !== 1 || elements[0].kind !== 'action' || text !== elements[0].text ||
      text.length < 10 || /^[!@#>.=]/.test(text) || (/\p{L}/u.test(text) && text === text.toUpperCase() && text !== text.toLowerCase())) {
      previous = -1;
      continue;
    }
    const combined = paragraph + ' ' + text;
    if (previous >= 0 && wrapCells(combined, SCRIPT_COLS).length <= 3) {
      paragraph = combined;
      // Preserve source line indices while looking for the next join.
      for (let n = previous + 1; n <= at; n++) removed.add(n);
      lines[previous] = combined;
      joins++;
      const candidate = lines.filter((_, n) => !removed.has(n)).join('\n');
      if (fits(candidate)) return { body: candidate, joins };
    } else {
      previous = at;
      paragraph = text;
    }
  }
  return { body, joins: 0 };
}

type Options = { progress: Progress; onText?: (text: string) => void; audience?: string };
export async function draftFilmScene(store: GraphStore, agents: DraftAgents, id: string, reads: FilmReads, opts: Options) {
  const scenes = filmScenes(store);
  const budget = filmBudget(store, scenes, id);
  const brief = filmBrief(store, id, scenes, reads, budget.rows);
  const creative = [voiceOf(store), opts.audience].filter(Boolean).join(' ');
  const writing = { ...filmWriterBrief(store, brief, scenes, reads), ...(creative ? { creative } : {}) };
  const settings = filmSettings(store.book);
  const { rows, used, pages, last } = budget;
  const distance = (body: string) => {
    const actual = layoutScreenplay([{ id, body }]).rows;
    const full = last ? layoutScreenplay(scenes.map((s) => s.id === id ? { id, body } : s)) : null;
    const miss = full ? Math.abs(full.pages.length - pages) : 0;
    const gap = Math.abs(rows - actual);
    // Even a heading plus one action line occupies one sheet. A one-page
    // request should get a developed scene before that count can pass.
    const substantial = !last || used > 0 || actual >= rows * 0.65;
    // Crossing the page boundary by one line can disguise a badly
    // undersized final scene. Leave an intentional short tag alone.
    const endRows = (full?.pages.at(-1)?.at(-1)?.row ?? -1) + 1;
    const thin = last && used > 0 && !miss && endRows < 6 && rows - actual >= 12 &&
      (store.scene(id).card.film?.weight ?? 1) >= 1;
    return { actual, miss, gap, thin, overflow: !!full && full.pages.length > pages, score: miss * SCRIPT_ROWS + gap, fits: last ? miss === 0 && substantial && !thin : gap <= Math.max(6, rows * 0.22) };
  };
  const take = async (alternate: boolean) => {
    let best = '';
    let score = Infinity;
    let attempts = 0;
    let previousMiss = 0;
    let errors: string[] = [];
    let retry: Partial<FilmSceneInput> = {};
    while (attempts < 3) {
      opts.progress('film-write', attempts ? 'Adjusting the scene to the measured page budget' : alternate ? 'Writing a second take' : 'Writing ' + store.scene(id).card.title);
      attempts++;
      let body = (await agents.filmWrite({ ...writing, alternate, ...retry }, { onText: opts.onText })).replace(/\r\n?/g, '\n').replace(/^\s*\x60{3}(?:fountain)?\s*\n|\n\x60{3}\s*$/gi, '').trim();
      errors = [...filmFormatErrors(id, body, brief.heading), ...filmCastErrors(store, id, body)];
      let d = distance(body);
      const overBudget = settings.character_led && !last && !d.fits && d.actual > rows &&
        d.gap <= Math.max(6, rows * 0.22) + 6;
      if (!errors.length && (d.overflow || overBudget)) {
        const fit = groupFilmAction(body, (candidate) => distance(candidate).fits && !filmFormatErrors(id, candidate, brief.heading).length);
        if (fit.joins) {
          opts.progress('film-write', 'Grouped adjacent action into short paragraphs to fit the page budget. All words kept.');
          body = fit.body;
          d = distance(body);
        }
      }
      if (!errors.length && d.score < score) {
        score = d.score;
        best = body;
      }
      if (!errors.length && (d.fits || (last && used >= pages * SCRIPT_ROWS))) break;
      // Respond to what actually printed. Ask for dramatic work, never filler or a hard truncation.
      opts.progress('film-write', 'Attempt ' + attempts + ' printed ' + d.actual + ' lines against ' + rows + ' planned' + (errors.length ? ' · format check' : ''));
      if (attempts === 3) break;
      // A failed retry can go further astray. Describe the draft the writer
      // actually receives, never the discarded version's errors or length.
      const basis = best || body;
      const { actual, fits, thin } = basis === body ? d : distance(basis);
      const direction = best ? [] : [...errors];
      // When two valid drafts miss on the same side, a third pass
      // copying the same material tends to repeat the miss. Use the final
      // attempt for a clean take at the measured scale. Keep the best page.
      const miss = errors.length ? 0 : Math.sign(d.actual - rows);
      // Two malformed pages can anchor a small model to the same broken
      // layout. Spend the existing last attempt on a clean one instead.
      const invalidTwice = attempts === 2 && !best && errors.length > 0;
      const replay = !fits && replaysExchange(brief.previous, basis);
      const restart = invalidTwice || replay || (miss !== 0 && miss === previousMiss && !fits);
      if (replay) direction.push('This take repeated at least five speeches in order from the previous scene. Begin after that exchange. Change the tactic or let an action answer it. Preserve a deliberate replay only when the brief calls for one.');
      if (invalidTwice) direction.push(
        'Start again from the scene brief. Separate action and speech blocks with a blank line. Each speech starts with the speaker in capitals and the words directly below. Omit parentheticals.',
        'At this size a conversation has room for about ' + Math.max(1, Math.floor(rows / 5)) + ' speaking turns in total, fewer if speeches run long. Protect silence. End on the first clear consequence. Do not play the ending twice.',
      );
      previousMiss = miss;
      if (!restart) for (const note of copiedNotes(brief, basis)) direction.push('At “' + note.evidence + '” ' + note.correction);
      if (!fits) {
        direction.push('This printed at ' + actual + ' lines. Aim at ' + rows + ' lines.');
        const shape = invalidTwice ? '' : measuredShape(basis, actual, rows);
        if (shape) direction.push(shape);
        if (thin) direction.push('Only a few lines reached the final sheet. Develop the choice before the closing image. Keep the image spare.');
        if (settings.character_led && best && !restart) {
          direction.push(actual > rows
            ? 'Keep the words or silent action that make someone change course. Save the argument, physical logic and required acts. Enter later or cut a lesser beat.'
            : 'Keep the strongest line or silent beat. Earn the space through resistance or a change of tactic. No padding or new locations.');
        } else {
          direction.push(actual > rows
            ? 'Protect the decisive line, the physical logic and any sustained argument doing real work. Cut a lesser beat or enter later. Preserve every required event.'
            : 'Develop a genuine complication or a change of tactic that costs time on screen. No padding or extra locations.');
        }
      }
      retry = { draft: restart ? undefined : basis || 'Empty scene', direction: direction.join(' '),
        ...(replay ? { previous: brief.previous.slice(-240) } : {}) };
    }
    return { body: best, attempts, errors, ...distance(best) };
  };
  const first = await take(false);
  let choice = first;
  let other: typeof first | undefined;
  let attempts = first.attempts;
  let takes: FilmReads[string]['takes'];
  if (settings.two_takes) {
    // The second writer has never seen take one. Compare only usable scripts
    // in the same length class. On a split, retain the first performance.
    const second = await take(true);
    attempts += second.attempts;
    let reasons: string[];
    if (!first.body || !second.body || !first.fits || !second.fits) {
      if (!first.body || second.body && (second.fits || !first.fits && second.score < first.score)) choice = second;
      reasons = ['Kept the usable take closest to the page budget.'];
    } else if (first.body === second.body) {
      reasons = ['Both takes were identical.'];
    } else {
      opts.progress('film-judge', 'Comparing the two takes in both orders');
      const verdict = await judgeBothWays(agents, {
        task: 'Choose the more playable film scene. ' + brief.pressure + ' It ends with: ' + brief.turn,
        criteria: FILM_CRITERIA, a: first.body, b: second.body,
        reference: filmReference(brief),
      });
      if (verdict.winner === 'b') choice = second;
      reasons = verdict.reasons;
    }
    other = choice === second ? first : second;
    takes = { kept: choice === second ? 2 : 1, rows: [first.actual, second.actual], reasons };
  }
  let best = choice.body;
  if (!best) throw new Error('Could not format ' + id + ' after three attempts per take. ' + choice.errors.join(' '));
  const read: FilmReads[string] = {
    hash: '', continuity: '', attempts, takes, targetRows: rows, decision: 'unchanged', reasons: [], edits: [],
  };
  if (settings.dialogue_pass) {
    opts.progress('film-dialogue', 'Checking listening, voices and continuity');
    const author = store.project.intent;
    const assess = (body: string) => readFilmTake(agents, brief, body, scenes, author);
    let checked = await assess(best);
    const { conflicts } = checked;
    // An invalid citation is a reader failure. It cannot justify replacing
    // the performance or asking a writer to supply something already there.
    const missing = checked.missing.filter((p) => !p.unverified);
    if (conflicts.length || missing.length) {
      const reasons: string[] = [];
      let result: 'original' | 'corrected' | 'alternate' = 'original';
      const usable = (candidate: string) => {
        const d = distance(candidate);
        return candidate && candidate !== best && d.miss <= distance(best).miss && (d.fits || d.score <= choice.score) &&
          !filmFormatErrors(id, candidate, brief.heading).length && !filmCastErrors(store, id, candidate).length;
      };
      // A second take is already paid for and measured. A take that carries
      // the story outranks a style preference for one missing a required beat.
      if (takes && other && usable(other.body)) {
        opts.progress('film-story', 'Looking for the missing action in the other take');
        const alternate = await assess(other.body);
        if (!alternate.missing.length && !alternate.conflicts.length) {
          best = other.body;
          checked = alternate;
          result = 'alternate';
          takes.kept = takes.kept === 1 ? 2 : 1;
          reasons.push('The other take showed the required action without a continuity conflict.');
          takes.reasons.push(...reasons);
        } else reasons.push('The other take also left a story or continuity gap.');
      }
      // One combined repair regardless of how many issues. A new performance
      // needs fresh evidence and two blind preferences before reaching disk.
      if (result === 'original') {
        opts.progress(missing.length ? 'film-story' : 'film-continuity', 'Checking one correction against the surrounding scenes');
        const direction = [
          'Fix only the gaps below. Preserve the performance, length, silence and every action already doing its job. Replace lesser business. No explanatory speech.',
          ...conflicts.map((c) => c.copiedNote ? 'At “' + c.evidence + '” ' + c.correction :
            'At “' + c.quote + '” the brief requires “' + c.evidence + '”. ' + c.correction),
          ...missing.map((p) => (brief.checks?.find((c) => c.id === p.id)?.task ?? '') + ' ' + p.reason),
        ].join('\n');
        const candidate = (await agents.filmWrite({ ...writing, draft: best, direction }, { onText: opts.onText })).trim();
        read.attempts++;
        if (usable(candidate)) {
          const second = await assess(candidate);
          if (second.conflicts.length) reasons.push(second.conflicts.some((c) => c.copiedNote) ? 'The revision still copied a private note.' : 'The reader still found a contradiction.');
          else if (second.missing.length) reasons.push('The reader could not locate every required action in order.');
          else {
            const decision = await judgeBothWays(agents, {
              task: 'Choose the playable version that earns the decision, preserves continuity and performs this turn: ' + brief.turn,
              criteria: FILM_CRITERIA, a: best, b: candidate,
              reference: [filmReference(brief), ...conflicts.map((c) => c.evidence)].filter(Boolean).join('\n'),
            });
            reasons.push(...decision.reasons);
            if (decision.winner === 'b') {
              best = candidate;
              checked = second;
              result = 'corrected';
            }
          }
        } else reasons.push('The proposed change did not pass the length, cast and format checks, or left the scene unchanged.');
      }
      if (conflicts.length) read.continuityReview = { fixed: result !== 'original', conflicts, reasons };
      if (missing.length) read.storyReview = { result, missing: missing.map((m) => m.id), reasons };
    }
    const { review, proofs } = checked;
    read.continuity = review.continuity;
    read.edits = review.edits;
    if (proofs.length) read.proofs = proofs;
    // Keep the question as well as the answer. Other exchanges can
    // still compete in the blind read.
    const protectedLines = storyLines(best, proofs, settings.character_led);
    const moment = (settings.character_led || (store.book.adaptive?.enabled && store.book.adaptive.preserve)) && !checked.conflicts.length && !checked.missing.length && keptMoment(best, review.keep);
    if (moment) {
      read.keep = moment.quote;
      protectedLines.add(moment.number);
    }
    const original = best.split('\n');
    const edits = review.edits.filter((e) => !protectedLines.has(original.indexOf(e.quote) + 1));
    const proposal = checked.conflicts.length || checked.missing.length ? best : tryDialogueEdits(best, edits);
    if (proposal !== best && (!moment || keepsMoment(proposal, moment)) &&
      !copiedNotes(brief, proposal).length && filmProofs(brief.checks ?? [], proposal, checked.evidence, scenes, review.assessment).every((p) => p.quote) &&
      !filmFormatErrors(id, proposal, brief.heading).length && distance(proposal).miss <= distance(best).miss &&
      (distance(proposal).fits || distance(proposal).score <= distance(best).score)) {
      opts.progress('film-judge', 'Reading both versions in both orders');
      const verdict = await judgeBothWays(agents, {
        task: 'Choose the more playable film scene. ' + brief.pressure + ' It ends with: ' + brief.turn,
        criteria: FILM_CRITERIA, a: best, b: proposal, reference: filmReference(brief),
      });
      read.reasons = verdict.reasons;
      read.decision = verdict.winner === 'b' ? 'edited' : 'original';
      if (verdict.winner === 'b') best = proposal;
    }
  }
  read.hash = proseHash(best);
  return { body: best, read };
}

export async function proposeFilmRevision(store: GraphStore, agents: FilmAgentsForRevision, id: string, direction: string, reads: FilmReads, lineChange = 0) {
  const draft = store.scene(id).prose?.body;
  if (!draft || !direction.trim()) throw new Error('Enter a direction for a written scene.');
  const originalRows = layoutScreenplay([{ id, body: draft }]).rows;
  if (!Number.isInteger(lineChange) || Math.abs(lineChange) > SCRIPT_ROWS || (lineChange < 0 && originalRows + lineChange < 5)) {
    throw new Error('Vary the scene by at most one printed page and leave room for the heading and action.');
  }
  const scenes = filmScenes(store);
  const brief = filmWriterBrief(store, filmBrief(store, id, scenes, reads, originalRows + lineChange), scenes, reads);
  const body = (await agents.filmWrite({ ...brief, draft, direction: direction.trim() })).trim();
  const issues = [...filmFormatErrors(id, body, brief.heading), ...filmCastErrors(store, id, body)];
  if (issues.length) throw new Error('The rewrite was left out. ' + issues.join(' '));
  return { body, original: draft };
}
type FilmAgentsForRevision = Pick<AgentSuite, 'filmWrite'>;

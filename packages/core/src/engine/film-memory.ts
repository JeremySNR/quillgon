import type { FilmCheck, FilmSceneInput } from '../agents/screenplay.js';
import { breaksContinuity } from '../film-clock.js';
import type { SceneCard } from '../schemas/index.js';
import { cueName, scriptBlocks, type ScriptScene } from '../screenplay.js';
import type { GraphStore } from '../store.js';
import { proseHash } from '../sync.js';
import { hashValue } from '../util.js';
import type { FilmReads } from './film-context.js';
import { filmEvidenceScript, keptMoment } from './film-story.js';

type Voices = NonNullable<FilmSceneInput['voices']>;
type Sample = Voices[number];
type Exchange = Sample & { follows: NonNullable<Sample['follows']> };

/** A plan is guidance only while it still matches what this planner supplied.
 * Changed cards, imported scripts and earlier projects get the stricter instruction. */
export const plannedDirection = (c: SceneCard) => hashValue([c.id, c.characters, c.purpose, c.unsaid, c.outcome, c.film]);

function canImprovise(store: GraphStore, id: string) {
  try {
    const report = JSON.parse(store.readReport('film-development.json') ?? 'null');
    return report?.plannedDirections?.[id] === plannedDirection(store.scene(id).card);
  } catch { return false; }
}

/** One cutaway can separate an action from its immediate consequence.
 * Reconnect only the same room, time and visible players. A summary
 * can say what happened without conveying exactly where the cut fell. */
function beforeCutaway(store: GraphStore, id: string, previous: ScriptScene[]) {
  const last = previous.at(-2);
  const away = previous.at(-1);
  if (!last?.body.trim() || !away?.body.trim()) return;
  const here = store.scene(id).card;
  const then = store.scene(last.id).card;
  const cut = store.scene(away.id).card;
  const heading = here.film?.heading;
  if (!heading || !cut.film?.heading || heading !== then.film?.heading || heading === cut.film.heading ||
      !here.location || here.location !== then.location || !here.time || here.time !== then.time ||
      breaksContinuity(heading) || breaksContinuity(cut.film.heading)) return;
  const visible = (card: SceneCard) => card.characters.filter((person) => {
    const name = store.project.characters.get(person)?.bio.name;
    return name && name !== 'ACTION' && !card.film?.heard_only?.includes(person);
  });
  const before = visible(then);
  const returning = visible(here).filter((person) => before.includes(person));
  if (!returning.length || visible(cut).some((person) => returning.includes(person))) return;
  const blocks = scriptBlocks(last.body);
  const ending = blocks.at(-1)?.elements;
  if (blocks[0]?.elements[0].kind !== 'heading' || blocks[0].elements[0].text !== heading ||
      away.body.trimStart().split('\n', 1)[0].trim() !== cut.film.heading ||
      ending?.length !== 1 || ending[0].kind !== 'action') return;
  const quote = ending[0].text;
  if (!quote || quote.length > 180 || breaksContinuity(quote)) return;
  return 'Last seen here in ' + last.id + ': ' + quote +
    '\nIf continuous, start from what changed. Avoid replaying that action for orientation. Keep an intentional overlap if the beat needs it.';
}

const words = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/\p{L}[\p{L}\p{M}]{4,}/gu) ?? [];
const pairName = (a: string, b: string) => JSON.stringify([a, b].sort());
const pair = (v: Sample) => v.follows && pairName(v.speaker, v.follows.speaker);
const common = new Set(('about above after again always another around because before being below between cannot could during every ' +
  'going having never other really should since still their there these thing those through under until where which while whose would yours').split(' '));

/** A recap can remember a disputed object while losing the answer to
 * a question about it. Look for a single exchange between returning
 * speakers, bracketed by the same detail on the page and on both cards.
 * Quote it to the writer only. This is never proof of who heard what. */
function earlierAnswer(store: GraphStore, brief: FilmSceneInput, previous: ScriptScene[]) {
  const speakers = new Set(brief.voices?.map((v) => v.speaker));
  if (speakers.size < 2 || previous.length < 2) return;
  const topics = new Set(words(brief.pressure + ' ' + brief.turn).filter((w) => !common.has(w)));
  for (const c of store.project.characters.values()) for (const w of words(c.bio.name)) topics.delete(w);
  if (!topics.size) return;
  const counts = new Map<string, number>();
  for (const { body } of previous) {
    for (const w of new Set(words(body))) if (topics.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  for (const w of topics) if ((counts.get(w) ?? Infinity) > Math.max(1, previous.length / 3)) topics.delete(w);
  if (!topics.size) return;
  let found: string | undefined;
  // The immediately preceding page has its own excerpt.
  for (const { id, body } of previous.slice(0, -1)) {
    if (!body.trim()) continue;
    const card = store.scene(id).card;
    const shared = words(card.purpose + ' ' + card.outcome).filter((w) => topics.has(w));
    if (!shared.length) continue;
    const blocks = scriptBlocks(body).map((b) => b.elements);
    const action = (i: number) => {
      const b = blocks[i];
      return b?.length === 1 && b[0].kind === 'action' && b[0].text.length <= 180 ? b[0].text : '';
    };
    const speech = (i: number) => {
      const b = blocks[i];
      if (b.length === 2 && b[0].kind === 'character' && speakers.has(b[0].text) &&
          b[1].kind === 'dialogue' && b[1].text.length <= 120) return { who: b[0].text, line: b[1].text };
    };
    for (let i = 1; i < blocks.length - 2; i++) {
      const a = speech(i), b = speech(i + 1);
      if (!a || !b || a.who === b.who || !/[?？]$/.test(a.line) || /[?？]$/.test(b.line)) continue;
      const after = words(action(i + 2) + ' ' + action(i + 3));
      const context = [action(i - 1), action(i - 2)].find((line) =>
        words(line).some((w) => shared.includes(w) && after.includes(w)));
      if (!context) continue;
      if (found) return;
      found = 'Earlier in ' + id + ', near “' + context + '”:\n[' + a.who + '] ' + a.line + '\n[' + b.who + '] ' + b.line +
        '\nIf these two have already asked and answered this, play what is new between them. A reason or consequence may still be private. Leave irrelevant history alone. Never assume others heard.';
    }
  }
  return found;
}

/** Bring a label or a piece of physical business back across a cut. A
 * callback can point to a useful page even when the reader could not
 * verify the entire setup. Never use the planned text as the observation. */
export function returningActions(previous: ScriptScene[], focus: string, names: string[], setups: Set<string>) {
  const topic = new Set(words(focus).filter((w) => !common.has(w)));
  for (const name of names) for (const word of words(name)) topic.delete(word);
  const prior = previous.at(-1)?.body.slice(-1700) ?? '';
  const candidates: { quote: string; scene: string; score: number }[] = [];
  for (const { id, body } of previous) {
    const setup = setups.has(id);
    for (const { elements } of scriptBlocks(body)) {
      for (const { kind, text } of elements) {
        if (kind !== 'action' || text.length > 165 || /\p{N}/u.test(text) || prior.includes(text)) continue;
        const label = /\p{Lu}{2,}(?:[ -]+\p{Lu}{2,})+|["“«][^"”»]{3,}["”»]/u.test(text);
        const shared = new Set(words(text).filter((w) => topic.has(w))).size;
        if (!shared && !(label && setup)) continue;
        if (!label && !setup && shared < 2) continue;
        const score = Number(setup) * 4 + Number(label) * 2 + Math.min(3, shared);
        candidates.push({ quote: text, scene: id, score });
      }
    }
  }
  // Prefer a later observation on a tie. One line from a page is enough.
  const found = new Map<string, string>();
  for (const { scene, quote } of candidates.reverse().sort((a, b) => b.score - a.score)) {
    if (!found.has(scene) && ![...found.values()].includes(quote)) found.set(scene, quote);
    if (found.size === 4) break;
  }
  return found;
}

/** Only the second samples can trade places. There are at most four in
 * an eight-sample brief. Keep every voice, every partnership and both
 * size bounds. A large exchange must earn its place without a new slot. */
function substitute(voices: Voices, exchange: Exchange, defended: Set<Sample>) {
  const second = voices.filter((v, i) => !defended.has(v) && voices.findIndex((s) => s.speaker === v.speaker) < i);
  const pairs = new Set(voices.map(pair).filter(Boolean));
  const limit = JSON.stringify(voices).length;
  let best: Voices | undefined;
  for (let mask = 1; mask < 1 << second.length; mask++) {
    const kept = voices.filter((v) => !second.some((s, i) => s === v && (mask & (1 << i))));
    if (best && kept.length + 1 <= best.length) continue;
    if (kept.filter((v) => v.speaker === exchange.speaker).length >= 2) continue;
    const present = new Set(kept.map(pair));
    if ([...pairs].some((p) => !present.has(p))) continue;
    const trial = [...kept, exchange];
    if (JSON.stringify(trial).length <= limit) best = trial;
  }
  return best ?? voices;
}

/** Use earlier performances only. Never treat a sample as verified
 * knowledge. A single word in a recap is insufficient evidence. */
export function returningExchange(previous: ScriptScene[], brief: FilmSceneInput, reads: FilmReads = {}) {
  const voices = brief.voices;
  if (!voices?.length || voices.length > 8) return voices;
  const speakers = new Set(voices.map((v) => v.speaker));
  if (speakers.size < 2 || speakers.size === voices.length) return voices;
  const plan = brief.pressure + ' ' + brief.turn;
  const topic = new Set(words(plan).filter((w) => !common.has(w)));
  for (const person of brief.cast) for (const name of words(person.name)) topic.delete(name);
  if (!topic.size) return voices;
  const represented = new Set(voices.map(pair));
  const phrase = (s: string) => ' ' + (s.normalize('NFKC').toUpperCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).join(' ') + ' ';
  const action = phrase(plan);
  const named = new Set([...speakers].filter((s) => action.includes(phrase(s))));
  if (!named.size) return voices;
  const missingPair = [...named].some((a) => [...speakers].some((b) => a !== b && !represented.has(pairName(a, b))));
  if (!missingPair && (named.size < 2 || topic.size < 2 || !previous.some((s) => reads[s.id]?.keep))) return voices;
  const hits: { sample: Exchange; echo: string[]; details?: [string[], string[]] }[] = [];
  const defended = new Set<Sample>();
  const frequency = new Map<string, number>();
  for (const { id, body } of previous) {
    const note = reads[id];
    const keep = note?.keep && note.hash === proseHash(body) && !note.proofs?.some((p) => !p.quote) &&
      note.continuityReview?.fixed !== false ? keptMoment(body, note.keep) : undefined;
    if (keep?.speaker) {
      const owner = cueName(keep.speaker);
      for (const v of voices) {
        if (v.scene === id && [v, v.follows].some((s) => s?.line === keep.line && s.speaker === owner)) defended.add(v);
      }
    }
    const said = new Set<string>();
    let lead: Exchange['follows'] | undefined;
    for (const { elements, line: cue } of scriptBlocks(body)) {
      const speaker = elements[0].kind === 'character' && cueName(elements[0].text);
      // A cut, a silent beat or a parenthetical can change the meaning.
      if (!speaker || !speakers.has(speaker) || elements.length !== 2 || elements[1].kind !== 'dialogue') {
        lead = undefined;
        continue;
      }
      const line = elements[1].text;
      const response = new Set(words(line).filter((w) => topic.has(w)));
      for (const word of response) said.add(word);
      if (lead && lead.speaker !== speaker && line.length <= 165 && (named.has(lead.speaker) || named.has(speaker))) {
        const sample = { scene: id, speaker, line, follows: lead };
        if (id === previous.at(-1)?.id && brief.previous.includes(lead.line) && brief.previous.includes(line)) represented.add(pair(sample));
        const question = response.size ? words(lead.line).filter((w) => topic.has(w)) : [];
        if (question.length) {
          const echo = question.filter((w) => response.has(w));
          // A reply need not parrot the question. If a reader singled it
          // out, require both people and a separate detail from each line.
          if (keep?.number === cue + 1 && named.has(lead.speaker) && named.has(speaker))
            hits.push({ sample, echo, details: [question, [...response]] });
          else if (echo.length) hits.push({ sample, echo });
        }
      }
      lead = line.length <= 120 ? { speaker, line } : undefined;
    }
    for (const word of said) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  // Recurring subject matter is a poor pointer to one specific conversation.
  // Leave ambiguous matches alone, even when one pair would be easier to fit.
  const rare = (word: string) => (frequency.get(word) ?? Infinity) <= Math.max(1, previous.length / 3);
  const candidates = hits.flatMap(({ sample, echo, details }) => {
    const specific = details?.[0].some((a) => rare(a) && details[1].some((b) => b !== a && rare(b)));
    return specific || echo.some(rare) ? [{ sample, specific }] : [];
  });
  if (candidates.length !== 1) return voices;
  const { sample: match, specific } = candidates[0];
  if ((!specific && represented.has(pair(match))) || brief.previous.includes(match.line) ||
      voices.some((v) => v.speaker === match.speaker && v.line === match.line)) return voices;
  return substitute(voices, match, defended);
}

/** Recover the initiating line when the chosen proof falls at the end
 * of a longer answer. Only change the writer's excerpt. The proof, its
 * location, all assessments and the scene inspector remain independent. */
function linkedExchange(check: FilmCheck, previous: ScriptScene[], reads: FilmReads) {
  const source = check.source;
  if (!source?.context || !source.speaker || !check.id.endsWith('-decision')) return check;
  const scene = previous.find((s) => s.id === source.scene);
  const note = reads[source.scene];
  if (!scene || !note || note.hash !== proseHash(scene.body)) return check;
  const proof = note.proofs?.find((p) => p.id === check.id.replace(/-decision$/, '-setup'));
  if (!proof?.line || proof.quote !== source.quote || proof.speaker !== source.speaker || proof.ambiguous || proof.unverified) return check;
  const blocks = scriptBlocks(scene.body);
  const at = blocks.findIndex((b) => b.line + 1 === proof.line);
  const before = blocks[at - 1]?.elements;
  const reply = blocks[at]?.elements;
  const reaction = blocks[at + 1];
  if (before?.[0].kind !== 'character' || reply?.[0].kind !== 'character' ||
      before.length !== 2 || reply.length !== 2 || before[1].kind !== 'dialogue' || reply[1].kind !== 'dialogue' ||
      cueName(before[0].text) === cueName(reply[0].text) || reaction?.elements[0].kind !== 'action') return check;

  const fragments = [...filmEvidenceScript(scene.body).excerpts.values()];
  const i = fragments.findIndex((f) => f.line === proof.line && f.start === proof.start && f.quote === proof.quote);
  if (i < 3 || fragments[i - 3].line !== blocks[at - 1].line + 1 ||
      fragments[i - 2].line !== proof.line || fragments[i + 1]?.line !== reaction.line) return check;
  // Keep a complete response and the first reaction, within the existing
  // five fragments. Never displace a separate beat or another proof.
  const omitted = fragments[i + 2];
  if (omitted && (omitted.line !== reaction.line || /\p{N}/u.test(omitted.quote) ||
    note.proofs?.some((p) => p.line === omitted.line) ||
    words(omitted.quote).some((w) => words(check.task).includes(w)))) return check;
  const lead = fragments[i - 3];
  const context = '[' + lead.speaker + '] ' + lead.quote + '\n[' + source.speaker + '] ' + reply[1].text + '\n' + fragments[i + 1].quote;
  if (context.length > source.context.length || JSON.stringify(context).length > JSON.stringify(source.context).length) return check;
  return { ...check, source: { ...source, context } };
}

export function filmWriterBrief(store: GraphStore, brief: FilmSceneInput, scenes: ScriptScene[], reads: FilmReads): FilmSceneInput {
  if (!store.book.screenplay?.character_led) return brief;
  const index = scenes.findIndex((s) => s.id === brief.id);
  if (index < 0) throw new Error('Place the scene in the film first.');
  const previous = scenes.slice(0, index);
  const linked = brief.checks?.some((c) => c.source);
  const open = canImprovise(store, brief.id);
  const reminder = open && (beforeCutaway(store, brief.id, previous) ?? earlierAnswer(store, brief, previous));
  return {
    ...brief,
    ...(open ? { openStaging: true } : {}),
    ...(reminder ? { story: [...brief.story, reminder] } : {}),
    ...(linked ? { checks: brief.checks!.map((c) => linkedExchange(c, previous, reads)) }
      : { voices: returningExchange(previous, brief, reads) }),
  };
}

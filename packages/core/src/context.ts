import type { Project } from './project.js';
import { currentDiscovery, preparationFor } from './discovery.js';
import { sceneOrder, stateBefore } from './project.js';
import type { ProjectIndex } from './index-db.js';
import type { WriterInput } from './agents/contracts.js';
import { obligationsForScene } from './obligations.js';
import { currentComposition, pastOutcome, pointOfView, proseMemory, sceneBudgets, voiceDirection } from './craft.js';
import { authorSamples, styleRules } from './style-sheet.js';
import { pickSamples, storySoFar, tail, wordsPerScene } from './scope.js';

/**
 * Writer context per scene. Deliberately scoped: full-manuscript context makes the
 * writer summarise and hedge; scoped context makes it write.
 */
export function writerContext(p: Project, sceneId: string, index: ProjectIndex | null, opts: { variant?: number } = {}): WriterInput {
  const order = sceneOrder(p);
  const idx = order.indexOf(sceneId);
  const scene = p.scenes.get(sceneId);
  if (!scene) throw new Error(`unknown scene "${sceneId}"`);
  const card = scene.card;
  const prev = idx > 0 ? p.scenes.get(order[idx - 1]) : null;
  const memory = p.book.kind === 'novel' && p.book.writing.remember_prose;
  const recent = order.slice(Math.max(0, idx - 3), idx).map((id) => {
    const c = p.scenes.get(id)!.card;
    return memory ? { ...c, outcome: pastOutcome(p, id) } : c;
  });
  const states = card.characters.map((c) => ({
    character: c,
    name: p.characters.get(c)?.bio.name ?? c,
    snapshot: stateBefore(p, c, sceneId, order)?.snapshot ?? null,
  }));
  const speaking = new Set([card.pov, ...card.characters]);
  const voices = [...speaking]
    .filter((c) => p.characters.has(c))
    .map((c) => ({ character: c, name: p.characters.get(c)!.bio.name, voice: p.characters.get(c)!.voice }));
  const threads = card.threads_touched.map((t) => p.threads.get(t)).filter((t) => !!t);
  const factIds = new Set([...card.reveals, ...card.mentions.map((m) => m.fact), ...states.flatMap((s) => s.snapshot?.knows ?? [])]);
  const facts = p.factGlossary.facts.filter((f) => factIds.has(f.id));
  const similar = index
    ? index
        .similar(`${card.title}\n${card.purpose}\n${card.beats.join('\n')}`, { exclude: [sceneId, order[idx - 1] ?? ''], limit: 3 })
        .map((r) => p.scenes.get(r.scene))
        .filter((s) => s?.prose && (!memory || order.indexOf(s.id) < idx))
        // As a summary, never as prose: earlier generated scenes shown as text get imitated.
        .map((s) => ({ id: s!.id, summary: `${s!.card.title ? `${s!.card.title}. ` : ''}${s!.card.purpose} ${s!.card.outcome}`.trim() }))
    : [];
  const note = currentComposition(p)?.notes.find((n) => n.scene === sceneId);
  const preparation = preparationFor(p, sceneId);
  const artistic = currentDiscovery(p);
  const query = `${card.title}\n${card.purpose}\n${card.beats.join('\n')}`;
  return {
    ...(preparation.length && { preparation }),
    ...(artistic && { artistic_voice: artistic.voice }),
    intent: p.intent,
    book: { title: p.book.title, pov_mode: p.book.pov_mode, tense: p.book.tense },
    card,
    previous_tail: prev?.prose?.body ? tail(prev.prose.body) : null,
    story_so_far: storySoFar(p, sceneId, undefined, memory ? (id) => pastOutcome(p, id) : undefined),
    recent_cards: recent,
    states,
    voices,
    threads,
    facts,
    style_samples: pickSamples(authorSamples(p.style.samples), query, idx + (opts.variant ?? 0) * 2),
    similar_scenes: similar,
    target_words: sceneBudgets(p).get(sceneId) ?? wordsPerScene(p),
    ...(p.book.kind === 'novel' && p.book.adaptive?.enabled && !p.book.adaptive.length && { natural_length: true }),
    completed: proseMemory(p, sceneId),
    perspective: pointOfView(p, card.pov),
    direction: voiceDirection(p),
    plan_use: p.book.writing?.plan_use ?? 'freely',
    place: p.locations.locations.find((l) => l.id === card.location)?.name ?? card.location,
    people: [...speaking].filter((c) => p.characters.has(c)).map((c) => {
      const ch = p.characters.get(c)!;
      return { name: ch.bio.name, role: ch.bio.role ?? '', pronoun: pronounOf(ch.bio), talks: ch.voice.speech_patterns[0] ?? '' };
    }),
    fixed: fixedFigures(facts.map((f) => f.statement)),
    openings: order
      .slice(Math.max(0, idx - 6), idx)
      .map((id) => firstSentence(p.scenes.get(id)?.prose?.body ?? ''))
      .filter(Boolean),
    obligations: obligationsForScene(p, sceneId, order),
    style_rules: [...styleRules(p, { forWriter: true }), ...(note ? [`For this scene only, if the pages permit it: ${note.action}`] : [])],
  };
}

/** "he", "she" or "they" as the character's own sheet uses it; empty when the sheet does not say. */
export function pronounOf(bio: object): string {
  const text = Object.values(bio)
    .flat()
    .filter((v) => typeof v === 'string')
    .join(' ')
    .toLowerCase();
  const n = (re: RegExp) => (text.match(re) ?? []).length;
  const counts: [string, number][] = [
    ['he', n(/\b(he|him|his|himself)\b/g)],
    ['she', n(/\b(she|her|hers|herself)\b/g)],
    ['they', n(/\b(they|them|their|themself|themselves)\b/g)],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  // Other people are named in a sheet too, so the lead has to be clear.
  return counts[0][1] >= 2 && counts[0][1] >= counts[1][1] * 2 ? counts[0][0] : '';
}

const FIGURE = /\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|twenty|thirty|forty|fifty|sixty|hundred|thousand|million|monday|tuesday|wednesday|thursday|friday|saturday|sunday|days?|weeks?|months?|years?|hours?|minutes?|deadline|expires?)\b/i;

/** The facts that carry a number or a date: what slips between scenes when it is not in front of the writer. The newest win when there are many. */
export function fixedFigures(statements: string[], limit = 14): string[] {
  return statements.filter((s) => FIGURE.test(s)).slice(-limit);
}

function firstSentence(prose: string): string {
  const para = prose.trim().split(/\n\s*\n/)[0] ?? '';
  const m = para.match(/^.*?[.!?](?=\s|$)/s);
  const s = (m ? m[0] : para).replace(/\s+/g, ' ').trim();
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

export interface DialogueLine {
  character: string | null;
  line: string;
  paragraph: number;
}

export { quotedSpans } from './text.js';
import { quotedSpans } from './text.js';

/**
 * Pull dialogue from prose and attribute it to speakers. Heuristic: a character's name
 * or alias outside the quotes in the same paragraph; in two-hander scenes, alternate.
 */
export function dialogue(p: Project, sceneId: string, prose: string): DialogueLine[] {
  const card = p.scenes.get(sceneId)?.card;
  const cast = (card?.characters ?? []).map((id) => {
    const bio = p.characters.get(id)?.bio;
    const names = [bio?.name.split(' ')[0], bio?.name, ...(bio?.aliases ?? [])].filter((x): x is string => !!x);
    return { id, names };
  });
  const out: DialogueLine[] = [];
  let lastSpeaker: string | null = null;
  /** Set by a narrative paragraph that names exactly one character: they usually speak next. */
  let actor: string | null = null;
  const namedIn = (text: string) =>
    cast.filter((c) => c.names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)));
  const paras = prose.split(/\n\s*\n/);
  paras.forEach((para, pi) => {
    const spans = quotedSpans(para);
    const lines = spans.map((s) => s.text.trim()).filter((l) => l.length > 1);
    if (!lines.length) {
      const named = namedIn(para);
      actor = named.length === 1 ? named[0].id : null;
      return;
    }
    let outside = '';
    let cursor = 0;
    for (const s of spans) {
      outside += para.slice(cursor, s.start) + ' ';
      cursor = s.end;
    }
    outside += para.slice(cursor);
    const named = namedIn(outside);
    let speaker: string | null = null;
    if (named.length === 1) speaker = named[0].id;
    else if (named.length > 1) {
      // The name closest to the first quote ("Tom said", "said Tom").
      const firstQuote = spans[0].start;
      let best: { id: string; d: number } | null = null;
      for (const c of named) {
        for (const n of c.names) {
          const i = para.indexOf(n);
          if (i >= 0 && !spans.some((s) => i > s.start && i < s.end)) {
            const d = Math.abs(i - firstQuote);
            if (!best || d < best.d) best = { id: c.id, d };
          }
        }
      }
      speaker = best?.id ?? null;
    } else if (actor) {
      speaker = actor;
    } else if (cast.length === 2 && lastSpeaker) {
      speaker = cast.find((c) => c.id !== lastSpeaker)?.id ?? null;
    }
    for (const l of lines) out.push({ character: speaker, line: l, paragraph: pi });
    if (speaker) lastSpeaker = speaker;
    actor = null;
  });
  return out;
}

import type { AgentSuite, ExtractInput, ExtractOutput } from '../agents/contracts.js';
import { relevantFacts } from '../scope.js';
import type { Contradiction, Fact, SceneCard, StateSnapshot } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { sceneOrder, stateBefore } from '../project.js';
import { factsDiff } from '../impact.js';
import { uniq } from '../util.js';
import { obligationStatusAfter } from '../obligations.js';
import { repairBook } from '../invariants.js';

export function extractInput(store: GraphStore, sceneId: string, prose?: string): ExtractInput {
  const p = store.project;
  const s = store.scene(sceneId);
  const order = sceneOrder(p);
  const text = prose ?? s.prose?.body ?? '';
  const statesBefore = s.card.characters.map((c) => ({ character: c, snapshot: stateBefore(p, c, sceneId, order)?.snapshot ?? null }));
  return {
    card: s.card,
    prose: text,
    characters: [...p.characters.values()].map((c) => ({ id: c.id, name: c.bio.name, aliases: c.bio.aliases })),
    // The glossary the prose is most likely to touch, so known facts keep their ids.
    facts: relevantFacts(p, {
      must: [...s.card.reveals, ...s.card.mentions.map((m) => m.fact), ...statesBefore.flatMap((b) => b.snapshot?.knows ?? [])],
      query: `${s.card.purpose} ${s.card.outcome} ${text.slice(0, 6000)}`,
    }),
    locations: p.locations.locations.map((l) => ({ id: l.id, name: l.name })),
    states_before: statesBefore,
    obligations: [...p.obligations.values()].filter(
      (o) => s.card.sets_up.includes(o.id) || s.card.pays_off.includes(o.id) || (o.status === 'open' && o.setup_scene && order.indexOf(o.setup_scene) < order.indexOf(sceneId)),
    ),
  };
}

/** Mechanical card-vs-extraction comparison, on top of whatever the extractor itself reported. */
export function compareWithCard(card: SceneCard, out: ExtractOutput): Contradiction[] {
  const found: Contradiction[] = [...out.contradictions];
  const add = (c: Contradiction) => {
    if (!found.some((f) => f.field === c.field && f.card_says === c.card_says)) found.push(c);
  };
  for (const d of card.deltas) {
    const st = out.states.find((s) => s.character === d.character);
    for (const f of d.learns) {
      const learned = st?.learns.includes(f) || out.facts.some((x) => x.subject === d.character && x.predicate === 'knows' && x.object === f);
      if (!learned) add({ field: `deltas.${d.character}.learns`, card_says: `${d.character} learns ${f}`, prose_says: 'not established in the prose' });
    }
  }
  for (const f of card.reveals) {
    const somewhere = out.facts.some((x) => x.object === f) || out.states.some((s) => s.learns.includes(f));
    if (!somewhere) add({ field: 'reveals', card_says: `reveals ${f}`, prose_says: 'not revealed in the prose' });
  }
  for (const o of card.sets_up)
    if (!(out.obligations ?? []).some((x) => x.id === o && (x.action === 'planted' || x.action === 'referenced')))
      add({ field: 'sets_up', card_says: `plants ${o}`, prose_says: 'not planted in the prose' });
  for (const o of card.pays_off)
    if (!(out.obligations ?? []).some((x) => x.id === o && x.action === 'paid')) add({ field: 'pays_off', card_says: `pays off ${o}`, prose_says: 'not paid off in the prose' });
  for (const st of out.states) {
    if (!st.alive) add({ field: `characters.${st.character}`, card_says: `${st.character} is alive`, prose_says: `${st.character} dies` });
  }
  return found;
}

export interface ExtractionResult {
  scene: string;
  /** Deliberate, on-page acts credited to their originator, separately reviewable. */
  origins?: { character: string; fact: string }[];
  /** An extractor can mistake a surname or event ID for a member of the cast. */
  unattributed?: string[];
  output: ExtractOutput;
  facts: Fact[];
  diff: ReturnType<typeof factsDiff>;
  contradictions: Contradiction[];
  /** Card rewritten to match what the prose established (for prose edits flowing back). */
  proposedCard: SceneCard;
  states: Record<string, StateSnapshot>;
}

/**
 * A speaker who announces a decision may not be listed as *learning* it. Count
 * that knowledge only with independent support. Another person must learn it
 * here, the glossary must explicitly credit this speaker's act, and no later
 * reveal can depend on the speaker's ignorance. A bare mention never suffices.
 */
function originates(input: ExtractInput, out: ExtractOutput, speaker: string, fact: string, later: Set<string>) {
  if (later.has(fact) || !input.card.characters.includes(speaker)) return false;
  if (!out.states.some((s) => s.character !== speaker && s.learns.includes(fact) && input.card.characters.includes(s.character))) return false;
  const statement = input.facts.find((f) => f.id === fact)?.statement.trim();
  const person = input.characters.find((c) => c.id === speaker);
  if (!statement || !person) return false;
  const first = person.name.trim().split(/\s+/)[0];
  const names = [person.name, first].filter((n) => n && !input.characters.some((c) => c.id !== speaker && (c.name === n || c.name.startsWith(n + ' '))));
  return names.some((n) => statement.startsWith(n + ' ') &&
    /^(announces|reports|proposes|requests|offers|signs|files|admits|accepts|rejects|cancels|orders|withdraws|declares|promises)\b/i.test(statement.slice(n.length + 1)));
}

/** Run the extractor and compute everything, without writing. */
export async function runExtraction(store: GraphStore, agents: AgentSuite, sceneId: string, prose?: string): Promise<ExtractionResult> {
  const input = extractInput(store, sceneId, prose);
  const raw = await agents.extract(input);
  return deriveExtraction(store, input, raw);
}

/** Rebuild snapshots from a saved reading against the current preceding pages.
 * A structural preview never grants a saved file authority to set character state. */
export function deriveExtraction(store: GraphStore, input: ExtractInput, raw: ExtractOutput): ExtractionResult {
  const sceneId = input.card.id;
  const s = store.scene(sceneId);
  // Only cast IDs can own knowledge or a character snapshot. Do not guess
  // from a shared surname or use an event ID as a speaker. Keep these
  // warnings separate from prose problems that can trigger a paid rewrite.
  const people = new Set(input.characters.map((c) => c.id));
  const unassigned = new Set<string>();
  const output: ExtractOutput = {
    ...raw,
    facts: raw.facts.filter((f) => {
      if ((f.predicate !== 'knows' && f.predicate !== 'mentions') || people.has(f.subject)) return true;
      unassigned.add(`Unknown character “${f.subject}”. Check who ${f.predicate} “${f.object}”.`);
      return false;
    }),
    states: raw.states.filter((state) => {
      if (people.has(state.character)) return true;
      unassigned.add(`Unknown character “${state.character}”. Check their state at the end of the scene.`);
      return false;
    }),
  };
  // An outstanding question can be referenced without revealing its answer.
  // Some extractors also repeat the obligation ID as a fact that somebody
  // mentions. Ignore only that duplicate, never a real or newly coined fact.
  const referenced = new Set((output.obligations ?? []).filter((o) => o.action === 'referenced' && store.project.obligations.has(o.id)).map((o) => o.id));
  const glossary = new Set([...store.project.factGlossary.facts, ...output.new_facts].map((f) => f.id));
  // The model can also use the ID of an on-page plot event as a fact.
  // Exclude only a duplicate by its own actor. A different speaker, a
  // different event, or a real fact of the same name still needs checking.
  const performed = new Set(output.facts.filter((f) => f.predicate === 'event' && f.confidence >= .9 &&
    input.card.plot_points.includes(f.object) && store.project.plotPoints.has(f.object)).map((f) => f.subject + '/' + f.object));
  output.facts = output.facts.filter((f) => f.predicate !== 'mentions' || glossary.has(f.object) ||
    (!referenced.has(f.object) && !performed.has(f.subject + '/' + f.object)));
  const facts = output.facts;
  const diff = factsDiff(s.facts?.facts ?? [], facts);
  // A writer left to find its own way is not held to the plan's route, only to where it ends
  // and what comes out: a different route is not a departure.
  const free = (store.project.book.writing?.plan_use ?? 'freely') === 'freely';
  const ROUTE = /^(beats|mentions|unsaid|purpose|title|then|now)\b/;
  if (free) output.contradictions = output.contradictions.filter((c) => !ROUTE.test(c.field));
  const contradictions = compareWithCard(s.card, output);

  // Snapshots at the end of this scene: state before + what the prose says changed. A
  // character often knows something all along and only says it, which the extractor may not
  // call learning. So what the prose shows they know counts, and so does what the card plans
  // them to know here when the prose has them speak about it; otherwise the continuity check
  // flags them for speaking about their own knowledge.
  const states: Record<string, StateSnapshot> = {};
  const origins: NonNullable<ExtractionResult['origins']> = [];
  const order = store.order();
  const future = order.slice(order.indexOf(sceneId) + 1).map((id) => store.scene(id).card);
  for (const st of output.states) {
    // A character the prose brings in who is not on the card still has a past.
    const before = input.states_before.find((b) => b.character === st.character)?.snapshot ?? stateBefore(store.project, st.character, sceneId)?.snapshot;
    const planned = s.card.deltas.find((d) => d.character === st.character)?.learns ?? [];
    // In their first scene there is no earlier snapshot: what they knew before the story
    // began is what this scene's existing snapshot has beyond what the card teaches here.
    const current = store.project.characters.get(st.character)?.state[sceneId];
    const prior = before ? [] : (current?.knows ?? []).filter((f) => !planned.includes(f));
    // A fact first established in this very scene (new to the glossary) is something that
    // happens in front of the people present: one of them speaking about it is not a leak.
    const coined = new Set(output.new_facts.map((f) => f.id));
    const later = new Set(future.flatMap((c) => [...c.reveals, ...c.deltas.filter((d) => d.character === st.character).flatMap((d) => d.learns)]));
    const shown = facts
      .filter((f) => {
        if (f.subject !== st.character) return false;
        if (f.predicate === 'knows') return true;
        if (f.predicate !== 'mentions') return false;
        if (planned.includes(f.object) || coined.has(f.object)) return true;
        if (f.confidence < .9 || before?.knows.includes(f.object) || st.learns.includes(f.object) || st.forgets.includes(f.object)) return false;
        if (!originates(input, output, st.character, f.object, later)) return false;
        origins.push({ character: st.character, fact: f.object });
        return true;
      })
      .map((f) => f.object);
    const knows = uniq([...(before?.knows ?? []), ...prior, ...st.learns, ...shown]).filter((f) => !st.forgets.includes(f));
    states[st.character] = {
      knows,
      wants: st.wants ?? before?.wants ?? '',
      feels: { ...(before?.feels ?? {}), ...st.feels },
      location: st.location ?? before?.location ?? s.card.location,
      alive: st.alive,
    };
  }

  // The card as the prose now tells it.
  const proposedCard: SceneCard = structuredClone(s.card);
  const mentions = facts.filter((f) => f.predicate === 'mentions').map((f) => ({ character: f.subject, fact: f.object }));
  if (mentions.length || s.card.mentions.length) proposedCard.mentions = mentions;
  proposedCard.deltas = output.states.map((st) => {
    const prevDelta = s.card.deltas.find((d) => d.character === st.character);
    return {
      character: st.character,
      learns: st.learns,
      forgets: st.forgets,
      ...(st.location ? { location: st.location } : prevDelta?.location ? { location: prevDelta.location } : {}),
      ...(prevDelta?.wants ? { wants: prevDelta.wants } : {}),
      ...(!st.alive ? { dies: true } : {}),
    };
  });
  const present = uniq([...s.card.characters, ...output.states.map((st) => st.character)]).filter((c) => store.project.characters.has(c));
  proposedCard.characters = present;
  const revealed = uniq(output.states.flatMap((st) => st.learns)).filter((f) => !input.states_before.every((b) => b.snapshot?.knows.includes(f)));
  proposedCard.reveals = uniq([...s.card.reveals.filter((f) => revealed.includes(f) || facts.some((x) => x.object === f)), ...revealed.filter((f) => !s.card.reveals.includes(f) && card_isNew(store, sceneId, f))]);

  return { scene: sceneId, output, facts, diff, contradictions, proposedCard, states, origins,
    ...(unassigned.size && { unattributed: [...unassigned] }),
  };
}

/** A fact is newly revealed here if no earlier scene card reveals it. */
function card_isNew(store: GraphStore, sceneId: string, fact: string): boolean {
  const order = store.order();
  const idx = order.indexOf(sceneId);
  return !order.slice(0, idx).some((id) => store.scene(id).card.reveals.includes(fact));
}

/**
 * Write an extraction into the graph: facts.yaml, per-scene state snapshots, new facts,
 * timeline events, and the prose's last_extracted hash. Contradictions are recorded on the
 * scene (flagged, not silently accepted).
 */
export function applyExtraction(store: GraphStore, r: ExtractionResult, opts: { adoptCard?: boolean } = {}) {
  const p = store.project;
  store.addFacts(r.output.new_facts);
  for (const [ch, snap] of Object.entries(r.states)) {
    const entry = p.characters.get(ch);
    if (!entry) continue;
    store.saveCharacterState(ch, { ...entry.state, [r.scene]: snap });
  }
  // Replace this scene's old generated events on re-extraction. Keep shared history,
  // manually named events and events the author has since edited.
  const previous = store.scene(r.scene).facts?.events;
  const prefix = `e-${r.scene}-`;
  const owned = (e: typeof p.timeline.events[number]) =>
    e.scenes.length === 1 && e.scenes[0] === r.scene && e.id.startsWith(prefix) &&
    /^\d+$/.test(e.id.slice(prefix.length)) && (!previous || previous.includes(e.description));
  if (r.output.timeline.length || p.timeline.events.some(owned)) {
    const tl = structuredClone(p.timeline);
    const ids = new Set(tl.events.map((e) => e.id));
    const descriptions = new Set(r.output.timeline.map((e) => e.description));
    let next = tl.events.length + 1;
    tl.events = tl.events.filter((e) => !owned(e) || descriptions.has(e.description));
    for (const ev of r.output.timeline) {
      const existing = tl.events.find((e) => e.description === ev.description);
      if (existing) {
        if (owned(existing)) existing.when = ev.when;
        existing.scenes = uniq([...existing.scenes, r.scene]);
      } else {
        while (ids.has(prefix + next)) next++;
        tl.events.push({ id: prefix + next++, when: ev.when, description: ev.description, scenes: [r.scene] });
      }
    }
    store.saveTimeline(tl);
  }
  for (const o of p.obligations.values()) {
    const status = obligationStatusAfter(o, r.output.obligations ?? []);
    if (status !== o.status) store.saveObligation({ ...o, status });
  }
  if (opts.adoptCard) store.saveCard(r.proposedCard, { adoptIntoProse: true });
  // The rules hold whatever the extractor said.
  repairBook(store);
  store.markExtracted(r.scene, {
    facts: r.facts, events: r.output.timeline.map((e) => e.description),
    contradictions: opts.adoptCard ? [] : r.contradictions, obligations: r.output.obligations ?? [],
    ...(r.unattributed?.length && { unattributed: r.unattributed }),
  });
}

/**
 * Extraction accuracy against a reference (the fixture's facts.yaml): precision, recall
 * and F1 over (subject, predicate, object) triples, ignoring confidence.
 */
export function scoreFacts(expected: Fact[], actual: Fact[]) {
  const k = (f: Fact) => `${f.subject}|${f.predicate}|${f.object}`;
  const e = new Set(expected.map(k));
  const a = new Set(actual.map(k));
  const tp = [...a].filter((x) => e.has(x)).length;
  const precision = a.size ? tp / a.size : 1;
  const recall = e.size ? tp / e.size : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1, missing: [...e].filter((x) => !a.has(x)), extra: [...a].filter((x) => !e.has(x)) };
}

import path from 'node:path';
import fs from 'node:fs';
import { type ReshapeOptions, ReshapePlan } from '../agents/novel.js';
import { sceneOrder, scenePlaces, stateBefore, type Project } from '../project.js';
import { type Structure, type SceneCard, type CharacterState } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { hashValue, uniq } from '../util.js';
import { contains, editable } from './editor.js';
import type { ExtractionResult } from './extraction.js';

function distinct(ids: string[], label: string) {
  if (new Set(ids).size !== ids.length) throw new Error(`Repeated ${label} in structural proposal`);
  return new Set(ids);
}

export function reshapedScenes(plan: ReshapePlan) {
  return new Set([...plan.writes, ...plan.cuts, ...plan.placements].map((change) => change.scene));
}

function fresh(p: Project, id: string, kind: 'scenes' | 'characters' | 'locations') {
  if (!/^new-[a-z0-9-]{1,60}$/.test(id)) throw new Error(`New IDs must start with new- and fit in 64 characters (${id})`);
  if (kind === 'locations') {
    if (p.locations.locations.some((l) => l.id === id)) throw new Error(`Location ${id} already exists`);
    return;
  }
  const dir = path.join(p.dir, kind);
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === false ||
      fs.lstatSync(path.join(dir, id), { throwIfNoEntry: false })) throw new Error(`Cannot create ${kind}/${id} over an existing path`);
}

function design(p: Project, plan: ReshapePlan, maxScenes: number) {
  const order = sceneOrder(p);
  const active = distinct(order, 'scene');
  const writes = distinct(plan.writes.map((c) => c.scene), 'write');
  const cuts = distinct(plan.cuts.map((c) => c.scene), 'cut');
  const places = distinct(plan.placements.map((c) => c.scene), 'placement');
  distinct(plan.people.map((c) => c.id), 'character');
  distinct(plan.places.map((c) => c.id), 'location');
  distinct(plan.turns.map((c) => c.id), 'turning point');
  if (reshapedScenes(plan).size > maxScenes) throw new Error('The structural proposal exceeds the scene limit');
  for (const ref of [plan.evidence, plan.protect]) {
    if (!active.has(ref.scene) || !contains(p.scenes.get(ref.scene)?.prose?.body ?? '', ref.quote)) {
      throw new Error(`Missing structural quotation from ${ref.scene}`);
    }
  }
  if (cuts.has(plan.protect.scene)) throw new Error('Cannot cut the protected passage');
  const result = structuredClone(p.structure);
  const chapters = () => result.acts.flatMap((a) => a.chapters);
  const chapterIds = distinct(chapters().map((c) => c.id), 'chapter');
  const remove = (id: string) => {
    for (const c of chapters()) c.scenes = c.scenes.filter((s) => s !== id);
  };
  for (const id of reshapedScenes(plan)) {
    if (active.has(id)) {
      const s = p.scenes.get(id)!;
      if (!editable(s)) throw new Error(`Cannot change locked or out-of-sync scene ${id}`);
      if ((places.has(id) || cuts.has(id)) && s.card.plot_points.some((pp) => p.plotPoints.get(pp)?.locked)) {
        throw new Error(`Cannot move or cut pinned turning points in ${id}`);
      }
    } else {
      if (!writes.has(id) || !places.has(id) || cuts.has(id)) throw new Error(`Unknown scene or missing placement for ${id}`);
      fresh(p, id, 'scenes');
    }
  }
  for (const person of plan.people) {
    fresh(p, person.id, 'characters');
    if (!plan.writes.some((e) => e.characters.includes(person.id))) throw new Error(`Unused new character ${person.id}`);
  }
  for (const place of plan.places) {
    fresh(p, place.id, 'locations');
    if (!plan.writes.some((e) => e.location === place.id)) throw new Error(`Unused new location ${place.id}`);
  }
  const known = new Set([...p.locations.locations.map((l) => l.id), ...plan.places.map((l) => l.id), ...order.map((s) => p.scenes.get(s)!.card.location)]);
  for (const w of plan.writes) {
    if (!known.has(w.location)) throw new Error(`Unknown setting for ${w.scene}`);
    if (!distinct(w.characters, 'cast member').has(w.pov) ||
        w.characters.some((id) => !p.characters.has(id) && !plan.people.some((c) => c.id === id))) throw new Error(`Check the cast and viewpoint of ${w.scene}`);
  }
  for (const cut of plan.cuts) {
    const { scene, into } = cut;
    const c = p.scenes.get(scene)!.card;
    if (writes.has(scene) || places.has(scene) || (into && !writes.has(into))) throw new Error(`Invalid cut or transfer for ${scene}`);
    const bound = c.threads_touched.length || c.plot_points.length || c.sets_up.length || c.pays_off.length ||
      [...p.threads.values()].some((t) => t.setup_scene === scene || t.payoff_scene === scene || t.beats.some((b) => b.scene === scene)) ||
      [...p.obligations.values()].some((o) => [o.setup_scene, o.payoff_scene, o.eligible_from].includes(scene));
    if (!into && bound) throw new Error(`Transfer the story duties of ${scene} to a rewritten scene`);
    remove(scene);
  }
  for (const { scene, side, anchor, chapter } of plan.placements) {
    remove(scene);
    const act = result.acts.find((a) => a.chapters.some((c) => c.scenes.includes(anchor)));
    const ch = act?.chapters.find((c) => c.scenes.includes(anchor));
    if (!ch || !act) throw new Error(`Missing or circular anchor ${anchor} for ${scene}`);
    const offset = side === 'before' ? 0 : 1;
    const position = ch.scenes.indexOf(anchor) + offset;
    if (chapter === null) {
      ch.scenes.splice(position, 0, scene);
    } else {
      const id = 'ch-' + scene;
      if (chapterIds.has(id)) throw new Error(`Chapter ${id} already exists`);
      if (position !== 0 && position !== ch.scenes.length) throw new Error(`A new chapter needs a chapter boundary at ${anchor}`);
      chapterIds.add(id);
      act.chapters.splice(act.chapters.indexOf(ch) + offset, 0, { id, title: chapter, summary: '', planned_scenes: 1, scenes: [scene] });
    }
  }
  for (const act of result.acts) act.chapters = act.chapters.filter((ch) => ch.scenes.length);
  const final = distinct(chapters().flatMap((ch) => ch.scenes), 'resulting scene');
  if (!final.size || [...active, ...writes].some((id) => !cuts.has(id) && !final.has(id))) throw new Error('Incomplete structural alternative');
  // A subsequent move can invalidate the anchor of an earlier one.
  const positions = new Map([...final].map((id, index) => [id, index]));
  for (const { scene, side, anchor } of plan.placements) {
    if ((positions.get(scene)! < positions.get(anchor)!) !== (side === 'before')) {
      throw new Error(`Conflicting placements for ${scene} and ${anchor}`);
    }
  }
  for (const turn of plan.turns) {
    const pp = p.plotPoints.get(turn.id);
    const attached = order.filter((id) => p.scenes.get(id)!.card.plot_points.includes(turn.id));
    if (!pp || pp.locked || !attached.length || attached.some((id) => !writes.has(id) && !cuts.has(id))) {
      throw new Error(`Cannot change pinned or unaffected turning point ${turn.id}`);
    }
  }
  return result;
}

/** Update descriptions only for chapters that changed. Keep the author's
 * chapter headings when the original chapter survives. */
export function refreshChapters(p: Project, draft: GraphStore, plan: ReshapePlan) {
  const old = new Map(p.structure.acts.flatMap((a) => a.chapters.map((ch) => [ch.id, ch] as const)));
  const revised = structuredClone(draft.project.structure);
  for (const a of revised.acts) for (const ch of a.chapters) {
    const prior = old.get(ch.id);
    if (hashValue(prior?.scenes ?? []) === hashValue(ch.scenes) && !ch.scenes.some((s) => plan.writes.some((w) => w.scene === s))) continue;
    ch.planned_scenes = ch.scenes.length;
    ch.summary = ch.scenes.map((s) => draft.scene(s).card.outcome || draft.scene(s).card.purpose).join(' ');
  }
  draft.saveStructure(revised);
}

function remapLinks(p: Project, draft: GraphStore, plan: ReshapePlan) {
  const destinations = new Map(plan.cuts.map((c) => [c.scene, c.into]));
  const to = (id: string | null) => id && destinations.has(id) ? destinations.get(id)! : id;
  const places = draft.places();
  const priorPlaces = scenePlaces(p);
  const moved = new Set([...destinations.keys(), ...plan.placements.map((m) => m.scene)]);
  const chapters = new Set([...places.values()].map((v) => v.chapter));
  const order = draft.order();
  const oldChapters = p.structure.acts.flatMap((a) => a.chapters);
  function chapter(id: string | null, prior: string | null, scene: string | null) {
    if (scene && scene === prior && places.get(scene)?.chapter === priorPlaces.get(scene)?.chapter && (!id || chapters.has(id))) return id;
    if (scene && places.has(scene)) return places.get(scene)!.chapter;
    if (!id || chapters.has(id)) return id;
    const targets = oldChapters.find((c) => c.id === id)?.scenes.map(to) ?? [];
    const next = targets.find((t) => t && places.has(t));
    if (!next) throw new Error(`A story thread would lose chapter ${id}`);
    return places.get(next)!.chapter;
  }
  for (const t of p.threads.values()) {
    const setup_scene = to(t.setup_scene), payoff_scene = to(t.payoff_scene);
    const beats = t.beats.map((b) => ({ ...b, scene: to(b.scene)! }));
    if (t.beats.some((b) => moved.has(b.scene))) beats.sort((a, b) => order.indexOf(a.scene) - order.indexOf(b.scene));
    const next = { ...t, setup_scene, payoff_scene, beats,
      setup_chapter: chapter(t.setup_chapter, t.setup_scene, setup_scene), payoff_chapter: chapter(t.payoff_chapter, t.payoff_scene, payoff_scene) };
    if (hashValue(next) !== hashValue(t)) draft.saveThread(next);
  }
  for (const o of p.obligations.values()) {
    const next = { ...o, setup_scene: to(o.setup_scene), payoff_scene: to(o.payoff_scene), eligible_from: to(o.eligible_from) };
    if (hashValue(next) !== hashValue(o)) draft.saveObligation(next);
  }
  for (const turn of plan.turns) draft.savePlotPoint({ ...p.plotPoints.get(turn.id), description: turn.description });
}

function transfer(p: Project, plan: ReshapePlan, id: string, field: 'plot_points' | 'threads_touched' | 'sets_up' | 'pays_off' | 'reveals') {
  const sources = [id, ...plan.cuts.filter((c) => c.into === id).map((c) => c.scene)];
  return uniq(sources.flatMap((s) => p.scenes.get(s)?.card[field] ?? []));
}

function references(c: SceneCard) {
  return [...c.reveals, ...c.mentions.map((m) => m.fact), ...c.deltas.flatMap((d) => [...d.learns, ...d.forgets])];
}

function retireFacts(p: Project, draft: GraphStore, plan: ReshapePlan) {
  if (!plan.retire.length) return;
  const changed = new Set([...plan.writes, ...plan.cuts].map((w) => w.scene));
  const facts = distinct(plan.retire, 'retired fact');
  for (const id of facts) {
    if (!p.factGlossary.facts.some((f) => f.id === id) || [...p.obligations.values()].some((o) => o.facts.includes(id))) {
      throw new Error(`Cannot retire unknown or promised fact ${id}`);
    }
    let found = false;
    for (const s of p.scenes.values()) {
      if (!references(s.card).includes(id) && !(s.facts?.facts ?? []).some((f) => f.object === id)) continue;
      if (!changed.has(s.id) || s.card.plot_points.some((pp) => p.plotPoints.get(pp)?.locked)) {
        throw new Error(`Fact ${id} still belongs to ${s.id}`);
      }
      found = true;
    }
    if (!found) throw new Error(`No source for retired fact ${id}`);
  }
  draft.saveFactGlossary({ facts: p.factGlossary.facts.filter((f) => !facts.has(f.id)) });
}

function removeOldEvents(p: Project, draft: GraphStore, plan: ReshapePlan) {
  const gone = new Set(plan.cuts.map((c) => c.scene));
  if (!gone.size) return;
  const events = p.timeline.events.flatMap((event) => {
    if (!event.scenes.some((s) => gone.has(s))) return [event];
    const scenes = event.scenes.filter((s) => !gone.has(s));
    if (scenes.length) return [{ ...event, scenes }];
    const id = event.scenes[0];
    const prefix = 'e-' + id + '-';
    const previous = p.scenes.get(id)?.facts?.events;
    if (event.scenes.length === 1 && event.id.startsWith(prefix) && /^\d+$/.test(event.id.slice(prefix.length)) &&
        previous?.includes(event.description)) return [];
    // Preserve authored events. A cut without a destination must not silently erase history.
    const into = uniq(plan.cuts.filter((c) => event.scenes.includes(c.scene) && c.into).map((c) => c.into!));
    if (!into.length) throw new Error(`Timeline event ${event.id} needs a surviving scene`);
    return [{ ...event, scenes: into }];
  });
  draft.saveTimeline({ events });
}

export interface Alternative {
  draft: GraphStore;
  order: string[];
  changes: { scene: string; extraction: ExtractionResult }[];
  /** Snapshot history is rebuilt from here, never carried over by absolute index. */
  first: number;
  plan: ReshapePlan;
}

export function stagePlan(store: GraphStore, raw: ReshapePlan, options: ReshapeOptions, version: string): Alternative {
  const plan = ReshapePlan.parse(raw);
  const p = store.project;
  const structure: Structure = design(p, plan, options.maxScenes);
  const draft = store.preview();
  retireFacts(p, draft, plan);
  const weights = p.book.writing.scene_weights;
  if (weights && plan.cuts.some((cut) => weights[cut.scene] !== undefined)) {
    const next = { ...weights };
    for (const cut of plan.cuts) {
      if (cut.into && !p.scenes.has(cut.into) && next[cut.into] === undefined && weights[cut.scene] !== undefined) {
        next[cut.into] = weights[cut.scene];
      }
      delete next[cut.scene];
    }
    draft.updateBook({ writing: { ...p.book.writing, scene_weights: next } });
  }
  for (const person of plan.people) {
    const { speech, ...bio } = person;
    draft.saveCharacter({ bio, voice: { speech_patterns: [speech] } });
  }
  draft.addLocations(plan.places);
  for (const w of plan.writes) {
    const old = p.scenes.get(w.scene)?.card;
    const carry = (key: Parameters<typeof transfer>[3]) => transfer(p, plan, w.scene, key);
    const reveals = carry('reveals').filter((id) => !plan.retire.includes(id));
    draft.saveCard({
      ...old, id: w.scene, title: w.title, purpose: w.purpose, outcome: w.outcome, beats: [w.change],
      characters: w.characters, pov: w.pov, location: w.location, time: w.time, status: 'draft',
      plot_points: carry('plot_points'), threads_touched: carry('threads_touched'),
      sets_up: carry('sets_up'), pays_off: carry('pays_off'), reveals,
      mentions: [], deltas: [], unsaid: undefined, ending: undefined,
    });
  }
  draft.saveStructure(structure);
  for (const cut of plan.cuts) draft.archiveScene(cut.scene, version);
  refreshChapters(p, draft, plan);
  remapLinks(p, draft, plan);
  removeOldEvents(p, draft, plan);
  const order = draft.order();
  const old = store.order();
  const writes = new Set(plan.writes.map((t) => t.scene));
  const changed = order.findIndex((id, i) => id !== old[i] || writes.has(id));
  const first = changed < 0 ? order.length : changed;
  const clear = new Set([...old.slice(first), ...plan.cuts.map((c) => c.scene)]);
  for (const [id, ch] of p.characters) {
    const rest: CharacterState = Object.fromEntries(Object.entries(ch.state).filter(([key]) => !clear.has(key)));
    if (Object.keys(rest).length !== Object.keys(ch.state).length) draft.saveCharacterState(id, rest);
  }
  for (const point of p.plotPoints.values()) if (point.locked) {
    for (const id of old.filter((s) => p.scenes.get(s)!.card.plot_points.includes(point.id))) {
      if (scenePlaces(p).get(id)?.act !== draft.places().get(id)?.act || !draft.scene(id).card.plot_points.includes(point.id)) {
        throw new Error(`Lost a pinned event in ${id}`);
      }
    }
  }
  if (draft.errors().length) throw new Error(draft.errors().map((i) => i.message).join('\n'));
  return { draft, order, first, plan, changes: [] };
}

/** A retained scene keeps what it changed, not everything that used to be
 * true at its old position. Replaying only the deltas keeps a deleted reveal
 * from silently teaching every character in the very next chapter. */
export function carryScene(p: Project, alternative: Alternative, id: string) {
  const { draft, plan, order } = alternative;
  const oldOrder = sceneOrder(p);
  for (const [person, ch] of p.characters) {
    const end = ch.state[id];
    if (!end) continue;
    const before = stateBefore(p, person, id, oldOrder)?.snapshot;
    const now = stateBefore(draft.project, person, id, order)?.snapshot;
    // A flashback may show an event already known from another scene.
    // Carry that independent evidence only when both card and prose agree.
    const entry = draft.scene(id);
    const shown = new Set(entry.facts?.facts.filter((f) => f.subject === person && f.predicate === 'knows').map((f) => f.object));
    const learned = end.knows.filter((f) => !before?.knows.includes(f) || (shown.has(f) &&
      entry.card.deltas.some((d) => d.character === person && d.learns.includes(f))));
    const forgotten = new Set(draft.scene(id).card.deltas.filter((d) => d.character === person).flatMap((d) => d.forgets));
    const knows = uniq([...(now?.knows ?? []), ...learned]).filter((f) => !forgotten.has(f) && !plan.retire.includes(f));
    const feels = { ...now?.feels };
    for (const key of Object.keys(before?.feels ?? {})) if (!(key in end.feels)) delete feels[key];
    for (const [key, feeling] of Object.entries(end.feels)) if (before?.feels[key] !== feeling) feels[key] = feeling;
    const snapshot = {
      knows, feels,
      location: end.location,
      wants: before && before.wants === end.wants ? now?.wants ?? '' : end.wants,
      alive: end.alive && (now?.alive ?? true),
    };
    draft.saveCharacterState(person, { ...draft.project.characters.get(person)!.state, [id]: snapshot });
  }
}

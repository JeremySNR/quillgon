import type { Project } from './project.js';
import { sceneOrder } from './project.js';
import { Discovery, type TurningLink } from './schemas/index.js';
import { cardHash, sceneSync } from './sync.js';
import { hashValue, uniq } from './util.js';

/** These inputs remain fixed while the planner adds characters and turns. */
export function creativeBrief(p: Project) {
  const { title, genre, target_words, tense, pov_mode } = p.book;
  const { premise, tone, themes, hard_rules, ending_type } = p.intent;
  return { title, genre, target_words, tense, pov_mode, premise, tone, themes, hard_rules, ending_type };
}

export function currentDiscovery(p: Project) {
  const d = p.book.writing.discovery;
  if (p.book.kind === 'novel' && d && d.source === hashValue(creativeBrief(p))) return Discovery.parse(d);
}

/** Extracted facts accumulate throughout a draft. Only the plan's own facts
 * may invalidate a note, or scene two would lose it as soon as scene one ran. */
export function preparationBrief(p: Project) {
  const cards = sceneOrder(p).map((id) => p.scenes.get(id)!.card);
  const obligations = [...p.obligations.values()].map(({ status, ...o }) => ({ ...o, dropped: status === 'dropped' }));
  const used = new Set([
    ...cards.flatMap((c) => [...c.reveals, ...c.mentions.map((m) => m.fact), ...c.deltas.flatMap((d) => d.learns)]),
    ...obligations.flatMap((o) => o.facts),
  ]);
  return {
    ...creativeBrief(p), direction: currentDiscovery(p),
    cast: [...p.characters.values()].map(({ bio: { id, name, role, want, need } }) => ({ id, name, role, want, need })),
    turns: [...p.plotPoints.values()], obligations,
    facts: p.factGlossary.facts.filter((f) => used.has(f.id)),
  };
}

export function preparationSource(p: Project): string {
  // Maps can be in planning order here and filename order after reopening.
  // Reading order matters for scenes, but not for the supporting records.
  const { cast, turns, obligations, ...brief } = preparationBrief(p);
  const byId = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map((x) => [x.id, x]));
  return hashValue([
    { ...brief, cast: byId(cast), turns: byId(turns), obligations: byId(obligations) },
    sceneOrder(p).map((id) => cardHash(p.scenes.get(id)!.card)),
  ]);
}

export function currentPreparation(p: Project) {
  const prep = p.book.writing.preparation;
  if (p.book.kind === 'novel' && prep && prep.source === preparationSource(p)) return prep;
}

/** The writer should be able to challenge a decision in light of what actually
 * happened. A missing setup is never filled in from the plan. Search the live
 * text for short, literal excerpts, including competing terms of an offer. */
function tracePages(p: Project, link: TurningLink) {
  const scene = p.scenes.get(link.earlier);
  if (!scene?.prose || sceneSync(scene).state !== 'in_sync') return '';
  const terms = uniq(link.trace.map((x) => x.trim().toLowerCase()).filter(Boolean));
  const hits = scene.prose.body.split(/\n\s*\n/).map((text, index) => {
    const folded = text.toLowerCase();
    const positions = terms.map((t) => folded.indexOf(t)).filter((i) => i >= 0);
    const start = Math.max(0, Math.min(...positions) - 140);
    const slice = text.slice(start, start + 520);
    return { index, text: slice, score: positions.length * 2 + Number(/[£$€¥]|\d[,.]\d/.test(slice)) };
  }).filter((item) => item.score >= 2);
  return hits.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 2)
    .sort((a, b) => a.index - b.index).map((hit) => '“' + hit.text + '”').join('\n');
}

export function preparationFor(p: Project, id: string): string[] {
  const prep = currentPreparation(p);
  if (!prep) return [];
  const order = sceneOrder(p);
  return prep.links.flatMap((link) => {
    const i = order.indexOf(link.earlier);
    if (i < 0 || order.indexOf(link.later) <= i) return [];
    if (id === link.earlier) return [`What matters now. ${link.prepare} Let this belong to today. Leave any unassigned terms, prices or deadlines open.`];
    if (id !== link.later) return [];
    const pages = tracePages(p, link);
    return [
      `A choice to test. ${link.choice}`,
      pages ? `From earlier pages (check who was present)\n${pages}` : 'No matching earlier passage was found. Never assume the intended preparation happened.',
    ];
  });
}

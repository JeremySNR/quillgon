import type { ActionQuestion, ActionReading } from '../agents/novel.js';
import type { Project } from '../project.js';
import type { GraphStore } from '../store.js';
import type { ContinuityIssue } from '../quality/continuity.js';
import { sourceQuote } from './editor.js';
import { uniquePassage } from './knowledge.js';
import type { Alternative } from './reshape-plan.js';

const words = (s: string) => ' ' + s.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
function names(text: string, name: string) {
  return !!name.trim() && words(text).includes(words(name));
}

// A character's name alone cannot link an arbitrary line to the event.
function sharedDetail(draft: GraphStore, scene: string, statement: string, event: string, quote: string) {
  const cast = draft.scene(scene).card.characters.map((id) => draft.project.characters.get(id)!.bio.name).join(' ');
  const terms = (s: string) => new Set(words(s).toLowerCase().split(' '));
  const people = terms(cast), action = terms(event), page = terms(quote);
  return [...terms(statement)].some((w) => w.length >= 3 && !people.has(w) && !common.has(w) && action.has(w) && page.has(w));
}
const common = new Set('the and for this his her she they was did that them from with then when who which but are had have has into its one out their not you'.split(' '));

/** Only investigate new extraction labels on rewritten pages. An explicit
 * planned reference, a future reveal, or a loss of knowledge stays a blocker. */
export function actionQuestions(p: Project, alt: Alternative, issues: ContinuityIssue[]) {
  const { draft, changes, order } = alt;
  const questions: ActionQuestion[] = [];
  for (const { kind, scene, character, fact, planned } of issues) {
    if (kind !== 'unknown-fact' || !character || !fact || planned) continue;
    const change = changes.find((e) => e.scene === scene);
    if (!change || !draft.scene(scene).card.characters.includes(character)) continue;
    if (p.scenes.get(scene)?.card.mentions.some((m) => m.character === character && m.fact === fact)) continue;
    const { output, facts } = change.extraction;
    const references = facts.filter((f) => f.subject === character && f.predicate === 'mentions' && f.object === fact);
    if (references.length !== 1 || references[0].confidence < .9) continue;
    if (!output.states.some((s) => s.character === character) ||
        output.states.some((s) => s.character === character && s.forgets.includes(fact))) continue;
    if (order.slice(order.indexOf(scene) + 1).some((id) => draft.scene(id).card.reveals.includes(fact))) continue;
    const name = draft.project.characters.get(character)?.bio.name;
    const statement = p.factGlossary.facts.find((f) => f.id === fact)?.statement;
    if (!name || !statement || !names(statement, name) ||
        !draft.project.factGlossary.facts.some((f) => f.id === fact && f.statement === statement)) continue;
    const events = output.timeline.map((e) => e.description).filter((description) => names(description, name));
    if (events.length) questions.push({ scene, character, name, fact, statement, events });
    if (questions.length === 6) break;
  }
  return questions;
}

/** Replay the narrow correction at save time. Never grant knowledge, rewrite
 * prose, change a timeline entry, or suppress unrelated continuity findings. */
export function checkActions(draft: GraphStore, questions: ActionQuestion[], reading: ActionReading) {
  const warnings: string[] = [];
  for (const q of questions) {
    const matches = reading.actions.filter((a) => a.scene === q.scene && a.character === q.character && a.fact === q.fact);
    if (matches.length !== 1) continue;
    const { event, reason, quote } = matches[0];
    const scene = draft.scene(q.scene);
    const evidence = sourceQuote(scene.prose!.body, quote);
    if (!q.events[event - 1] || !scene.facts || !evidence || evidence.length < 20 ||
        evidence.trim().split(/\s+/u).length < 5 || !names(evidence, q.name) ||
        !uniquePassage(draft.project, q.scene, evidence) ||
        !sharedDetail(draft, q.scene, q.statement, q.events[event - 1], evidence)) continue;
    const mentions = scene.card.mentions.filter((m) => m.character !== q.character || m.fact !== q.fact);
    const facts = scene.facts.facts.filter((f) => f.predicate !== 'mentions' || f.subject !== q.character || f.object !== q.fact);
    if (mentions.length !== scene.card.mentions.length - 1 || facts.length !== scene.facts.facts.length - 1) continue;
    draft.saveCard({ ...scene.card, mentions }, { adoptIntoProse: true });
    draft.markExtracted(q.scene, { ...scene.facts, facts });
    warnings.push(q.scene + ' · Verify that ' + q.name + ' only takes part in this event and never refers to it as prior knowledge. ' +
      q.statement + ' “' + evidence + '” ' + reason);
  }
  return warnings;
}

import type { EditorialCheck, KnowledgeQuestion } from '../agents/editor.js';
import { sceneOrder, stateAt, type Project } from '../project.js';
import { mechanicalContinuity } from '../quality/continuity.js';
import type { GraphStore } from '../store.js';
import type { ExtractionResult } from './extraction.js';

type Change = { scene: string; extraction: ExtractionResult };

/**
 * Re-extraction can lose a fact even where the passage establishing it survived.
 * Only consider a regression in an edited scene's own end state. Never fill a
 * new gap from a card, a later reveal, or a guess about who else heard the news.
 */
export function knowledgeQuestions(before: Project, draft: Project, changes: Change[]): KnowledgeQuestion[] {
  const order = sceneOrder(draft);
  const questions: KnowledgeQuestion[] = [];
  for (const issue of mechanicalContinuity(draft)) {
    const { character, fact, scene } = issue;
    if (issue.kind !== 'unknown-fact' || !character || !fact || issue.planned) continue;
    const change = changes.find((e) => e.scene === scene);
    if (!change || !change.extraction.states[character] || !draft.scenes.get(scene)!.card.characters.includes(character)) continue;
    if (!stateAt(before, character, scene)?.snapshot.knows.includes(fact)) continue;
    const statement = before.factGlossary.facts.find((f) => f.id === fact)?.statement;
    if (!statement || !draft.factGlossary.facts.some((f) => f.id === fact && f.statement === statement)) continue;
    const index = order.indexOf(scene);
    if (order.slice(index + 1).some((id) => draft.scenes.get(id)!.card.reveals.includes(fact))) continue;
    const forgot = (id: string) => changes.find((e) => e.scene === id)?.extraction.output.states
      .some((s) => s.character === character && s.forgets.includes(fact));
    if (forgot(scene)) continue;
    const sources = [scene];
    for (const id of order.slice(0, index).reverse()) {
      if (forgot(id)) break;
      const { card, prose } = draft.scenes.get(id)!;
      if (!prose || !card.characters.includes(character)) continue;
      if (card.reveals.includes(fact) || card.deltas.some((d) => d.character === character && d.learns.includes(fact))) {
        sources.push(id);
        break;
      }
    }
    questions.push({ scene, character, name: draft.characters.get(character)!.bio.name, fact, statement, sources });
    if (questions.length === 6) break;
  }
  return questions;
}

// Minor typography may shift on save. Keep words, punctuation and case intact.
const normalize = (s: string) => s.normalize('NFC').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
function uniquePassage(p: Project, source: string, quote: string) {
  const text = normalize(p.scenes.get(source)?.prose?.body ?? '');
  const first = text.indexOf(quote);
  return first >= 0 && first === text.lastIndexOf(quote);
}

/**
 * Evidence is a proposal. Apply it to the disposable graph, with an explicit
 * author warning. At save time repeat the check from the original extractions.
 * Do not teach this fact to anyone else or silently alter an earlier scene.
 */
export function checkKnowledge(before: Project, draft: GraphStore, changes: Change[], review: EditorialCheck) {
  const warnings: string[] = [];
  if (!review.evidence?.length) return warnings;
  for (const q of knowledgeQuestions(before, draft.project, changes)) {
    const matches = review.evidence.filter((e) => e.scene === q.scene && e.character === q.character && e.fact === q.fact);
    if (matches.length !== 1) continue;
    const { source, quote, reason } = matches[0];
    if (!q.sources.includes(source) || review.conflicts.some((c) => c.scene === q.scene || c.scene === source)) continue;
    const passage = normalize(quote);
    if (passage.length < 20 || passage.length > 750 || passage.split(' ').length < 5 || !reason.trim()) continue;
    if (!uniquePassage(before, source, passage) || !uniquePassage(draft.project, source, passage)) continue;
    const { state } = draft.project.characters.get(q.character)!;
    const at = state[q.scene];
    if (!at || at.knows.includes(q.fact)) continue;
    draft.saveCharacterState(q.character, { ...state, [q.scene]: { ...at, knows: [...at.knows, q.fact] } });
    warnings.push(`${q.scene} · Check that ${q.name} already knows this before using it. ${q.statement} (${source}) “${passage}” ${reason}`);
  }
  return warnings;
}

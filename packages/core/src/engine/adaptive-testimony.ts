import { Testimony } from '../agents/adaptive.js';
import type { AgentSuite } from '../agents/contracts.js';
import type { ContinuityIssue } from '../quality/continuity.js';
import type { GraphStore } from '../store.js';
import { sourceCheck } from './adaptive-plan.js';
import { extra, generatedDirection, record, skipped } from './adaptive-state.js';
import type { ExtractionResult } from './extraction.js';
import { fixInstruction, issueKey } from './issues.js';
import type { Progress } from './style-passes.js';

function location(pages: string, excerpt: string) {
  const i = pages.indexOf(excerpt);
  return excerpt.length >= 8 && excerpt.length <= 240 && i === pages.lastIndexOf(excerpt) ? i : -1;
}

/** A disputed statement might be a guess or a bluff. Give the ordinary
 * reviser the textual evidence, never permission to ignore a leak. This
 * cannot close a warning, change a snapshot or move a later disclosure. */
export async function checkTestimony(
  store: GraphStore, agents: AgentSuite, ex: ExtractionResult, before: Set<string>,
  issues: ContinuityIssue[], fixes: string[], progress: Progress,
): Promise<string[]> {
  const id = ex.scene;
  const p = store.project;
  const { card, prose } = store.scene(id);
  const pages = prose?.body;
  const mode = p.book.adaptive;
  if (!mode?.enabled || !mode.preserve || !agents.adaptive?.testimony || !pages ||
      p.book.kind !== 'novel' || fixes.length !== 1 || ex.output.contradictions.length || ex.unattributed?.length ||
      card.status !== 'draft' || card.lock !== 'none' || !generatedDirection(store, id)) return fixes;
  const matches = issues.filter((i) => i.scene === id && !before.has(issueKey(i)) && i.kind === 'unknown-fact' &&
    fixInstruction(p, i) === fixes[0]);
  if (matches.length !== 1 || matches[0].planned) return fixes;
  const { character: speaker, fact } = matches[0];
  if (!speaker || !fact || !card.characters.includes(speaker) || card.plot_points.length ||
      card.sets_up.length || card.pays_off.length || ex.facts.some((f) => f.object === fact && f.predicate === 'knows') ||
      !ex.facts.some((f) => f.subject === speaker && f.object === fact && f.predicate === 'mentions' && f.confidence >= .9)) return fixes;
  const order = store.order();
  if (order.slice(order.indexOf(id)).some((s) => {
    const c = store.scene(s).card;
    return c.reveals.includes(fact) || c.deltas.some((d) => d.learns.includes(fact));
  })) return fixes;
  const claim = p.factGlossary.facts.find((f) => f.id === fact)?.statement;
  const people = card.characters.flatMap((id) => {
    const bio = p.characters.get(id)?.bio;
    return bio ? [{ id, name: bio.name, aliases: bio.aliases }] : [];
  });
  const who = people.find((c) => c.id === speaker)?.name;
  if (!claim || !who) return fixes;
  const check = sourceCheck(store);
  progress('adaptive-testimony', 'Checking what ' + who + ' could know');
  let reading: Testimony;
  try {
    reading = Testimony.parse(await extra(store, agents, () => agents.adaptive!.testimony!({ pages, speaker, people, claim })));
  } catch (error) {
    check();
    skipped(store, 'testimony', [id], progress, error);
    return fixes;
  }
  check();
  const { passage, basis, stance, listeners } = reading;
  const a = location(pages, passage);
  const b = location(pages, basis);
  const sound = a >= 0 && b >= 0 && (a + passage.length <= b || b + basis.length <= a) &&
    listeners.every((l) => l.id !== speaker && people.some((c) => c.id === l.id) && location(pages, l.passage) >= 0 && l.passage !== passage) &&
    new Set(listeners.map((l) => l.id)).size === listeners.length;
  if (!sound || (stance !== 'guess' && stance !== 'bluff')) {
    record(store, { step: 'testimony', scenes: [id], result: 'ordinary repair', reasons: [
      sound ? 'The reading did not establish a guess or a bluff.' : 'The evidence could not be verified on the page.',
    ] });
    return fixes;
  }
  record(store, { step: 'testimony', scenes: [id], result: 'possible ' + stance, protected: passage, reasons: [
    'Evidence for the reviser about ' + who + ' in the original draft: “' + basis + '”',
    ...listeners.map((l) => 'Possible witness ' + people.find((c) => c.id === l.id)!.name + ' — “' + l.passage + '”'),
    'The reading does not establish knowledge or belief.',
  ] });
  return [
    who + ' has no established knowledge of ' + JSON.stringify(claim) + '. Check the draft for a leak. ' +
    'A second reading suggests a possible ' + stance + ' in ' + JSON.stringify(passage) + ' because of ' + JSON.stringify(basis) + '. ' +
    'Check that interpretation against the whole scene. Remove any reliance on unavailable knowledge or premature disclosure. ' +
    'Preserve a guess or deception only if it is clear on the page and gives nothing away. Do not explain it or give anyone new information.',
  ];
}

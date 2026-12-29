import { Departure } from '../agents/adaptive.js';
import type { AgentSuite } from '../agents/contracts.js';
import { currentComposition } from '../craft.js';
import { currentPreparation } from '../discovery.js';
import { mechanicalContinuity } from '../quality/continuity.js';
import { SceneCard } from '../schemas/index.js';
import type { GraphStore } from '../store.js';
import { cardHash } from '../sync.js';
import { hashValue } from '../util.js';
import { requirements, sourceCheck } from './adaptive-plan.js';
import { extra, isBudgetError, logOf, markGenerated, readBoth, record } from './adaptive-state.js';
import { applyExtraction, runExtraction, type ExtractionResult } from './extraction.js';
import { contradictionInstruction, fixScene } from './issues.js';
import type { Progress } from './style-passes.js';

/** No treating a change of cast, a missing obligation or a leak as an
 * artistic discovery. Even an original draft must earn the right to
 * change a machine-generated instruction. */
export function canReconsider(store: GraphStore, id: string, ex: ExtractionResult, fixes: string[]) {
  const p = store.project;
  const card = store.scene(id).card;
  const mode = p.book.adaptive;
  if (!mode?.enabled || !mode.preserve || p.book.kind !== 'novel' || !store.repo.isRepo() ||
      p.book.writing.plan_use !== 'freely' || currentPreparation(p) || currentComposition(p) ||
      card.status !== 'draft' || card.lock !== 'none' || card.plot_points.length ||
      card.sets_up.length || card.pays_off.length || card.reveals.length || card.deltas.some((d) => d.dies) ||
      logOf(store).generated[id] !== cardHash(card) || ex.unattributed?.length) return false;
  const others = store.order().slice(store.order().indexOf(id) + 1);
  if (!others.length || others.some((s) => store.scene(s).prose)) return false;
  const soft = ex.output.contradictions.filter((c) => /^(outcome|ending|time)$/.test(c.field)).map(contradictionInstruction);
  return fixes.length > 0 && fixes.every((f) => soft.includes(f)) &&
    ex.contradictions.every((c) => /^(outcome|ending|time)$/.test(c.field));
}

/** The normal repair and the discovery are separate previews. Only a
 * supported change to a disputed field can displace the planned version. */
export async function compareRepair(store: GraphStore, agents: AgentSuite, id: string, ex: ExtractionResult, fixes: string[], progress: Progress) {
  const guard = sourceCheck(store);
  const original = store.scene(id).prose!.body;
  const corrected = store.preview();
  const repair = await fixScene(corrected, agents, id, fixes, progress);
  const proposed = corrected.scene(id).prose!.body;
  const reasons: string[] = [];
  const { before, after, fixed, cards } = requirements(store, [id]);
  const card = cards[0];
  const fields = new Set(ex.output.contradictions.map((c) => c.field));
  let winner: { copy: GraphStore; extraction: ExtractionResult } | undefined;
  guard();
  try {
    if (proposed !== original) {
      progress('adaptive-departure', 'Comparing the written discovery with the planned version');
      winner = await extra(store, agents, async () => {
        const votes = await readBoth(agents, { kind: 'novel', purpose: 'repair', before, a: proposed, b: original });
        reasons.push(...votes.reasons);
        if (votes.winner !== 'b') return;
        const finding = Departure.parse(await agents.adaptive!.reconcile({
          before, after, fixed, card, pages: original,
          differences: ex.output.contradictions.map((c) => c.field + ' on the page: ' + c.prose_says),
        }));
        reasons.push(finding.reason);
        if (!finding.safe || !original.includes(finding.passage)) return;
        const next = SceneCard.parse({
          ...card,
          ...(fields.has('outcome') && finding.outcome && { outcome: finding.outcome }),
          ...(fields.has('time') && finding.time && { time: finding.time }),
          ...(fields.has('ending') && finding.ending && { ending: finding.ending }),
        });
        if (cardHash(next) === cardHash(card)) return;
        const copy = store.preview();
        copy.saveCard(next, { adoptIntoProse: true });
        const extraction = await runExtraction(copy, agents, id, original);
        if (extraction.contradictions.length || extraction.unattributed?.length) return;
        applyExtraction(copy, extraction);
        const known = new Set(mechanicalContinuity(store.project).map(hashValue));
        if (copy.errors().length || mechanicalContinuity(copy.project).some((v) => !known.has(hashValue(v)))) return;
        markGenerated(copy, [id]);
        return { copy, extraction };
      });
    }
  } catch (error) {
    if (!isBudgetError(error)) throw error;
    reasons.push('Allowance reached. Kept the ordinary repair.');
  }
  const selected = winner?.copy ?? corrected;
  record(selected, { step: 'departure', scenes: [id], result: winner ? 'adapted' : 'repair', reasons });
  await store.acceptPreview(selected, winner ? 'Adapt the plan to ' + id : 'Repair ' + id, guard, 'Before comparing the repair');
  return { fixed: winner ? [] : fixes, extraction: winner?.extraction ?? repair };
}

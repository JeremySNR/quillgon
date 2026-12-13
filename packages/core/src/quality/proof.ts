import type { AgentSuite, ProofSlip } from '../agents/contracts.js';
import type { GraphStore } from '../store.js';
import { sceneOrder } from '../project.js';
import { pronounOf } from '../context.js';
import { timestamp } from '../util.js';
import { fixScene } from '../engine/issues.js';

export interface ProofReport {
  id: string;
  ran_at: string;
  /** Scenes read. */
  scenes: string[];
  slips: ProofSlip[];
  /** Scenes rewritten to fix their slips; empty when the proofread only reported. */
  fixed: string[];
  /** Scenes whose fix failed, with the reason. */
  failed: { scene: string; message: string }[];
}

/** The most words one proofread call is given; a longer book is not proofread whole. */
export const PROOF_WORD_LIMIT = 150_000;

/**
 * The last careful read before a book goes out. Scenes are written one at a time, each from a
 * short brief, so what slips is what lives between them: a deadline that moves, a "he" who was
 * "she", the same opening used six times. One call reads the whole book for those, and each
 * scene named is then rewritten for its slips alone.
 *
 * Scenes the author locked are read but never changed.
 */
export async function runProof(
  store: GraphStore,
  agents: AgentSuite,
  opts: { fix?: boolean; progress?: (stage: string, detail?: string, at?: { scene?: string; done?: number; total?: number; safe?: boolean }) => void } = {},
): Promise<ProofReport> {
  if (!agents.proof) throw new Error('This set of models cannot proofread a whole book');
  const p = store.project;
  const order = sceneOrder(p).filter((id) => p.scenes.get(id)?.prose?.body);
  if (order.length < 2) throw new Error('Write at least two scenes before proofreading the book');
  const scenes = order.map((id) => ({ id, title: p.scenes.get(id)!.card.title ?? '', prose: p.scenes.get(id)!.prose!.body.trim() }));
  const words = scenes.reduce((n, s) => n + s.prose.split(/\s+/).length, 0);
  if (words > PROOF_WORD_LIMIT) throw new Error(`The book is too long to proofread in one read (${words.toLocaleString('en')} words; the limit is ${PROOF_WORD_LIMIT.toLocaleString('en')})`);

  opts.progress?.('proof', 'Reading the whole book for slips between scenes', { safe: true });
  const people = [...p.characters.values()].map((c) => ({ name: c.bio.name, pronoun: pronounOf(c.bio), role: c.bio.role ?? '' }));
  const out = await agents.proof({ title: p.book.title, people, scenes });
  const slips = out.slips.filter((s) => order.includes(s.scene));

  const report: ProofReport = { id: timestamp(), ran_at: new Date().toISOString(), scenes: order, slips, fixed: [], failed: [] };
  if (opts.fix !== false) {
    const targets = order.filter((id) => slips.some((s) => s.scene === id) && store.scene(id).card.lock === 'none');
    let done = 0;
    for (const id of targets) {
      const title = store.scene(id).card.title || id;
      opts.progress?.('proof', `Fixing slips in “${title}”`, { scene: id, done, total: targets.length, safe: true });
      const problems = slips.filter((s) => s.scene === id).map((s) => `${s.problem}${s.quote ? ` (the words: “${s.quote}”)` : ''} ${s.fix}`);
      try {
        await fixScene(store, agents, id, problems, (stage, detail) => opts.progress?.(stage, detail, { scene: id, done, total: targets.length }));
        report.fixed.push(id);
      } catch (e) {
        report.failed.push({ scene: id, message: (e as Error).message });
      }
      done++;
    }
    if (report.fixed.length) await store.commit(`Proofread: fixed slips in ${report.fixed.length} scene${report.fixed.length === 1 ? '' : 's'}`);
  }
  store.writeReport(`proof-${report.id}.json`, JSON.stringify(report, null, 2));
  return report;
}

export function proofMarkdown(r: ProofReport): string {
  const of = (kind: ProofSlip['kind']) => r.slips.filter((s) => s.kind === kind);
  const lines = (xs: ProofSlip[]) => (xs.length ? xs.map((s) => `- ${s.scene}: ${s.problem}${s.quote ? ` (“${s.quote}”)` : ''} → ${s.fix}`) : ['- None found.']);
  return [
    `# Proofread ${r.id}`,
    `${r.scenes.length} scenes read, ${r.slips.length} slips found, ${r.fixed.length} scenes fixed.`,
    '',
    '## One scene against another',
    ...lines(of('inconsistency')),
    '',
    '## Done too often',
    ...lines(of('repeat')),
    ...(r.failed.length ? ['', '## Could not be fixed', ...r.failed.map((f) => `- ${f.scene}: ${f.message}`)] : []),
    '',
  ].join('\n');
}

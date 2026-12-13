import type { GraphStore } from './store.js';
import { HEALTH_LOG, healKnowledge, type Repair } from './invariants.js';

/**
 * How the system itself is doing, from its own logs: model calls that failed, had to drop
 * to a lower effort, or ran slow (reports/costs.jsonl), and the repairs and fixes it made on
 * its own (reports/health.jsonl). So a problem shows up in the app, not only in the logs.
 */

/** A call slower than this is worth knowing about. */
export const SLOW_CALL_MS = 5 * 60_000;

export interface HealthEvent {
  ts: string;
  scene?: string;
  message: string;
}

export interface HealthReport {
  since: string;
  calls: number;
  failed: (HealthEvent & { agent: string })[];
  lowered: (HealthEvent & { agent: string })[];
  slow: (HealthEvent & { agent: string; ms: number })[];
  repairs: HealthEvent[];
  fixes: HealthEvent[];
  /** Repairs the rules would make right now (none, once a book has been opened). */
  pending: Repair[];
}

interface CallLine {
  ts: string;
  agent: string;
  scene?: string;
  ok: boolean;
  error?: string;
  ms?: number;
  effort?: string;
  lowered_from?: string;
}

function lines<T>(text: string | null): T[] {
  const out: T[] = [];
  for (const line of (text ?? '').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      // A torn last line from a crash is not worth failing over.
    }
  }
  return out;
}

const minutes = (ms: number) => `${Math.round(ms / 6000) / 10} min`;

export function bookHealth(store: GraphStore, opts: { days?: number; now?: number } = {}): HealthReport {
  const since = new Date((opts.now ?? Date.now()) - (opts.days ?? 7) * 86_400_000).toISOString();
  const calls = lines<CallLine>(store.readReport('costs.jsonl')).filter((c) => c.ts >= since);
  const events = lines<HealthEvent & { kind: string }>(store.readReport(HEALTH_LOG)).filter((e) => e.ts >= since);
  const where = (c: CallLine) => (c.scene ? { scene: c.scene } : {});
  return {
    since,
    calls: calls.length,
    failed: calls.filter((c) => !c.ok).map((c) => ({ ts: c.ts, agent: c.agent, ...where(c), message: c.error ?? 'failed' })),
    lowered: calls
      .filter((c) => c.lowered_from)
      .map((c) => ({ ts: c.ts, agent: c.agent, ...where(c), message: `Ran out of room thinking at ${c.lowered_from} effort; finished at ${c.effort}.` })),
    slow: calls
      .filter((c) => (c.ms ?? 0) >= SLOW_CALL_MS)
      .map((c) => ({ ts: c.ts, agent: c.agent, ...where(c), ms: c.ms!, message: `Took ${minutes(c.ms!)}.` })),
    repairs: events.filter((e) => e.kind === 'repair').map(({ ts, scene, message }) => ({ ts, scene, message })),
    fixes: events.filter((e) => e.kind === 'fix').map(({ ts, scene, message }) => ({ ts, scene, message })),
    pending: healKnowledge(store.project).repairs,
  };
}

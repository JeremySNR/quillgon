import { describe, expect, it } from 'vitest';
import { bookHealth } from '@quillgon/core';
import { fixtureEngine } from './helpers.js';

describe('the system watches its own health', () => {
  it('reports failed, lowered and slow calls, and its own repairs and fixes, within the window', async () => {
    const { store } = await fixtureEngine();
    const now = Date.parse('2026-10-12T12:00:00Z');
    const call = (ts: string, extra: object) => store.appendReport('costs.jsonl', JSON.stringify({ ts, agent: 'planner.cards', tier: 'frontier', provider: 'openai', model: 'm', input_tokens: 1, output_tokens: 1, cost_usd: 0, attempts: 1, ok: true, ...extra }));
    call('2026-10-12T09:21:00Z', { ok: false, error: 'OpenAI response incomplete (max_output_tokens)' });
    call('2026-10-12T10:00:00Z', { effort: 'medium', lowered_from: 'high' });
    call('2026-10-12T11:00:00Z', { ms: 8 * 60_000 });
    call('2026-10-12T11:30:00Z', { ms: 60_000 });
    call('2026-09-01T00:00:00Z', { ok: false, error: 'long ago' });
    store.appendReport('health.jsonl', JSON.stringify({ ts: '2026-10-12T11:40:00Z', kind: 'fix', scene: 's05', message: 'Rewrote s05' }));
    const h = bookHealth(store, { now });
    expect(h.calls).toBe(4);
    expect(h.failed).toEqual([expect.objectContaining({ agent: 'planner.cards', message: expect.stringContaining('max_output_tokens') })]);
    expect(h.lowered[0].message).toContain('high');
    expect(h.slow).toEqual([expect.objectContaining({ ms: 8 * 60_000 })]);
    expect(h.fixes).toEqual([expect.objectContaining({ scene: 's05' })]);
    expect(h.pending).toEqual([]);
  });
});

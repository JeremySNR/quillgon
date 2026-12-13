import { describe, expect, it } from 'vitest';
import { dismissIssue, keepProse, mechanicalContinuity, openIssues, sceneOrder, type ContinuityIssue } from '@quillgon/core';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

/** Make an early reveal: someone speaks in an earlier scene about what a later card teaches them. */
async function earlyReveal() {
  const f = await fixtureEngine();
  const { store } = f;
  const order = sceneOrder(store.project);
  for (const later of order) {
    for (const d of store.scene(later).card.deltas) {
      for (const fact of d.learns) {
        const earlier = order.slice(0, order.indexOf(later)).reverse().find((s) => store.scene(s).card.characters.includes(d.character));
        if (!earlier || store.stateAt(d.character, earlier)?.snapshot.knows.includes(fact)) continue;
        const card = store.scene(earlier).card;
        store.saveCard({ ...card, mentions: [...card.mentions, { character: d.character, fact }] });
        const issue = mechanicalContinuity(store.project).find((i) => i.scene === earlier && i.fact === fact)!;
        return { ...f, issue, earlier, later, character: d.character, fact };
      }
    }
  }
  throw new Error('fixture has no fact learned after an earlier appearance');
}

describe('closing the loop on issues', () => {
  it('names where the cards place an early reveal', async () => {
    const { issue, later } = await earlyReveal();
    expect(issue).toMatchObject({ kind: 'unknown-fact', planned: later });
    expect(issue.message).toContain(`later, in ${later}`);
  });

  it('keep the prose: the character learns it in this scene instead, and the issue is gone', async () => {
    const { store, issue, earlier, later, character, fact } = await earlyReveal();
    keepProse(store, issue);
    expect(store.scene(earlier).card.deltas.find((d) => d.character === character)?.learns).toContain(fact);
    expect(store.scene(later).card.deltas.find((d) => d.character === character)?.learns ?? []).not.toContain(fact);
    expect(mechanicalContinuity(store.project).filter((i) => i.fact === fact && i.character === character)).toEqual([]);
  });

  it('not a problem: a dismissed issue stays out of the open list', async () => {
    const { store, issue } = await earlyReveal();
    const all = mechanicalContinuity(store.project);
    dismissIssue(store, issue);
    expect(openIssues(store, all)).toHaveLength(all.length - 1);
  });

  it('the writer is sent back once to fix what its draft got wrong, and the fix is logged', async () => {
    const changes: string[] = [];
    let extractions = 0;
    const { store, engine } = await fixtureEngine();
    const perfect = fixtureExtractor(store);
    Object.assign(engine.agents, {
      extract: async (i: Parameters<typeof perfect>[0]) => {
        const r = await perfect(i);
        // The first draft is told in the wrong person; the fix is not.
        return extractions++ === 0 ? { ...r, contradictions: [{ field: 'pov', card_says: 'first person', prose_says: 'third person' }] } : r;
      },
      reviseProse: async (i: { change: string; old_prose: string }) => (changes.push(i.change), { prose: i.old_prose, needs_decision: [] }),
    });
    const id = sceneOrder(store.project)[0];
    const r = await engine.pipeline.writeScene(id, { style: false });
    expect(r.fixed).toHaveLength(1);
    expect(changes[0]).toContain('third person');
    expect(r.extraction.contradictions.filter((c) => c.field === 'pov')).toEqual([]);
    expect(store.readReport('health.jsonl')).toContain('"kind":"fix"');
  });

  it('a clean draft is not rewritten', async () => {
    const { store, engine } = await fixtureEngine();
    let revised = 0;
    Object.assign(engine.agents, { extract: fixtureExtractor(store), reviseProse: async () => (revised++, { prose: '', needs_decision: [] }) });
    const r = await engine.pipeline.writeScene(sceneOrder(store.project)[0], { style: false });
    expect(r.fixed).toEqual([]);
    expect(revised).toBe(0);
  });
});

export type { ContinuityIssue };
